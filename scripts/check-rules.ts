/**
 * Test every rule on its own examples and limit the ones that fail.
 *
 * Run this after `build_data.py` or after changing the engine:
 *   npm.cmd run check-rules
 *   npm.cmd run check-rules -- --details   also list every problem
 */

import { writeFileSync } from "node:fs";

import { Checker } from "../src/engine/checker.ts";
import { loadData, RULE_STATUS_PATH } from "./load-data.ts";
import { judge, type RuleResult, statusTable, testRule } from "./rule-tests.ts";

function showProblems(result: RuleResult): void {
  const { id } = result;
  for (const text of result.falseAlarms) console.log(`FALSE ALARM ${id}: ${text}`);
  for (const text of result.missed) console.log(`MISSED ${id}: ${text}`);
  for (const { text, expected, actual } of result.otherSuggestions) {
    console.log(`SUGGESTION ${id}: ${text} | ${expected.join(", ")} | ${actual.join(", ")}`);
  }
}

const data = loadData(true);
const checker = new Checker(data);
const results = data.grammarRules.map((rule) => testRule(checker, rule));
writeFileSync(RULE_STATUS_PATH, statusTable(results));
if (process.argv.includes("--details")) results.forEach(showProblems);

const count = (status: string): number =>
  results.filter((result) => judge(result)?.status === status).length;
const sum = (value: (result: RuleResult) => number): number =>
  results.reduce((total, result) => total + value(result), 0);
console.log(`rules: ${results.length}`);
console.log(`  limited to "possible issue": ${count("possible")}`);
console.log(`  switched off: ${count("off")}`);
console.log(`incorrect examples: ${sum((r) => r.wrongTotal)}`);
console.log(`  missed: ${sum((r) => r.missed.length)}`);
console.log(`  with other suggestions than expected: ${sum((r) => r.otherSuggestions.length)}`);
console.log(`correct examples: ${sum((r) => r.rightTotal)}`);
console.log(`  flagged by mistake: ${sum((r) => r.falseAlarms.length)}`);
