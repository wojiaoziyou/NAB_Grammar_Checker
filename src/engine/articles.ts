/** Check C2: "a" before a vowel sound, or "an" before a consonant sound. */

import { type Lexicon, startsWithCapital } from "./lexicon.ts";
import type { BuiltInTexts } from "./texts.ts";
import type { Textunit } from "./textunits.ts";
import type { Issue } from "./types.ts";

export const ARTICLE_CHECK_ID = "EN_A_VS_AN";

export function checkArticles(
  textunits: readonly Textunit[],
  lexicon: Lexicon,
  texts: BuiltInTexts,
): Issue[] {
  const issues: Issue[] = [];
  textunits.forEach((textunit, index) => {
    // A capital "A" inside a sentence is a letter or a name, not an article.
    const isArticle = /^an?$/.test(textunit.text) || (index === 1 && /^An?$/.test(textunit.text));
    if (!isArticle || !textunit.hasTag("DT")) return;
    let next = index + 1;
    while (/^["“”'‘()[\]-]$/.test(textunits[next]?.text ?? "")) next++;
    const word = textunits[next];
    if (word === undefined || !word.spaceBefore && next === index + 1) return;
    const correct = lexicon.articleFor(word.text);
    if (correct === null || correct === "both" || correct === textunit.lower) return;
    const suggestion = startsWithCapital(textunit.text)
      ? correct.charAt(0).toUpperCase() + correct.slice(1)
      : correct;
    const values = { right: suggestion, wrong: textunit.text };
    issues.push(texts.issue(ARTICLE_CHECK_ID, correct, textunit, [suggestion], { values }));
  });
  return issues;
}
