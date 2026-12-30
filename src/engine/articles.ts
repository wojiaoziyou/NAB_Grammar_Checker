/** Check C2: "a" before a vowel sound, or "an" before a consonant sound. */

import { type Lexicon, startsWithCapital } from "./lexicon.ts";
import type { Token } from "./tokens.ts";
import type { BuiltInCheckSpec, Issue } from "./types.ts";

export const ARTICLE_CHECK_ID = "EN_A_VS_AN";

export function checkArticles(
  tokens: readonly Token[],
  lexicon: Lexicon,
  spec: BuiltInCheckSpec,
): Issue[] {
  const issues: Issue[] = [];
  tokens.forEach((token, index) => {
    // A capital "A" inside a sentence is a letter or a name, not an article.
    const isArticle = /^an?$/.test(token.text) || (index === 1 && /^An?$/.test(token.text));
    if (!isArticle || !token.hasTag("DT")) return;
    let next = index + 1;
    while (/^["“”'‘()[\]-]$/.test(tokens[next]?.text ?? "")) next++;
    const word = tokens[next];
    if (word === undefined || !word.spaceBefore && next === index + 1) return;
    const correct = lexicon.articleFor(word.text);
    if (correct === null || correct === "both" || correct === token.lower) return;
    const suggestion = startsWithCapital(token.text)
      ? correct.charAt(0).toUpperCase() + correct.slice(1)
      : correct;
    issues.push({
      ruleId: spec.id,
      category: "GRAMMAR",
      confidence: "error",
      start: token.start,
      end: token.end,
      message: spec.messages[correct]!
        .replace("{right}", suggestion)
        .replace("{wrong}", token.text),
      suggestions: [suggestion],
      source: spec.source,
      ...(spec.url === undefined ? {} : { url: spec.url }),
    });
  });
  return issues;
}
