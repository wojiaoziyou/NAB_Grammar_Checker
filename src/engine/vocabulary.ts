/** The developer's own words and typos, from `rules/custom/vocabulary.json`. */

import type { Textunit } from "./textunits.ts";
import type { Issue, OwnWordSpec, TypoSpec } from "./types.ts";

export const VOCABULARY_SOURCE = "Custom rule by the developer of NAB Grammar Checker";

function typoPattern(wrong: string): RegExp {
  const escaped = wrong.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
}

/** Write `right` with the capital letters of `found`. */
function likeCase(found: string, right: string): string {
  if (found.length > 1 && found === found.toUpperCase()) return right.toUpperCase();
  return /^\p{Lu}/u.test(found) ? right[0]!.toUpperCase() + right.slice(1) : right;
}

/** Finds the informal words in the vocabulary. The writing type may accept them. */
export class InformalWords {
  readonly #words: ReadonlyMap<string, OwnWordSpec>;

  constructor(words: readonly OwnWordSpec[]) {
    const informal = words.filter(({ style }) => style === "informal");
    this.#words = new Map(informal.map((spec) => [spec.word.toLowerCase(), spec]));
  }

  check(textunits: readonly Textunit[]): Issue[] {
    return textunits.flatMap((textunit) => {
      const spec = this.#words.get(textunit.lower);
      if (spec === undefined) return [];
      const { word, standard } = spec;
      const meaning = standard === undefined ? "." : ` for "${standard}".`;
      const issue: Issue = {
        ruleId: `CUSTOM_INFORMAL_${word.toUpperCase()}`,
        ruleName: standard === undefined ? word : `${word} → ${standard}`,
        category: "STYLE",
        confidence: "possible",
        group: "informal",
        start: textunit.start,
        end: textunit.end,
        message: `"${word}" is informal${meaning}`,
        suggestions: standard === undefined ? [] : [likeCase(textunit.text, standard)],
        source: VOCABULARY_SOURCE,
      };
      return [issue];
    });
  }
}

/** Finds the typos in the vocabulary, in any mix of capital letters. */
export class TypoCheck {
  readonly #typos: { spec: TypoSpec; pattern: RegExp }[];

  constructor(specs: readonly TypoSpec[]) {
    this.#typos = specs.map((spec) => ({ spec, pattern: typoPattern(spec.wrong) }));
  }

  check(textunits: readonly Textunit[]): Issue[] {
    const issues: Issue[] = [];
    for (const textunit of textunits) {
      // Web and e-mail addresses must stay as they are.
      if (/[/@]|^www\./.test(textunit.text)) continue;
      for (const { spec, pattern } of this.#typos) {
        for (const match of textunit.text.matchAll(pattern)) {
          const found = match[0];
          const start = textunit.start + match.index;
          issues.push({
            ruleId: spec.id,
            ruleName: `${spec.wrong} → ${spec.right}`,
            category: "TYPOS",
            confidence: spec.confidence,
            start,
            end: start + found.length,
            message: spec.explanation,
            suggestions: [likeCase(found, spec.right)],
            source: VOCABULARY_SOURCE,
          });
        }
      }
    }
    return issues;
  }
}
