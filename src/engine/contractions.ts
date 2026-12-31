/** Contractions such as "don't", for texts that should be formal. */

import type { BuiltInTexts } from "./texts.ts";
import type { Textunit } from "./textunits.ts";
import type { Issue } from "./types.ts";

const CHECK_ID = "EN_CONTRACTIONS";
const AINT_ID = "EN_AINT";

/** Verbs that change their form before "n't". */
const BEFORE_NOT: Record<string, string> = { ca: "can", wo: "will", sha: "shall" };
const ENDINGS: Record<string, string> = { re: "are", ve: "have", ll: "will", m: "am" };
/** After these, "'s" is short for a verb. After a noun, it is a possessive. */
const BEFORE_IS =
  /^(it|he|she|that|there|here|what|who|where|when|how|why|everything|something|nothing)$/;
const SUBJECTS = /^(i|you|he|she|it|we|they|there)$/;

function capitaliseLike(model: string, text: string): string {
  if (!/^\p{Lu}/u.test(model)) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function checkContractions(textunits: readonly Textunit[], texts: BuiltInTexts): Issue[] {
  const isQuestion = textunits.some(({ text }) => text === "?");
  const issues: Issue[] = [];
  for (let i = 2; i < textunits.length; i++) {
    const [before, textunit] = [textunits[i - 1]!, textunits[i]!];
    if (textunit.spaceBefore) continue;
    const ending = textunit.lower.replace("’", "'");
    const next = textunits[i + 1];
    const place = { start: before.start, end: textunit.end };
    let full: string[] | null = null;

    if (ending === "n't") {
      if (before.lower === "ai") {
        issues.push(aintIssue(textunits, i, texts));
        continue;
      }
      const verb = capitaliseLike(before.text, BEFORE_NOT[before.lower] ?? before.lower);
      if (isQuestion && next !== undefined && SUBJECTS.test(next.lower)) {
        // "Don't you know?" is "Do you not know?"
        place.end = next.end;
        full = [`${verb} ${next.text} not`];
      } else if (isQuestion && isSubjectNext(textunits, i)) {
        full = [];
      } else {
        full = [verb.toLowerCase() === "can" ? `${verb}not` : `${verb} not`];
      }
    } else if (ending === "'s" && before.lower === "let") {
      full = [`${before.text} us`];
    } else if (ending === "'s" && BEFORE_IS.test(before.lower)) {
      const isPerfect = next?.role === "VBN";
      full = (isPerfect ? ["has", "is"] : ["is", "has"]).map((verb) => `${before.text} ${verb}`);
    } else if (ending === "'d" && before.role === "PRP") {
      const isPast = next?.role === "VBN" || next?.lower === "better";
      full = (isPast ? ["had", "would"] : ["would", "had"]).map((verb) => `${before.text} ${verb}`);
    } else if (ending.startsWith("'") && ending.slice(1) in ENDINGS) {
      full = [`${before.text} ${ENDINGS[ending.slice(1)]}`];
    }
    if (full === null) continue;
    const word = `${before.text}${textunit.text}`;
    issues.push(texts.issue(CHECK_ID, "found", place, full, { values: { word } }));
  }
  return issues;
}

/** "ain't" can stand for several words, depending on the subject. */
function aintIssue(textunits: readonly Textunit[], index: number, texts: BuiltInTexts): Issue {
  const [subject, before, textunit] = [textunits[index - 2]!, textunits[index - 1]!, textunits[index]!];
  const values = { word: `${before.text}${textunit.text}` };
  if (subject.lower === "i") {
    const place = { start: subject.start, end: textunit.end };
    return texts.issue(AINT_ID, "found", place, ["I'm not"], { values });
  }
  const isPlural = /^(you|we|they)$/.test(subject.lower) || /^NNP?S$/.test(subject.role);
  const forms = isPlural ? ["aren't", "haven't"] : ["isn't", "hasn't"];
  if (textunits[index + 1]?.role === "VBN") forms.reverse();
  const place = { start: before.start, end: textunit.end };
  const fixed = forms.map((form) => capitaliseLike(before.text, form));
  return texts.issue(AINT_ID, "found", place, fixed, { values });
}

/** Return whether the subject comes after the verb: "Isn't the sea blue?" */
function isSubjectNext(textunits: readonly Textunit[], index: number): boolean {
  const before = textunits[index - 2]!;
  const isFirst = index === 2 || /^(,|and|but|so|why|what|who|where|when|how)$/.test(before.lower);
  return isFirst && !/^(VB|RB|MD)/.test(textunits[index + 1]?.role ?? "");
}
