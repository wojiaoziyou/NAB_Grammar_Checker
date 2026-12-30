/** Test every grammar rule against its own examples. */

import type { Checker } from "../src/engine/checker.ts";
import type { GrammarRuleSpec, RuleStatus } from "../src/engine/types.ts";

/** Up to this share of false alarms, a rule is still useful as a hint. */
const MAX_FALSE_ALARMS = 0.1;

export interface RuleResult {
  id: string;
  category: string;
  wrongTotal: number;
  rightTotal: number;
  /** Incorrect examples the rule did not flag. */
  missed: string[];
  /** Correct texts the rule flagged. */
  falseAlarms: string[];
  /** Flagged examples with other suggestions than the rule's author expects. */
  otherSuggestions: { text: string; expected: string[]; actual: string[] }[];
}

/** Return the example with its first correction applied, or null without one. */
export function corrected(example: {
  text: string;
  marker?: [number, number];
  corrections?: string[];
}): string | null {
  if (example.marker === undefined || example.corrections === undefined) return null;
  const [start, end] = example.marker;
  return example.text.slice(0, start) + example.corrections[0] + example.text.slice(end);
}

export function testRule(checker: Checker, rule: GrammarRuleSpec): RuleResult {
  const variant = rule.variant ?? "en-US";
  const result: RuleResult = {
    id: rule.id,
    category: rule.category,
    wrongTotal: rule.examples.wrong.length,
    rightTotal: 0,
    missed: [],
    falseAlarms: [],
    otherSuggestions: [],
  };
  const correctTexts = [...rule.examples.right];
  for (const example of rule.examples.wrong) {
    const issues = checker.checkRule(example.text, rule.id, variant);
    if (issues.length === 0) {
      result.missed.push(example.text);
    } else if (example.corrections !== undefined) {
      const expected = example.corrections;
      const isExpected = issues.some(
        ({ suggestions }) =>
          suggestions.toSorted().join("|") === expected.toSorted().join("|"),
      );
      if (!isExpected) {
        const actual = issues[0]!.suggestions;
        result.otherSuggestions.push({ text: example.text, expected, actual });
      }
    }
    const fixed = corrected(example);
    if (fixed !== null) correctTexts.push(fixed);
  }
  result.rightTotal = correctTexts.length;
  for (const text of correctTexts) {
    if (checker.checkRule(text, rule.id, variant).length > 0) {
      result.falseAlarms.push(text);
    }
  }
  return result;
}

export interface Verdict {
  status: RuleStatus;
  reason: string;
  example: string;
}

/**
 * Return how a rule must be limited, or null if it can be used as it is.
 *
 * Missing some of its examples is acceptable, but false alarms are not.
 */
export function judge(result: RuleResult): Verdict | null {
  const { falseAlarms, missed, wrongTotal, rightTotal } = result;
  if (missed.length === wrongTotal) {
    return { status: "off", reason: "misses all of its examples", example: missed[0]! };
  }
  if (falseAlarms.length === 0) return null;
  return {
    status: falseAlarms.length / rightTotal > MAX_FALSE_ALARMS ? "off" : "possible",
    reason: `flags ${falseAlarms.length} of ${rightTotal} correct texts`,
    example: falseAlarms[0]!,
  };
}

/** Return the contents of `rule-status.tsv` for these results. */
export function statusTable(results: readonly RuleResult[]): string {
  const lines = ["rule\tstatus\treason\texample"];
  for (const result of results) {
    const verdict = judge(result);
    if (verdict === null) continue;
    const example = verdict.example.replace(/\s+/g, " ").trim();
    lines.push([result.id, verdict.status, verdict.reason, example].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}
