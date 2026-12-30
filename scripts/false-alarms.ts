/**
 * Count the false alarms in correct, human-written texts (Q3).
 *
 * Even published texts have mistakes. The verdicts in `tests/false-alarms-*.tsv`
 * say which of the reported errors are real mistakes. Curly quotation marks and
 * "…" are left out, because these texts use them on purpose.
 *
 * Usage:
 *   npm.cmd run false-alarms                 the texts for tuning
 *   npm.cmd run false-alarms -- --final      the texts kept aside
 *   npm.cmd run false-alarms -- --details    also list every alarm
 *
 * Use --final only to measure, never to improve the engine. Otherwise it no
 * longer shows how the engine does on new texts.
 */

import { TextChecker } from "../src/engine/document.ts";
import { ENGLISH_MARKS_ID } from "../src/engine/signs.ts";
import type { Confidence } from "../src/engine/types.ts";
import { describePlace, readCorrectTexts, readVerdicts } from "./correct-texts.ts";
import { loadData } from "./load-data.ts";

const isFinal = process.argv.includes("--final");
const showDetails = process.argv.includes("--details");

const checker = new TextChecker(loadData());
const set = isFinal ? "final" : "tuning";
const verdicts = readVerdicts(set);
interface Total {
  words: number;
  error: number;
  possible: number;
  falseAlarm: number;
}
const totals = new Map<string, Total>();
const rules = new Map<string, Record<Confidence, number>>();
for (const { id, kind, text, words } of readCorrectTexts(set)) {
  for (const key of [kind, "all"]) {
    const total = totals.get(key) ?? { words: 0, error: 0, possible: 0, falseAlarm: 0 };
    totals.set(key, total);
    total.words += words;
  }
  for (const issue of checker.check(text).issues) {
    if (issue.ruleId === ENGLISH_MARKS_ID) continue;
    totals.get(kind)![issue.confidence]++;
    totals.get("all")![issue.confidence]++;
    const place = describePlace(text, issue);
    const verdict = verdicts.get(`${issue.ruleId}\t${id}\t${place}`) ?? "not judged";
    if (issue.confidence === "error" && verdict !== "real mistake") {
      totals.get(kind)!.falseAlarm++;
      totals.get("all")!.falseAlarm++;
    }
    const count = rules.get(issue.ruleId) ?? { error: 0, possible: 0 };
    count[issue.confidence]++;
    rules.set(issue.ruleId, count);
    if (showDetails) {
      const fixes = issue.suggestions.slice(0, 2).map(({ label }) => label).join(" / ");
      const label = issue.confidence === "error" ? verdict : "possible";
      console.log(`${label}\t${issue.ruleId}\t${id}\t${place}\t${fixes}`);
    }
  }
}

console.log("per 1,000 words:");
for (const [kind, { words, error, possible, falseAlarm }] of totals) {
  const rate = (count: number): string => ((1000 * count) / words).toFixed(2);
  console.log(
    `  ${kind.padEnd(14)} ${String(words).padStart(7)} words` +
      `  error ${rate(error)} (${error}), false alarms ${rate(falseAlarm)} (${falseAlarm})` +
      `  possible ${rate(possible)} (${possible})`,
  );
}
console.log("rules with the most errors:");
const sorted = [...rules].sort((a, b) => b[1].error - a[1].error);
for (const [rule, { error, possible }] of sorted.slice(0, 25)) {
  console.log(`  ${error} error, ${possible} possible: ${rule}`);
}
