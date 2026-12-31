/** Check C1: spelling, with suggestions ranked by similarity and frequency. */

import type { Lexicon } from "./lexicon.ts";
import { startsWithCapital } from "./lexicon.ts";
import { PLACEHOLDER } from "./markdown.ts";
import { type OldWord, OldWords } from "./old-words.ts";
import type { BuiltInTexts } from "./texts.ts";
import type { Textunit } from "./textunits.ts";
import type { EngineData, Issue, Variant } from "./types.ts";

export const SPELLING_ID = "EN_SPELLING";
const OLD_WORD_ID = "EN_OLD_WORD";
const OLD_FORM_ID = "EN_OLD_FORM";
const CONTRACTION_ID = "EN_CONTRACTION_SPELLING";
const VARIANT_ID = "EN_OTHER_VARIANT";

const VARIANTS: readonly Variant[] = ["en-US", "en-GB"];
const MAX_SUGGESTIONS = 5;
const MAX_CHANGES = 2;
/**
 * A modern word this frequent is more likely than an old word that looks like it.
 * Words that the dictionary marks as obsolete or archaic get more trust, most of
 * all if they add an ending to a modern word, such as "wonderly".
 */
const LIKELY_LEVELS = { unmarked: 11, marked: 13, extended: 15 };
/** The parts of a word that was split in two must be at least this frequent. */
const COMMON_LEVEL = 12;

/** Parts of hyphenated words that are not words of their own. */
const PREFIXES = new Set(
  (
    "anti auto bi co counter cyber de eco ex extra hyper inter intra macro mega meta " +
    "micro mid mini mono multi neo non para post pre pro pseudo quasi re semi socio " +
    "sub super trans tri ultra un uni vice"
  ).split(" "),
);
/** The first half of a split contraction, such as "wo" in "won't". */
const CONTRACTION_PARTS = new Set(["wo", "ca", "sha", "ai", "'t"]);

/** Letters that are often confused because they sound alike. */
const SOUNDS: readonly [string, string][] = [
  ["ie", "ei"], ["i", "ie"], ["f", "ph"], ["f", "gh"], ["k", "ch"], ["k", "ck"], ["s", "c"], ["k", "c"],
  ["shun", "tion"], ["shun", "sion"], ["cion", "tion"], ["sion", "tion"], ["a", "e"],
  ["able", "ible"], ["ance", "ence"], ["ant", "ent"], ["uff", "ough"], ["z", "s"],
  ["ys", "is"], ["or", "er"], ["ar", "er"], ["ay", "ey"], ["w", "wh"], ["r", "wr"],
];

/** Return whether the place is in an address, a file name, a "#tag" or a "@name". */
function isInAddress(text: string, at: number): boolean {
  const before = /\S*$/.exec(text.slice(0, at))![0];
  const after = /^\S*/.exec(text.slice(at))![0];
  return (
    /[#@]$|:\/\/|\\|^www\./.test(before) ||
    /@|\w\.(com|org|net|io|js|ts|md|py|txt|html|css|json|csv|pdf|docx?|png|jpe?g)\b/i.test(before + after)
  );
}

function sortLetters(word: string): string {
  return [...word].sort().join("");
}

function joinDoubles(word: string): string {
  return word.replace(/(.)\1/g, "$1");
}

function letterMask(word: string): number {
  let mask = 0;
  for (let i = 0; i < word.length; i++) {
    const code = word.charCodeAt(i) | 32;
    if (code >= 97 && code <= 122) mask |= 1 << (code - 97);
  }
  return mask;
}

function countBits(value: number): number {
  let bits = value - ((value >>> 1) & 0x55555555);
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Count changed, missing, extra and swapped letters, or return `limit` + 1. */
function countChanges(a: string, b: string, limit: number): number {
  let start = 0;
  let aEnd = a.length;
  let bEnd = b.length;
  while (start < aEnd && start < bEnd && a[start] === b[start]) start++;
  while (aEnd > start && bEnd > start && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd--;
    bEnd--;
  }
  return countBetween(a, b, start, aEnd, start, bEnd, limit);
}

/** Try every way to make the next letters equal, with at most `limit` changes. */
function countBetween(
  a: string, b: string, i: number, aEnd: number, j: number, bEnd: number, limit: number,
): number {
  while (i < aEnd && j < bEnd && a[i] === b[j]) {
    i++;
    j++;
  }
  const [aLeft, bLeft] = [aEnd - i, bEnd - j];
  if (aLeft === 0 || bLeft === 0) return Math.min(aLeft + bLeft, limit + 1);
  if (limit === 0 || Math.abs(aLeft - bLeft) > limit) return limit + 1;
  let best = limit;
  const attempt = (nextI: number, nextJ: number): void => {
    best = Math.min(best, countBetween(a, b, nextI, aEnd, nextJ, bEnd, best - 1));
  };
  // Each attempt only looks for something better than the best so far.
  if (a[i] === b[j + 1] && a[i + 1] === b[j] && aLeft > 1 && bLeft > 1) attempt(i + 2, j + 2);
  if (best > 0) attempt(i + 1, j + 1);
  if (best > 0) attempt(i + 1, j);
  if (best > 0) attempt(i, j + 1);
  return best + 1;
}

/** Return whether replacing one sound with a similar one gives `right`. */
function soundsAlike(wrong: string, right: string): boolean {
  return SOUNDS.some(([a, b]) =>
    [[a, b], [b, a]].some(([from, to]) => {
      for (let at = wrong.indexOf(from!); at >= 0; at = wrong.indexOf(from!, at + 1)) {
        if (wrong.slice(0, at) + to + wrong.slice(at + from!.length) === right) return true;
      }
      return false;
    }),
  );
}

interface Candidate {
  word: string;
  lower: string;
  mask: number;
}

export class Speller {
  readonly #lexicon: Lexicon;
  readonly #texts: BuiltInTexts;
  readonly #contractions = new Map<string, string[]>();
  /** Spellings of the other variant: "colour" is in the list of "en-US". */
  readonly #otherVariant: Record<Variant, Map<string, string>> = {
    "en-US": new Map(),
    "en-GB": new Map(),
  };
  /** Accepted phrases such as "vice versa", listed under their first word. */
  readonly #phrases = new Map<string, string[]>();
  readonly #typos: ReadonlySet<string>;
  readonly #oldWords: OldWords;
  readonly #candidates = new Map<Variant, Map<number, Candidate[]>>();
  readonly #similar = new Map<string, string[]>();

  constructor(data: EngineData, lexicon: Lexicon, texts: BuiltInTexts) {
    this.#lexicon = lexicon;
    this.#texts = texts;
    this.#oldWords = new OldWords(data.oldWords, lexicon);
    this.#typos = new Set(data.vocabulary.typos.map(({ wrong }) => wrong.toLowerCase()));
    for (const line of data.contractions.split("\n").slice(1)) {
      const [wrong, right] = line.split("\t");
      if (right !== undefined) this.#contractions.set(wrong!, right.split("|"));
    }
    for (const line of data.usGb.split("\n").slice(1)) {
      const [american, british] = line.split("\t");
      if (british === undefined) continue;
      this.#otherVariant["en-US"].set(british, american!);
      this.#otherVariant["en-GB"].set(american!, british);
    }
    for (const list of Object.values(data.spellingPhrases)) {
      for (const phrase of list.split("\n")) {
        const first = phrase.split(" ")[0]!.toLowerCase();
        if (first === "") continue;
        const known = this.#phrases.get(first);
        if (known === undefined) this.#phrases.set(first, [phrase.toLowerCase()]);
        else known.push(phrase.toLowerCase());
      }
    }
  }

  /** Build the word lists now instead of during the first check. */
  prepare(): void {
    for (const variant of VARIANTS) this.#candidatesFor(variant);
  }

  /** Return the misspelled words. Without a variant, both are accepted. */
  check(textunits: readonly Textunit[], text: string, variant: Variant | null): Issue[] {
    const issues: Issue[] = [];
    const lowerText = text.toLowerCase();
    let phraseEnd = 0;
    textunits.forEach((textunit, index) => {
      for (const phrase of this.#phrases.get(textunit.lower) ?? []) {
        const end = textunit.start + phrase.length;
        const isWhole = !/[\p{L}\p{N}]/u.test(text[end] ?? "");
        if (isWhole && lowerText.startsWith(phrase, textunit.start)) {
          phraseEnd = Math.max(phraseEnd, end);
        }
      }
      if (index === 0 || textunit.start < phraseEnd) return;
      const issue = this.#checkWord(textunit, index, textunits, variant);
      if (issue !== null && !isInAddress(text, textunit.start)) issues.push(issue);
    });
    return issues;
  }

  #checkWord(
    textunit: Textunit,
    index: number,
    textunits: readonly Textunit[],
    variant: Variant | null,
  ): Issue | null {
    const word = textunit.text;
    const isIgnored =
      textunit.ignoreSpelling ||
      word.includes(PLACEHOLDER) ||
      !/^['\p{L}\p{M}-]{2,}$/u.test(word) ||
      !/\p{Script=Latin}/u.test(word) ||
      this.#typos.has(textunit.lower);
    if (isIgnored) return null;

    const isKnown = this.#isAccepted(word, variant);
    const contraction = this.#contractions.get(word);
    if (contraction !== undefined) {
      return this.#texts.issue(CONTRACTION_ID, "found", textunit, contraction, {
        confidence: isKnown ? "possible" : "error",
      });
    }
    if (isKnown || this.#isPart(textunit, textunits[index + 1])) return null;

    if (variant !== null && this.#isAccepted(word, null)) {
      // Many rare words are only in one of the two lists. That says nothing
      // about American or British English.
      const pair = this.#inVariant(textunit.lower, variant);
      if (pair === textunit.lower) return null;
      const name = variant === "en-US" ? "British English" : "American English";
      return this.#texts.issue(VARIANT_ID, "found", textunit, matchCase(word, [pair]), {
        values: { word, name },
      });
    }

    const readings = textunit.rawReadings.filter(({ tag }) => tag !== null && tag !== "SENT_END");
    const isCapital = startsWithCapital(word);
    if (isCapital && readings.some(({ tag }) => tag!.startsWith("NNP"))) return null;
    const similar = matchCase(word, this.similar(word, variant));
    // "ChatGPT" is a name, but "JavaSript" may still be a typo of "JavaScript".
    const isBrand = /\p{Ll}\p{Lu}/u.test(word);
    const suggestions = similar.filter((one) => !isBrand || /\p{Ll}\p{Lu}/u.test(one));
    const isStart = index === 1 || (index === 2 && !/\p{L}/u.test(textunits[1]!.text));
    // The dictionary has many rare words that the spelling lists lack.
    const isSure =
      readings.length === 0 &&
      (!isCapital || isStart) &&
      this.#isLikelyTypo(word, suggestions[0]?.toLowerCase());
    // In the middle of a sentence, a capital letter means a name.
    if (!isCapital || isStart) {
      const old = this.#checkOldWord(textunit, textunits, suggestions, isSure);
      if (old !== null) return old;
    }
    const issue = this.#texts.issue(SPELLING_ID, "found", textunit, suggestions, {
      confidence: isSure ? "error" : "possible",
    });
    if (!isSure) issue.unknownWord = word;
    return issue;
  }

  /** Return an issue if the word was in use in 1913. The writing type may accept it. */
  #checkOldWord(
    textunit: Textunit,
    textunits: readonly Textunit[],
    suggestions: readonly string[],
    isSure: boolean,
  ): Issue | null {
    let issue: Issue;
    const old = this.#oldWords.find(textunit.text);
    if (old !== null) {
      // "wich" is an old word for a village, but nearly always means "which".
      const first = suggestions.find((one) => !one.includes(" "))?.toLowerCase();
      // Any short word is close to some other short word.
      const isSimilar =
        textunit.text.length < 4 || this.#isLikelyTypo(textunit.text, first) || isSpellingOf(old, first);
      const isMarked = /^(obsolete|archaic|poetic|dialect)$/.test(old.label);
      const isExtended = first !== undefined && textunit.lower.startsWith(first);
      const trust = !isMarked ? "unmarked" : isExtended ? "extended" : "marked";
      const isTypo = isSure && this.#lexicon.frequency(first ?? "") >= LIKELY_LEVELS[trust];
      const message = isTypo ? "typo" : old.label === "" ? "plain" : "labelled";
      const values = { label: old.label, definition: old.definition };
      issue = this.#texts.issue(OLD_WORD_ID, message, textunit, suggestions, {
        confidence: isTypo ? "error" : "possible",
        values,
      });
      if (isTypo) return { ...issue, isDoubtful: true };
      issue.isDoubtful = isSimilar;
    } else {
      const form = this.#oldWords.readForm(textunit.text);
      if (form === null) return null;
      const hasThou = textunits.some(({ lower }) => /^(thou|thee|thy|thine|ye)$/.test(lower));
      if (form.person === "second" && !hasThou) return null;
      const modern = matchCase(textunit.text, form.modern);
      issue = this.#texts.issue(OLD_FORM_ID, form.person, textunit, modern, {
        values: { verb: form.verb },
      });
    }
    issue.unknownWord = textunit.text;
    return issue;
  }

  /**
   * Return whether `word` is probably a mistake for `right`.
   *
   * Otherwise it may be a name, a foreign word or a word made up by the writer.
   */
  #isLikelyTypo(word: string, right: string | undefined): boolean {
    if (right === undefined || !/^[A-Za-z][a-z'-]+$/.test(word)) return false;
    const lower = word.toLowerCase();
    if (right.includes(" ")) return this.#isCommonPair(right.split(" "));
    const level = this.#lexicon.frequency(right);
    if (lower === right) return word.length >= 5;
    if (sortLetters(lower) === sortLetters(right)) return word.length >= 4 || level >= 14;
    // Any short word is close to some other short word, and names even more so.
    if (word.length < (startsWithCapital(word) ? 7 : 4)) return false;
    if (countChanges(lower, right, 1) === 1 || soundsAlike(lower, right)) return level >= 7;
    return word.length >= 7 && level >= 10;
  }

  /** Accept "in fact" and "a lot", but not "star fighter". */
  #isCommonPair(parts: readonly string[]): boolean {
    const levels = parts.map((part) => this.#lexicon.frequency(part));
    return Math.max(...levels) >= 17 && Math.min(...levels) >= 13;
  }

  /** Return the spelling in `variant`, or the word itself if there is no other. */
  #inVariant(lower: string, variant: Variant): string {
    const pairs = this.#otherVariant[variant];
    return pairs.get(lower) ?? lower.split("-").map((part) => pairs.get(part) ?? part).join("-");
  }

  #isAccepted(word: string, variant: Variant | null): boolean {
    const variants = variant === null ? VARIANTS : [variant];
    if (variants.some((one) => this.#lexicon.isAccepted(word, one))) return true;
    // Abbreviations such as "LLM" and "LLMs" are not in any list.
    if (/^\p{Lu}{2,5}s?$/u.test(word)) return true;
    // "goin'"
    if (/in'$/i.test(word) && this.#isAccepted(`${word.slice(0, -1)}g`, variant)) return true;
    const parts = word.split("-");
    return (
      parts.length > 1 &&
      parts.every(
        (part) =>
          part.length < 2 ||
          PREFIXES.has(part.toLowerCase()) ||
          this.#isAccepted(part, variant),
      )
    );
  }

  /** Return whether the text unit only makes sense together with its neighbour. */
  #isPart(textunit: Textunit, next: Textunit | undefined): boolean {
    if (/^'/.test(textunit.text)) return true;
    const joins = next !== undefined && !next.spaceBefore && /^(n't|')/.test(next.text);
    return joins && (CONTRACTION_PARTS.has(textunit.lower) || next.text === "'" && textunit.text.length < 3);
  }

  #candidatesFor(variant: Variant): Map<number, Candidate[]> {
    let byLength = this.#candidates.get(variant);
    if (byLength === undefined) {
      byLength = new Map();
      for (const word of this.#lexicon.acceptedWords(variant)) {
        if (word.length < 2) continue;
        const entry = { word, lower: word.toLowerCase(), mask: letterMask(word) };
        const known = byLength.get(word.length);
        if (known === undefined) byLength.set(word.length, [entry]);
        else known.push(entry);
      }
      this.#candidates.set(variant, byLength);
    }
    return byLength;
  }

  /** Return the most likely corrections of `word`, best first. */
  similar(word: string, variant: Variant | null, limit = MAX_SUGGESTIONS): string[] {
    const used = variant ?? "en-US";
    const key = `${used} ${limit} ${word}`;
    let found = this.#similar.get(key);
    if (found === undefined) {
      found = this.#findSimilar(word, used, limit);
      this.#similar.set(key, found);
    }
    return found;
  }

  #findSimilar(word: string, variant: Variant, limit: number): string[] {
    const lower = word.toLowerCase();
    const isCapital = startsWithCapital(word);
    const mask = letterMask(lower);
    const allowed = lower.length < 4 ? 1 : MAX_CHANGES;
    const scores = new Map<string, number>();
    const byLength = this.#candidatesFor(variant);
    for (let length = lower.length - allowed; length <= lower.length + allowed; length++) {
      for (const candidate of byLength.get(length) ?? []) {
        // A changed letter affects at most two letters, a missing one only one.
        const different = countBits(mask ^ candidate.mask);
        if (different > 2 * allowed - Math.abs(length - lower.length)) continue;
        const other = candidate.lower;
        const changes = countChanges(lower, other, allowed);
        if (changes > allowed) continue;
        let score = changes * 10 - this.#lexicon.frequency(candidate.word) * 0.7;
        if (soundsAlike(lower, other)) score -= 6;
        const isSlip =
          sortLetters(lower) === sortLetters(other) || joinDoubles(lower) === joinDoubles(other);
        if (isSlip) score -= 6;
        if (lower[0] !== other[0]) score += 6;
        if (lower.at(-1) !== other.at(-1)) score += 2;
        if (/\p{Lu}/u.test(candidate.word) && !isCapital) score += 8;
        scores.set(candidate.word, score);
      }
    }
    // "alot" is "a lot"
    for (let at = 1; at < lower.length; at++) {
      const parts = [lower.slice(0, at), lower.slice(at)];
      const levels = parts.map((part) => this.#lexicon.frequency(part));
      const areWords = parts.every((part) =>
        part.length === 1 ? /^[ai]$/.test(part) : this.#lexicon.isAccepted(part, variant),
      );
      if (areWords && Math.min(...levels) >= COMMON_LEVEL) {
        const cost = this.#isCommonPair(parts) ? 5 : 14;
        scores.set(parts.join(" "), cost - Math.min(...levels) * 0.7);
      }
    }
    this.#regularForms(lower).forEach((form, i) => scores.set(form, -20 + i));
    const best = [...scores].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    // Leave out words that are much less likely than the best one, and words
    // that only differ from a better one in their capital letters.
    const seen = new Set<string>();
    return best
      .filter(([candidate, score]) => {
        const isNew = !seen.has(candidate.toLowerCase());
        seen.add(candidate.toLowerCase());
        return isNew && score <= best[0]![1] + 14;
      })
      .slice(0, limit)
      .map(([candidate]) => candidate);
  }

  /** Return the right forms of a word with a regular ending: "buyed", "childs". */
  #regularForms(lower: string): string[] {
    const [, stem, ending] = /^(.{2,}?)(e?d|e?s)$/.exec(lower) ?? [];
    if (stem === undefined) return [];
    const tag = ending!.endsWith("d") ? "VBD" : "NNS";
    const stems = [stem, `${stem}e`, stem.replace(/(.)\1$/, "$1")];
    const forms = stems.flatMap((base) => this.#lexicon.formsOf(base, (one) => one === tag));
    return [...new Set(forms)].filter((form) => {
      return form !== lower && !form.endsWith(ending!) && this.#lexicon.frequency(form) >= 7;
    });
  }

  /** Return which variant each clearly American or British word belongs to. */
  variantOf(word: string): Variant | null {
    const isAmerican = this.#lexicon.isAccepted(word, "en-US");
    const isBritish = this.#lexicon.isAccepted(word, "en-GB");
    if (isAmerican === isBritish) return null;
    const listed = this.#otherVariant[isAmerican ? "en-GB" : "en-US"].has(word.toLowerCase());
    return listed ? (isAmerican ? "en-US" : "en-GB") : null;
  }
}

/** Return whether the dictionary only says "See Misspell". */
function isSpellingOf({ definition }: OldWord, word: string | undefined): boolean {
  return /^See ([\w-]+)/.exec(definition)?.[1]?.toLowerCase() === word;
}

/** Give the suggestions the capital letters of the word they replace. */
export function matchCase(word: string, suggestions: readonly string[]): string[] {
  const isUpper = word.length > 1 && word === word.toUpperCase();
  const adapted = suggestions.map((suggestion) => {
    if (isUpper) return suggestion.toUpperCase();
    if (!startsWithCapital(word)) return suggestion;
    return suggestion.charAt(0).toUpperCase() + suggestion.slice(1);
  });
  return [...new Set(adapted)];
}
