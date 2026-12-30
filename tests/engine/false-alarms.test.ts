/** Correct texts must stay almost free of errors (Q3). Takes about a minute. */

import assert from "node:assert/strict";
import { it } from "node:test";

import { Checker } from "../../src/engine/checker.ts";
import { readCorrectTexts } from "../../scripts/correct-texts.ts";
import { loadData } from "../../scripts/load-data.ts";

const MAX_PER_1000_WORDS = 1;

it("finds at most 1 error per 1,000 words of correct text", () => {
  const checker = new Checker(loadData());
  let words = 0;
  let errors = 0;
  // Only the tuning texts: the others are kept for the final measurements.
  for (const text of readCorrectTexts("tuning")) {
    words += text.words;
    errors += checker
      .check(text.text, "en-US")
      .filter((issue) => issue.confidence === "error").length;
  }
  assert.ok(words > 90_000);
  assert.ok((1000 * errors) / words <= MAX_PER_1000_WORDS, `${errors} in ${words} words`);
});
