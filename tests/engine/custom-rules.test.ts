/** Tests for the extra rules in `rules/custom/rules.json` (section 6 of the design). */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { TextChecker } from "../../src/engine/document.ts";
import { STARTING_LEVELS, type WritingType } from "../../src/engine/writing-types.ts";
import {
  checksumOf,
  draftChecker,
  isApproved,
  problemsOf,
  PUBLISHED_PATH,
  publishedTable,
  readRules,
  toSpecs,
} from "../../scripts/custom-rules.ts";
import { loadData } from "../../scripts/load-data.ts";

const { rules } = readRules();
const checker = draftChecker(rules);

describe("the custom rules", () => {
  for (const rule of rules) {
    it(`${rule.id} gives the results of its examples`, () => {
      assert.deepEqual(problemsOf(rule, checker), []);
    });
  }

  it("are only published after approval", () => {
    const [rule] = rules;
    assert.ok(rule);
    const draft = { ...rule, approved: false };
    assert.equal(publishedTable([draft]), "");
    assert.notEqual(publishedTable([{ ...draft, approved: true, checksum: checksumOf(draft) }]), "");
  });

  it("lose their approval when they change", () => {
    const [rule] = rules;
    assert.ok(rule);
    const approved = { ...rule, approved: true, checksum: checksumOf(rule) };
    assert.ok(isApproved(approved));
    assert.ok(!isApproved({ ...approved, explanation: "Something else." }));
  });

  it("are published as they are now", () => {
    const published = readFileSync(PUBLISHED_PATH, "utf8").replaceAll("\r\n", "\n");
    assert.equal(published, publishedTable(rules));
  });

  it("give the required results for the sample passage (section 9 of the requirements)", () => {
    const source = [
      "I just want the old-age checkers before this whole AI bullshits start invading the world " +
        "like locust passing through the field.",
      "You'd just wonder, if they write those webpage ads lines with AI, who checks them.",
      "They have several tiers, free plan is correctly, paid plan has something about rephrasing, " +
        "and there's no way they don't have LLM to do the rephrasing, " +
        "but then if they have AI for that, what else they might use AI for?",
      "Are their free plan really as AI-free as they claim it to be?",
      "The fortunate thing out of all those misfortune: I just remembered I'm also an engineer.",
      "I can create a checker and know with confident that it would work.",
    ].join("\n\n");
    const { issues } = new TextChecker(loadData()).check(source, {
      variant: "auto",
      levels: STARTING_LEVELS.email,
    });
    const required: [string, string, string][] = [
      ["bullshits", "error", "bullshit"],
      ["locust", "possible", "locusts"],
      ["ads", "possible", "ad"],
      ["correctly", "possible", "correct"],
      ["LLM", "possible", "an LLM"],
      ["they might", "possible", "might they"],
      ["Are", "error", "Is"],
      ["misfortune", "error", "misfortunes"],
      ["confident", "error", "confidence"],
    ];
    for (const [marked, confidence, fix] of required) {
      const issue = issues.find(({ start, end }) => source.slice(start, end) === marked);
      assert.ok(issue, marked);
      assert.deepEqual([issue.confidence, issue.suggestions[0]?.label], [confidence, fix], marked);
    }
  });

  it("follow the writing type", () => {
    const texts = new TextChecker(loadData());
    const find = (source: string, type: WritingType): string[] => {
      const { issues } = texts.check(source, { variant: "auto", levels: STARTING_LEVELS[type] });
      return issues
        .filter(({ ruleId }) => /^CUSTOM_(MISSING_IT|QUESTION_ORDER|VERY_VERB|COMMA_SPLICE|YES_NO_COMMA|LESS_THAN)/.test(ruleId))
        .map(({ confidence }) => confidence);
    };
    assert.deepEqual(find("Is very difficult to learn English.", "fiction"), []);
    assert.deepEqual(find("Is very difficult to learn English.", "email"), ["possible"]);
    assert.deepEqual(find('"Is very difficult to learn English." He sighed.', "email"), []);
    assert.deepEqual(find("Why you are late?", "fiction"), []);
    assert.deepEqual(find("Why you are late?", "email"), ["possible"]);
    assert.deepEqual(find("I very like this book.", "fiction"), []);
    assert.deepEqual(find("I very like this book.", "email"), ["possible"]);
    assert.deepEqual(find("It was late, he left.", "fiction"), ["possible"]);
    assert.deepEqual(find("Yes I know.", "fiction"), []);
    assert.deepEqual(find("Yes I know.", "email"), ["possible"]);
    assert.deepEqual(find("Less than ten people came.", "fiction"), ["possible"]);
    assert.deepEqual(find("Less than ten people came.", "email"), ["possible"]);
  });

  it("only suspect rare words that are neither names nor listed", () => {
    const [spec] = rules.filter(({ id }) => id === "CUSTOM_RARE_WORD").flatMap(toSpecs);
    assert.ok(spec);
    const texts = new TextChecker({ ...loadData(), customRules: [spec] });
    const find = (source: string, words?: Set<string>): string[] => {
      return texts
        .check(source, { variant: "en-US", ...(words && { words }) })
        .issues.filter(({ ruleId }) => ruleId === spec.id)
        .map(({ suggestions }) => suggestions[0]!.label);
    };
    assert.deepEqual(find("Currant plans are good."), ["Current"]);
    assert.deepEqual(find("We met Currant there."), []);
    assert.deepEqual(find("They moaned and winced."), []);
    // The personal dictionary settles it too.
    assert.deepEqual(find("We ate a currant bun."), ["current"]);
    assert.deepEqual(find("We ate a currant bun.", new Set(["currant"])), []);
  });

  it("can be limited to American or British English", () => {
    const limited = rules.filter(({ variant }) => variant !== undefined).flatMap(toSpecs);
    const texts = new TextChecker({ ...loadData(), customRules: limited });
    const find = (source: string, variant: "auto" | "en-US" | "en-GB"): string[] =>
      texts
        .check(source, { variant })
        .issues.filter(({ ruleId }) => /^CUSTOM_TOWARDS?_/.test(ruleId))
        .map(({ suggestions }) => suggestions[0]!.label);
    assert.deepEqual(find("He walked towards her.", "en-US"), ["toward"]);
    assert.deepEqual(find("He walked towards her.", "en-GB"), []);
    assert.deepEqual(find("He walked toward her.", "en-GB"), ["towards"]);
    // Without any American or British spelling, both are fine.
    assert.deepEqual(find("He walked towards her.", "auto"), []);
    assert.deepEqual(find("My favorite color is gray. He walked towards her.", "auto"), ["toward"]);
  });

  it("do not flag tricky but correct sentences", () => {
    const sentences = [
      "I hope you had fun last night.",
      "He is tired after last night.",
      "You are family.",
      "He turned demon.",
      "They found motel after motel.",
      "This always happens.",
      "Were my brother here, he would laugh.",
      "Are my brother and I in trouble?",
      "It smells like wolf.",
      "His voice was perfectly calm.",
      "What you want is up to you.",
      "You know what I would do?",
      "Is all well?",
      "It takes less than five minutes.",
      "Many work in the city.",
      "A number of space ships landed.",
      "He has many food allergies.",
      "He knew that stories have an end.",
      "None of that works.",
      "However he tried, it stayed closed.",
      "No one came.",
      "She left when he arrived.",
      "The family are at home.",
      "The poor have no choice.",
      "Somebody help me!",
      "Another few minutes passed.",
      "She leaned back in the chair, her eyes closed.",
      "He looked angrily at her.",
      "They closed the light wooden door.",
      "He is Angel of the Lord.",
      "I am angel of the Lord.",
    ];
    for (const text of sentences) {
      const found = checker.check(text, "en-US").filter(({ ruleId }) => {
        return rules.some(({ id }) => ruleId.startsWith(id));
      });
      assert.deepEqual(found, [], text);
    }
  });
});