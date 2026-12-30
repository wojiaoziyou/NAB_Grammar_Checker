/** Read the correct, human-written texts used to find false alarms. */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PROJECT_DIR } from "./load-data.ts";

const GUM = "data/sources/ud-english-gum-2.11/en_gum-ud-";
const PUD = "data/sources/ud-english-pud-2.11/en_pud-ud-test.conllu";
/** Transcripts of speech have fragments and slips, so they are not correct text. */
const SPOKEN = ["conversation", "vlog"];

/** "tuning" texts may be used to improve the engine, "final" ones may not. */
export type TextSet = "tuning" | "final";

export interface LabelledWord {
  word: string;
  tag: string;
}

export interface CorrectText {
  id: string;
  kind: string;
  text: string;
  words: number;
  sentences: LabelledWord[][];
}

/** Undo spaces that the corpus added inside "$1,000", "24 °C" and "'s". */
function repair(text: string): string {
  return text.replace(/([$€£]) (?=\d)/g, "$1").replace(/° (?=[CF]\b)/g, "°");
}

function readTreebank(path: string, kindOf: (id: string) => string): CorrectText[] {
  const content = readFileSync(join(PROJECT_DIR, path), "utf8");
  const texts: CorrectText[] = [];
  for (const document of content.split(/^# newdoc id = /m).slice(1)) {
    const id = document.slice(0, document.indexOf("\n")).trim();
    let text = "";
    const sentences: LabelledWord[][] = [];
    for (const block of document.split("\n\n")) {
      const sentence = /^# text = (.+)$/m.exec(block)?.[1];
      if (sentence === undefined) continue;
      if (text !== "") text += /^# newpar/m.test(block) ? "\n\n" : " ";
      text += sentence;
      const rows = block.split("\n").map((line) => line.split("\t"));
      sentences.push(
        rows
          .filter((row) => row.length === 10 && /^\d+$/.test(row[0]!))
          .map((row) => ({ word: row[1]!, tag: row[4]! })),
      );
    }
    text = repair(text);
    const words = text.split(/\s+/).length;
    texts.push({ id, kind: kindOf(id), text, words, sentences });
  }
  return texts;
}

export function readCorrectTexts(set: TextSet): CorrectText[] {
  const gumKind = (id: string): string => id.split("_")[1]!;
  const texts =
    set === "tuning"
      ? readTreebank(`${GUM}train.conllu`, gumKind)
      : [
          ...readTreebank(`${GUM}dev.conllu`, gumKind),
          ...readTreebank(`${GUM}test.conllu`, gumKind),
          ...readTreebank(PUD, () => "news and wiki"),
        ];
  return texts.filter((text) => !SPOKEN.includes(text.kind));
}

const CONTEXT = 45;

/** Show where an issue is, with the words around it. */
export function describePlace(text: string, issue: { start: number; end: number }): string {
  const before = text.slice(Math.max(0, issue.start - CONTEXT), issue.start);
  const marked = text.slice(issue.start, issue.end);
  const after = text.slice(issue.end, issue.end + CONTEXT);
  return `${before}[${marked}]${after}`.replace(/\s+/g, " ").trim();
}

/** Read which errors are real mistakes, by "rule, text and place". */
export function readVerdicts(set: TextSet): ReadonlyMap<string, string> {
  const path = join(PROJECT_DIR, `tests/false-alarms-${set}.tsv`);
  const verdicts = new Map<string, string>();
  for (const line of readFileSync(path, "utf8").trimEnd().split(/\r?\n/).slice(1)) {
    const [verdict, rule, id, place] = line.split("\t");
    verdicts.set(`${rule}\t${id}\t${place!.trim()}`, verdict!);
  }
  return verdicts;
}
