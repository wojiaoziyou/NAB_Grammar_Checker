/**
 * Guess the most likely role of every word, for the phrase grouper.
 *
 * Each word starts with the roles from the dictionary, weighted by how often
 * people gave it each role. Written rules then remove the roles that do not fit
 * the words around it. Nothing here is learned automatically.
 */

import type { Lexicon } from "./lexicon.ts";
import { SENTENCE_END, type Textunit } from "./textunits.ts";

export interface GuessedRole {
  tag: string;
  certain: boolean;
}

/** The possible roles of a word with their weights. */
type Weights = Map<string, number>;

/** Below this share of the weights, the role of a word is only a guess. */
const CLEAR_SHARE = 0.8;
/** Rules never choose a role that is rarer than this for the word. */
const RARE_SHARE = 0.02;
/** With fewer examples than this, the counts prove nothing. */
const ENOUGH_COUNTS = 5;

/** Weights for words that nobody labelled: the most common roles in general. */
const GENERAL_WEIGHTS: Record<string, number> = {
  NN: 0.9, NNS: 0.9, JJ: 0.6, RB: 0.6, VBD: 0.5, VBN: 0.45, VBG: 0.5, VBZ: 0.4,
  VBP: 0.3, VB: 0.3, NNP: 0.2, NNPS: 0.1,
};

const words = (list: string): ReadonlySet<string> => new Set(list.split(" "));
const BE = words("be am is are was were been being 'm 're");
const HAVE = words("have has had having 've");
const DO = words("do does did");
const NEGATION = words("not n't never");
/** After these, a new clause with its own verb follows. */
const CLAUSE_STARTERS = words(
  "that if because although though while whereas since as than whether after " +
    "before until unless once so when where why how who which what",
);
/** These can stand alone, so a verb may follow: "this is", "all agree". */
const STANDALONE = words("this that these those all both each some any many few");
/** After these and an object, a base form follows: "let him go". */
const CAUSATIVES = words("let make made makes help helps helped");
/** After these, learners often forget "to": "you need concentrate on it". */
const TO_VERBS = words("want wants wanted need needs needed like love hope try tries tried");
const COMPARISON = words("more less most least");
const PLURAL_SUBJECTS = words("i you we they");

const isNoun = (tag: string): boolean => tag.startsWith("NN");
const isVerb = (tag: string): boolean => tag.startsWith("VB") || tag === "MD";
const isFinite = (tag: string): boolean => /^(VB[DPZ]|MD)$/.test(tag);
const isBase = (tag: string): boolean => tag === "VB" || tag === "VBP";
const isDescribing = (tag: string): boolean => /^(JJ[RS]?|VBN|VBG)$/.test(tag);
const isWord = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);
const isQuote = (text: string): boolean => /^["“”'‘’`]+$/.test(text);

function guessUnknown(word: string): Weights {
  const tag = ((): string => {
    if (/^[\d.,]*\d/.test(word)) return /[a-z]/i.test(word) ? "JJ" : "CD";
    if (/^\p{Lu}/u.test(word)) return "NNP";
    if (/-/.test(word)) return /(s|ss)$/.test(word) ? "NN" : "JJ";
    if (/ly$/.test(word)) return "RB";
    if (/ing$/.test(word)) return "VBG";
    if (/ed$/.test(word)) return "VBN";
    if (/(ous|ful|less|able|ible|ive|al|ic|ary|ish)$/.test(word)) return "JJ";
    return /[^sui]s$/.test(word) ? "NNS" : "NN";
  })();
  return new Map([[tag, 1]]);
}

export class RoleGuesser {
  readonly #lexicon: Lexicon;
  readonly #known = new Map<string, { weights: Weights; examples: number }>();

  constructor(lexicon: Lexicon) {
    this.#lexicon = lexicon;
  }

  /** Return the roles `textunit` can have, without looking at its neighbours. */
  #weigh(textunit: Textunit): { weights: Weights; examples: number } {
    let known = this.#known.get(textunit.text);
    if (known === undefined) {
      const weights: Weights = new Map();
      for (const { tag } of textunit.rawReadings) {
        // Tags such as "PRP_S3SM" only add details about a pronoun.
        if (tag === null || tag === SENTENCE_END || tag.includes("_")) continue;
        const base = tag.split(":")[0]!;
        weights.set(base, GENERAL_WEIGHTS[base] ?? 0.5);
      }
      let examples = 0;
      for (const [tag, count] of this.#lexicon.roleCounts(textunit.text) ?? []) {
        // Labels that the dictionary does not know are often names or slips.
        const isListed = weights.has(tag) || weights.size === 0 || count > 2;
        if (isListed) weights.set(tag, (weights.get(tag) ?? 0) + count);
        examples += count;
      }
      if (weights.size === 0) known = { weights: guessUnknown(textunit.text), examples: 0 };
      else known = { weights, examples };
      this.#known.set(textunit.text, known);
    }
    return known;
  }

  /** Return the roles of all text units. The first text unit is the sentence start. */
  guess(textunits: readonly Textunit[]): GuessedRole[] {
    return new SentenceGuess(textunits, (textunit) => this.#weigh(textunit)).run();
  }
}

/** Works through one sentence from left to right. */
class SentenceGuess {
  readonly #textunits: readonly Textunit[];
  readonly #weigh: (textunit: Textunit) => { weights: Weights; examples: number };
  readonly #roles: GuessedRole[] = [{ tag: "START", certain: true }];
  /** The clause already has a verb with a tense. */
  #hasVerb = false;
  /** A modal verb or "do" is waiting for its base form. */
  #needsBase = false;
  readonly #isTitle: boolean;

  constructor(
    textunits: readonly Textunit[],
    weigh: (textunit: Textunit) => { weights: Weights; examples: number },
  ) {
    this.#textunits = textunits;
    this.#weigh = weigh;
    const long = textunits.filter((textunit) => /^\p{L}{4,}/u.test(textunit.text));
    const capitals = long.filter((textunit) => /^\p{Lu}/u.test(textunit.text));
    this.#isTitle = long.length > 1 && capitals.length / long.length > 0.7;
  }

  run(): GuessedRole[] {
    for (let index = 1; index < this.#textunits.length; index++) {
      const role = this.#guessOne(index);
      this.#roles.push(role);
      this.#remember(index, role.tag);
    }
    return this.#roles;
  }

  #lower(index: number): string {
    return this.#textunits[index]?.lower ?? "";
  }

  /** Return the nearest earlier text unit that is not a quote or in `skipped`. */
  #before(index: number, skipped: (index: number) => boolean = () => false): number {
    let at = index - 1;
    while (at > 0 && (isQuote(this.#lower(at)) || skipped(at))) at--;
    return at;
  }

  #isAdverb(index: number): boolean {
    return this.#roles[index]!.tag === "RB" || NEGATION.has(this.#lower(index));
  }

  /** Return the most common role of a later word, or its text if it is a sign. */
  #likely(index: number): string {
    const textunit = this.#textunits[index];
    if (textunit === undefined) return "END";
    if (!isWord(textunit.text)) return textunit.text;
    let best = "";
    let highest = -1;
    for (const [tag, weight] of this.#weigh(textunit).weights) {
      if (weight > highest) [best, highest] = [tag, weight];
    }
    return best;
  }

  /** Return whether a noun follows, possibly after describing words. */
  #nounFollows(index: number): boolean {
    for (let at = index; at < index + 4; at++) {
      const tag = this.#likely(at);
      if (isNoun(tag)) return true;
      const canBeNoun = [...(this.#textunits[at] ? this.#weigh(this.#textunits[at]!).weights.keys() : [])];
      if (at === index && isDescribing(tag) === false && !canBeNoun.some(isNoun)) return false;
      if (!isDescribing(tag) && tag !== "CD") return canBeNoun.some(isNoun) && !isVerb(tag);
    }
    return false;
  }

  /** Update what is known about the clause. */
  #remember(index: number, tag: string): void {
    const lower = this.#lower(index);
    const startsClause =
      /^[,;:()—–.!?]$/.test(lower) || tag === "CC" || (CLAUSE_STARTERS.has(lower) && !isNoun(tag));
    if (startsClause) {
      this.#hasVerb = false;
      if (tag !== "CC") this.#needsBase = false;
    }
    if (tag === "MD") {
      this.#needsBase = true;
      this.#hasVerb = true;
    } else if (isVerb(tag)) {
      const isNegated = NEGATION.has(this.#lower(index + 1));
      const subjectFollows = /^(PRP|EX|DT|PRP\$|NN.*)$/.test(this.#likely(index + 1));
      this.#needsBase =
        DO.has(lower) && (isNegated || (subjectFollows && !this.#hasSubject(index)));
      if (isFinite(tag)) this.#hasVerb = true;
    }
  }

  /** Return whether a subject comes directly before the verb at `index`. */
  #hasSubject(index: number): boolean {
    const before = this.#before(index, (at) => this.#isAdverb(at));
    return /^(PRP|NN|EX|WP|WDT|DT)/.test(this.#roles[before]!.tag);
  }

  #guessOne(index: number): GuessedRole {
    const textunit = this.#textunits[index]!;
    if (this.#isPossessive(index)) return { tag: "POS", certain: true };
    if (!isWord(textunit.text)) return { tag: textunit.text, certain: true };
    const special = this.#specialWord(index);
    if (special !== null) return { tag: special, certain: true };
    const { weights: all, examples } = this.#weigh(textunit);
    if (this.#isName(index, all)) {
      const isPlural = all.has("NNS") || all.has("NNPS");
      return { tag: isPlural && !all.has("NN") ? "NNPS" : "NNP", certain: true };
    }
    if (all.size === 1) {
      const [tag] = all.keys();
      return { tag: this.#baseOrPresent(index, tag!), certain: examples > 0 || textunit.rawReadings[0]!.tag !== null };
    }

    const weights = new Map(all);
    const decided = this.#applyContext(index, weights);
    let total = 0;
    let best = "";
    for (const [tag, weight] of weights) {
      total += weight;
      if (best === "" || weight > weights.get(best)!) best = tag;
    }
    const share = weights.get(best)! / total;
    const certain = decided || (examples >= ENOUGH_COUNTS && share >= CLEAR_SHARE);
    return { tag: this.#baseOrPresent(index, best), certain };
  }

  /** Decide the few common words that follow rules of their own. */
  #specialWord(index: number): string | null {
    const lower = this.#lower(index);
    const before = this.#before(index);
    const previous = this.#roles[before]!.tag;
    const next = this.#likely(index + 1);
    switch (lower) {
      case "to":
        return "TO";
      case "her":
        return this.#nounFollows(index + 1) ? "PRP$" : "PRP";
      case "'s":
        if (this.#lower(before) === "let") return "PRP";
        return /^(PRP|EX|WP|WRB|DT)$/.test(previous) ? "VBZ" : "POS";
      case "that":
        if (isNoun(previous)) return isVerb(next) ? "WDT" : "IN";
        if (isVerb(previous) || previous.startsWith("JJ")) return isVerb(next) ? "DT" : "IN";
        return "DT";
      case "more":
      case "less":
      case "most":
      case "least":
        return /^(JJ|RB)$/.test(next) ? (lower.endsWith("st") ? "RBS" : "RBR") : null;
      case "about":
      case "around":
      case "over":
        return next === "CD" ? "RB" : null;
      default:
        return null;
    }
  }

  /** Tell the apostrophe in "Cas' book" from a closing quote. */
  #isPossessive(index: number): boolean {
    const textunit = this.#textunits[index]!;
    return (
      /^['’]$/.test(textunit.text) &&
      !textunit.spaceBefore &&
      this.#lower(index - 1).endsWith("s") &&
      isNoun(this.#roles[index - 1]!.tag) &&
      this.#nounFollows(index + 1)
    );
  }

  /** Return whether a capital letter marks the word as a name. */
  #isName(index: number, weights: Weights): boolean {
    const { text } = this.#textunits[index]!;
    if (!/^\p{Lu}/u.test(text) || text === "I" || this.#isTitle) return false;
    if ([...weights.keys()].every((tag) => !/^(NN|JJ|VB)/.test(tag))) return false;
    const before = this.#textunits[index - 1]!;
    if (index === 1 || /^["“‘:•—–(\[]$/.test(before.text)) return false;
    // "English" and "German" are adjectives before a noun.
    return !(weights.has("JJ") && !weights.has("NNP") && this.#nounFollows(index + 1));
  }

  /** Remove the roles that do not fit. Returns whether a rule decided the role. */
  #applyContext(index: number, weights: Weights): boolean {
    let decided = false;
    const sum = (accepts: (tag: string) => boolean): number =>
      [...weights].reduce((total, [tag, w]) => total + (accepts(tag) ? w : 0), 0);
    const everything = sum(() => true);
    const share = (accepts: (tag: string) => boolean): number => sum(accepts) / everything;
    const keep = (accepts: (tag: string) => boolean): boolean => {
      // "are" can be a noun (100 square metres), but almost never is.
      if (share(accepts) < RARE_SHARE) return false;
      for (const tag of [...weights.keys()]) if (!accepts(tag)) weights.delete(tag);
      decided = true;
      return true;
    };

    const before = this.#before(index);
    const previous = this.#roles[before]!.tag;
    const previousWord = this.#lower(before);
    const governor = this.#before(index, (at) => this.#isAdverb(at));
    const governorTag = this.#roles[governor]!.tag;
    const governorWord = this.#lower(governor);
    const next = this.#likely(index + 1);
    const nextWord = this.#lower(index + 1);
    const objectFollows = /^(DT|PRP|PRP\$|TO|IN|RB|WRB|WP|CD|EX)$/.test(next);

    // Clear function words are decided by the counts alone.
    if (share((tag) => /^(IN|DT|CC|PRP|PRP\$|WP|WDT|WRB|MD|EX|PDT|RP)$/.test(tag)) > 0.9) {
      return false;
    }

    // "to go", "can go", "didn't go", "do you go"
    if (governorTag === "TO" && share(isBase) > 0.12) return keep(isBase);
    if (this.#needsBase && share(isBase) > 0) {
      const isDirect =
        governorTag === "MD" || DO.has(governorWord) || /^(PRP|EX)$/.test(governorTag);
      if (isDirect && share(isBase) > 0.05) return keep(isBase);
      if (isNoun(governorTag) && share(isBase) > 0.3 && !this.#nounFollows(index + 1)) {
        return keep(isBase);
      }
    }

    // "has gone", "is going", "was called"
    if (HAVE.has(governorWord) && weights.has("VBN") && share((t) => t === "VBN" || t === "VBD") > 0.3) {
      return keep((tag) => tag === "VBN");
    }
    if (BE.has(governorWord) || governorWord === "'s" && governorTag === "VBZ") {
      keep((tag) => !isBase(tag) && tag !== "VBD" && tag !== "VBZ");
      if (weights.has("VBN") && nextWord === "by") return keep((tag) => tag === "VBN");
    }

    // "the call", "her early work"
    const canStandAlone = STANDALONE.has(previousWord) && previous === "DT";
    if (/^(DT|PRP\$|POS|JJ[RS]?|CD|PDT)$/.test(previous)) {
      const verbFits = canStandAlone && share(isFinite) > 0.5;
      if (!verbFits) keep((tag) => isNoun(tag) || isDescribing(tag) || /^(RB|CD)/.test(tag));
    } else if (previous === "IN" && !CLAUSE_STARTERS.has(previousWord)) {
      keep((tag) => !isBase(tag) && !isFinite(tag));
    }

    // "they work", "it works", but not "give it time"
    if (/^(PRP|EX|WP)$/.test(governorTag)) {
      const beforeSubject = this.#roles[this.#before(governor)]!.tag;
      const isObject =
        !/^(i|he|she|we|they|there|who)$/.test(governorWord) &&
        (isVerb(beforeSubject) || /^(IN|TO)$/.test(beforeSubject)) &&
        !CLAUSE_STARTERS.has(this.#lower(this.#before(governor)));
      const causative = CAUSATIVES.has(this.#lower(this.#before(governor)));
      if (causative && share(isBase) > 0.2) return keep(isBase);
      if (!isObject && share(isVerb) > 0.15) {
        if (PLURAL_SUBJECTS.has(governorWord)) keep((tag) => /^(VBP|VB|VBD|MD)$/.test(tag));
        else keep((tag) => /^(VBZ|VBD|MD)$/.test(tag)) || keep(isVerb);
        return true;
      }
    }

    // "the parts used by them"
    if (nextWord === "by" && weights.has("VBN") && share((t) => /^VB[DN]$/.test(t)) > 0.5) {
      return keep((tag) => tag === "VBN");
    }

    // "visitors show the way", "the study shows that"
    if (isNoun(governorTag) && share(isVerb) > 0.15) {
      const isPlural = /S$/.test(governorTag);
      if (this.#hasVerb) {
        if (weights.has("VBN") && share((t) => t === "VBN" || t === "VBD") > 0.5) {
          return keep((tag) => tag === "VBN");
        }
        keep((tag) => !isFinite(tag) && !isBase(tag));
      } else if (objectFollows && nextWord !== "of") {
        if (isPlural) keep((tag) => isBase(tag) || tag === "VBD");
        else keep((tag) => tag === "VBZ" || tag === "VBD");
      }
    } else if (isVerb(previous) && !BE.has(previousWord) && !HAVE.has(previousWord)) {
      // "need test the tool", "like hang out": the "to" is missing.
      const enough = TO_VERBS.has(previousWord) ? 0.6 : 1;
      const takesObject = /^(DT|PRP|PRP\$|RP)$/.test(next) && share(isBase) > 0.15;
      if (takesObject || share(isBase) > enough) return keep(isBase);
      // "take care", "gave names"
      if (share(isNoun) > 0.1) keep((tag) => !isBase(tag) && !isFinite(tag));
    }

    if (weights.has("VBD") && weights.has("VBN")) {
      const followsSubject = /^(PRP|NN|WP|WDT|EX|DT|CC|\))/.test(governorTag);
      const isPassive = this.#hasVerb || !followsSubject;
      keep((tag) => tag !== (isPassive ? "VBD" : "VBN"));
    }

    // "Take the first road."
    if (governorTag === "START" && objectFollows && share((t) => t === "VB") > 0.2) {
      return keep(isBase);
    }

    // "and" joins words of the same kind: "read and write"
    if (previous === "CC") {
      const joined = this.#roles[this.#before(before)]!.tag;
      const sameKind = isNoun(joined) ? isNoun : isBase(joined) ? isBase : null;
      if (sameKind !== null && share(sameKind) > 0.3) keep(sameKind);
      else if (weights.has(joined) && share((tag) => tag === joined) > 0.2) {
        keep((tag) => tag === joined);
      }
    }

    // "a complex question", but "the complex"
    if ([...weights.keys()].some(isNoun) && [...weights.keys()].some(isDescribing)) {
      const describes = this.#nounFollows(index + 1);
      const afterBe = BE.has(governorWord);
      const factor = describes ? 3 : afterBe ? 2 : 0.4;
      for (const [tag, weight] of weights) {
        if (/^JJ/.test(tag)) weights.set(tag, weight * factor);
      }
    }
    if (COMPARISON.has(previousWord) && weights.has("JJ")) {
      keep((tag) => tag === "JJ" || isNoun(tag) || tag === "RB");
    }
    return decided;
  }

  /** The base form and the present tense look the same: "go" and "they go". */
  #baseOrPresent(index: number, tag: string): string {
    if (!isBase(tag)) return tag;
    const governor = this.#before(index, (at) => this.#isAdverb(at));
    const governorTag = this.#roles[governor]!.tag;
    if (this.#needsBase || /^(TO|MD|START)$/.test(governorTag)) return "VB";
    if (governorTag === "CC") {
      const joined = this.#roles[this.#before(governor)]!.tag;
      return joined === "VB" ? "VB" : "VBP";
    }
    if (governorTag === "PRP") {
      return CAUSATIVES.has(this.#lower(this.#before(governor))) ? "VB" : "VBP";
    }
    return this.#hasVerb || /^[,;:.!?—–]$/.test(governorTag) ? "VB" : "VBP";
  }
}
