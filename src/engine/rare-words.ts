/** Finds rare words that are probably a slip for a very common word: "abut" for "about". */

import type { Lexicon } from "./lexicon.ts";
import type { Textunit } from "./textunits.ts";
import type { GrammarRuleSpec, Issue, RareWordSpec, Variant } from "./types.ts";

const LETTERS = [..."abcdefghijklmnopqrstuvwxyz"];
const MAX_SUGGESTIONS = 3;

/** Return every string that is one missing, extra, wrong or swapped letter away. */
function oneChangeAway(word: string): Set<string> {
  const found = new Set<string>();
  for (let at = 0; at <= word.length; at++) {
    const before = word.slice(0, at);
    const rest = word.slice(at);
    for (const letter of LETTERS) {
      found.add(before + letter + rest);
      if (rest !== "") found.add(before + letter + rest.slice(1));
    }
    if (rest !== "") found.add(before + rest.slice(1));
    if (rest.length > 1) found.add(before + rest[1] + rest[0] + rest.slice(2));
  }
  found.delete(word);
  return found;
}

export class RareWords {
  readonly spec: GrammarRuleSpec;
  readonly #settings: RareWordSpec;
  readonly #lexicon: Lexicon;
  readonly #ignored: ReadonlySet<string>;
  readonly #known = new Map<string, string[]>();

  constructor(
    spec: GrammarRuleSpec,
    settings: RareWordSpec,
    lexicon: Lexicon,
    ownWords: readonly string[],
  ) {
    this.spec = spec;
    this.#settings = settings;
    this.#lexicon = lexicon;
    this.#ignored = new Set([...settings.never_flag, ...ownWords].map((w) => w.toLowerCase()));
  }

  check(textunits: readonly Textunit[], variant: Variant | null): Issue[] {
    const issues: Issue[] = [];
    textunits.forEach((textunit, index) => {
      const { text, lower } = textunit;
      if (text.length < this.#settings.min_length || !/^[A-Za-z]?[a-z]+$/.test(text)) return;
      const isStart = index === 1 || (index === 2 && !/\p{L}/u.test(textunits[1]!.text));
      // In the middle of a sentence, a capital letter means a name.
      if (text !== lower && !isStart) return;
      // The speller reports words that are not accepted, and "abut-" is only a part.
      if (!this.#isAccepted(lower, variant) || !this.#isRare(textunit)) return;
      const common = this.#commonWords(lower);
      if (common.length === 0) return;
      const suggestions =
        text === lower ? common : common.map((w) => w.charAt(0).toUpperCase() + w.slice(1));
      issues.push({
        ruleId: this.spec.id,
        ruleName: this.spec.name,
        category: this.spec.category,
        confidence: this.spec.confidence ?? "possible",
        start: textunit.start,
        end: textunit.end,
        message: this.spec.message.join(""),
        suggestions,
        source: this.spec.source ?? "",
      });
    });
    return issues;
  }

  #isAccepted(word: string, variant: Variant | null): boolean {
    const variants: Variant[] = variant === null ? ["en-US", "en-GB"] : [variant];
    return variants.some((one) => this.#lexicon.isAccepted(word, one));
  }

  /** "wails" is as familiar as "wail", so the base forms count too. */
  #isRare(textunit: Textunit): boolean {
    const forms = [textunit.lower, ...textunit.rawReadings.map(({ lemma }) => lemma ?? textunit.lower)];
    return forms.every((form) => {
      const isRare = this.#lexicon.frequency(form) <= this.#settings.rare_at_most;
      return isRare && !this.#ignored.has(form.toLowerCase());
    });
  }

  #commonWords(word: string): string[] {
    let common = this.#known.get(word);
    if (common === undefined) {
      const level = (one: string): number => this.#lexicon.frequency(one);
      common = [...oneChangeAway(word)]
        .filter((one) => level(one) >= this.#settings.common_at_least && this.#isAccepted(one, null))
        .sort((a, b) => level(b) - level(a) || (a < b ? -1 : 1))
        .slice(0, MAX_SUGGESTIONS);
      this.#known.set(word, common);
    }
    return common;
  }
}