/**
 * Step 6: group words into phrases.
 *
 * This replaces LanguageTool's trained chunker with written rules. First each
 * word gets its most likely role, then neighbouring words are joined. It never
 * reports errors itself.
 */

import type { Lexicon } from "./lexicon.ts";
import { SENTENCE_END, type Token } from "./tokens.ts";

/** Below this share of the counts, the role of a word is only a guess. */
const CLEAR_SHARE = 0.8;
/** With fewer examples than this, the counts prove nothing. */
const ENOUGH_COUNTS = 5;

const FUNCTION_WORDS = new Set(
  (
    "is are was were be been am do does did have has had will would can could may " +
    "might must shall should of in on at to for from with by and or but not that " +
    "which who as if than"
  ).split(" "),
);
const PLURAL_PRONOUNS = new Set(["we", "they", "us", "them", "these", "those"]);

/** Used when nobody labelled the word: the most common roles in general. */
const GENERAL_ORDER = [
  "NN", "NNS", "JJ", "RB", "VBD", "VBN", "VBG", "VBZ", "VBP", "VB", "NNP", "NNPS",
];

const isNoun = (tag: string): boolean => tag.startsWith("NN");
const isVerb = (tag: string): boolean => tag.startsWith("VB");
const isParticiple = (tag: string): boolean => tag === "VBN" || tag === "VBG";

export interface GuessedRole {
  tag: string;
  certain: boolean;
}

function guessUnknown(word: string): string {
  if (/^\d/.test(word)) return "CD";
  if (/^\p{Lu}/u.test(word)) return "NNP";
  if (/ly$/.test(word)) return "RB";
  if (/ing$/.test(word)) return "VBG";
  if (/ed$/.test(word)) return "VBN";
  if (/(ous|ful|less|able|ible|ive|al|ic)$/.test(word)) return "JJ";
  return /[^s]s$/.test(word) ? "NNS" : "NN";
}

/** Return the most likely role of a word, based on the words before it. */
export function guessRole(
  token: Token,
  previous: string,
  beforePrevious: string,
  lexicon: Lexicon,
): GuessedRole {
  const word = token.text;
  const lower = token.lower;
  if (!/[\p{L}\p{N}]/u.test(word)) return { tag: word, certain: true };
  if (lower === "'s") {
    const afterPronoun = ["PRP", "EX", "WP", "WDT", "WRB"].includes(previous);
    return { tag: afterPronoun ? "VBZ" : "POS", certain: true };
  }
  // "NN:UN" is a noun with extra information about counting it.
  const possible = new Set<string>();
  for (const { tag } of token.rawReadings) {
    if (tag !== null && tag !== SENTENCE_END) possible.add(tag.split(":")[0]!);
  }
  const counts = lexicon.roleCounts(word);
  const countOf = (tag: string): number => counts?.get(tag) ?? 0;
  const best = (tags: Iterable<string>): string => {
    const order = (tag: string): number => {
      const place = GENERAL_ORDER.indexOf(tag);
      return place < 0 ? GENERAL_ORDER.length : place;
    };
    return [...tags].sort((a, b) => countOf(b) - countOf(a) || order(a) - order(b))[0]!;
  };
  if (possible.size === 0) {
    if (counts !== undefined) return { tag: best(counts.keys()), certain: true };
    return { tag: guessUnknown(word), certain: false };
  }
  if (possible.size === 1) return { tag: [...possible][0]!, certain: true };

  const nouns = [...possible].filter(isNoun);
  const verbs = [...possible].filter(isVerb);
  const describing = [...possible].filter((tag) => /^JJ/.test(tag) || isParticiple(tag));
  if (
    ["DT", "PRP$", "POS", "JJ", "CD"].includes(previous) &&
    nouns.length + describing.length > 0 &&
    !FUNCTION_WORDS.has(lower)
  ) {
    return { tag: best([...nouns, ...describing]), certain: true };
  }
  if (["TO", "MD"].includes(previous) && verbs.length > 0) {
    return { tag: possible.has("VB") ? "VB" : best(verbs), certain: true };
  }
  const afterSubject =
    ["PRP", "EX"].includes(previous) &&
    !["VB", "VBD", "VBZ", "VBP", "VBG", "IN"].includes(beforePrevious);
  if (afterSubject && verbs.length > 0) {
    const verbCount = verbs.reduce((sum, tag) => sum + countOf(tag), 0);
    if (countOf("RB") <= verbCount) return { tag: best(verbs), certain: true };
  }
  if (counts === undefined) return { tag: best(possible), certain: false };
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const tag = best(counts.keys());
  return {
    tag,
    certain: total >= ENOUGH_COUNTS && countOf(tag) / total >= CLEAR_SHARE,
  };
}

/** Return the end of the noun phrase that starts at `start`, or null. */
function nounPhraseEnd(tags: readonly string[], start: number): number | null {
  let at = start;
  if (tags[at] === "PDT") at++;
  while (["DT", "PRP$", "CD"].includes(tags[at] ?? "")) at++;
  const hasStart = at > start;
  const contentStart = at;
  let lastNoun: number | null = null;
  for (; at < tags.length; at++) {
    const tag = tags[at]!;
    if (isNoun(tag)) lastNoun = at;
    else if (/^(JJ[RS]?|CD|POS|\$|-)$/.test(tag)) continue;
    else if (hasStart && lastNoun === null && (isParticiple(tag) || tag === "RB")) continue;
    else break;
  }
  if (lastNoun !== null) return lastNoun;
  // "This" or "two" can be a phrase of its own.
  return hasStart && contentStart === start + 1 ? start : null;
}

/** Set the phrase position of every token, and mark guessed roles. */
export function groupPhrases(tokens: readonly Token[], lexicon: Lexicon): void {
  const tags: string[] = [];
  tokens.forEach((token, index) => {
    if (index === 0) {
      tags.push("START");
      return;
    }
    const role = guessRole(token, tags[index - 1]!, tags[index - 2] ?? "", lexicon);
    token.uncertain = !role.certain;
    tags.push(role.tag);
  });

  let at = 1;
  while (at < tokens.length) {
    const token = tokens[at]!;
    const tag = tags[at]!;
    if (["PRP", "WP", "EX", "WDT"].includes(tag)) {
      const kind = PLURAL_PRONOUNS.has(token.lower) ? "plural" : "singular";
      token.phrases = [`B-NP-${kind}`, `E-NP-${kind}`];
      at++;
      continue;
    }
    const nounEnd = nounPhraseEnd(tags, at);
    if (nounEnd !== null) {
      const kind = /^NNP?S$/.test(tags[nounEnd]!) ? "plural" : "singular";
      for (let i = at; i <= nounEnd; i++) {
        const phrases: string[] = [];
        if (i === at) phrases.push(`B-NP-${kind}`);
        if (i === nounEnd) phrases.push(`E-NP-${kind}`);
        if (phrases.length === 0) phrases.push(`I-NP-${kind}`);
        tokens[i]!.phrases = phrases;
      }
      at = nounEnd + 1;
      continue;
    }
    if (isVerb(tag) || tag === "MD" || tag === "TO") {
      let isFirst = true;
      while (at < tokens.length) {
        const current = tags[at]!;
        const isAdverbInside = current === "RB" && isVerb(tags[at + 1] ?? "");
        if (!isVerb(current) && current !== "MD" && current !== "TO" && !isAdverbInside) {
          break;
        }
        tokens[at]!.phrases = [isFirst ? "B-VP" : "I-VP"];
        isFirst = false;
        at++;
      }
      continue;
    }
    const other: Record<string, string> = { IN: "B-PP", RB: "B-ADVP", JJ: "B-ADJP" };
    token.phrases = [other[tag] ?? "O"];
    at++;
  }
}
