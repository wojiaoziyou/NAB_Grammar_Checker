/** Extra steps that a few rules need after their pattern has matched. */

import type { Lexicon } from "./lexicon.ts";
import { wholeWord } from "./regex.ts";
import type { Textunit } from "./textunits.ts";
import { matchCase, type Speller } from "./spelling.ts";
import type { FilterSpec, Variant } from "./types.ts";

export interface FilterInput {
  /** The highlighted text. */
  marked: string;
  suggestions: string[];
  /** The last text unit of each matched position, or null if it was left out. */
  textunits: readonly (Textunit | null)[];
  /** Null accepts both American and British spelling. */
  variant: Variant | null;
}

const MAX_SUGGESTIONS = 5;
/** Look at enough similar words to find some with the right role. */
const MANY_WORDS = 40;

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

export function createFilter(spec: FilterSpec, lexicon: Lexicon, speller: Speller): Filter {
  const accepted = (text: string, variant: Variant | null): boolean => {
    const variants: Variant[] = variant === null ? ["en-US", "en-GB"] : [variant];
    const words = text.split(/[\s-]+/);
    return variants.some((one) => words.every((word) => lexicon.isAccepted(word, one)));
  };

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
      return ({ textunits }) => {
        const adverb = textunits[Number(args[1]) - 1];
        const noun = textunits[Number(args[2]) - 1];
        if (!adverb || !noun) return [];
        const adjective = adjectiveOf(adverb.text, lexicon);
        return adjective === null ? [] : [`${adjective} ${noun.text}`];
      };
    }

    case "RegexAntiPatternFilter": {
      const pattern = new RegExp(spec.args.replace(/^antipatterns:/, ""), "iu");
      return ({ marked, suggestions }) => (pattern.test(marked) ? null : suggestions);
    }

    case "FindSuggestionsFilter": {
      const args = /^wordFrom:(\S+) desiredPostag:(\S+)/.exec(spec.args);
      if (args === null) throw new Error(`unknown filter arguments: ${spec.args}`);
      const tag = wholeWord(args[2]!, true);
      return ({ marked, textunits, variant }) => {
        const textunit = args[1] === "marker" ? null : textunits[Number(args[1]) - 1];
        const word = textunit?.text ?? marked;
        const fitting = speller
          .similar(word, variant, MANY_WORDS)
          .filter((other) => lexicon.lookUp(other).some((r) => tag.test(r.tag!)))
          .slice(0, MAX_SUGGESTIONS);
        // The highlight can start with an article: "a send" -> "a seed".
        const start = marked.slice(0, Math.max(0, marked.lastIndexOf(word)));
        return matchCase(word, fitting).map((other) => start + other);
      };
    }

    default:
      throw new Error(`unknown filter: ${spec.name}`);
  }
}
