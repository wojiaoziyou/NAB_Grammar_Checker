/** The pattern matcher shared by role rules and grammar rules. */

import type { Lexicon, Reading } from "./lexicon.ts";
import { possibleWords, wholeWord } from "./regex.ts";
import { copiedForms } from "./suggestions.ts";
import { SENTENCE_END, type Signature, type Textunit } from "./textunits.ts";
import type { MatchSpec, PatternSpec, PositionSpec, WordSpec } from "./types.ts";

const NOT_TESTED = 0;
const NO = 1;
const YES = 2;
/** Signatures kept in memory before starting again, about 60 MB. */
const MAX_SIGNATURES = 15000;
/** Up to this size, comparing word by word is faster than comparing sets. */
const SMALL_SET = 12;

type TextTest = (word: string) => boolean;

/** One condition on a single word, compiled once and shared between rules. */
interface Condition {
  readonly id: number;
  readonly options: Condition[] | null;
  readonly needsAll: boolean;
  readonly text: TextTest | null;
  readonly inflected: boolean;
  readonly negate: boolean;
  readonly tag: TextTest | null;
  readonly negateTag: boolean;
  readonly phrase: TextTest | null;
  /** Tests the most likely role, while "tag" accepts any possible role. */
  readonly role: RegExp | null;
  readonly spaceBefore: boolean | null;
  readonly exceptions: Condition[];
  readonly nextExceptions: Condition[];
  readonly previousExceptions: Condition[];
  /** The only words that can match, in lower case, or null if unlimited. */
  readonly words: readonly string[] | null;
}

interface Position {
  readonly condition: Condition;
  readonly optional: boolean;
  readonly min: number;
  readonly max: number;
  readonly skip: number;
  readonly sameAs: MatchSpec | null;
  readonly caseSensitive: boolean;
}

export interface Pattern {
  readonly positions: Position[];
  readonly optionalCount: number;
  readonly marker: readonly [number, number];
  readonly hasMarker: boolean;
  readonly usesRawRoles: boolean;
  /** Each set needs at least one word in the sentence. The rarest is first. */
  readonly required: { words: ReadonlySet<string>; inflected: boolean }[];
  /** The rarest role that some word must have, or null if there is none. */
  readonly rarestTag: TextTest | null;
}

/** Which text units matched each position: [first, last], or null if left out. */
export type Spans = readonly (readonly [number, number] | null)[];

export interface PatternMatch {
  readonly spans: Spans;
  readonly first: number;
  readonly last: number;
  /** The highlighted text units. */
  readonly markedFirst: number;
  readonly markedLast: number;
}

/** The words of a sentence, used to skip rules that cannot match. */
export interface SentenceWords {
  readonly words: Set<string>;
  readonly lemmas: Set<string>;
  /** The roles of the words, with "UNKNOWN" for words without one. */
  readonly tags: Set<string>;
}

export function wordsOf(textunits: readonly Textunit[]): SentenceWords {
  const sentence: SentenceWords = { words: new Set(), lemmas: new Set(), tags: new Set() };
  addWords(sentence, textunits);
  return sentence;
}

/** Add the words of `textunits`, for example after their roles have changed. */
export function addWords(sentence: SentenceWords, textunits: readonly Textunit[]): void {
  for (const textunit of textunits) {
    sentence.words.add(textunit.lower);
    sentence.lemmas.add(textunit.lower);
    for (const reading of textunit.readings) {
      if (reading.lemma !== null) sentence.lemmas.add(reading.lemma.toLowerCase());
      sentence.tags.add(reading.tag ?? UNKNOWN_TAG);
    }
    // The last word also has the tag for the end of the sentence.
    if (isUntagged(textunit)) sentence.tags.add(UNKNOWN_TAG);
  }
}

const UNKNOWN_TAG = "UNKNOWN";

function isUntagged(textunit: Textunit): boolean {
  return !textunit.readings.some((r) => r.tag !== null && r.tag !== SENTENCE_END);
}

function addTo(index: Map<string, number[]>, word: string, number: number): void {
  const known = index.get(word);
  if (known === undefined) index.set(word, [number]);
  else known.push(number);
}

/**
 * Finds the rules that could match, based on the rarest word each one needs.
 *
 * Rules that name no word are found by the rarest role they need. Base forms and
 * roles can only be used once the role rules can no longer change them.
 */
export class PatternIndex {
  readonly #byWord = new Map<string, number[]>();
  readonly #byLemma = new Map<string, number[]>();
  readonly #byTag = new Map<string, number[]>();
  readonly #needsTag: { number: number; accepts: TextTest }[] = [];
  readonly #always: number[] = [];
  readonly #rolesAreFinal: boolean;

  constructor(rolesAreFinal: boolean) {
    this.#rolesAreFinal = rolesAreFinal;
  }

  /** List the rule with this number. Rules without a pattern are always tried. */
  add(pattern: Pattern | null, number: number): void {
    const rarest = pattern?.required.find((r) => this.#rolesAreFinal || !r.inflected);
    if (rarest === undefined) {
      const accepts = pattern?.usesRawRoles ? null : (pattern?.rarestTag ?? null);
      if (this.#rolesAreFinal && accepts !== null) {
        this.#needsTag.push({ number, accepts });
      } else {
        this.#always.push(number);
      }
      return;
    }
    const index = rarest.inflected ? this.#byLemma : this.#byWord;
    for (const word of rarest.words) addTo(index, word, number);
  }

  /** Return the numbers of the rules to try, in their original order. */
  candidates(sentence: SentenceWords): number[] {
    const numbers = new Set(this.#always);
    for (const word of sentence.words) {
      for (const number of this.#byWord.get(word) ?? []) numbers.add(number);
    }
    for (const lemma of sentence.lemmas) {
      for (const number of this.#byLemma.get(lemma) ?? []) numbers.add(number);
    }
    if (this.#needsTag.length > 0) {
      for (const tag of sentence.tags) {
        for (const number of this.#rulesForTag(tag)) numbers.add(number);
      }
    }
    return [...numbers].sort((a, b) => a - b);
  }

  #rulesForTag(tag: string): readonly number[] {
    let numbers = this.#byTag.get(tag);
    if (numbers === undefined) {
      numbers = this.#needsTag.filter((r) => r.accepts(tag)).map((r) => r.number);
      this.#byTag.set(tag, numbers);
    }
    return numbers;
  }
}

export class PatternMatcher {
  readonly #lexicon: Lexicon;
  readonly #conditions = new Map<string, Condition>();
  readonly #signatures = new Map<string, Signature>();
  #usesLikelyRoles = false;

  constructor(lexicon: Lexicon) {
    this.#lexicon = lexicon;
  }

  compile(spec: PatternSpec): Pattern {
    const inherited = spec.case_sensitive ?? false;
    const positions = spec.textunits.map((item) => this.#position(item, inherited));
    const required = positions
      .filter((position) => !position.optional && position.condition.words !== null)
      .map(({ condition }) => ({
        words: new Set(condition.words!),
        inflected: condition.inflected,
        // A rough estimate of how many sentences contain one of the words.
        cost: condition.words!.reduce(
          (sum, word) => sum + 2 ** this.#lexicon.frequency(word),
          0,
        ),
      }))
      .sort((a, b) => a.cost - b.cost);
    return {
      positions,
      optionalCount: positions.filter((position) => position.optional).length,
      marker: spec.marker ?? [0, positions.length],
      hasMarker: spec.marker !== undefined,
      usesRawRoles: spec.raw_pos ?? false,
      required,
      rarestTag: this.#rarestTag(positions),
    };
  }

  #rarestTag(positions: readonly Position[]): TextTest | null {
    let rarest: TextTest | null = null;
    let lowest = Infinity;
    for (const { optional, condition } of positions) {
      if (optional) continue;
      const options = condition.needsAll ? condition.options! : [condition];
      for (const { tag, negateTag } of options) {
        if (tag === null || negateTag) continue;
        const count = this.#lexicon.countTags(tag);
        if (count < lowest) [rarest, lowest] = [tag, count];
      }
    }
    return rarest;
  }

  #position(spec: PositionSpec, inherited: boolean): Position {
    if ("and" in spec || "or" in spec) {
      const needsAll = "and" in spec;
      const options = needsAll ? spec.and : (spec as { or: WordSpec[] }).or;
      const main = options[0]!;
      return {
        condition: this.#group(options, needsAll, inherited),
        optional: main.min === 0,
        min: 1,
        max: main.max ?? 1,
        skip: main.skip ?? 0,
        sameAs: null,
        caseSensitive: inherited,
      };
    }
    const min = Math.max(spec.min ?? 1, 1);
    return {
      condition: this.#condition(spec, inherited),
      optional: spec.min === 0,
      min,
      max: spec.max === -1 ? Infinity : Math.max(spec.max ?? 1, min),
      skip: spec.skip ?? 0,
      sameAs: spec.same_as ?? null,
      caseSensitive: spec.case_sensitive ?? inherited,
    };
  }

  #group(specs: WordSpec[], needsAll: boolean, inherited: boolean): Condition {
    const key = JSON.stringify([needsAll, inherited, specs]);
    const known = this.#conditions.get(key);
    if (known !== undefined) return known;
    const options = specs.map((spec) => this.#condition(spec, inherited));
    let words: readonly string[] | null = null;
    if (!options.some((option) => option.inflected)) {
      if (needsAll) {
        words = options.find((option) => option.words !== null)?.words ?? null;
      } else if (options.every((option) => option.words !== null)) {
        words = options.flatMap((option) => option.words!);
      }
    }
    const condition: Condition = {
      id: this.#conditions.size,
      options,
      needsAll,
      text: null,
      inflected: false,
      negate: false,
      tag: null,
      negateTag: false,
      phrase: null,
      role: null,
      spaceBefore: null,
      exceptions: [],
      nextExceptions: options.flatMap((option) => option.nextExceptions),
      previousExceptions: options.flatMap((option) => option.previousExceptions),
      words,
    };
    this.#conditions.set(key, condition);
    return condition;
  }

  #condition(spec: WordSpec, inherited: boolean): Condition {
    const { min: _min, max: _max, skip: _skip, scope: _scope, ...tested } = spec;
    const caseSensitive = spec.case_sensitive ?? inherited;
    const key = JSON.stringify([caseSensitive, tested]);
    const known = this.#conditions.get(key);
    if (known !== undefined) return known;
    const scoped = (scope: string): Condition[] =>
      (spec.exceptions ?? [])
        .filter((exception) => (exception.scope ?? "current") === scope)
        .map((exception) => this.#condition(exception, caseSensitive));
    const exceptions = scoped("current");
    const nextExceptions = scoped("next");
    const previousExceptions = scoped("previous");
    const words = spec.text === undefined || spec.negate ? null : literalWords(spec);
    this.#usesLikelyRoles ||= spec.role !== undefined;
    const condition: Condition = {
      id: this.#conditions.size,
      options: null,
      needsAll: false,
      text: textTest(spec, caseSensitive, words),
      inflected: spec.inflected ?? false,
      negate: spec.negate ?? false,
      tag: tagTest(spec),
      negateTag: spec.negate_tag ?? false,
      phrase: phraseTest(spec),
      role: spec.role === undefined ? null : new RegExp(`^(?:${spec.role})$`),
      spaceBefore: spaceTest(spec),
      exceptions,
      nextExceptions,
      previousExceptions,
      words: words === null ? null : [...new Set(words.map((w) => w.toLowerCase()))],
    };
    this.#conditions.set(key, condition);
    return condition;
  }

  /** Give each text unit the signature it shares with equal text units. */
  sign(textunits: readonly Textunit[]): void {
    if (this.#signatures.size > MAX_SIGNATURES) this.#signatures.clear();
    for (const textunit of textunits) textunit.signature ??= this.#signatureOf(textunit);
  }

  #signatureOf(textunit: Textunit): Signature {
    let key = `${textunit.spaceBefore ? 1 : 0}${textunit.text}\t${textunit.phrases.join()}`;
    if (this.#usesLikelyRoles) key += `\t${textunit.role}`;
    for (const reading of textunit.readings) key += `\t${reading.lemma}/${reading.tag}`;
    let signature = this.#signatures.get(key);
    if (signature === undefined) {
      signature = { results: new Uint8Array((this.#conditions.size >> 2) + 1) };
      this.#signatures.set(key, signature);
    }
    return signature;
  }

  #holds(condition: Condition, textunit: Textunit): boolean {
    const { results } = textunit.signature!;
    const byte = condition.id >> 2;
    const shift = (condition.id & 3) << 1;
    const known = (results[byte]! >> shift) & 3;
    if (known !== NOT_TESTED) return known === YES;
    const result = this.#test(condition, textunit);
    results[byte]! |= (result ? YES : NO) << shift;
    return result;
  }

  #test(condition: Condition, textunit: Textunit): boolean {
    if (condition.options !== null) {
      const holds = (option: Condition): boolean => this.#holds(option, textunit);
      return condition.needsAll
        ? condition.options.every(holds)
        : condition.options.some(holds);
    }
    if (
      condition.spaceBefore !== null &&
      condition.spaceBefore !== textunit.spaceBefore
    ) {
      return false;
    }
    if (
      condition.phrase !== null &&
      textunit.phrases.some(condition.phrase) === condition.negate
    ) {
      return false;
    }
    if (condition.role !== null && !condition.role.test(textunit.role)) return false;
    // Without a text, "negate" belongs to the phrase condition.
    if (condition.text === null && condition.negate && condition.phrase === null) {
      return false;
    }
    const unknown = isUntagged(textunit);
    const fits = (reading: Reading): boolean => {
      if (condition.text !== null) {
        const word = condition.inflected ? (reading.lemma ?? textunit.text) : textunit.text;
        if (condition.text(word) === condition.negate) return false;
      }
      if (condition.tag === null) return true;
      const tagFits =
        (unknown && condition.tag(UNKNOWN_TAG)) ||
        (reading.tag !== null && condition.tag(reading.tag));
      return tagFits !== condition.negateTag;
    };
    return (
      textunit.readings.some(fits) &&
      !condition.exceptions.some((exception) => this.#holds(exception, textunit))
    );
  }

  /** Return whether the sentence has all the words the pattern needs. */
  canMatch(pattern: Pattern, sentence: SentenceWords): boolean {
    for (const { words, inflected } of pattern.required) {
      const present = inflected ? sentence.lemmas : sentence.words;
      if (!haveCommonWord(words, present)) return false;
    }
    return true;
  }

  /**
   * Return every place where `pattern` matches.
   *
   * Words are taken from left to right without going back, which is how the
   * original rules were written and tested. `blocked` text units never match.
   */
  find(
    pattern: Pattern,
    textunits: readonly Textunit[],
    blocked: ReadonlySet<number> | null = null,
  ): PatternMatch[] {
    const matches: PatternMatch[] = [];
    const lastStart = textunits.length - pattern.positions.length + pattern.optionalCount;
    const first = pattern.positions[0]!;
    for (let start = 0; start <= lastStart; start++) {
      // Most patterns fail on their first word, so test that before the rest.
      if (!first.optional && !this.#holds(first.condition, textunits[start]!)) continue;
      const spans = this.#matchFrom(pattern, textunits, start, blocked);
      if (spans === null) continue;
      const found = spans.filter((span) => span !== null);
      if (found.length === 0) continue;
      const marked = spans
        .slice(pattern.marker[0], pattern.marker[1])
        .filter((span) => span !== null);
      const highlighted = marked.length > 0 ? marked : found;
      matches.push({
        spans,
        first: found[0]![0],
        last: found[found.length - 1]![1],
        markedFirst: highlighted[0]![0],
        markedLast: highlighted[highlighted.length - 1]![1],
      });
    }
    return matches;
  }

  #matchFrom(
    pattern: Pattern,
    textunits: readonly Textunit[],
    start: number,
    blocked: ReadonlySet<number> | null,
  ): Spans | null {
    const { positions } = pattern;
    const count = textunits.length;
    const spans: ([number, number] | null)[] = [];
    let next = start;
    let skip = 0;
    let previous: Condition | null = null;

    const fits = (index: number, at: number): boolean => {
      const position = positions[index]!;
      const { condition } = position;
      if (at >= count || blocked?.has(at)) return false;
      if (position.sameAs !== null) {
        if (!this.#isCopy(position, position.sameAs, textunits, spans, at)) return false;
      }
      if (!this.#holds(condition, textunits[at]!)) return false;
      if (
        at > 0 &&
        condition.previousExceptions.some((e) => this.#holds(e, textunits[at - 1]!))
      ) {
        return false;
      }
      return !(
        position.skip === 0 &&
        at + 1 < count &&
        condition.nextExceptions.some((e) => this.#holds(e, textunits[at + 1]!))
      );
    };

    for (let index = 0; index < positions.length; index++) {
      const position = positions[index]!;
      const last = skip < 0 ? count - 1 : Math.min(next + skip, count - 1);
      let found = false;
      for (let at = next; at <= last; at++) {
        if (
          skip !== 0 &&
          previous?.nextExceptions.some((e) => this.#holds(e, textunits[at]!))
        ) {
          break;
        }
        if (position.optional && this.#laterFits(positions, index, at, fits)) {
          spans.push(null);
          found = true;
          break;
        }
        if (!fits(index, at)) continue;
        let end = at;
        while (end - at + 1 < position.max && fits(index, end + 1)) end++;
        if (end - at + 1 < position.min) continue;
        spans.push([at, end]);
        next = end + 1;
        skip = position.skip;
        previous = position.condition;
        found = true;
        break;
      }
      if (!found) {
        // An optional word at the end of a pattern may simply be missing.
        if (!position.optional || positions.slice(index).some((p) => !p.optional)) {
          return null;
        }
        spans.push(null);
      }
    }
    return spans;
  }

  /** Return whether a position after the optional one at `index` fits instead. */
  #laterFits(
    positions: readonly Position[],
    index: number,
    at: number,
    fits: (index: number, at: number) => boolean,
  ): boolean {
    for (let later = index + 1; later < positions.length; later++) {
      if (fits(later, at)) return true;
      if (!positions[later]!.optional) return false;
    }
    return false;
  }

  /** Return whether the text unit repeats the earlier word that `spec` refers to. */
  #isCopy(
    position: Position,
    spec: MatchSpec,
    textunits: readonly Textunit[],
    spans: Spans,
    at: number,
  ): boolean {
    const span = spans[spec.textunit];
    const textunit = textunits[at]!;
    if (span === null || span === undefined) return false;
    const copies = copiedForms(spec, textunits[span[1]]!, this.#lexicon);
    const words = position.condition.inflected
      ? textunit.readings.map((reading) => reading.lemma ?? textunit.text)
      : [textunit.text];
    return copies.some((copy) =>
      words.some((word) =>
        position.caseSensitive
          ? word === copy
          : word.toLowerCase() === copy.toLowerCase(),
      ),
    );
  }

  /** Return whether a match relied on a word whose role was only a guess. */
  isUncertain(pattern: Pattern, match: PatternMatch, textunits: readonly Textunit[]): boolean {
    return match.spans.some((span, index) => {
      if (span === null) return false;
      const { condition } = pattern.positions[index]!;
      const conditions = condition.options ?? [condition];
      if (!conditions.some((c) => c.tag !== null || c.phrase !== null)) return false;
      return textunits.slice(span[0], span[1] + 1).some((textunit) => textunit.uncertain);
    });
  }
}

function haveCommonWord(words: ReadonlySet<string>, present: ReadonlySet<string>): boolean {
  if (words.size > SMALL_SET) return !words.isDisjointFrom(present);
  for (const word of words) if (present.has(word)) return true;
  return false;
}

function literalWords(spec: WordSpec): string[] | null {
  return spec.regex ? possibleWords(spec.text!) : [spec.text!];
}

function textTest(
  spec: WordSpec,
  caseSensitive: boolean,
  words: string[] | null,
): TextTest | null {
  if (spec.text === undefined) return null;
  if (words === null) {
    if (!spec.regex) {
      const expected = spec.text.toLowerCase();
      return caseSensitive
        ? (word) => word === spec.text
        : (word) => word.toLowerCase() === expected;
    }
    const pattern = wholeWord(spec.text, caseSensitive);
    return (word) => pattern.test(word);
  }
  if (caseSensitive) {
    const allowed = new Set(words);
    return (word) => allowed.has(word);
  }
  const allowed = new Set(words.map((word) => word.toLowerCase()));
  return (word) => allowed.has(word.toLowerCase());
}

function tagTest(spec: WordSpec): TextTest | null {
  if (spec.tag === undefined) return null;
  if (!spec.tag_regex) return (tag) => tag === spec.tag;
  const pattern = wholeWord(spec.tag, true);
  return (tag) => pattern.test(tag);
}

function phraseTest(spec: WordSpec): TextTest | null {
  if (spec.chunk !== undefined) return (phrase) => phrase === spec.chunk;
  if (spec.chunk_regex === undefined) return null;
  const pattern = wholeWord(spec.chunk_regex, true);
  return (phrase) => pattern.test(phrase);
}

function spaceTest(spec: WordSpec): boolean | null {
  if (spec.space_before === undefined || spec.space_before === "ignore") return null;
  return spec.space_before === "yes";
}
