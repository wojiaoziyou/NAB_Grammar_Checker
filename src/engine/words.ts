/** Checks on the words of one sentence: repeats, names and confused words. */

import type { BuiltInTexts } from "./texts.ts";
import type { Textunit } from "./textunits.ts";
import type { EngineData, Issue, Variant } from "./types.ts";

/** Repeating one of these is almost always a slip. */
const FUNCTION_TAGS = /^(DT|IN|TO|PRP\$?|CC|MD|WP|WDT|WRB)$/;
const FUNCTION_VERBS = new Set("is are was were be been have has do does did".split(" "));
/** These are repeated on purpose: "very very", "no no", "ha ha". */
const MEANT_TWICE = new Set(
  (
    "very really so too much many more long far big old no yes ha hah ho hey bye " +
    "blah knock now there well right okay ok oh ah uh um hmm choo tut wow please never"
  ).split(" "),
);

interface ContextPair {
  words: RegExp[];
  matches: string[];
  contexts: RegExp[];
  explanations: (string | undefined)[];
}

interface Replacement {
  variant: string;
  wrong: string;
  right: string[];
}

function firstWord(phrase: string): string {
  return /^[\p{L}\p{N}]+|^./u.exec(phrase)![0].toLowerCase();
}

function addTo<T>(index: Map<string, T[]>, key: string, value: T): void {
  const known = index.get(key);
  if (known === undefined) index.set(key, [value]);
  else known.push(value);
}

export class WordChecks {
  readonly #texts: BuiltInTexts;
  readonly #names = new Map<string, string[]>();
  readonly #replacements = new Map<string, Replacement[]>();
  readonly #pairs: ContextPair[];

  constructor(data: EngineData, texts: BuiltInTexts) {
    this.#texts = texts;
    for (const name of data.properNames.split("\n")) {
      if (name.includes(" ")) addTo(this.#names, firstWord(name), name);
    }
    for (const line of data.replacements.split("\n").slice(1)) {
      const [variant, wrong, right] = line.split("\t");
      if (right === undefined) continue;
      const entry = { variant: variant!, wrong: wrong!, right: right.split("|") };
      addTo(this.#replacements, firstWord(wrong!), entry);
    }
    const whole = (pattern: string): RegExp => new RegExp(`^(?:${pattern})$`, "iu");
    this.#pairs = data.contextWords.map((row) => ({
      words: [whole(row.word1), whole(row.word2)],
      matches: [row.match1, row.match2],
      contexts: [whole(row.context1), whole(row.context2)],
      explanations: [row.explanation1, row.explanation2],
    }));
  }

  check(textunits: readonly Textunit[], text: string, variant: Variant | null): Issue[] {
    return [
      ...this.#repeatedWords(textunits),
      ...this.#phrases(textunits, text, variant),
      ...this.#confusedWords(textunits),
    ];
  }

  #repeatedWords(textunits: readonly Textunit[]): Issue[] {
    const issues: Issue[] = [];
    for (let i = 2; i < textunits.length; i++) {
      const [before, textunit] = [textunits[i - 1]!, textunits[i]!];
      const { lower } = textunit;
      if (lower !== before.lower || !textunit.spaceBefore || !/^\p{L}+$/u.test(lower)) continue;
      const isName = /^\p{Lu}/u.test(before.text) && /^\p{Lu}/u.test(textunit.text) && i > 2;
      const isTripled = textunits[i + 1]?.lower === lower || textunits[i - 2]!.lower === lower;
      if (isName || isTripled || MEANT_TWICE.has(lower)) continue;
      const isFunctionWord =
        FUNCTION_VERBS.has(lower) ||
        textunit.rawReadings.some(({ tag }) => tag !== null && FUNCTION_TAGS.test(tag));
      const canBeRight = /^(had|that|is|was|do|did|it|you|her|in|on)$/.test(lower);
      if (lower === "had" || lower === "that") continue;
      const place = { start: before.start, end: textunit.end };
      issues.push(
        this.#texts.issue("EN_REPEATED_WORD", "found", place, [before.text], {
          confidence: isFunctionWord && !canBeRight ? "error" : "possible",
        }),
      );
    }
    return issues;
  }

  /** Find names with wrong capitals, and words that should be replaced. */
  #phrases(textunits: readonly Textunit[], text: string, variant: Variant | null): Issue[] {
    const issues: Issue[] = [];
    const lowerText = text.toLowerCase();
    const isTitle = /\p{Lu}/u.test(text) && !/(?<![\p{L}'’])\p{Ll}/u.test(text);
    for (const textunit of textunits.slice(1)) {
      const { start } = textunit;
      const first = firstWord(textunit.text);
      const placeOf = (phrase: string): { start: number; end: number } | null => {
        const end = start + phrase.length;
        const isWhole = !/[\p{L}\p{N}]/u.test(text[end] ?? "");
        return isWhole && lowerText.startsWith(phrase.toLowerCase(), start) ? { start, end } : null;
      };
      for (const name of this.#names.get(first) ?? []) {
        const place = placeOf(name);
        const written = place && text.slice(place.start, place.end);
        const isRight = written === name || written === written?.toUpperCase() || isTitle;
        if (place === null || isRight) continue;
        const isInitial = name.split(" ").every((part) => /^\p{Lu}/u.test(part));
        const message = isInitial ? "initials" : "other";
        issues.push(this.#texts.issue("EN_SPECIFIC_CASE", message, place, [name]));
      }
      for (const { variant: only, wrong, right } of this.#replacements.get(first) ?? []) {
        if (only !== "all" && only !== variant) continue;
        const place = placeOf(wrong);
        if (place === null) continue;
        const id = only === "all" ? "EN_SIMPLE_REPLACE" : "EN_VARIANT_WORD";
        const written = text.slice(place.start, place.end);
        const suggestions = /^\p{Lu}/u.test(written)
          ? right.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          : right;
        const values = { word: written };
        const message = only === "all" ? "found" : only;
        issues.push(this.#texts.issue(id, message, place, suggestions, { values }));
      }
    }
    return issues;
  }

  /** "I have proscribed antibiotics": the other words show what is meant. */
  #confusedWords(textunits: readonly Textunit[]): Issue[] {
    const issues: Issue[] = [];
    for (const { words, matches, contexts, explanations } of this.#pairs) {
      for (const [used, meant] of [[0, 1], [1, 0]] as const) {
        const textunit = textunits.find(({ text }) => words[used]!.test(text));
        const has = (context: RegExp): boolean => textunits.some(({ text }) => context.test(text));
        if (textunit === undefined || !has(contexts[meant]!) || has(contexts[used]!)) continue;
        const right = textunit.text.replace(matches[used]!, matches[meant]!);
        const known = explanations[used] !== undefined && explanations[meant] !== undefined;
        const values = {
          word: textunit.text,
          wrongMeaning: explanations[used] ?? "",
          rightMeaning: explanations[meant] ?? "",
        };
        issues.push(
          this.#texts.issue("EN_CONFUSED_WORD", known ? "explained" : "found", textunit, [right], {
            values,
          }),
        );
      }
    }
    return issues;
  }
}
