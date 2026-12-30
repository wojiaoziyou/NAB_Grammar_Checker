/** Extra steps that a few rules need after their pattern has matched. */

import type { Lexicon } from "./lexicon.ts";
import type { Token } from "./tokens.ts";
import type { FilterSpec, Variant } from "./types.ts";

export interface FilterInput {
  /** The highlighted text. */
  marked: string;
  suggestions: string[];
  /** The last token of each matched position, or null if it was left out. */
  tokens: readonly (Token | null)[];
  variant: Variant;
}

/** Returns the final suggestions, or null if the rule should not report. */
export type Filter = (input: FilterInput) => string[] | null;

function ordinalSuffix(digits: string): string {
  if (/1[123]$/.test(digits)) return "th";
  const last = digits.at(-1)!;
  return { 1: "st", 2: "nd", 3: "rd" }[last] ?? "th";
}

/** Return the adjective an adverb is made from, or null: "quickly" -> "quick". */
function adjectiveOf(adverb: string, lexicon: Lexicon): string | null {
  if (adverb.toLowerCase() === "well") return "good";
  const candidates = [
    adverb.replace(/ily$/, "y"),
    adverb.replace(/ically$/, "ic"),
    adverb.replace(/ly$/, ""),
    adverb.replace(/ly$/, "le"),
    adverb.replace(/ly$/, "l"),
  ];
  const isAdjective = (word: string): boolean =>
    word !== adverb && lexicon.lookUp(word).some((reading) => reading.tag === "JJ");
  return candidates.find(isAdjective) ?? null;
}

export function createFilter(spec: FilterSpec, lexicon: Lexicon): Filter {
  const accepted = (text: string, variant: Variant): boolean =>
    text.split(/[\s-]+/).every((word) => lexicon.isAccepted(word, variant));

  switch (spec.name) {
    case "OrdinalSuffixFilter":
      return ({ suggestions }) => {
        const digits = (suggestions[0] ?? "").replace(/\D/g, "");
        return digits === "" ? null : [digits + ordinalSuffix(digits)];
      };

    case "EnglishSuppressMisspelledSuggestionsFilter":
      return ({ suggestions, variant }) => {
        const correct = suggestions.filter((text) => accepted(text, variant));
        return correct.length > 0 ? correct : null;
      };

    case "EnglishNumberInWordFilter":
      return ({ marked, variant }) => {
        const repaired = [marked.replaceAll("0", "o"), marked.replace(/\d/g, "")];
        const correct = repaired.filter(
          (word) => !/\d/.test(word) && accepted(word, variant),
        );
        return correct.length > 0 ? [...new Set(correct)] : null;
      };

    case "AdverbFilter": {
      const args = /^adverb:\\(\d+) noun:\\(\d+)$/.exec(spec.args);
      if (args === null) throw new Error(`unknown filter arguments: ${spec.args}`);
      return ({ tokens }) => {
        const adverb = tokens[Number(args[1]) - 1];
        const noun = tokens[Number(args[2]) - 1];
        if (!adverb || !noun) return [];
        const adjective = adjectiveOf(adverb.text, lexicon);
        return adjective === null ? [] : [`${adjective} ${noun.text}`];
      };
    }

    case "RegexAntiPatternFilter": {
      const pattern = new RegExp(spec.args.replace(/^antipatterns:/, ""), "iu");
      return ({ marked, suggestions }) => (pattern.test(marked) ? null : suggestions);
    }

    case "FindSuggestionsFilter":
      // Looks for similar words, which needs the spelling step (milestone 4).
      return () => [];

    default:
      throw new Error(`unknown filter: ${spec.name}`);
  }
}
