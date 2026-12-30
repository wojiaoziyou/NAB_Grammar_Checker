/** Tests for the writing types (section 7 of the requirements). */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TextChecker } from "../../src/engine/document.ts";
import {
  type Levels,
  NEUTRAL_LEVELS,
  STARTING_LEVELS,
  type TypeCheck,
  WRITING_TYPES,
} from "../../src/engine/writing-types.ts";
import { loadData, readProjectFile } from "../../scripts/load-data.ts";

const checker = new TextChecker(loadData());

/** List issues as "word", with "?" for possible issues. */
function find(source: string, levels: Levels): string[] {
  return checker
    .check(source, { variant: "auto", levels })
    .issues.map(({ start, end, confidence }) => {
      return source.slice(start, end) + (confidence === "possible" ? "?" : "");
    });
}

describe("the writing types", () => {
  it("start with the values of the requirements", () => {
    const rows: Record<string, TypeCheck> = {
      "Sentence fragments": "fragment",
      "Grammar inside quoted dialogue": "dialogue",
      "Informal words (gonna, ain't)": "informal",
      "Contractions (don't)": "contraction",
      "Tense conflicts": "tense",
    };
    const text = readProjectFile("docs/REQUIREMENTS.md");
    for (const [name, check] of Object.entries(rows)) {
      const line = text.split("\n").find((one) => one.startsWith(`| ${name} |`));
      assert.ok(line, name);
      const values = line.split("|").slice(2, -1).map((value) => value.trim().toLowerCase());
      assert.deepEqual(values, WRITING_TYPES.map((type) => STARTING_LEVELS[type][check]), name);
    }
  });

  it("excuse grammar in speech, but no typos", () => {
    const text = 'She don\'t know. "She don\'t recieve a apple," he said.';
    assert.deepEqual(find(text, STARTING_LEVELS.fiction), ["don't", "don't?", "recieve", "a"]);
    assert.deepEqual(find(text, STARTING_LEVELS.blog), ["don't", "don't", "recieve", "a"]);
    const off = { ...NEUTRAL_LEVELS, dialogue: "off" } as const;
    assert.deepEqual(find(text, off), ["don't", "recieve", "a"]);
  });

  it("know speech over several paragraphs", () => {
    const text = '"He go home.\n\n"She don\'t," he said. She don\'t.';
    assert.deepEqual(find(text, STARTING_LEVELS.fiction).slice(-2), ["don't?", "don't"]);
    const open = '"It rained.\n\nShe don\'t care.\n\nIt was late." She don\'t.';
    assert.deepEqual(find(open, STARTING_LEVELS.fiction), ["don't?", "don't"]);
  });

  it("find incomplete sentences only in normal paragraphs", () => {
    const fragment = "Because he was a great musician.";
    assert.deepEqual(find(fragment, STARTING_LEVELS.blog), ["Because?"]);
    assert.deepEqual(find(fragment, STARTING_LEVELS.fiction), []);
    for (const text of [`# ${fragment}`, `- ${fragment}`, `"${fragment}" he said.`]) {
      assert.deepEqual(find(text, STARTING_LEVELS.blog), [], text);
    }
  });

  it("find informal words and contractions", () => {
    const text = "I'm gonna go. She ain't here.";
    assert.deepEqual(find(text, STARTING_LEVELS.fiction), []);
    assert.deepEqual(find(text, STARTING_LEVELS.email), ["gonna?", "ain't?"]);
    assert.deepEqual(find(text, STARTING_LEVELS.academic), ["I'm?", "gonna?", "ain't?"]);
  });
});

describe("contractions", () => {
  const { academic } = STARTING_LEVELS;
  const fixes = (text: string): string[] =>
    checker.check(text, { variant: "auto", levels: academic }).issues
      .filter(({ ruleId }) => /CONTRACTIONS|AINT/.test(ruleId))
      .map(({ suggestions }) => suggestions.map(({ label }) => label).join("|"));

  it("get the full form that fits", () => {
    const expected: Record<string, string[]> = {
      "We won't go, and they shan't.": ["will not", "shall not"],
      "He'd gone. He'd like it.": ["He had|He would", "He would|He had"],
      "It's been long. It's late.": ["It has|It is", "It is|It has"],
      "Let's see what they're doing.": ["Let us", "they are"],
      "Why didn't he come? Don't you know?": ["did he not", "Do you not"],
      "Isn't the sea blue?": [""],
      "They ain't here. He ain't seen it.": ["aren't|haven't", "hasn't|isn't"],
    };
    for (const [text, full] of Object.entries(expected)) assert.deepEqual(fixes(text), full, text);
  });

  it("are not possessives", () => {
    assert.deepEqual(fixes("Tom's dog and the dogs' bowls are in Anna's house."), []);
  });
});
