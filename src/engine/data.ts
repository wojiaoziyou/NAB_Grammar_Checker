/** Turn the contents of the data files into the engine's data. */

import type { Additions, EngineData, RuleStatus } from "./types.ts";

const PROCESSED = "data/processed/";
export const RULE_STATUS = `${PROCESSED}rule-status.tsv`;

function readRuleStatus(table: string): Map<string, RuleStatus> {
  const rows = table.split("\n").slice(1).filter((line) => line !== "");
  return new Map(
    rows.map((line) => line.split("\t")).map(([rule, status]) => [rule!, status as RuleStatus]),
  );
}

/**
 * Collect everything the engine needs.
 *
 * `read` returns the contents of a file in the project folder. In the finished
 * page the files are part of the page. `allRules` ignores earlier rule tests.
 */
export function readData(read: (path: string) => string, allRules = false): EngineData {
  const table = (name: string): string => read(PROCESSED + name);
  const rows = <T>(name: string): T[] => {
    const lines = table(name).split("\n").filter((line) => line !== "");
    return lines.map((line) => JSON.parse(line) as T);
  };
  return {
    wordForms: table("word-forms.tsv"),
    neverSuggested: table("never-suggested.tsv"),
    roleCounts: table("role-counts.tsv"),
    wordFrequency: table("word-frequency.tsv"),
    articles: table("articles.tsv"),
    oldWords: table("old-words.tsv"),
    multiwords: table("multiwords.tsv"),
    spelling: {
      "en-US": table("spelling-en-US.txt"),
      "en-GB": table("spelling-en-GB.txt"),
    },
    spellingPhrases: {
      "en-US": table("spelling-phrases-en-US.txt"),
      "en-GB": table("spelling-phrases-en-GB.txt"),
    },
    spellingVariants: table("spelling-variants.txt"),
    usGb: table("us-gb.tsv"),
    contractions: table("contractions.tsv"),
    replacements: table("replacements.tsv"),
    properNames: table("proper-names.txt"),
    contextWords: rows("context-words.jsonl"),
    grammarRules: rows("grammar-rules.jsonl"),
    customRules: rows("custom-rules.jsonl"),
    roleRules: rows("role-rules.jsonl"),
    sentenceRules: rows("sentence-rules.jsonl"),
    builtInChecks: JSON.parse(read("rules/built-in.json")).checks,
    vocabulary: JSON.parse(read("rules/custom/vocabulary.json")),
    ruleStatus: allRules ? new Map() : readRuleStatus(read(RULE_STATUS)),
  };
}

/** Leave out the rules or the words that this project added. */
export function withAdditions(data: EngineData, additions: Additions): EngineData {
  const { customRules, customVocabulary } = additions;
  return {
    ...data,
    customRules: customRules ? data.customRules : [],
    // A check that is program code is off without its texts.
    builtInChecks: data.builtInChecks.filter(({ id }) => customRules || !id.startsWith("CUSTOM_")),
    vocabulary: customVocabulary ? data.vocabulary : { words: [], typos: [] },
  };
}
