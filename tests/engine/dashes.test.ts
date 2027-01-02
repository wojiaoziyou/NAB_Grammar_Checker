/** Tests for hyphens and dashes: "-" joins words and ranges, "--" is a dash. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { findDashes } from "../../src/engine/dashes.ts";
import { TextChecker } from "../../src/engine/document.ts";
import { loadData } from "../../scripts/load-data.ts";

/** Correct every dash in a text. */
function fix(text: string): string {
  return findDashes(text).reduceRight((fixed, { start, end, right }) => {
    return fixed.slice(0, start) + right + fixed.slice(end);
  }, text);
}

describe("dashes", () => {
  it("are two hyphens with spaces in the middle of a sentence", () => {
    const right = "I was going to say -- but he left.";
    assert.equal(fix(right), right);
    for (const dash of ["--", "— ", " — ", "—", " - ", " – ", "---", " --- ", "-- ", " --"]) {
      assert.equal(fix(`I was going to say${dash}but he left.`), right, dash);
    }
    assert.equal(fix('"I know"—he sighed—"it is late."'), '"I know" -- he sighed -- "it is late."');
  });

  it("have no spaces where a word or a sentence breaks off", () => {
    for (const text of ['"What the h--" He stopped.', '"--and then he left," she said.', "That d--n dog.", "Is it you--?"]) {
      assert.equal(fix(text), text);
      assert.equal(fix(text.replace("--", "—")), text);
    }
  });

  it("are one hyphen without spaces in ranges and joined words", () => {
    for (const dash of ["–", " – ", " - ", "--", "—", "---"]) {
      assert.equal(fix(`See pages 15${dash}20.`), "See pages 15-20.", dash);
    }
    assert.equal(fix("Open Monday – Friday, 9 am - 5 pm."), "Open Monday-Friday, 9 am-5 pm.");
    assert.equal(fix("He worked there 2019 - present."), "He worked there 2019-present.");
    assert.equal(fix("The Paris–London train."), "The Paris-London train.");
  });

  it("leave everything else alone", () => {
    for (const text of ["A well-known author.", "Pre- and post-war.", "5 - 3 = 2", "x - y", "a --> b", "------", "In 1990 -- 20 people came."]) {
      assert.equal(fix(text), text);
    }
  });

  it("may be one hyphen in headings and lists, but not in ranges", () => {
    const checker = new TextChecker(loadData());
    const dashes = (text: string): string[] =>
      checker
        .check(text)
        .issues.filter(({ ruleId }) => ruleId === "CUSTOM_DASHES")
        .map(({ suggestions }) => suggestions[0]!.label);
    for (const start of ["## ", "- ", "1. "]) {
      assert.deepEqual(dashes(`${start}Chapter 1 - The start`), [], start);
      assert.deepEqual(dashes(`${start}Pages 15 - 20`), ["-"], start);
    }
    assert.deepEqual(dashes("He stopped - then he ran."), ["--"]);
  });

  it("are never written as a long dash by any suggestion", () => {
    const checker = new TextChecker(loadData());
    const labels = (text: string): string[] =>
      checker.check(text).issues.flatMap(({ suggestions }) => suggestions.map(({ label }) => label));
    assert.deepEqual(labels("I was going to say——but he left."), [" -- "]);
    const all = labels("Schroedinger cat. A two state solution. From 2020–2024 he lived here—alone.");
    assert.ok(all.length > 2);
    assert.ok(all.every((label) => !/[–—]/.test(label)), all.join("|"));
  });
});
