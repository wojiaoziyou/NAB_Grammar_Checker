/** Test every rule on its own examples (Q1). This takes about a minute. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { ARTICLE_CHECK_ID, checkArticles } from "../../src/engine/articles.ts";
import { Checker } from "../../src/engine/checker.ts";
import { loadData, RULE_STATUS_PATH } from "../../scripts/load-data.ts";
import { judge, statusTable, testRule } from "../../scripts/rule-tests.ts";

const data = loadData(true);
const checker = new Checker(data);

describe("rule examples", () => {
  it("limits exactly the rules that fail", () => {
    const results = data.grammarRules.map((rule) => testRule(checker, rule));
    assert.equal(
      readFileSync(RULE_STATUS_PATH, "utf8"),
      statusTable(results),
      "rule-status.tsv is out of date: run npm.cmd run check-rules",
    );
    const usable = results.filter((result) => judge(result)?.status !== "off");
    assert.ok(usable.length / results.length > 0.95);
  });

  it("passes the examples of the a/an check", () => {
    const spec = data.builtInChecks.find((check) => check.id === ARTICLE_CHECK_ID)!;
    const find = (text: string): number => {
      const tokens = checker.analyse(text, { start: 0, end: text.length });
      return checkArticles(tokens, checker.lexicon, spec).length;
    };
    assert.ok(spec.examples.wrong.every((example) => find(example.text) === 1));
    assert.ok(spec.examples.right.every((text) => find(text) === 0));
  });
});
