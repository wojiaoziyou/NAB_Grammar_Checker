/** Step 1: find the text to check in a Markdown file (X2 to X5). */

/** Stands for inline code, formulas and links without a text. */
export const PLACEHOLDER = "Placeholderx";

export type BlockKind = "paragraph" | "heading" | "list item" | "cell";
export type SkippedKind = "front matter" | "code" | "formula" | "HTML" | "link target";

/** A piece of plain text, with the place of every character in the original. */
export interface Block {
  kind: BlockKind;
  text: string;
  /** Where the original of each character starts and ends. */
  starts: number[];
  ends: number[];
  /** Placeholders, as positions in `text`. */
  placeholders: { start: number; end: number }[];
  /** Code, a formula or HTML comes directly before this block. */
  followsSkipped: boolean;
}

type HeadingKind = "heading1" | "heading2" | "heading3" | "heading4" | "heading5" | "heading6";
export type SpanKind =
  | "bold" | "italic" | "strike" | "marked" | "code" | "link" | "escape"
  | HeadingKind | "quote" | "bullet" | "rule" | "table" | "codeblock" | "faint";

/** Formatted text. Its symbols are before and after the content. */
export interface Span {
  kind: SpanKind;
  start: number;
  contentStart: number;
  contentEnd: number;
  end: number;
}

export interface MarkdownText {
  blocks: Block[];
  /** All formatting, only used to show the text. */
  spans: Span[];
  /** Larger parts that are not checked, as positions in the original. */
  skipped: { start: number; end: number; kind: SkippedKind }[];
}

interface Line {
  start: number;
  /** The end without the line break. */
  end: number;
  /** The start of the next line. */
  next: number;
}

/** A character with its place in the original. */
interface Char {
  char: string;
  start: number;
  end: number;
  placeholder?: boolean;
  /** The number of the run of `*`, `_`, `~` or `=` it belongs to. */
  run?: number;
}

/** A run of signs that may begin or end bold, italic or similar text. */
interface Run {
  sign: string;
  opens: boolean;
  closes: boolean;
  first: number;
  /** Signs that are still unused, from `first` on. */
  left: number;
  /** Signs used as formatting at each side of the run. */
  usedBefore: number;
  usedAfter: number;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©", deg: "°",
};

const FENCE = /^\s*(`{3,}|~{3,})([^`]*)$/;
const RAW_HTML = /^\s*<(script|style|pre|textarea)\b/i;
const HEADING = /^ {0,3}#{1,6}(?:\s+|$)/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const UNDERLINE = /^\s*(=+|-+)\s*$/;
const LIST_MARKER = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const DEFINITION = /^ {0,3}\[([^\]^][^\]]*)\]:\s*\S/;
const FOOTNOTE = /^ {0,3}\[\^[^\]]+\]:\s*/;
const FRONT_MATTER = /^(---|\+\+\+)[ \t]*\r?\n[\s\S]*?\r?\n(?:\1|\.\.\.)[ \t]*(?:\r?\n|$)/;
const TAG = /^<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>/i;
const AUTO_LINK = /^<(?:[a-z][a-z\d+.-]*:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/i;

function isSpace(char: string | undefined): boolean {
  return char === undefined || /\s/.test(char);
}

function isPunctuation(char: string | undefined): boolean {
  return char !== undefined && /[\p{P}\p{S}]/u.test(char);
}

function readLines(source: string, from: number): Line[] {
  const lines: Line[] = [];
  let start = from;
  while (start < source.length) {
    const found = source.indexOf("\n", start);
    const next = found < 0 ? source.length : found + 1;
    let end = found < 0 ? source.length : found;
    if (source[end - 1] === "\r" && end > start) end--;
    lines.push({ start, end, next });
    start = next;
  }
  return lines;
}

/** Return the position after the closing bracket, or -1. */
function closingBracket(text: string, open: number, pair: "[]" | "()"): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") i++;
    else if (char === pair[0]) depth++;
    else if (char === pair[1] && --depth === 0) return i + 1;
  }
  return -1;
}

/** Reads the formatting inside one block. */
class InlineReader {
  readonly #raw: Char[];
  readonly #text: string;
  readonly #definitions: ReadonlySet<string>;
  readonly #spans: Span[];
  readonly #output: Char[] = [];
  readonly #runs: Run[] = [];
  /** Where a link label ends: jump from its bracket to the end of the link. */
  readonly #jumps = new Map<number, number>();

  /** The formatting is added to `spans`. */
  constructor(raw: Char[], definitions: ReadonlySet<string>, spans: Span[]) {
    this.#spans = spans;
    this.#raw = raw;
    this.#text = raw.map(({ char }) => char).join("");
    this.#definitions = definitions;
  }

  read(): Char[] {
    let at = 0;
    while (at < this.#raw.length) at = this.#jumps.get(at) ?? this.#readOne(at);
    this.#matchRuns();
    return this.#output.filter((char) => !this.#isFormatting(char));
  }

  #place(from: number, to: number): { start: number; end: number } {
    return { start: this.#raw[from]!.start, end: this.#raw[to - 1]!.end };
  }

  /** Remember formatting. The arguments are positions in the block. */
  #addSpan(kind: SpanKind, from: number, contentFrom: number, contentTo: number, to: number): void {
    this.#spans.push({
      kind,
      start: this.#raw[from]!.start,
      contentStart: this.#raw[contentFrom]!.start,
      contentEnd: this.#raw[contentTo - 1]!.end,
      end: this.#raw[to - 1]!.end,
    });
  }

  #addPlaceholder(from: number, to: number): number {
    const place = this.#place(from, to);
    for (const char of PLACEHOLDER) this.#output.push({ char, ...place, placeholder: true });
    return to;
  }

  /** Read whatever begins at `at` and return the position after it. */
  #readOne(at: number): number {
    const char = this.#text[at]!;
    const rest = this.#text.slice(at);
    switch (char) {
      case "\\":
        if (/^\\[!-/:-@[-`{-~]/.test(rest)) {
          this.#output.push({ char: rest[1]!, ...this.#place(at, at + 2) });
          this.#addSpan("escape", at, at + 1, at + 2, at + 2);
          return at + 2;
        }
        if (rest[1] === "\n") return at + 1;
        break;
      case "`": {
        const ticks = /^`+/.exec(rest)![0];
        const close = new RegExp(`(?<!\`)${ticks}(?!\`)`, "g");
        close.lastIndex = at + ticks.length;
        const found = close.exec(this.#text);
        if (found !== null) {
          const end = found.index + ticks.length;
          this.#addSpan("code", at, at + ticks.length, found.index, end);
          return this.#addPlaceholder(at, end);
        }
        for (let i = 0; i < ticks.length; i++) this.#output.push(this.#raw[at + i]!);
        return at + ticks.length;
      }
      case "$": {
        const formula = /^\$\$[^$]+\$\$|^\$(?=[^\s$])[^$\n]*(?<=[^\s\\])\$(?!\d)/.exec(rest);
        if (formula !== null) return this.#addPlaceholder(at, at + formula[0].length);
        break;
      }
      case "<": {
        const comment = /^<!--[\s\S]*?-->/.exec(rest);
        if (comment !== null) return at + comment[0].length;
        const link = AUTO_LINK.exec(rest);
        if (link !== null) {
          const end = at + link[0].length;
          this.#addSpan("link", at, at + 1, end - 1, end);
          return this.#addPlaceholder(at, end);
        }
        const tag = TAG.exec(rest);
        if (tag === null) break;
        const end = at + tag[0].length;
        if (/^<br/i.test(tag[0])) this.#output.push({ char: "\n", ...this.#place(at, end) });
        return end;
      }
      case "&": {
        const entity = /^&(?:#(\d+)|#x([\da-f]+)|(\w+));/i.exec(rest);
        if (entity === null) break;
        const code = entity[1] ?? (entity[2] && String(parseInt(entity[2], 16)));
        const value = code ? String.fromCodePoint(Number(code)) : ENTITIES[entity[3]!];
        if (value === undefined) break;
        const end = at + entity[0].length;
        this.#output.push({ char: value, ...this.#place(at, end) });
        return end;
      }
      case "!":
        if (rest[1] === "[") {
          const end = rest[2] === "[" ? this.#wikiEnd(at + 1) : this.#linkEnd(at + 1);
          if (end > 0) return end;
        }
        break;
      case "[": {
        const footnote = /^\[\^[^\]\s]+\]/.exec(rest);
        if (footnote !== null) return at + footnote[0].length;
        const wikiEnd = rest[1] === "[" ? this.#wikiEnd(at) : -1;
        if (wikiEnd > 0) {
          const bar = this.#text.lastIndexOf("|", wikiEnd);
          this.#jumps.set(wikiEnd - 2, wikiEnd);
          const labelStart = bar > at ? bar + 1 : at + 2;
          if (labelStart < wikiEnd - 2) this.#addSpan("link", at, labelStart, wikiEnd - 2, wikiEnd);
          return labelStart;
        }
        const end = this.#linkEnd(at);
        if (end < 0) break;
        const labelEnd = closingBracket(this.#text, at, "[]") - 1;
        this.#jumps.set(labelEnd, end);
        if (labelEnd > at + 1) this.#addSpan("link", at, at + 1, labelEnd, end);
        return at + 1;
      }
      case "*":
      case "_":
      case "~":
      case "=":
        return this.#readRun(at, char);
      case " ":
      case "\t": {
        // Spaces at the end of a line only mean "start a new line".
        const spaces = /^[ \t]+(?=\n|$)/.exec(rest);
        if (spaces !== null) return at + spaces[0].length;
        break;
      }
    }
    this.#output.push(this.#raw[at]!);
    return at + 1;
  }

  #wikiEnd(at: number): number {
    const link = /^\[\[[^[\]\n]+\]\]/.exec(this.#text.slice(at));
    return link === null ? -1 : at + link[0].length;
  }

  /** Return the position after the link that starts at `at`, or -1. */
  #linkEnd(at: number): number {
    const labelEnd = closingBracket(this.#text, at, "[]");
    if (labelEnd < 0) return -1;
    const label = this.#text.slice(at + 1, labelEnd - 1);
    if (this.#text[labelEnd] === "(") return closingBracket(this.#text, labelEnd, "()");
    if (this.#text[labelEnd] === "[") {
      const end = closingBracket(this.#text, labelEnd, "[]");
      const name = this.#text.slice(labelEnd + 1, end - 1) || label;
      if (end > 0 && this.#definitions.has(name.toLowerCase())) return end;
    }
    return this.#definitions.has(label.toLowerCase()) ? labelEnd : -1;
  }

  #readRun(at: number, sign: string): number {
    let end = at;
    while (this.#text[end] === sign) end++;
    const length = end - at;
    const before = this.#text[at - 1];
    const after = this.#text[end];
    const left = !isSpace(after) && (!isPunctuation(after) || isSpace(before) || isPunctuation(before));
    const right = !isSpace(before) && (!isPunctuation(before) || isSpace(after) || isPunctuation(after));
    const isPair = sign === "~" || sign === "=";
    const usable = !isPair || length === 2;
    // In "snake_case", the underscore is part of the word.
    const inWord = sign === "_" && left && right;
    this.#runs.push({
      sign,
      opens: usable && left && (!inWord || isPunctuation(before)),
      closes: usable && right && (!inWord || isPunctuation(after)),
      first: this.#output.length,
      left: length,
      usedBefore: 0,
      usedAfter: 0,
    });
    for (let i = at; i < end; i++) {
      this.#output.push({ ...this.#raw[i]!, run: this.#runs.length - 1 });
    }
    return end;
  }

  /** Pair the runs that belong together. Signs without a partner stay text. */
  #matchRuns(): void {
    const open: Run[] = [];
    for (const run of this.#runs) {
      while (run.closes && run.left > 0) {
        const index = open.findLastIndex((other) => other.sign === run.sign);
        if (index < 0) break;
        const opener = open[index]!;
        const count = opener.left >= 2 && run.left >= 2 ? 2 : 1;
        this.#addPair(opener, run, count);
        opener.left -= count;
        opener.usedAfter += count;
        run.left -= count;
        run.usedBefore += count;
        open.length = opener.left > 0 ? index + 1 : index;
      }
      if (run.opens && run.left > 0) open.push(run);
    }
  }

  /** Remember the text between two runs, which use `count` signs each. */
  #addPair(opener: Run, closer: Run, count: number): void {
    const kinds: Record<string, SpanKind> = { "~": "strike", "=": "marked" };
    const start = this.#output[opener.first + opener.usedBefore + opener.left - count]!.start;
    const contentEnd = this.#output[closer.first + closer.usedBefore]!.start;
    this.#spans.push({
      kind: kinds[opener.sign] ?? (count === 2 ? "bold" : "italic"),
      start,
      contentStart: start + count,
      contentEnd,
      end: contentEnd + count,
    });
  }

  #isFormatting(char: Char): boolean {
    if (char.run === undefined) return false;
    const run = this.#runs[char.run]!;
    const place = this.#output.indexOf(char, run.first) - run.first;
    return place < run.usedBefore || place >= run.usedBefore + run.left;
  }
}

/** Reads the lines of a file and joins them into blocks. */
class BlockReader {
  readonly #source: string;
  readonly #lines: Line[];
  readonly #definitions: ReadonlySet<string>;
  readonly #result: MarkdownText = { blocks: [], spans: [], skipped: [] };
  #open: { kind: BlockKind; ranges: [number, number][] } | null = null;
  #afterSkipped = false;
  #inList = false;
  #afterBlank = true;

  constructor(source: string) {
    this.#source = source;
    const frontMatter = FRONT_MATTER.exec(source)?.[0].length ?? 0;
    if (frontMatter > 0) this.#skip(0, frontMatter, "front matter");
    this.#lines = readLines(source, frontMatter);
    this.#definitions = new Set(
      this.#lines
        .map(({ start, end }) => DEFINITION.exec(source.slice(start, end))?.[1])
        .filter((label) => label !== undefined)
        .map((label) => label.toLowerCase()),
    );
  }

  read(): MarkdownText {
    let index = 0;
    while (index < this.#lines.length) index = this.#readLine(index);
    this.#close();
    return this.#result;
  }

  #addSpan(kind: SpanKind, start: number, contentStart: number, contentEnd: number, end = contentEnd): void {
    this.#result.spans.push({ kind, start, contentStart, contentEnd, end });
  }

  #skip(start: number, end: number, kind: SkippedKind): void {
    this.#result.skipped.push({ start, end, kind });
    if (kind !== "link target" && kind !== "front matter") this.#afterSkipped = true;
  }

  /** Remove the signs of a quotation and return where the content starts. */
  #contentStart(line: Line): number {
    const quote = /^(?: {0,3}>[ \t]?)+/.exec(this.#source.slice(line.start, line.end));
    return line.start + (quote?.[0].length ?? 0);
  }

  #content(index: number): string {
    const line = this.#lines[index];
    return line === undefined ? "" : this.#source.slice(this.#contentStart(line), line.end);
  }

  /** Skip lines up to the one that passes `isLast`, and return the next index. */
  #skipUntil(index: number, kind: SkippedKind, isLast: (content: string) => boolean): number {
    this.#close();
    let last = index;
    while (last < this.#lines.length - 1 && !isLast(this.#content(last))) last++;
    this.#skip(this.#lines[index]!.start, this.#lines[last]!.end, kind);
    this.#afterBlank = true;
    return last + 1;
  }

  /** Read the block parts of one line and return the index of the next line. */
  #readLine(index: number): number {
    const line = this.#lines[index]!;
    const start = this.#contentStart(line);
    const content = this.#source.slice(start, line.end);
    const wasBlank = this.#afterBlank;
    this.#afterBlank = false;

    if (start > line.start) this.#addSpan("quote", line.start, start, line.end);
    if (content.trim() === "") {
      this.#close();
      this.#afterBlank = true;
      return index + 1;
    }
    const fence = FENCE.exec(content);
    if (fence !== null) {
      const isClosing = new RegExp(`^\\s*${fence[1]![0]}{${fence[1]!.length},}\\s*$`);
      return this.#skipBlock(index, "code", (text) => isClosing.test(text));
    }
    const html = RAW_HTML.exec(content);
    if (html !== null) {
      const close = new RegExp(`</${html[1]}>`, "i");
      return this.#skipUntil(index, "HTML", (text) => close.test(text));
    }
    if (/^\s*<!--/.test(content) && !content.includes("-->")) {
      return this.#skipUntil(index, "HTML", (text) => text.includes("-->"));
    }
    if (/^\s*\$\$/.test(content) && !/\$\$.+\$\$/.test(content)) {
      return this.#skipBlock(index, "formula", (text) => /\$\$\s*$/.test(text));
    }
    const isIndented = /^(?: {4}|\t)/.test(content);
    if (isIndented && this.#open === null && !this.#inList && wasBlank) {
      const isLast = (at: number): boolean => !/^(?: {4}|\t|\s*$)/.test(this.#content(at + 1));
      let last = index;
      while (last < this.#lines.length - 1 && !isLast(last)) last++;
      this.#skip(start, this.#lines[last]!.end, "code");
      this.#afterBlank = true;
      return last + 1;
    }
    if (UNDERLINE.test(content) && this.#open?.kind === "paragraph") {
      const kind = content.includes("=") ? "heading1" : "heading2";
      for (const [from, to] of this.#open.ranges) this.#addSpan(kind, from, from, to);
      this.#addSpan("faint", start, start, line.end);
      this.#open.kind = "heading";
      this.#close();
      return index + 1;
    }
    if (RULE.test(content)) {
      this.#addSpan("rule", start, start, line.end);
      this.#close();
      return index + 1;
    }
    const heading = HEADING.exec(content);
    if (heading !== null) {
      this.#close();
      this.#inList = false;
      const text = content.replace(/\s+#+\s*$/, "");
      const level = heading[0].trim().length;
      const contentStart = start + heading[0].length;
      this.#addSpan(
        `heading${level}` as HeadingKind, start, contentStart, Math.max(contentStart, start + text.length), line.end,
      );
      this.#open = { kind: "heading", ranges: [[start + heading[0].length, start + text.length]] };
      this.#close();
      return index + 1;
    }
    if (content.includes("|") && this.#content(index + 1).includes("-")) {
      if (TABLE_RULE.test(this.#content(index + 1))) return this.#readTable(index);
    }
    if (DEFINITION.test(content)) {
      this.#close();
      this.#skip(start, line.end, "link target");
      return index + 1;
    }
    this.#readText(content, start, line.end);
    return index + 1;
  }

  /** Skip a block whose first line must not count as its last line. */
  #skipBlock(index: number, kind: SkippedKind, isLast: (content: string) => boolean): number {
    let isFirst = true;
    return this.#skipUntil(index, kind, (text) => {
      const wasFirst = isFirst;
      isFirst = false;
      return !wasFirst && isLast(text);
    });
  }

  #readText(content: string, start: number, end: number): void {
    const marker = LIST_MARKER.exec(content);
    // Inside a paragraph, "1986. It was..." does not start a list.
    const startsList =
      marker !== null && (this.#open?.kind !== "paragraph" || /^\s*(?:[-*+]|1[.)])/.test(content));
    const footnote = FOOTNOTE.exec(content);
    let from = start + /^\s*/.exec(content)![0].length;
    if (startsList) {
      this.#close();
      this.#inList = true;
      from = start + marker[0].length;
      if (/[-*+]/.test(marker[0])) {
        this.#addSpan("bullet", start + marker[0].search(/\S/), from, end);
      }
      from += /^\[[ xX]\]\s+/.exec(this.#source.slice(from, end))?.[0].length ?? 0;
      this.#open = { kind: "list item", ranges: [] };
    } else if (footnote !== null) {
      this.#close();
      from = start + footnote[0].length;
    } else if (/^\s*\[!\w+\][+-]?/.test(content) && start > 0 && this.#source[start - 1] !== "\n") {
      // The kind of a callout: "> [!note] Title".
      from = start + /^\s*\[!\w+\][+-]?\s*/.exec(content)![0].length;
    }
    if (this.#open === null) {
      if (!/^\s/.test(content)) this.#inList = false;
      this.#open = { kind: this.#inList ? "list item" : "paragraph", ranges: [] };
    }
    if (from < end) this.#open.ranges.push([from, end]);
  }

  #readTable(index: number): number {
    this.#close();
    let at = index;
    while (at < this.#lines.length && this.#content(at).includes("|")) {
      const row = this.#lines[at]!;
      this.#addSpan("table", row.start, row.start, row.end);
      if (at !== index + 1) {
        const line = this.#lines[at]!;
        let from = this.#contentStart(line);
        // A bar inside code or after a backslash does not end the cell.
        const cells = this.#source.slice(from, line.end).match(/(?:\\.|`[^`]*`|[^|\\])+|\|/g) ?? [];
        for (const cell of cells) {
          const trimmed = cell.trim();
          if (cell !== "|" && trimmed !== "") {
            const cellStart = from + cell.indexOf(trimmed);
            this.#open = { kind: "cell", ranges: [[cellStart, cellStart + trimmed.length]] };
            this.#close();
          }
          from += cell.length;
        }
      }
      at++;
    }
    return at;
  }

  /** Finish the open block and read the formatting inside it. */
  #close(): void {
    const open = this.#open;
    this.#open = null;
    if (open === null || open.ranges.length === 0) return;
    const raw: Char[] = [];
    open.ranges.forEach(([start, end], number) => {
      if (number > 0) {
        const previousEnd = open.ranges[number - 1]![1];
        const lineEnd = this.#source.indexOf("\n", previousEnd) + 1;
        raw.push({ char: "\n", start: previousEnd, end: lineEnd });
      }
      for (let i = start; i < end; i++) {
        raw.push({ char: this.#source[i]!, start: i, end: i + 1 });
      }
    });
    const chars = new InlineReader(raw, this.#definitions, this.#result.spans).read();
    const text = chars.map(({ char }) => char).join("");
    if (text.trim() === "") return;
    const block: Block = {
      kind: open.kind,
      text,
      starts: [],
      ends: [],
      placeholders: [],
      followsSkipped: this.#afterSkipped,
    };
    for (const { char, start, end, placeholder } of chars) {
      const position = block.starts.length;
      if (placeholder && (position === 0 || block.starts[position - 1] !== start)) {
        block.placeholders.push({ start: position, end: position + PLACEHOLDER.length });
      }
      for (let i = 0; i < char.length; i++) {
        block.starts.push(start);
        block.ends.push(end);
      }
    }
    this.#afterSkipped = false;
    this.#result.blocks.push(block);
  }
}

export function readMarkdown(source: string): MarkdownText {
  return new BlockReader(source).read();
}

export interface Fix {
  /** Position in the original text. */
  start: number;
  end: number;
  text: string;
}

/**
 * Turn "replace `start` to `end` of the block with `replacement`" into the
 * smallest change of the original, so that formatting is never lost.
 *
 * Returns null if the change would touch formatting or a placeholder.
 */
export function toFix(block: Block, start: number, end: number, replacement: string): Fix | null {
  const old = block.text.slice(start, end);
  let same = 0;
  while (same < old.length && same < replacement.length && old[same] === replacement[same]) same++;
  let tail = 0;
  while (
    tail < old.length - same &&
    tail < replacement.length - same &&
    old.at(-1 - tail) === replacement.at(-1 - tail)
  ) {
    tail++;
  }
  const from = start + same;
  const to = end - tail;
  const text = replacement.slice(same, replacement.length - tail);
  if (from === to) {
    // New letters join the word before them, inside its formatting.
    const joinsWord = from > 0 && /^[\p{L}'’]/u.test(text) && /\p{L}/u.test(block.text[from - 1]!);
    const useEnd = from === block.text.length || joinsWord;
    const place = useEnd ? block.ends[from - 1]! : block.starts[from]!;
    if (block.placeholders.some((p) => p.start < from && from < p.end)) return null;
    return { start: place, end: place, text };
  }
  for (let i = from; i < to; i++) {
    if (i > from && block.starts[i] !== block.ends[i - 1]) return null;
  }
  if (block.placeholders.some((p) => p.start < to && from < p.end)) return null;
  return { start: block.starts[from]!, end: block.ends[to - 1]!, text };
}
