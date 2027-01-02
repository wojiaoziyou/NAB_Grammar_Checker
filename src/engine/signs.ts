/** Checks on the signs in a block of text: spaces, brackets, quotes and capitals. */

import { findDashes, rightDash } from "./dashes.ts";
import type { Block } from "./markdown.ts";
import type { TextRange } from "./sentences.ts";
import type { BuiltInTexts } from "./texts.ts";
import type { Issue, Variant } from "./types.ts";

/** Full-width signs from a Chinese keyboard, with the English sign and its name. */
const FULL_WIDTH: Record<string, [sign: string, name: string]> = {
  "，": [",", "comma"],
  "、": [",", "comma"],
  "。": [".", "full stop"],
  "．": [".", "full stop"],
  "！": ["!", "exclamation mark"],
  "？": ["?", "question mark"],
  "：": [":", "colon"],
  "；": [";", "semicolon"],
  "（": ["(", "bracket"],
  "）": [")", "bracket"],
  "【": ["[", "bracket"],
  "】": ["]", "bracket"],
  "《": ['"', "quotation mark"],
  "》": ['"', "quotation mark"],
  "「": ['"', "quotation mark"],
  "」": ['"', "quotation mark"],
  "——": ["--", "dash"],
};
const FULL_WIDTH_PATTERN = new RegExp(Object.keys(FULL_WIDTH).join("|"), "g");
export const EAST_ASIAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

export const ENGLISH_MARKS_ID = "CUSTOM_ENGLISH_MARKS";
export const QUOTE_LEVELS_ID = "CUSTOM_QUOTE_LEVELS";
const DASHES_ID = "CUSTOM_DASHES";

/** Replace curly marks, one-character ellipses and long dashes. */
export function toEnglishMarks(text: string): string {
  return text
    .replace(/[“”„]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/…+/g, "...")
    .replace(/—/g, "--")
    .replace(/–/g, "-");
}

const CLOSERS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const OPENERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function isLetter(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

/** Return whether the place is inside a web address, a path or a file name. */
function isInAddress(text: string, at: number): boolean {
  const before = /\S*$/.exec(text.slice(0, at))![0];
  const after = /^\S*/.exec(text.slice(at))![0];
  return /[/\\@]|^www\.|\.(com|org|net|io|js|ts|md|py|txt|html|pdf|docx?)\b/i.test(before + after);
}

/** Words that start with an apostrophe, not with a quotation mark: "'cause", "'em". */
const CLIPPED =
  /^(tis|twas|twere|twill|til|till|cause|cos|cuz|em|n|bout|round|kay|fraid|tween|sup|nother|nuff|course|gainst|neath|scuse|e|im|er|is|ave|ad|as|ere|ow|ome|ouse|and|ead|ole|ard|alf|ell|ope)(?![\p{L}])/u;

/**
 * Find single quotation marks that are not inside double ones.
 *
 * Only straight marks: curly ones are errors already, and must be shown as such.
 */
function singleQuotes(text: string, quotes: readonly TextRange[]): TextRange[] {
  const isInside = (at: number): boolean => quotes.some((q) => q.start < at && at < q.end - 1);
  const found: TextRange[] = [];
  const opener = /(?<=^|[\s([—–-])'(?=[\p{L}"“])/gu;
  for (const { index: start } of text.matchAll(opener)) {
    if (start < (found.at(-1)?.end ?? 0) || isInside(start)) continue;
    const next = text.slice(start + 1);
    // "'Tis" stays an apostrophe, but "'Is it you?'" is a quotation.
    if (CLIPPED.test(next) || /^(Tis|Twas|Twere|Twill|Cause|Til|Em)(?!\p{L})/u.test(next)) continue;
    const closers = [...text.slice(start + 2).matchAll(/(?<=[^\s(])'(?=$|[\s.,!?;:)\]—–-])/gu)]
      .map(({ index }) => start + 2 + index)
      .filter((at) => !isInside(at));
    // "the dogs' bowl" and "sittin' there" do not end a quotation, if a better mark follows.
    const isDoubtful = (at: number): boolean => /(s|in|an|o)$/.test(text.slice(0, at)) && /^. ?\p{Ll}/u.test(text.slice(at));
    const end = closers.find((at) => !isDoubtful(at)) ?? closers[0];
    if (end !== undefined) found.push({ start, end: end + 1 });
  }
  return found;
}

/** Find the inner marks of `"He said "no" to me."`, where both levels look the same. */
function sameInside(text: string): number[] {
  const marks = [...text.matchAll(/"/g)].map(({ index: at }) => {
    const opens = /[\s([—–-]|^$/.test(text[at - 1] ?? "") && /\S/.test(text[at + 1] ?? "");
    const closes = /\S/.test(text[at - 1] ?? "") && /[\s.,!?;:)\]—–-]|^$/.test(text[at + 1] ?? "");
    return { at, kind: opens === closes ? "?" : opens ? "(" : ")" };
  });
  const kinds = marks.map(({ kind }) => kind).join("");
  // Only complete pairs, so that a misplaced space is not taken for an inner quotation.
  if (!/^(\(\)|\((\(\))+\))*$/.test(kinds)) return [];
  let depth = 0;
  return marks.flatMap(({ at, kind }) => {
    if (kind === "(") depth++;
    const isInner = depth === 2;
    if (kind === ")") depth--;
    return isInner ? [at] : [];
  });
}

/** A bracket or quotation mark without a partner. */
interface LonelySign {
  at: number;
  isOpening: boolean;
  missing: string;
}

interface Signs {
  lonely: LonelySign[];
  /** Quotations, with their quotation marks. */
  quotes: TextRange[];
}

function pairSigns(text: string): Signs {
  const quotes: TextRange[] = [];
  const open: { sign: string; at: number }[] = [];
  const lonely: LonelySign[] = [];
  // An even number of straight quotes is fine, even with misplaced spaces.
  const isEven = !/[“”„]/.test(text) && (text.split('"').length - 1) % 2 === 0;
  for (let at = 0; at < text.length; at++) {
    const sign = text[at]!;
    const rest = text.slice(Math.max(0, at - 2), at + 1);
    if (/["“”„]/.test(sign)) {
      const index = open.findLastIndex((o) => o.sign === '"');
      // 5'10" is a height, not a quotation.
      if (index < 0 && /\d ?$/.test(text.slice(0, at))) continue;
      const [before, after] = [text[at - 1] ?? " ", text[at + 1] ?? " "];
      const follows = /[\s(\[{—–-]/.test(before);
      const canOpen = follows && !/\s/.test(after) && !isEven;
      const isClosing = sign === "”" || (!canOpen && (index >= 0 || !(follows || isEven)));
      if (!isClosing) open.push({ sign: '"', at });
      else if (index >= 0) quotes.push({ start: open.splice(index, 1)[0]!.at, end: at + 1 });
      else lonely.push({ at, isOpening: false, missing: '"' });
    } else if (sign in CLOSERS) {
      if (!/[:;=8]-?[([]$/.test(rest)) open.push({ sign, at });
    } else if (sign in OPENERS) {
      const index = open.findLastIndex((o) => o.sign === OPENERS[sign]);
      if (index >= 0) {
        open.splice(index, 1);
      } else {
        const isSmiley = /[:;=8]-?[)\]]$/.test(rest);
        const isNumbering = /(^|[\s,;])([\divxlc]{1,4}|\p{L})\)$/iu.test(text.slice(0, at + 1));
        if (!isSmiley && !isNumbering) {
          lonely.push({ at, isOpening: false, missing: OPENERS[sign]! });
        }
      }
    }
  }
  for (const { sign, at } of open) {
    lonely.push({ at, isOpening: true, missing: CLOSERS[sign] ?? sign });
  }
  return { lonely: lonely.sort((a, b) => a.at - b.at), quotes };
}

export class SignChecks {
  readonly #texts: BuiltInTexts;

  constructor(texts: BuiltInTexts) {
    this.#texts = texts;
  }

  check(block: Block, sentences: readonly TextRange[]): Issue[] {
    const { text } = block;
    return [
      ...this.#spaces(text),
      ...this.#fullWidth(text),
      ...this.#dashes(block),
      ...this.#englishMarks(text, sentences),
      ...this.#sentenceStarts(block, sentences),
    ];
  }

  /** Check which quotation marks are outside and which inside. British English varies. */
  quoteLevels(text: string, quotes: readonly TextRange[], variant: Variant | null): Issue[] {
    if (!this.#texts.has(QUOTE_LEVELS_ID)) return [];
    if (variant === "en-GB" || EAST_ASIAN.test(text)) return [];
    const issue = (at: number, message: "outer" | "inner"): Issue => {
      const right = message === "outer" ? '"' : "'";
      return this.#texts.issue(QUOTE_LEVELS_ID, message, { start: at, end: at + 1 }, [right]);
    };
    const outer = singleQuotes(text, quotes);
    const swapped = outer.flatMap(({ start, end }) => {
      const inside = [...text.slice(start, end).matchAll(/"/g)];
      return inside.map(({ index }) => issue(start + index, "inner"));
    });
    return [
      ...outer.flatMap(({ start, end }) => [issue(start, "outer"), issue(end - 1, "outer")]),
      ...swapped,
      ...(outer.length > 0 ? [] : sameInside(text).map((at) => issue(at, "inner"))),
    ];
  }

  #spaces(text: string): Issue[] {
    const issues: Issue[] = [];
    const find = (
      pattern: RegExp,
      message: string,
      suggest: (match: RegExpExecArray) => string[],
      accepts: (match: RegExpExecArray) => boolean = () => true,
    ): void => {
      for (const match of text.matchAll(pattern)) {
        if (!accepts(match)) continue;
        const place = { start: match.index, end: match.index + match[0].length };
        issues.push(this.#texts.issue("EN_SPACES", message, place, suggest(match)));
      }
    };
    const sign = (match: RegExpExecArray): string[] => [match[0].trim()];
    const before = "(?<=[\\p{L}\\p{N}\"”’)\\]])[ \\t\\u00a0]+";
    const end = "(?=[\\s\"”’)]|$)";
    find(new RegExp(`${before},${end}`, "gu"), "comma", sign);
    find(new RegExp(`${before}\\.${end}`, "gu"), "dot", sign);
    find(new RegExp(`${before}:(?=\\s|$)`, "gu"), "colon", sign);
    find(new RegExp(`${before};(?=\\s|$)`, "gu"), "semicolon", sign);
    find(/\([ \u00a0]+(?=\S)/g, "opening", () => ["("]);
    find(/(?<=[^\s(])[ \u00a0]+\)/g, "closing", () => [")"]);
    find(/,(?=\p{L})/gu, "afterComma", () => [", "], ({ index }) => {
      return isLetter(text[index - 1]) && !isInAddress(text, index);
    });
    find(/(?<=\S)[ \u00a0]{2,}(?=\S)/g, "repeated", () => [" "]);
    find(/(?<!\.)\.\.(?![./\\])/g, "dots", () => [".", "..."]);
    find(/,,+/g, "commas", () => [","]);
    find(/(?<=\p{Ll}{2})[.!?](?=\p{Lu}\p{Ll}|I\s)/gu, "sentences", (m) => [`${m[0]} `], (m) => {
      return !isInAddress(text, m.index);
    });
    return issues;
  }

  #fullWidth(text: string): Issue[] {
    const issues: Issue[] = [];
    for (const match of text.matchAll(FULL_WIDTH_PATTERN)) {
      const start = match.index;
      const end = start + match[0].length;
      const [before, after] = [text[start - 1], text[end]];
      // Quoted Chinese or Japanese keeps its own signs.
      if (EAST_ASIAN.test(before ?? "") || EAST_ASIAN.test(after ?? "")) continue;
      const [sign, name] = FULL_WIDTH[match[0]]!;
      const opens = /[（【《「]/.test(match[0]);
      const spaceBefore = opens && isLetter(before) ? " " : "";
      const spaceAfter = !opens && isLetter(after) ? " " : "";
      const suggestion =
        match[0] === "——"
          ? rightDash(text.slice(0, start), match[0], text.slice(end))
          : spaceBefore + sign + spaceAfter;
      const values = { sign: match[0], name, suggestion: sign };
      const issue = this.#texts.issue(
        "EN_FULL_WIDTH", "found", { start, end }, [suggestion], { values },
      );
      issues.push(issue);
    }
    return issues;
  }

  #dashes({ text, kind }: Block): Issue[] {
    if (!this.#texts.has(DASHES_ID)) return [];
    return findDashes(text)
      .filter(({ start, end, mistake }) => {
        // "Chapter 1 - The start" and "Name - description" are common there.
        if (mistake === "single" && kind !== "paragraph") return false;
        const isQuoted = EAST_ASIAN.test(text[start - 1] ?? "") || EAST_ASIAN.test(text[end] ?? "");
        return !isQuoted && !isInAddress(text, start);
      })
      .map(({ start, end, right, mistake }) => {
        const values = { sign: text.slice(start, end).trim() };
        return this.#texts.issue(DASHES_ID, mistake, { start, end }, [right], { values });
      });
  }

  /** Find curly marks and "…" in sentences that are all English. */
  #englishMarks(text: string, sentences: readonly TextRange[]): Issue[] {
    if (!this.#texts.has(ENGLISH_MARKS_ID)) return [];
    const issues: Issue[] = [];
    for (const { 0: sign, index: start } of text.matchAll(/[“”„‘’‚]|…+/g)) {
      const end = start + sign.length;
      const sentence = sentences.find((one) => one.start <= start && start < one.end);
      if (EAST_ASIAN.test(text.slice(sentence?.start, sentence?.end))) continue;
      const right = toEnglishMarks(sign);
      const message = right === '"' ? "quote" : right === "'" ? "single" : "dots";
      issues.push(
        this.#texts.issue(ENGLISH_MARKS_ID, message, { start, end }, [right], {
          values: { sign },
        }),
      );
    }
    return issues;
  }

  /**
   * Find brackets and quotation marks without a partner, and all quotations.
   *
   * `quotes` has the quoted parts of each block.
   */
  pairs(blocks: readonly Block[]): {
    unpaired: { block: number; issue: Issue }[];
    quotes: TextRange[][];
  } {
    const signs = blocks.map(({ text }) => pairSigns(text));
    const quotes = signs.map((one) => one.quotes);
    const lonely = signs.flatMap((one, block) => one.lonely.map((sign) => ({ ...sign, block })));
    const paired = new Set<LonelySign>();
    lonely.forEach((sign, i) => {
      if (sign.missing !== '"') return;
      // Speech that goes on in the next paragraph has no closing quote.
      const toEnd = { start: sign.at, end: blocks[sign.block]!.text.length };
      if (sign.isOpening && /^\s*["“]/.test(blocks[sign.block + 1]?.text ?? "")) {
        paired.add(sign);
        quotes[sign.block]!.push(toEnd);
      }
      // A long quotation may also be closed some paragraphs later.
      const next = lonely[i + 1];
      if (next === undefined || next.isOpening || !/["”]/.test(blocks[next.block]!.text[next.at]!)) {
        return;
      }
      const between = blocks.slice(sign.block + 1, next.block);
      const isSame = sign.isOpening && next.block > sign.block;
      if (isSame && !between.some(({ text }) => /["“”]/.test(text))) {
        paired.add(sign).add(next);
        quotes[sign.block]!.push(toEnd);
        quotes[next.block]!.push({ start: 0, end: next.at + 1 });
        between.forEach(({ text }, i) => {
          quotes[sign.block + 1 + i]!.push({ start: 0, end: text.length });
        });
      }
    });
    const unpaired = lonely
      .filter((sign) => !paired.has(sign))
      .map(({ at, missing, block }) => ({
        block,
        issue: this.#texts.issue("EN_UNPAIRED_BRACKETS", "found", { start: at, end: at + 1 }, [], {
          values: { sign: missing },
        }),
      }));
    return { unpaired, quotes };
  }

  #sentenceStarts(block: Block, sentences: readonly TextRange[]): Issue[] {
    if (block.kind !== "paragraph") return [];
    const { text } = block;
    const issues: Issue[] = [];
    sentences.forEach(({ start, end }, index) => {
      const word = /^\p{Ll}[\p{L}'’]*/u.exec(text.slice(start, end))?.[0];
      // "iPhone" and "x86" are written with a small letter.
      if (word === undefined || /\p{Lu}/u.test(word) || /^[\d_./@)]/.test(text.slice(start + word.length))) {
        return;
      }
      if (index === 0) {
        // The text may go on after a formula or a piece of code.
        if (block.followsSkipped || end - start < 20) return;
      } else {
        const before = text.slice(0, start).trimEnd();
        if (!/(?<!\.)[.!?]["”’)]*$/.test(before) || /(^|[\s(])(\p{L}|\d{1,2})\.$/u.test(before)) return;
      }
      // "Hundreds of millions? thought Chalmers."
      const isSure = index === 0 || /\.$/.test(text.slice(0, start).trimEnd());
      const place = { start, end: start + word.length };
      const fixed = word.charAt(0).toUpperCase() + word.slice(1);
      issues.push(this.#texts.issue("EN_SENTENCE_START", "found", place, [fixed], {
        confidence: isSure ? "error" : "possible",
      }));
    });
    return issues;
  }
}
