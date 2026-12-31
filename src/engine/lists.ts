/**
 * Check C10: the comma before the last "and" in a list (the Oxford comma).
 *
 * LanguageTool's own rules only know lists of single nouns. This check adds
 * longer nouns, adjectives, adverbs and verbs. A comma does not always mean a
 * list ("When it rains, cats and dogs hide"), so the parts must be alike.
 */

import type { BuiltInTexts } from "./texts.ts";
import type { Textunit } from "./textunits.ts";
import type { Issue } from "./types.ts";

export const SERIAL_COMMA_ID = "EN_SERIAL_COMMA";

const MAX_ITEM_LENGTH = 9;
/** "Yesterday, my brother and I left" is not a list of three. */
const TIME_WORDS =
  /^(yesterday|today|tomorrow|tonight|now|(mon|tues|wednes|thurs|fri|satur|sun)day|day|night|morning|afternoon|evening|week|month|year|time|moment|hour|minute|century|\d+)s?$/;
/** Words that belong together, so "and" does not end a list. */
const PAIRS = new Set(["black white", "white black", "bread butter", "up down", "back forth"]);

/** The words from `start` up to `end`, without `end` itself. */
interface Part {
  start: number;
  end: number;
}

class ListFinder {
  readonly #textunits: readonly Textunit[];

  constructor(textunits: readonly Textunit[]) {
    this.#textunits = textunits;
  }

  #role(index: number): string {
    return this.#textunits[index]?.role ?? "";
  }

  #isSign(index: number): boolean {
    return !/^['’]?[\p{L}\p{N}$€£]/u.test(this.#textunits[index]?.text ?? "");
  }

  /** Return whether the "and" at `index` ends a list and has no comma. */
  isMissingComma(index: number): boolean {
    const textunits = this.#textunits;
    const pair = `${textunits[index - 1]!.lower} ${textunits[index + 1]?.lower}`;
    if (this.#isSign(index - 1) || this.#isSign(index + 1) || PAIRS.has(pair)) return false;
    let comma = index - 1;
    while (comma > 1 && !this.#isSign(comma)) comma--;
    if (textunits[comma]!.text !== "," || index - comma > MAX_ITEM_LENGTH) return false;
    let start = comma;
    while (start > 1 && !this.#isSign(start - 1)) start--;
    if (start === comma) return false;
    // "Silent and sparkling, bright and baleful" are two pairs.
    if (this.#role(comma - 2) === "CC") return false;
    const first = { start, end: comma };
    const middle = { start: comma + 1, end: index };
    // "I like tea, coffee or milk and sugar": it is not clear where the list ends.
    for (let i = middle.start; i < middle.end; i++) if (this.#role(i) === "CC") return false;
    return (
      this.#areDescriptions(first, middle, index + 1) ||
      this.#areVerbs(first, middle, index + 1) ||
      this.#areNouns(first, middle, index + 1)
    );
  }

  /** "red, green and blue", "slowly, quietly and carefully" */
  #areDescriptions(first: Part, middle: Part, last: number): boolean {
    const skipAdverb = (at: number): number => {
      return this.#role(at) === "RB" && /^(JJ|RB)/.test(this.#role(at + 1)) ? at + 1 : at;
    };
    const kindOf = (at: number): string | null => {
      const role = this.#role(at);
      if (role.startsWith("JJ")) return "adjective";
      return role === "RB" && this.#textunits[at]!.lower.endsWith("ly") ? "adverb" : null;
    };
    const kind = kindOf(first.end - 1);
    return (
      kind !== null &&
      skipAdverb(middle.start) === middle.end - 1 &&
      kindOf(middle.end - 1) === kind &&
      kindOf(skipAdverb(last)) === kind
    );
  }

  /** "came in, sat down and cried", "to eat, drink and sleep" */
  #areVerbs(first: Part, middle: Part, last: number): boolean {
    if (this.#isIntroduction(first)) return false;
    const skipAdverb = (at: number): number => (this.#role(at) === "RB" ? at + 1 : at);
    const [second, third] = [skipAdverb(middle.start), skipAdverb(last)];
    const isShort = middle.end - second === 1;
    const end = first.end - 1;

    // After a comma, the guesser often takes "sat" for a participle. The past
    // tense of the last verb shows that this is not "surprised and annoyed".
    for (const tag of ["VBD", "VBZ"]) {
      const isLast = tag === "VBD" ? this.#role(third) === tag : this.#canBe(third, tag);
      if (isLast && this.#canBe(second, tag)) return this.#find(first, tag) !== null;
    }
    if (this.#canBe(second, "VBG") && this.#canBe(third, "VBG")) {
      if (isShort) return this.#canBe(end, "VBG");
      // "She was standing there, laughing at him and crying" has only two.
      const place = this.#find(first, "VBG");
      if (place === null || place === end) return false;
      return !/^(is|are|was|were|be|been|am|'s|'re|'m)$/.test(this.#textunits[place - 1]!.lower);
    }
    if (this.#role(second) === "TO") {
      const place = this.#find(first, "TO");
      return this.#role(third) === "TO" && place !== null && this.#role(place + 1) === "VB";
    }
    if (/^VBP?$/.test(this.#role(second)) && /^VBP?$/.test(this.#role(third))) {
      const place = this.#find(first, "VB") ?? this.#find(first, "VBP");
      if (place === null) return false;
      return place === end || place === first.start || /^(MD|TO)$/.test(this.#role(place - 1));
    }
    return (
      isShort && [end, second, third].every((at) => this.#role(at) === "VBN" || this.#canBe(at, "VBN"))
    );
  }

  /** Return whether the dictionary lists the role, even if it is not the likely one. */
  #canBe(at: number, tag: string): boolean {
    return this.#textunits[at]?.rawReadings.some((reading) => reading.tag === tag) ?? false;
  }

  /** Return the last word of the part with the likely role `tag`. */
  #find({ start, end }: Part, tag: string): number | null {
    for (let at = end - 1; at >= start; at--) if (this.#role(at) === tag) return at;
    return null;
  }

  /** "the old man, the young woman and the little dog" */
  #areNouns(first: Part, middle: Part, last: number): boolean {
    const noun = this.#lastNoun(first);
    const lastEnd = this.#nounEnd(last);
    if (noun === null || !this.#isNounPart(middle)) return false;
    const next = this.#textunits[last + 1]?.lower;
    if (this.#textunits[last]!.lower === "so" && (next === "on" || next === "forth")) return true;
    if (lastEnd === null || TIME_WORDS.test(this.#textunits[noun.end - 1]!.lower)) return false;

    const kinds = [middle.start, last].map((at) => this.#startOf(at));
    if (kinds[0] === "pronoun" || (kinds[1] !== "pronoun" && kinds[0] !== kinds[1])) return false;
    if (kinds[1] === "pronoun" && kinds[0] !== "determiner") return false;
    // "Tom, a teacher and a father" and "Tom, director and owner" are one person.
    const isName = /^(NNPS?|PRP)$/.test(this.#role(noun.end - 1));
    const isExplained = /^(an?|the|one)$/.test(this.#textunits[middle.start]!.lower) ||
      this.#role(middle.start) === "NN";
    if ((isName && isExplained) || this.#textunits[lastEnd]?.text === ",") return false;

    const isWhole = noun.start === first.start;
    let after = lastEnd;
    while (this.#role(after) === "RB") after++;
    if (/^(VB[DZP]|MD)$/.test(this.#role(after))) return isWhole;
    if (!this.#isIntroduction(first)) return true;
    // "In the morning, the man and the woman from London left"
    for (let i = lastEnd; i < this.#textunits.length && this.#textunits[i]!.text !== ","; i++) {
      if (/^(VB[DZP]|MD)$/.test(this.#role(i))) return false;
    }
    return true;
  }

  /** Return whether the part only leads to the main sentence: "When it rains," */
  #isIntroduction({ start }: Part): boolean {
    return /^(IN|TO|WRB)$/.test(this.#role(start)) || this.#textunits[start]!.phrases[0] === "B-SBAR";
  }

  #startOf(at: number): "determiner" | "pronoun" | "bare" {
    const role = this.#role(at);
    if (role === "PRP") return "pronoun";
    return /^(DT|PRP\$|CD|PDT)$/.test(role) ? "determiner" : "bare";
  }

  /** Return where the noun phrase that starts at `start` ends, or null. */
  #nounEnd(start: number): number | null {
    if (!this.#textunits[start]?.phrases.some((phrase) => phrase.startsWith("B-NP"))) return null;
    let at = start;
    while (!this.#textunits[at]!.phrases.some((phrase) => phrase.startsWith("E-NP"))) {
      at++;
      if (at >= this.#textunits.length) return null;
    }
    return at + 1;
  }

  /** Return the noun phrase at the end of the part. */
  #lastNoun({ start, end }: Part): Part | null {
    for (let at = end - 1; at >= start; at--) {
      if (this.#nounEnd(at) === end) return { start: at, end };
    }
    return null;
  }

  /** Accept "the king" and "the king of France", but nothing with a verb. */
  #isNounPart({ start, end }: Part): boolean {
    let at = this.#nounEnd(start);
    while (at !== null && at < end && this.#role(at) === "IN") at = this.#nounEnd(at + 1);
    return at === end;
  }
}

export function checkLists(textunits: readonly Textunit[], texts: BuiltInTexts): Issue[] {
  const finder = new ListFinder(textunits);
  const issues: Issue[] = [];
  for (let index = 4; index < textunits.length - 1; index++) {
    const textunit = textunits[index]!;
    if (!/^(and|or)$/.test(textunit.lower) || !finder.isMissingComma(index)) continue;
    const before = textunits[index - 1]!;
    const place = { start: before.start, end: textunit.end };
    const suggestion = `${before.text}, ${textunit.text}`;
    issues.push(texts.issue(SERIAL_COMMA_ID, "found", place, [suggestion]));
  }
  return issues;
}