/**
 * Step 6: group words into phrases.
 *
 * This replaces LanguageTool's trained chunker with written rules. First each
 * word gets its most likely role, then neighbouring words are joined. It never
 * reports errors itself.
 */

import type { RoleGuesser } from "./guess.ts";
import type { Textunit } from "./textunits.ts";

const PLURAL_PRONOUNS = new Set(["we", "they", "us", "them", "these", "those"]);
/** "I saw Cas yesterday": the day is a phrase of its own. */
const DAYS = new Set(["yesterday", "today", "tomorrow", "tonight"]);

/** These start a clause instead of a prepositional phrase. */
const CLAUSE_WORDS = new Set(
  "that if because although though whereas whether unless".split(" "),
);

const isNoun = (tag: string): boolean => tag.startsWith("NN");
const isVerb = (tag: string): boolean => tag.startsWith("VB");
const isParticiple = (tag: string): boolean => tag === "VBN" || tag === "VBG";

const OTHER_PHRASES: Record<string, string> = {
  IN: "B-PP",
  TO: "B-PP",
  RP: "B-PRT",
  RB: "B-ADVP",
  RBR: "B-ADVP",
  JJ: "B-ADJP",
  JJR: "B-ADJP",
  JJS: "B-ADJP",
};

/** Return the end of the noun phrase that starts at `start`, or null. */
function nounPhraseEnd(
  textunits: readonly Textunit[],
  tags: readonly string[],
  start: number,
): number | null {
  let at = start;
  // In "Anna's book", the possessive begins the second phrase.
  if (tags[at] === "POS") at++;
  if (tags[at] === "PDT") at++;
  while (["DT", "PRP$", "CD"].includes(tags[at] ?? "")) at++;
  const hasStart = at > start;
  const contentStart = at;
  let lastNoun: number | null = null;
  for (; at < tags.length; at++) {
    const tag = tags[at]!;
    if (lastNoun !== null && DAYS.has(textunits[at]!.lower)) break;
    if (isNoun(tag)) lastNoun = at;
    else if (/^(JJ[RS]?|CD|\$|-)$/.test(tag)) continue;
    else if (lastNoun === null && (tag === "RBR" || tag === "RBS")) continue;
    else if (hasStart && lastNoun === null && (isParticiple(tag) || tag === "RB")) continue;
    else break;
  }
  if (lastNoun !== null) {
    // "Jack and Elon" is one phrase.
    const isPair =
      lastNoun === start &&
      tags[start] === "NNP" &&
      textunits[start + 1]?.lower === "and" &&
      tags[start + 2] === "NNP" &&
      !isNoun(tags[start + 3] ?? "");
    return isPair ? start + 2 : lastNoun;
  }
  // "This" or "two" can be a phrase of its own.
  return hasStart && contentStart === start + 1 && tags[start] !== "POS" ? start : null;
}

/** Set the phrase position of every text unit, and mark guessed roles. */
export function groupPhrases(textunits: readonly Textunit[], guesser: RoleGuesser): void {
  const roles = guesser.guess(textunits);
  const tags = roles.map((role) => role.tag);
  textunits.forEach((textunit, index) => {
    textunit.uncertain = !roles[index]!.certain;
    textunit.role = roles[index]!.tag;
  });

  let at = 1;
  while (at < textunits.length) {
    const textunit = textunits[at]!;
    const tag = tags[at]!;
    if (["PRP", "WP", "EX", "WDT"].includes(tag)) {
      const kind = PLURAL_PRONOUNS.has(textunit.lower) ? "plural" : "singular";
      textunit.phrases = [`B-NP-${kind}`, `E-NP-${kind}`];
      at++;
      continue;
    }
    const nounEnd = nounPhraseEnd(textunits, tags, at);
    if (nounEnd !== null) {
      const kind = /^NNP?S$/.test(tags[nounEnd]!) ? "plural" : "singular";
      for (let i = at; i <= nounEnd; i++) {
        const phrases: string[] = [];
        if (i === at) phrases.push(`B-NP-${kind}`);
        if (i === nounEnd) phrases.push(`E-NP-${kind}`);
        if (phrases.length === 0) phrases.push(`I-NP-${kind}`);
        textunits[i]!.phrases = phrases;
      }
      at = nounEnd + 1;
      continue;
    }
    // "to" belongs to a verb in "to go", but not in "to school".
    if (isVerb(tag) || tag === "MD" || (tag === "TO" && tags[at + 1] === "VB")) {
      let isFirst = true;
      while (at < textunits.length) {
        const current = tags[at]!;
        const next = tags[at + 1] ?? "";
        const isInside =
          isVerb(current) ||
          current === "MD" ||
          (current === "TO" && next === "VB") ||
          (current === "RB" && isVerb(next));
        if (!isInside) break;
        textunits[at]!.phrases = [isFirst ? "B-VP" : "I-VP"];
        isFirst = false;
        at++;
      }
      continue;
    }
    const isClauseWord = tag === "IN" && CLAUSE_WORDS.has(textunit.lower);
    textunit.phrases = [isClauseWord ? "B-SBAR" : (OTHER_PHRASES[tag] ?? "O")];
    at++;
  }
}
