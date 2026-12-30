/** Check C15: one text should not mix spellings, apostrophes or quotation marks. */

import type { Lexicon } from "./lexicon.ts";
import type { Block } from "./markdown.ts";
import { matchCase, type Speller } from "./spelling.ts";
import type { BuiltInTexts } from "./texts.ts";
import type { EngineData, Issue, Variant } from "./types.ts";

const WORD = /\p{L}[\p{L}\p{M}]*(?:-[\p{L}\p{M}]+)*/gu;
/** One variant must be this much more common to count as the main one. */
const CLEAR_MAJORITY = 2;

export interface VariantCount {
  /** The variant of the text, or null if it is mixed or cannot be decided. */
  main: Variant | null;
  "en-US": number;
  "en-GB": number;
}

/** An issue together with the number of its block. */
export interface PlacedIssue {
  block: number;
  issue: Issue;
}

interface Place {
  block: number;
  start: number;
  end: number;
}

function* wordsOf(blocks: readonly Block[]): Generator<Place & { word: string }> {
  for (const [block, { text }] of blocks.entries()) {
    for (const { 0: word, index } of text.matchAll(WORD)) {
      yield { block, start: index, end: index + word.length, word };
    }
  }
}

export class ConsistencyChecks {
  readonly #lexicon: Lexicon;
  readonly #speller: Speller;
  readonly #texts: BuiltInTexts;
  /** Spellings of the same word: the group number of each. */
  readonly #groups = new Map<string, number>();

  constructor(data: EngineData, lexicon: Lexicon, speller: Speller, texts: BuiltInTexts) {
    this.#lexicon = lexicon;
    this.#speller = speller;
    this.#texts = texts;
    data.spellingVariants.split("\n").forEach((line, number) => {
      for (const word of line.split("\t")) if (word !== "") this.#groups.set(word, number);
    });
  }

  /** Decide whether the text is American or British. */
  countVariants(blocks: readonly Block[]): VariantCount {
    const count = { "en-US": 0, "en-GB": 0 };
    for (const { word } of wordsOf(blocks)) {
      const variant = this.#speller.variantOf(word);
      if (variant !== null) count[variant]++;
    }
    let main: Variant | null = null;
    if (count["en-US"] > CLEAR_MAJORITY * count["en-GB"]) main = "en-US";
    if (count["en-GB"] > CLEAR_MAJORITY * count["en-US"]) main = "en-GB";
    return { main, ...count };
  }

  check(blocks: readonly Block[]): PlacedIssue[] {
    return [
      ...this.#mixedSpellings(blocks),
      ...this.#mixedSigns(blocks, "apostrophe"),
      ...this.#mixedSigns(blocks, "quote"),
    ];
  }

  #mixedSpellings(blocks: readonly Block[]): PlacedIssue[] {
    const used = new Map<number, Map<string, (Place & { word: string })[]>>();
    for (const place of wordsOf(blocks)) {
      const lower = place.word.toLowerCase();
      const lemmas = this.#lexicon.lookUp(lower).map((reading) => reading.lemma);
      const base = [lower, ...lemmas].find((form) => form !== null && this.#groups.has(form));
      if (base === undefined || base === null) continue;
      const number = this.#groups.get(base)!;
      const spellings = used.get(number) ?? new Map<string, (Place & { word: string })[]>();
      used.set(number, spellings);
      spellings.set(base, [...(spellings.get(base) ?? []), place]);
    }
    const issues: PlacedIssue[] = [];
    for (const spellings of used.values()) {
      if (spellings.size < 2) continue;
      // The most common spelling is right. In a tie, the first one is.
      const [main, ...others] = [...spellings].sort((a, b) => b[1].length - a[1].length);
      for (const [base, places] of others) {
        for (const { block, start, end, word } of places) {
          const suggestions = this.#inOtherSpelling(word.toLowerCase(), base, main![0]);
          const issue = this.#texts.issue(
            "EN_WORD_COHERENCY",
            "found",
            { start, end },
            matchCase(word, suggestions),
            { values: { word, other: main![1][0]!.word } },
          );
          issues.push({ block, issue });
        }
      }
    }
    return issues;
  }

  /** "organised" in the spelling of "organize" is "organized". */
  #inOtherSpelling(word: string, base: string, otherBase: string): string[] {
    if (word === base) return [otherBase];
    const tags = this.#lexicon
      .lookUp(word)
      .filter(({ lemma }) => lemma === base)
      .map(({ tag }) => tag);
    return this.#lexicon.formsOf(otherBase, (tag) => tags.includes(tag));
  }

  #mixedSigns(blocks: readonly Block[], kind: "apostrophe" | "quote"): PlacedIssue[] {
    const pattern = kind === "apostrophe" ? /(?<=\p{L})['’](?=\p{L})/gu : /["“”]/g;
    const straight: Place[] = [];
    const curly: Place[] = [];
    for (const [block, { text }] of blocks.entries()) {
      for (const { 0: sign, index } of text.matchAll(pattern)) {
        const list = sign === "'" || sign === '"' ? straight : curly;
        list.push({ block, start: index, end: index + 1 });
      }
    }
    if (straight.length === 0 || curly.length === 0) return [];
    const wantsCurly = curly.length >= straight.length;
    const id = kind === "apostrophe" ? "EN_CONSISTENT_APOS" : "EN_CONSISTENT_QUOTES";
    return (wantsCurly ? straight : curly).map(({ block, start, end }) => {
      const before = blocks[block]!.text[start - 1];
      let sign = kind === "apostrophe" ? "'" : '"';
      if (wantsCurly) {
        const opens = before === undefined || /[\s([{—–-]/.test(before);
        sign = kind === "apostrophe" ? "’" : opens ? "“" : "”";
      }
      const message = wantsCurly ? "straight" : "curly";
      return { block, issue: this.#texts.issue(id, message, { start, end }, [sign]) };
    });
  }
}
