/** The developer's own words and typos, from `rules/custom/vocabulary.json`. */

import type { Token } from "./tokens.ts";
import type { Issue, TypoSpec } from "./types.ts";

export const VOCABULARY_SOURCE = "Custom rule by the developer";

function typoPattern(wrong: string): RegExp {
  const escaped = wrong.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
}

/** Finds the typos in the vocabulary, in any mix of capital letters. */
export class TypoCheck {
  readonly #typos: { spec: TypoSpec; pattern: RegExp }[];

  constructor(specs: readonly TypoSpec[]) {
    this.#typos = specs.map((spec) => ({ spec, pattern: typoPattern(spec.wrong) }));
  }

  check(tokens: readonly Token[]): Issue[] {
    const issues: Issue[] = [];
    for (const token of tokens) {
      // Web and e-mail addresses must stay as they are.
      if (/[/@]|^www\./.test(token.text)) continue;
      for (const { spec, pattern } of this.#typos) {
        for (const match of token.text.matchAll(pattern)) {
          const found = match[0];
          const isUpper = found.length > 1 && found === found.toUpperCase();
          const isCapital = /^\p{Lu}/u.test(found);
          const right = isCapital ? spec.right[0]!.toUpperCase() + spec.right.slice(1) : spec.right;
          const start = token.start + match.index;
          issues.push({
            ruleId: spec.id,
            ruleName: `${spec.wrong} → ${spec.right}`,
            category: "TYPOS",
            confidence: spec.confidence,
            start,
            end: start + found.length,
            message: spec.explanation,
            suggestions: [isUpper ? spec.right.toUpperCase() : right],
            source: VOCABULARY_SOURCE,
          });
        }
      }
    }
    return issues;
  }
}
