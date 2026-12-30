/** Test every rule on its own examples (Q1). This takes about a minute. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { Checker } from "../../src/engine/checker.ts";
import { TextChecker } from "../../src/engine/document.ts";
import { NEUTRAL_LEVELS } from "../../src/engine/writing-types.ts";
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

  it("passes the examples of the checks that are program code", () => {
    const textChecker = new TextChecker(data);
    // Switch on only the group that is tested, because others may overlap.
    for (const { id, examples, group } of data.builtInChecks) {
      const levels = { ...NEUTRAL_LEVELS, ...(group && { [group]: "normal" }) };
      const check = (text: string) => textChecker.check(text, { variant: "auto", levels }).issues;
      const find = (text: string) => check(text).filter(({ ruleId }) => ruleId === id);
      for (const { text, marker, corrections } of examples.wrong) {
        // A LanguageTool rule may report the same mistake instead.
        const same = check(text).find(({ start, end }) => start === marker![0] && end === marker![1]);
        const issue = find(text)[0] ?? same;
        assert.ok(issue, `${id} did not flag: ${text}`);
        assert.deepEqual([issue.start, issue.end], marker, `${id}: ${text}`);
        assert.equal(issue.suggestions[0]?.label, corrections?.[0], `${id}: ${text}`);
      }
      for (const text of examples.right) {
        assert.deepEqual(find(text).map((i) => text.slice(i.start, i.end)), [], `${id}: ${text}`);
      }
    }
  });
});
