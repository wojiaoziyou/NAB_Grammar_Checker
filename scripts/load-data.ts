/** Read the engine's data from the project folder. Only for tests and scripts. */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { EngineData, RuleStatus } from "../src/engine/types.ts";

export const PROJECT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const GENERATED_DIR = join(PROJECT_DIR, "data", "generated");
export const RULE_STATUS_PATH = join(GENERATED_DIR, "rule-status.tsv");

function read(name: string): string {
  return readFileSync(join(GENERATED_DIR, name), "utf8");
}

function readLines<T>(name: string): T[] {
  const lines = read(name).split("\n").filter((line) => line !== "");
  return lines.map((line) => JSON.parse(line) as T);
}

function readRuleStatus(): Map<string, RuleStatus> {
  if (!existsSync(RULE_STATUS_PATH)) return new Map();
  const lines = readFileSync(RULE_STATUS_PATH, "utf8").split("\n").slice(1);
  return new Map(
    lines
      .filter((line) => line !== "")
      .map((line) => line.split("\t"))
      .map(([rule, status]) => [rule!, status as RuleStatus]),
  );
}

/** Load everything. `allRules` ignores the results of earlier rule tests. */
export function loadData(allRules = false): EngineData {
  const readRules = (...path: string[]): string =>
    readFileSync(join(PROJECT_DIR, "rules", ...path), "utf8");
  return {
    wordForms: read("word-forms.tsv"),
    neverSuggested: read("never-suggested.tsv"),
    roleCounts: read("role-counts.tsv"),
    wordFrequency: read("word-frequency.tsv"),
    articles: read("articles.tsv"),
    multiwords: read("multiwords.tsv"),
    spelling: {
      "en-US": read("spelling-en-US.txt"),
      "en-GB": read("spelling-en-GB.txt"),
    },
    spellingPhrases: {
      "en-US": read("spelling-phrases-en-US.txt"),
      "en-GB": read("spelling-phrases-en-GB.txt"),
    },
    spellingVariants: read("spelling-variants.txt"),
    usGb: read("us-gb.tsv"),
    contractions: read("contractions.tsv"),
    replacements: read("replacements.tsv"),
    properNames: read("proper-names.txt"),
    contextWords: readLines("context-words.jsonl"),
    grammarRules: readLines("grammar-rules.jsonl"),
    roleRules: readLines("role-rules.jsonl"),
    sentenceRules: readLines("sentence-rules.jsonl"),
    builtInChecks: JSON.parse(readRules("built-in.json")).checks,
    vocabulary: JSON.parse(readRules("custom", "vocabulary.json")),
    ruleStatus: allRules ? new Map() : readRuleStatus(),
  };
}
