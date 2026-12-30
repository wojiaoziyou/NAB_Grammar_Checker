/** Correct texts must stay almost free of errors (Q3). Takes about a minute. */

import assert from "node:assert/strict";
import { it } from "node:test";

import { TextChecker } from "../../src/engine/document.ts";
import { ENGLISH_MARKS_ID } from "../../src/engine/signs.ts";
import { describePlace, readCorrectTexts, readVerdicts } from "../../scripts/correct-texts.ts";
import { loadData } from "../../scripts/load-data.ts";

/** An error without a verdict counts as a false alarm. */
const MAX_PER_1000_WORDS = 1;

it("raises at most 1 false alarm per 1,000 words of correct text", () => {
  const checker = new TextChecker(loadData());
  let words = 0;
  let falseAlarms = 0;
  const verdicts = readVerdicts("tuning");
  // Only the tuning texts: the others are kept for the final measurements.
  for (const text of readCorrectTexts("tuning")) {
    words += text.words;
    for (const issue of checker.check(text.text).issues) {
      // These texts use curly quotation marks and "…" on purpose.
      if (issue.confidence !== "error" || issue.ruleId === ENGLISH_MARKS_ID) continue;
      const place = describePlace(text.text, issue);
      const verdict = verdicts.get(`${issue.ruleId}\t${text.id}\t${place}`);
      if (verdict !== "real mistake") falseAlarms++;
    }
  }
  assert.ok(words > 90_000);
  assert.ok((1000 * falseAlarms) / words <= MAX_PER_1000_WORDS, `${falseAlarms} in ${words} words`);
});
