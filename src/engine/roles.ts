/** Step 5: choose between the possible roles of each word. */

import type { Lexicon, Reading } from "./lexicon.ts";
import {
  addWords,
  type Pattern,
  PatternIndex,
  type PatternMatch,
  type PatternMatcher,
  wordsOf,
} from "./patterns.ts";
import { wholeWord } from "./regex.ts";
import { SENTENCE_END, type Textunit } from "./textunits.ts";
import type { RoleRuleSpec } from "./types.ts";

interface Phrase {
  words: string;
  reading: Reading;
}

interface RoleRule {
  readonly spec: RoleRuleSpec;
  readonly pattern: Pattern;
  readonly notWhen: Pattern[];
  readonly tag: ((tag: string) => boolean) | null;
  /** For "filterall": the roles allowed at each position. */
  readonly positionTags: (((tag: string) => boolean) | null)[];
  readonly partial: PartialWordFilter | null;
}

/** Accepts a word if part of it has a certain role, such as "sugar" in "sugar-free". */
interface PartialWordFilter {
  readonly position: number;
  readonly word: RegExp;
  readonly tag: RegExp;
}

function tagMatcher(pattern: string): (tag: string) => boolean {
  const compiled = wholeWord(pattern, true);
  return (tag) => compiled.test(tag);
}

function partialWordFilter(spec: RoleRuleSpec): PartialWordFilter | null {
  if (spec.filter === undefined) return null;
  const args = /^no:(\d+) regexp:(.+) postag_regexp:(.+)$/.exec(spec.filter.args);
  if (args === null || !spec.filter.name.endsWith("PartialPosTagFilter")) {
    throw new Error(`${spec.id}: unknown filter ${spec.filter.name}`);
  }
  return {
    position: Number(args[1]) - 1,
    word: wholeWord(args[2]!, true),
    tag: wholeWord(args[3]!, true),
  };
}

export class RoleChooser {
  readonly #matcher: PatternMatcher;
  readonly #lexicon: Lexicon;
  readonly #rules: RoleRule[];
  readonly #index = new PatternIndex(false);
  /** Fixed phrases, listed under their first word. */
  readonly #phrases = new Map<string, Phrase[]>();

  constructor(
    specs: RoleRuleSpec[],
    multiwords: string,
    matcher: PatternMatcher,
    lexicon: Lexicon,
  ) {
    this.#matcher = matcher;
    this.#lexicon = lexicon;
    this.#rules = specs.map((spec) => ({
      spec,
      pattern: matcher.compile(spec.pattern),
      notWhen: (spec.not_when ?? []).map((pattern) => matcher.compile(pattern)),
      tag: spec.tag === undefined ? null : tagMatcher(spec.tag),
      positionTags: spec.pattern.textunits.map((textunit) => {
        const word = "and" in textunit ? textunit.and[0]! : "or" in textunit ? textunit.or[0]! : textunit;
        return word.tag === undefined ? null : tagMatcher(word.tag);
      }),
      partial: partialWordFilter(spec),
    }));
    this.#rules.forEach((rule, number) => this.#index.add(rule.pattern, number));
    this.#readPhrases(multiwords);
  }

  #readPhrases(table: string): void {
    for (const line of table.split("\n").slice(1)) {
      const [phrase, tag] = line.split("\t");
      if (tag === undefined) continue;
      const reading = { lemma: phrase!, tag };
      const capital = phrase!.charAt(0).toUpperCase() + phrase!.slice(1);
      for (const words of new Set([phrase!, capital, phrase!.toUpperCase()])) {
        const first = /^[\p{L}\p{N}]+|^./u.exec(words)![0];
        const known = this.#phrases.get(first);
        if (known === undefined) this.#phrases.set(first, [{ words, reading }]);
        else known.push({ words, reading });
      }
    }
    for (const phrases of this.#phrases.values()) {
      phrases.sort((a, b) => b.words.length - a.words.length);
    }
  }

  /**
   * Remove the roles that do not fit the sentence.
   *
   * `until` stops after the rule with that id, which is only useful for tests.
   */
  choose(textunits: readonly Textunit[], text: string, until: string | null = null): void {
    this.#markPhrases(textunits, text);
    this.#matcher.sign(textunits);
    const sentence = wordsOf(textunits);
    // The rules can change base forms but not words, so the list stays complete.
    for (const number of this.#index.candidates(sentence)) {
      const rule = this.#rules[number]!;
      if (until !== null && number > this.#positionOf(until)) return;
      if (this.#matcher.canMatch(rule.pattern, sentence)) {
        const matches = this.#matcher
          .find(rule.pattern, textunits)
          .filter((match) => this.#isAllowed(rule, match, textunits));
        for (const match of matches) {
          this.#apply(rule, match, textunits);
          addWords(sentence, textunits.slice(match.first, match.last + 1));
        }
        if (matches.length > 0) this.#matcher.sign(textunits);
      }
    }
  }

  #positionOf(id: string): number {
    return this.#rules.findIndex((rule) => rule.spec.id === id);
  }

  #markPhrases(textunits: readonly Textunit[], text: string): void {
    let at = 1;
    while (at < textunits.length) {
      const start = textunits[at]!.start;
      const first = /^[\p{L}\p{N}]+|^./u.exec(textunits[at]!.text)![0];
      let length = 1;
      for (const phrase of this.#phrases.get(first) ?? []) {
        const end = start + phrase.words.length;
        if (!text.startsWith(phrase.words, start)) continue;
        const last = textunits.findIndex((textunit, i) => i >= at && textunit.end === end);
        if (last < 0) continue;
        for (let i = at; i <= last; i++) {
          setReadings(textunits[i]!, [phrase.reading]);
          textunits[i]!.ignoreSpelling = true;
        }
        length = last - at + 1;
        break;
      }
      at += length;
    }
  }

  #isAllowed(rule: RoleRule, match: PatternMatch, textunits: readonly Textunit[]): boolean {
    if (rule.partial !== null) {
      const span = match.spans[rule.partial.position];
      if (span === null || span === undefined) return false;
      const part = rule.partial.word.exec(textunits[span[1]]!.text)?.[1];
      const tag = rule.partial.tag;
      if (part === undefined) return false;
      const readings = this.#lexicon.lookUp(part);
      if (!readings.some((reading) => tag.test(reading.tag!))) return false;
    }
    return !rule.notWhen.some((pattern) =>
      this.#matcher
        .find(pattern, textunits)
        .some(
          (other) => other.markedFirst <= match.last && other.markedLast >= match.first,
        ),
    );
  }

  #apply(rule: RoleRule, match: PatternMatch, textunits: readonly Textunit[]): void {
    const { spec } = rule;
    const marked = textunits.slice(match.markedFirst, match.markedLast + 1);
    const first = marked[0]!;
    if (spec.readings !== undefined) {
      if (spec.readings.length !== marked.length) return;
      marked.forEach((textunit, index) => {
        const { tag, lemma } = spec.readings![index]!;
        const reading = { tag, lemma: lemma ?? textunit.text };
        const roles = rolesOf(textunit);
        if (spec.action === "add") {
          setReadings(textunit, [...roles.filter((role) => role.tag !== null), reading]);
        } else if (spec.action === "remove") {
          const isRemoved = (role: Reading): boolean =>
            role.tag === tag && (lemma === undefined || role.lemma === lemma);
          setReadings(textunit, roles.filter((role) => !isRemoved(role)));
        } else {
          setReadings(textunit, [reading]);
        }
      });
      return;
    }
    switch (spec.action) {
      case "ignore_spelling":
        for (const textunit of marked) textunit.ignoreSpelling = true;
        break;
      case "filterall":
        this.#filterAll(rule, match, textunits);
        break;
      case "filter":
        keepRoles(first, rule.tag!);
        break;
      case "remove": {
        const roles = rolesOf(first);
        setReadings(first, roles.filter(({ tag }) => tag === null || !rule.tag!(tag)));
        break;
      }
      case "replace": {
        const roles = rolesOf(first);
        const same = roles.find((role) => role.tag === spec.tag) ?? roles[0]!;
        setReadings(first, [{ tag: spec.tag!, lemma: same.lemma }]);
        break;
      }
      default:
        // One original rule has an "add" without saying what to add.
        break;
    }
  }

  #filterAll(rule: RoleRule, match: PatternMatch, textunits: readonly Textunit[]): void {
    for (let i = rule.pattern.marker[0]; i < rule.pattern.marker[1]; i++) {
      const span = match.spans[i];
      const accepts = rule.positionTags[i];
      if (span === null || span === undefined || !accepts) continue;
      for (const textunit of textunits.slice(span[0], span[1] + 1)) keepRoles(textunit, accepts);
    }
  }
}

function rolesOf(textunit: Textunit): Reading[] {
  return textunit.readings.filter((reading) => reading.tag !== SENTENCE_END);
}

/** Keep only the accepted roles, unless that would remove all of them. */
function keepRoles(textunit: Textunit, accepts: (tag: string) => boolean): void {
  const kept = rolesOf(textunit).filter(({ tag }) => tag !== null && accepts(tag));
  if (kept.length > 0) setReadings(textunit, kept);
}

function setReadings(textunit: Textunit, roles: Reading[]): void {
  const isLast = textunit.hasTag(SENTENCE_END);
  const readings = roles.length > 0 ? roles : [{ lemma: null, tag: null }];
  textunit.readings = isLast ? [...readings, { lemma: null, tag: SENTENCE_END }] : readings;
  textunit.signature = null;
}
