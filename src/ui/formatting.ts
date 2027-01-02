/**
 * How Markdown looks when it is rendered, without changing the text itself.
 *
 * Every symbol stays in the text and is only hidden. That way a copy is always
 * raw Markdown. The hard part are changes next to hidden symbols: they must
 * never leave half a pair of them behind.
 */

import { type MarkdownText, readMarkdown, type Span } from "../engine/markdown.ts";
import type { Edit, TextRange } from "./text-store.ts";

/** A part of a line that looks the same everywhere. */
export interface Piece {
  text: string;
  className: string;
}

export interface LineView {
  text: string;
  className: string;
  pieces: Piece[];
}

/** An edit, and where the cursor belongs after it. */
export interface Change extends Edit {
  cursor: number;
}

/** Symbols at the start of a line, which end together with it. */
const isPrefix = ({ kind }: Span): boolean => /^(heading|quote|bullet)/.test(kind);
/** Symbols of which a word can be split into two parts. */
const isPair = ({ kind }: Span): boolean => /^(bold|italic|strike|marked)$/.test(kind);
/** These style a whole line instead of some words. */
const isLineStyle = (kind: string): boolean =>
  /^(heading|quote|bullet|rule|table|codeblock|faint)/.test(kind);

/** A character that can be seen. New ones have no place in the old text. */
interface Letter {
  text: string;
  at: number;
  /** For new characters: the formatting they belong to. */
  owners?: readonly Span[];
}

/** The symbols of one line. */
interface Prefix {
  before: string;
  after: string;
  /** Visible spaces before the symbol. */
  indent: number;
}

function lineEnd(text: string, from: number): number {
  const end = text.indexOf("\n", from);
  return end < 0 ? text.length : end;
}

/**
 * Write visible characters as Markdown, with symbols around what is left of
 * each formatted part. `cursor` counts characters, the returned one is a place.
 */
function write(
  source: string,
  letters: readonly Letter[],
  spans: readonly Span[],
  prefixes: readonly (Prefix | undefined)[],
  cursor = 0,
): { text: string; cursor: number } {
  const opening = new Map<number, string[]>();
  const closing = new Map<number, string[]>();
  const add = (span: Span, first: number, last: number): void => {
    let [from, to] = [first, last];
    if (isPair(span)) {
      // "**word **" is not bold, so spaces go outside of the symbols.
      while (from <= to && letters[from]!.text.trim() === "") from++;
      while (from <= to && letters[to]!.text.trim() === "") to--;
    }
    if (from > to) return;
    let before = source.slice(span.start, span.contentStart);
    let after = source.slice(span.contentEnd, span.end);
    // "a_b_" is not italic, but "a*b*" is, except inside of other symbols.
    const isInWord = /\w/.test(letters[from - 1]?.text ?? "") || /\w/.test(letters[to + 1]?.text ?? "");
    if (isInWord && /^_+$/.test(before)) {
      if (spans.some((other) => other.start < span.start && span.end < other.end)) return;
      [before, after] = [before.replaceAll("_", "*"), after.replaceAll("_", "*")];
    }
    opening.set(from, [...(opening.get(from) ?? []), before]);
    closing.set(to, [after, ...(closing.get(to) ?? [])]);
  };
  for (const span of spans) {
    let first = -1;
    letters.forEach((letter, index) => {
      const isOwn = letter.owners?.includes(span) ?? (span.contentStart <= letter.at && letter.at < span.contentEnd);
      // A new line break splits a word in bold into two.
      const isEnd = !isOwn || (letter.at < 0 && letter.text === "\n");
      if (!isEnd && first < 0) first = index;
      if (isEnd && first >= 0) {
        add(span, first, index - 1);
        first = -1;
      }
    });
    if (first >= 0) add(span, first, letters.length - 1);
  }

  let text = "";
  let place = 0;
  let line = 0;
  let start = 0;
  for (let index = 0; index <= letters.length; index++) {
    const isEnd = index === letters.length || letters[index]!.text === "\n";
    const prefix = prefixes[line];
    const content = index - start;
    if (prefix !== undefined && !isEnd && content === leadingSpaces(letters, start, prefix.indent)) {
      text += prefix.before;
    }
    text += (opening.get(index) ?? []).join("");
    // Next to other letters the cursor stays in their formatting.
    if (index === cursor && (content === 0 || cursor === 0)) place = text.length;
    if (isEnd && prefix !== undefined && hasContent(letters, start, index)) text += prefix.after;
    if (index === letters.length) break;
    text += letters[index]!.text;
    if (index + 1 === cursor) place = text.length;
    text += (closing.get(index) ?? []).join("");
    if (letters[index]!.text === "\n") {
      line++;
      start = index + 1;
    }
  }
  return { text, cursor: place };
}

function leadingSpaces(letters: readonly Letter[], start: number, most: number): number {
  let count = 0;
  while (count < most && letters[start + count]?.text === " ") count++;
  return count;
}

function hasContent(letters: readonly Letter[], start: number, end: number): boolean {
  return letters.slice(start, end).some(({ text }) => text.trim() !== "");
}

export class FormattedText {
  readonly text: string;
  readonly #isRendered: boolean;
  /** Formatting that hides symbols or styles words, sorted by its start. */
  readonly #spans: readonly Span[];
  /** Hidden parts, sorted and not overlapping. */
  readonly #hidden: readonly TextRange[];
  /** The same, but parts next to each other are one. */
  readonly #gaps: TextRange[] = [];

  /** Without spans, the text is shown raw. */
  constructor(text: string, spans: readonly Span[] | null = null) {
    this.text = text;
    this.#isRendered = spans !== null;
    // Without anything to show, the symbols themselves must be visible.
    this.#spans = (spans ?? [])
      .filter(({ contentStart, contentEnd }) => text.slice(contentStart, contentEnd).trim() !== "")
      .toSorted((a, b) => a.start - b.start || b.end - a.end);
    this.#hidden = this.#spans
      .flatMap(({ start, contentStart, contentEnd, end }) => [
        { start, end: contentStart },
        { start: contentEnd, end },
      ])
      .filter(({ start, end }) => start < end)
      .sort((a, b) => a.start - b.start);
    for (const { start, end } of this.#hidden) {
      const last = this.#gaps.at(-1);
      if (last !== undefined && last.end === start) last.end = end;
      else this.#gaps.push({ start, end });
    }
  }

  /** Show the Markdown as it looks when it is rendered. */
  static render(text: string): FormattedText {
    const { spans, skipped }: MarkdownText = readMarkdown(text);
    const blocks = skipped.map(({ start, end, kind }): Span => {
      return { kind: kind === "code" ? "codeblock" : "faint", start, contentStart: start, contentEnd: end, end };
    });
    return new FormattedText(text, [...spans, ...blocks]);
  }

  /**
   * Return what every line looks like.
   *
   * The line with the cursor is always shown. If it is empty, the space around it
   * is that of a paragraph, so that nothing moves when the first letter is typed.
   */
  lines(cursor: number | null = null): LineView[] {
    const styles = [
      ...this.#spans.map(({ kind, contentStart, contentEnd }) => {
        return { start: contentStart, end: contentEnd, className: kind as string };
      }),
      ...this.#hidden.map((range) => ({ ...range, className: "hidden" })),
    ].sort((a, b) => a.start - b.start);
    const bullets = new Set(this.#spans.filter(({ kind }) => kind === "bullet").map(({ start }) => start));
    let next = 0;
    let active: typeof styles = [];
    let start = 0;
    /** The line before is empty and has the cursor, so a new paragraph starts there. */
    let isAfterCursor = false;
    return this.text.split("\n").map((text) => {
      const end = start + text.length;
      while (next < styles.length && styles[next]!.start <= end) active.push(styles[next++]!);
      active = active.filter((style) => style.end > start || (style.end === start && text === ""));
      const ofLine = active.filter(({ className }) => isLineStyle(className));
      const ofWords = active.filter(({ className }) => !isLineStyle(className));
      const cuts = new Set([start, end]);
      for (const style of ofWords) {
        for (const cut of [style.start, style.end]) if (cut > start && cut < end) cuts.add(cut);
      }
      const places = [...cuts].sort((a, b) => a - b);
      const pieces = places.slice(1).map((to, index): Piece => {
        const from = places[index]!;
        const own = ofWords.filter((style) => style.start <= from && to <= style.end);
        const names = own.map(({ className }) => className);
        if (bullets.has(from) && names.includes("hidden")) names.push("bullet");
        return { text: this.text.slice(from, to), className: [...new Set(names)].join(" ") };
      });
      const names = ofLine.map((style) => style.className);
      const line = { start, end };
      const hasCursor = cursor !== null && start <= cursor && cursor <= end;
      const isEmpty = this.#isRendered && this.#isBlank(line) && !this.#isUnformatted(line);
      const isBelowNew = isAfterCursor && isEmpty && end < this.text.length;
      if (!hasCursor && (this.#isGap(line) || isBelowNew)) names.push("gap");
      isAfterCursor = hasCursor && isEmpty;
      const className = [...new Set(names)].join(" ");
      start = end + 1;
      return { text, className, pieces };
    });
  }

  #lineAround(place: number): TextRange {
    return { start: this.text.lastIndexOf("\n", place - 1) + 1, end: lineEnd(this.text, place) };
  }

  #isBlank({ start, end }: TextRange): boolean {
    return this.text.slice(start, end).trim() === "";
  }

  /**
   * Return whether an empty line only separates two paragraphs.
   *
   * The page shows a gap instead of the line. More empty lines after it are
   * shown, and so is the last line of the text, because the cursor can be there.
   */
  #isGap(line: TextRange): boolean {
    if (!this.#isRendered || !this.#isBlank(line)) return false;
    if (line.start === 0 || line.end === this.text.length) return false;
    if (this.#isBlank(this.#lineAround(line.start - 1))) return false;
    return !this.#isUnformatted(line);
  }

  /** Return whether the place is in an empty line that is shown as a gap. */
  isInGap(place: number): boolean {
    return this.#isGap(this.#lineAround(place));
  }

  /** Return whether the line belongs to code or something else without paragraphs. */
  #isUnformatted({ start, end }: TextRange): boolean {
    return this.#spans.some(
      (span) => /^(codeblock|faint|table)$/.test(span.kind) && span.start <= start && end <= span.end,
    );
  }

  /** Return what Enter writes: usually a new paragraph, which needs an empty line. */
  breakAt(place: number): string {
    const line = this.#lineAround(place);
    const text = this.text.slice(line.start, line.end);
    const isPlain =
      this.#isRendered &&
      !this.#isBlank(line) &&
      !this.#isUnformatted(line) &&
      !/^\s*(?:[-*+]|\d{1,9}[.)]|>)(?:\s|$)/.test(text);
    return isPlain ? "\n\n" : "\n";
  }

  /** Return the hidden part that contains or touches the place. */
  #gapAt(place: number): TextRange | null {
    let low = 0;
    let high = this.#gaps.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#gaps[middle]!.end < place) low = middle + 1;
      else high = middle;
    }
    const gap = this.#gaps[low];
    return gap !== undefined && gap.start <= place ? gap : null;
  }

  /** Move over hidden symbols to the next character that can be seen. */
  #forward(place: number): number {
    return this.#gapAt(place)?.end ?? place;
  }

  #back(place: number): number {
    return this.#gapAt(place)?.start ?? place;
  }

  /** Return the selected characters without hidden symbols at the edges. */
  #visible({ start, end }: TextRange): TextRange {
    const from = this.#forward(start);
    return { start: from, end: Math.max(from, this.#back(end)) };
  }

  isEverything({ start, end }: TextRange): boolean {
    return this.#back(start) === 0 && this.#forward(end) === this.text.length;
  }

  /** Return the raw Markdown of a selection, always with complete symbols. */
  copy(selection: TextRange): string {
    if (this.isEverything(selection)) return this.text;
    const { start, end } = this.#visible(selection);
    const letters = this.#letters(start, end);
    if (letters.length === 0) return "";
    const isInside = (span: Span): boolean => {
      const [from, to] = [this.#forward(span.contentStart), this.#back(span.contentEnd)];
      return from <= start && end <= to && (from < start || end < to);
    };
    // A part of a word in bold is copied as plain text.
    const spans = this.#inlineSpans(start, end).filter((span) => !isInside(span));
    const prefixes = this.#prefixes(start, end);
    if (letters[0]!.at !== this.#lineStart(start)) prefixes[0] = undefined;
    return write(this.text, letters, spans, prefixes).text;
  }

  /** Replace the selection, or insert text if nothing is selected. */
  replace(selection: TextRange, added: string): Change {
    let { start, end } = this.#visible(selection);
    if (start >= end) start = end = selection.start;
    const region = this.#regionAround(start, end);
    const old = this.#letters(region.start, region.end);
    const first = old.findIndex(({ at }) => at >= start);
    const from = first < 0 ? old.length : first;
    const to = from + old.filter(({ at }) => start <= at && at < end).length;

    // New letters belong to the formatting around them.
    const spans = this.#inlineSpans(region.start, region.end);
    const owners = spans.filter((span) => {
      if (start === end) {
        // " and" after a word in bold is a new word, but "er" is a part of it.
        if (/^\s/.test(added) && this.#back(span.contentEnd) <= start) return false;
        if (/\s$/.test(added) && start <= this.#forward(span.contentStart)) return false;
        return span.contentStart <= start && start <= span.contentEnd;
      }
      const [spanStart, spanEnd] = [this.#forward(span.contentStart), this.#back(span.contentEnd)];
      const isWhole = start <= spanStart && spanEnd <= end;
      // Typing over a whole word in bold gives a new word in bold.
      return spanStart <= start && start < spanEnd && (!isWhole || (start === spanStart && end === spanEnd));
    });
    const inserted = [...added].map((text): Letter => ({ text, at: -1, owners }));
    const letters = [...old.slice(0, from), ...inserted, ...old.slice(to)];

    const prefixes = this.#prefixes(region.start, region.end);
    const line = old.slice(0, from).filter(({ text }) => text === "\n").length;
    const lastLine = line + old.slice(from, to).filter(({ text }) => text === "\n").length;
    const lineFrom = old.slice(0, from).findLastIndex(({ text }) => text === "\n") + 1;
    const isAtStart = old.slice(lineFrom, from).every(({ text }) => text.trim() === "");
    // A joined line keeps the symbol of the first one, if there is anything left of it.
    const kept = isAtStart ? prefixes[lastLine] : prefixes[line];
    const breaks = inserted.filter(({ text }) => text === "\n").length;
    const changed: (Prefix | undefined)[] = Array<undefined>(breaks + 1).fill(undefined);
    // After Enter at the start of a heading, the heading is in the next line.
    changed[isAtStart && added.startsWith("\n") ? breaks : 0] = kept;
    prefixes.splice(line, lastLine - line + 1, ...changed);

    const written = write(this.text, letters, spans, prefixes, from + inserted.length);
    return { ...region, text: written.text, cursor: region.start + written.cursor };
  }

  /** Return the formatting of words that touches a part of the text. */
  #inlineSpans(start: number, end: number): Span[] {
    return this.#spans.filter((span) => {
      return !isLineStyle(span.kind) && span.start <= end && span.end >= start;
    });
  }

  #lineStart(place: number): number {
    return this.#forward(this.text.lastIndexOf("\n", place - 1) + 1);
  }

  /** Return whole lines around the change, and all formatting that touches them. */
  #regionAround(from: number, to: number): TextRange {
    let start = this.text.lastIndexOf("\n", from - 1) + 1;
    let end = lineEnd(this.text, to);
    for (let isChanged = true; isChanged; ) {
      isChanged = false;
      for (const span of this.#spans) {
        if (span.start >= end || span.end <= start || isLineStyle(span.kind)) continue;
        if (span.start >= start && span.end <= end) continue;
        start = Math.min(start, this.text.lastIndexOf("\n", span.start - 1) + 1);
        end = Math.max(end, lineEnd(this.text, span.end));
        isChanged = true;
      }
    }
    return { start, end };
  }

  /** Return the characters between two places that can be seen. */
  #letters(start: number, end: number): Letter[] {
    const letters: Letter[] = [];
    const hidden = this.#hidden.filter((range) => range.start < end && range.end > start);
    let next = 0;
    for (let at = start; at < end; at++) {
      while (next < hidden.length && hidden[next]!.end <= at) next++;
      const range = hidden[next];
      if (range !== undefined && range.start <= at) at = range.end - 1;
      else letters.push({ text: this.text[at]!, at });
    }
    return letters;
  }

  /** Return the symbols of each line, such as "# " and "> - ". */
  #prefixes(start: number, end: number): (Prefix | undefined)[] {
    const prefixes: (Prefix | undefined)[] = [];
    for (let from = this.text.lastIndexOf("\n", start - 1) + 1; from <= end; ) {
      const to = lineEnd(this.text, from);
      const own = this.#spans.filter((span) => isPrefix(span) && from <= span.start && span.start < to);
      const first = own[0];
      prefixes.push(
        first && {
          before: own.map((span) => this.text.slice(span.start, span.contentStart)).join(""),
          after: own.map((span) => this.text.slice(span.contentEnd, span.end)).join(""),
          indent: first.start - from,
        },
      );
      from = to + 1;
    }
    return prefixes;
  }

  /** Delete one step to the left or right of the cursor, over a line break. */
  deleteBeside(cursor: number, direction: "back" | "forward"): Change | null {
    if (direction === "back") {
      // At the start of a heading, a list item or a quotation, remove its symbol.
      const prefix = this.#spans.findLast(
        (span) => isPrefix(span) && span.start <= cursor && cursor <= this.#forward(span.contentStart),
      );
      if (prefix !== undefined) {
        const { start, contentStart } = prefix;
        return { start, end: contentStart, text: "", cursor: start };
      }
    }
    const at = direction === "back" ? this.#back(cursor) - 1 : this.#forward(cursor);
    if (at < 0 || at >= this.text.length) return null;
    if (this.text[at] !== "\n") return this.replace({ start: at, end: at + 1 }, "");

    // Two paragraphs are joined in one step, together with their empty line.
    const [before, after] = [this.#lineAround(at), this.#lineAround(at + 1)];
    const gap = direction === "back" ? before : after;
    if (!this.#isGap(gap)) return this.replace({ start: at, end: at + 1 }, "");
    const next = this.#lineAround(gap.end + 1);
    const hasMore = this.#isBlank(next) && next.end < this.text.length;
    if (hasMore && !this.#isBlank(this.#lineAround(next.end + 1))) {
      // With two empty lines, one must stay to separate the paragraphs.
      return { start: gap.end, end: gap.end + 1, text: "", cursor: gap.start - 1 };
    }
    return this.replace({ start: gap.start - 1, end: gap.end + 1 }, "");
  }

  /** Return whether the cursor is right after the symbol of a line. */
  isAfterPrefix(cursor: number): boolean {
    return this.#spans.some(
      (span) => isPrefix(span) && span.start <= cursor && cursor <= this.#forward(span.contentStart),
    );
  }
}
