/**
 * Measure the speed of the engine and the accuracy of its word roles.
 *
 * Usage: npm.cmd run measure
 *
 * The texts are the ones kept aside, see `correct-texts.ts`.
 */

import { performance } from "node:perf_hooks";

import { TextChecker } from "../src/engine/document.ts";
import { RoleGuesser } from "../src/engine/guess.ts";
import type { Reading } from "../src/engine/lexicon.ts";
import { SENTENCE_START, Textunit } from "../src/engine/textunits.ts";
import { type LabelledWord, readCorrectTexts } from "./correct-texts.ts";
import { loadData } from "./load-data.ts";

const TARGET_WORDS = 5000;
const UNKNOWN: Reading[] = [{ lemma: null, tag: null }];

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

const data = loadData();
const texts = readCorrectTexts("final");
const [checker, startTime] = timed(() => new TextChecker(data));
console.log(`start the engine: ${seconds(startTime)}`);

const sentences = texts.flatMap(({ text }) => text.split("\n\n"));
let next = 0;
for (let round = 1; round <= 4; round++) {
  const [text, after] = takeText(sentences, next, TARGET_WORDS);
  next = after;
  const [issues, time] = timed(() => checker.check(text).issues);
  const label = round === 1 ? "first check" : `new text ${round - 1}`;
  console.log(`${label}, ${TARGET_WORDS} words: ${seconds(time)}, ${issues.length} issues`);
  if (round === 4) {
    const place = Math.floor(text.length / 2);
    const changed = `${text.slice(0, place)}x${text.slice(place)}`;
    const [, recheck] = timed(() => checker.check(changed));
    console.log(`recheck after one change: ${seconds(recheck)}`);
  }
}

/** Names count as nouns, and "to" as one role, because phrases treat them alike. */
function simplify({ word, tag }: LabelledWord): string {
  if (word.toLowerCase() === "to") return "TO";
  return tag.replace(/^NNP/, "NN");
}

const guesser = new RoleGuesser(checker.checker.lexicon);
let words = 0;
let correct = 0;
let certain = 0;
let certainCorrect = 0;
for (const sentence of texts.flatMap((text) => text.sentences)) {
  const textunits = sentence.map(({ word }) => {
    const text = word.replaceAll("’", "'");
    const known = checker.checker.lexicon.lookUp(text);
    return new Textunit(text, 0, text.length, true, known.length > 0 ? known : UNKNOWN);
  });
  const start = new Textunit("", 0, 0, false, [{ lemma: null, tag: SENTENCE_START }]);
  const roles = guesser.guess([start, ...textunits]).slice(1);
  sentence.forEach((labelled, index) => {
    if (!/[\p{L}\p{N}]/u.test(labelled.word)) return;
    const role = roles[index]!;
    const isCorrect = simplify({ ...labelled, tag: role.tag }) === simplify(labelled);
    words++;
    if (isCorrect) correct++;
    if (role.certain) certain++;
    if (role.certain && isCorrect) certainCorrect++;
  });
}
const percent = (part: number, whole: number): string =>
  `${((100 * part) / whole).toFixed(1)}%`;
console.log(`word roles that match the human labels: ${percent(correct, words)}`);
console.log(
  `marked as certain: ${percent(certain, words)}, of which correct: ` +
    percent(certainCorrect, certain),
);
