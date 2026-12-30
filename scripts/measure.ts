/**
 * Measure the speed of the engine and the accuracy of its word roles.
 *
 * Usage: npm.cmd run measure
 *
 * The text is the part of the treebank that the role counts were not made from.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import { Checker } from "../src/engine/checker.ts";
import type { Reading } from "../src/engine/lexicon.ts";
import { guessRole } from "../src/engine/phrases.ts";
import { Token } from "../src/engine/tokens.ts";
import { loadData, PROJECT_DIR } from "./load-data.ts";

const TARGET_WORDS = 5000;
const TREEBANK = "data/sources/ud-english-ewt-2.11/en_ewt-ud-dev.conllu";
const UNKNOWN: Reading[] = [{ lemma: null, tag: null }];

interface LabelledWord {
  word: string;
  tag: string;
}

const treebank = readFileSync(join(PROJECT_DIR, TREEBANK), "utf8");

function readSentences(): string[] {
  return [...treebank.matchAll(/^# text = (.+)$/gm)].map((match) => match[1]!);
}

function readLabels(): LabelledWord[][] {
  return treebank.split("\n\n").map((block) =>
    block
      .split("\n")
      .map((line) => line.split("\t"))
      .filter((fields) => fields.length === 10 && /^\d+$/.test(fields[0]!))
      .map((fields) => ({ word: fields[1]!, tag: fields[4]! })),
  );
}

/** Join sentences until there are `words` words. Returns the next index too. */
function takeText(sentences: string[], from: number, words: number): [string, number] {
  const taken: string[] = [];
  let count = 0;
  let index = from;
  while (count < words && index < sentences.length) {
    taken.push(sentences[index]!);
    count += sentences[index]!.split(/\s+/).length;
    index++;
  }
  return [taken.join("\n\n"), index];
}

function timed<T>(action: () => T): [T, number] {
  const start = performance.now();
  const result = action();
  return [result, performance.now() - start];
}

const seconds = (milliseconds: number): string => `${(milliseconds / 1000).toFixed(2)} s`;

const [data] = [loadData()];
const [checker, startTime] = timed(() => new Checker(data));
console.log(`start the engine: ${seconds(startTime)}`);

const sentences = readSentences();
let next = 0;
for (let round = 1; round <= 4; round++) {
  const [text, after] = takeText(sentences, next, TARGET_WORDS);
  next = after;
  const [issues, time] = timed(() => checker.check(text, "en-US"));
  const label = round === 1 ? "first check" : `new text ${round - 1}`;
  console.log(`${label}, ${TARGET_WORDS} words: ${seconds(time)}, ${issues.length} issues`);
  if (round === 4) {
    const place = Math.floor(text.length / 2);
    const changed = `${text.slice(0, place)}x${text.slice(place)}`;
    const [, recheck] = timed(() => checker.check(changed, "en-US"));
    console.log(`recheck after one change: ${seconds(recheck)}`);
  }
}

let words = 0;
let correct = 0;
let certain = 0;
let certainCorrect = 0;
for (const sentence of readLabels()) {
  let previous = "START";
  let beforePrevious = "";
  for (const { word, tag } of sentence) {
    const known = checker.lexicon.lookUp(word);
    const token = new Token(word, 0, word.length, true, known.length > 0 ? known : UNKNOWN);
    const role = guessRole(token, previous, beforePrevious, checker.lexicon);
    beforePrevious = previous;
    previous = role.tag;
    if (!/[\p{L}\p{N}]/u.test(word)) continue;
    words++;
    if (role.tag === tag) correct++;
    if (role.certain) certain++;
    if (role.certain && role.tag === tag) certainCorrect++;
  }
}
const percent = (part: number, whole: number): string =>
  `${((100 * part) / whole).toFixed(1)}%`;
console.log(`word roles that match the human labels: ${percent(correct, words)}`);
console.log(
  `marked as certain: ${percent(certain, words)}, of which correct: ` +
    percent(certainCorrect, certain),
);
