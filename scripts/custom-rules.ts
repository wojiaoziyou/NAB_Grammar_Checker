/**
 * The extra rules in `rules/custom/rules.json`: check, approve and publish them.
 *
 * Usage:
 *   npm.cmd run custom-rules                     check all, publish the approved ones
 *   npm.cmd run custom-rules -- approve ID ...   approve rules as they are now
 *   npm.cmd run custom-rules -- reject ID ...    take an approval back
 *   npm.cmd run custom-rules -- evidence [ID]    show what each rule finds in correct texts
 *
 * Only the developer approves rules (T4). An approval belongs to the exact
 * contents of a rule, so it ends when anything in the rule changes.
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { Checker } from "../src/engine/checker.ts";
import type { CheckGroup } from "../src/engine/writing-types.ts";
import type {
  Confidence,
  GrammarRuleSpec,
  PatternSpec,
  RareWordSpec,
  TextPart,
  Variant,
  WrongExample,
} from "../src/engine/types.ts";
import { describePlace, readCorrectTexts } from "./correct-texts.ts";
import { PROCESSED_DIR, loadData, PROJECT_DIR } from "./load-data.ts";
import { corrected } from "./rule-tests.ts";

const RULES_PATH = join(PROJECT_DIR, "rules", "custom", "rules.json");
export const PUBLISHED_PATH = join(PROCESSED_DIR, "custom-rules.jsonl");
const SOURCE = "Custom rule by the developer of NAB Grammar Checker";

/** An AI draft, a rule by the developer, or a draft that the developer took over. */
const ORIGINS = ["ai-drafted", "developer", "NAB custom addition"];

interface CustomPattern {
  pattern: PatternSpec;
  not_when?: PatternSpec[];
  suggestions?: TextPart[][];
}

export interface CustomRule {
  id: string;
  name: string;
  /** The requirement it belongs to, such as C8. */
  check: string;
  category: string;
  confidence: Confidence;
  group?: CheckGroup;
  /** Only for American or only for British English. */
  variant?: Variant;
  /** One of `ORIGINS`. */
  origin: string;
  explanation: string;
  /** A page about this mistake that was written by people. */
  reference?: string;
  patterns: CustomPattern[];
  /** Compares how common words are, instead of patterns. */
  rare_word?: RareWordSpec;
  wrong: WrongExample[];
  right: string[];
  approved: boolean;
  /** Belongs to the approved contents. */
  checksum?: string;
}

interface RulesFile {
  about: string;
  rules: CustomRule[];
}

export function readRules(): RulesFile {
  return JSON.parse(readFileSync(RULES_PATH, "utf8")) as RulesFile;
}

export function checksumOf(rule: CustomRule): string {
  const { approved: _approved, checksum: _checksum, ...contents } = rule;
  return createHash("sha256").update(JSON.stringify(contents)).digest("hex").slice(0, 16);
}

export function isApproved(rule: CustomRule): boolean {
  return rule.approved === true && rule.checksum === checksumOf(rule);
}

/** Turn a rule into one engine rule for each of its patterns. */
export function toSpecs(rule: CustomRule): GrammarRuleSpec[] {
  const { id, name, check, category, confidence, group, variant, explanation, rare_word } = rule;
  const shared = {
    name, check, category, confidence,
    ...(group && { group }),
    ...(variant && { variant }),
    message: [explanation],
    source: SOURCE,
    examples: { wrong: [], right: [] },
  };
  if (rare_word !== undefined) return [{ id, ...shared, rare_word }];
  return rule.patterns.map((one, index) => ({ id: `${id}[${index + 1}]`, ...shared, ...one }));
}

/** Return everything that keeps a rule from being used (T4, T6). */
export function problemsOf(rule: CustomRule, checker: Checker): string[] {
  const problems: string[] = [];
  if (!/^CUSTOM_[A-Z_]+$/.test(rule.id)) problems.push("the id must start with CUSTOM_");
  if (!ORIGINS.includes(rule.origin)) problems.push("it has no origin");
  if ((rule.explanation ?? "").trim() === "") problems.push("it has no explanation");
  if (!rule.wrong?.length || !rule.right?.length) problems.push("it needs both kinds of examples");
  const positions = rule.patterns.flatMap(({ pattern, not_when = [] }) => {
    return [pattern, ...not_when].flatMap(({ textunits }) => textunits);
  });
  if (positions.some((item) => "or" in item && Object.keys(item).length > 1)) {
    problems.push('conditions beside "or" are ignored, so they belong inside one of its options');
  }
  if (problems.length > 0) return problems;

  const ids = toSpecs(rule).map((spec) => spec.id);
  const find = (text: string) => ids.flatMap((id) => checker.checkRule(text, id, rule.variant ?? "en-US"));
  for (const example of rule.wrong) {
    const { text, marker, corrections = [] } = example;
    const [issue] = find(text);
    if (issue === undefined) {
      problems.push(`misses: ${text}`);
      continue;
    }
    const marked = text.slice(...(marker ?? [0, 0]));
    const found = text.slice(issue.start, issue.end);
    if (found !== marked) problems.push(`marks "${found}" instead of "${marked}": ${text}`);
    if (issue.suggestions.join("|") !== corrections.join("|")) {
      problems.push(`suggests "${issue.suggestions.join("|")}": ${text}`);
    }
    const fixed = corrections.length > 0 ? corrected(example) : null;
    if (fixed !== null && find(fixed).length > 0) problems.push(`flags its correction: ${fixed}`);
  }
  for (const text of rule.right) if (find(text).length > 0) problems.push(`flags: ${text}`);
  return problems;
}

/** Return a checker that knows all rules, also the drafts. For tests only. */
export function draftChecker(rules: readonly CustomRule[]): Checker {
  return new Checker({ ...loadData(), customRules: rules.flatMap(toSpecs) });
}

/** Return the contents of `custom-rules.jsonl`: the approved rules only. */
export function publishedTable(rules: readonly CustomRule[]): string {
  const specs = rules.filter(isApproved).flatMap(toSpecs);
  return specs.map((spec) => `${JSON.stringify(spec)}\n`).join("");
}

function showEvidence(rules: readonly CustomRule[], checker: Checker): void {
  const texts = readCorrectTexts("tuning");
  const words = texts.reduce((sum, text) => sum + text.words, 0);
  for (const rule of rules) {
    const places: string[] = [];
    for (const { text } of texts) {
      for (const block of text.split("\n\n")) {
        for (const { id } of toSpecs(rule)) {
          for (const issue of checker.checkRule(block, id, rule.variant ?? "en-US")) {
            const fixes = issue.suggestions.join(" | ");
            places.push(`${id}: ${describePlace(block, issue)} -> ${fixes}`);
          }
        }
      }
    }
    console.log(`${rule.id}: ${places.length} in ${words} words of correct text`);
    for (const place of places) console.log(`    ${place}`);
  }
}

function main(): void {
  const [command, ...ids] = process.argv.slice(2);
  const file = readRules();
  const unknown = ids.filter((id) => !file.rules.some((rule) => rule.id === id));
  if (unknown.length > 0) throw new Error(`no such rule: ${unknown.join(", ")}`);
  const checker = draftChecker(file.rules);
  const chosen = file.rules.filter(({ id }) => ids.length === 0 || ids.includes(id));
  if (command === "evidence") return showEvidence(chosen, checker);

  const problems = new Map(file.rules.map((rule) => [rule.id, problemsOf(rule, checker)]));
  for (const [id, found] of problems) for (const text of found) console.log(`${id} ${text}`);
  if (command === "approve" || command === "reject") {
    if (ids.length === 0) throw new Error(`name the rules to ${command}`);
    for (const rule of chosen) {
      if (command === "approve" && problems.get(rule.id)!.length > 0) {
        throw new Error(`${rule.id} still has problems`);
      }
      rule.approved = command === "approve";
      if (rule.approved) rule.checksum = checksumOf(rule);
      else delete rule.checksum;
    }
  }
  for (const rule of file.rules) {
    if (!rule.approved || isApproved(rule)) continue;
    console.log(`${rule.id} was changed after its approval, so it is off until it is approved again`);
    rule.approved = false;
    delete rule.checksum;
  }
  writeFileSync(RULES_PATH, `${JSON.stringify(file, null, 2)}\n`);
  writeFileSync(PUBLISHED_PATH, publishedTable(file.rules));
  for (const rule of file.rules) console.log(`${isApproved(rule) ? "on   " : "draft"} ${rule.id}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
