/**
 * Count the false alarms in correct, human-written texts (Q3).
 *
 * Usage:
 *   npm.cmd run false-alarms                 the texts for tuning
 *   npm.cmd run false-alarms -- --final      the texts kept aside
 *   npm.cmd run false-alarms -- --details    also list every alarm
 *
 * Use --final only to measure, never to improve the engine. Otherwise it no
 * longer shows how the engine does on new texts.
 */

import { Checker } from "../src/engine/checker.ts";
import type { Confidence } from "../src/engine/types.ts";
import { readCorrectTexts } from "./correct-texts.ts";
import { loadData } from "./load-data.ts";

const CONTEXT = 45;
const isFinal = process.argv.includes("--final");
const showDetails = process.argv.includes("--details");

const checker = new Checker(loadData());
const totals = new Map<string, { words: number; error: number; possible: number }>();
const rules = new Map<string, Record<Confidence, number>>();
for (const { id, kind, text, words } of readCorrectTexts(isFinal ? "final" : "tuning")) {
  for (const key of [kind, "all"]) {
    const total = totals.get(key) ?? { words: 0, error: 0, possible: 0 };
    totals.set(key, total);
    total.words += words;
  }
  for (const issue of checker.check(text, "en-US")) {
    totals.get(kind)![issue.confidence]++;
    totals.get("all")![issue.confidence]++;
    const count = rules.get(issue.ruleId) ?? { error: 0, possible: 0 };
    count[issue.confidence]++;
    rules.set(issue.ruleId, count);
    if (showDetails) {
      const before = text.slice(Math.max(0, issue.start - CONTEXT), issue.start);
      const marked = text.slice(issue.start, issue.end);
      const after = text.slice(issue.end, issue.end + CONTEXT);
      const place = `${before}[${marked}]${after}`.replace(/\s+/g, " ");
      const fixes = issue.suggestions.slice(0, 2).join(" / ");
      console.log(`${issue.confidence}\t${issue.ruleId}\t${id}\t${place}\t${fixes}`);
    }
  }
}

console.log("alarms per 1,000 words:");
for (const [kind, { words, error, possible }] of totals) {
  const rate = (count: number): string => ((1000 * count) / words).toFixed(2);
  console.log(
    `  ${kind.padEnd(14)} ${String(words).padStart(7)} words` +
      `  error ${rate(error)} (${error})  possible ${rate(possible)} (${possible})`,
  );
}
console.log("rules with the most errors:");
const sorted = [...rules].sort((a, b) => b[1].error - a[1].error);
for (const [rule, { error, possible }] of sorted.slice(0, 25)) {
  console.log(`  ${error} error, ${possible} possible: ${rule}`);
}
