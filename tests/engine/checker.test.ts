/** Tests for the errors and suggestions that a check returns. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { describe, it } from "node:test";

import { Checker } from "../../src/engine/checker.ts";
import type { Issue, Variant } from "../../src/engine/types.ts";
import { loadData, PROJECT_DIR } from "../../scripts/load-data.ts";

const data = loadData();
const checker = new Checker(data);

/** Apply the first suggestion of the first error found by `rule`. */
function fix(text: string, rule: string, variant: Variant = "en-US"): string {
  const issue = checker.check(text, variant).find(({ ruleId }) => ruleId.startsWith(rule));
  assert.ok(issue, `${rule} did not flag "${text}"`);
  return text.slice(0, issue.start) + issue.suggestions[0] + text.slice(issue.end);
}

function flagged(text: string): string[] {
  return checker.check(text, "en-US").map(({ start, end }) => text.slice(start, end));
}

describe("suggestions", () => {
  it("corrects typical learner mistakes", () => {
    assert.equal(fix("He go to school.", "HE_VERB_AGR"), "He goes to school.");
    assert.equal(fix("She can goes home.", "MD_BASEFORM"), "She can go home.");
    assert.equal(fix("He didn't went home.", "AUXILIARY_DO"), "He didn't go home.");
    assert.equal(fix("It depends of you.", "DEPEND_ON[1]"), "It depends on you.");
    assert.equal(fix("This is my 2th try.", "ORDINAL"), "This is my 2nd try.");
  });

  it("keeps the form, the case and the spaces of the text", () => {
    assert.equal(fix("He had a shower.", "HAVE_A_SHOWER"), "He took a shower.");
    assert.equal(
      fix("I asked Tom, where he lives.", "NO_COMMA_BEFORE_INDIRECT"),
      "I asked Tom where he lives.",
    );
    assert.equal(fix("It is  here.", "CONSECUTIVE_SPACES"), "It is here.");
    assert.equal(
      fix("She lived in south America.", "CAPITALIZATION"),
      "She lived in South America.",
    );
  });

  it("never suggests archaic forms", () => {
    const issues = checker.check("I did not have no idea.", "en-US");
    assert.ok(issues.length > 0);
    assert.ok(!issues.some((issue) => issue.suggestions.join().includes("hadst")));
  });
});

describe("the noun or the verb", () => {
  it("corrects only one of them", () => {
    assert.deepEqual(flagged("Another books is here."), ["books"]);
    assert.ok(!flagged("This books is heavy.").includes("is"));
    assert.ok(!flagged("He knows that books is a noun.").includes("books"));
    assert.ok(!flagged("Every students is here.").includes("is"));
    assert.deepEqual(flagged("The books is heavy."), ["is"]);
  });
});

describe("a and an", () => {
  it("follows the sound, not the letter", () => {
    const text = "I waited a hour at an university for a MBA and an European.";
    assert.deepEqual(flagged(text), ["a", "an", "a", "an"]);
    assert.equal(fix("An university is here.", "EN_A_VS_AN"), "A university is here.");
  });

  it("accepts correct articles and the letter A", () => {
    assert.deepEqual(flagged("An hour ago, a user got an MBA and a one-way ticket."), []);
    assert.deepEqual(flagged("Vitamin A is healthy."), []);
    assert.deepEqual(flagged("An F1 ticket is expensive."), []);
  });
});

describe("custom vocabulary", () => {
  it("passes the examples of every typo", () => {
    for (const { id, right, examples } of data.vocabulary.typos) {
      for (const text of examples.wrong) {
        assert.ok(fix(text, id).toLowerCase().includes(right.toLowerCase()));
      }
      for (const text of examples.right) assert.deepEqual(flagged(text), []);
    }
  });

  it("only changes the typo itself", () => {
    const rule = "CUSTOM_TYPO_CASS";
    assert.equal(fix("It is Cass’s car.", rule), "It is Cas’s car.");
    assert.equal(fix("It is Cass' car.", rule), "It is Cas' car.");
    assert.equal(fix("A Cass-like smile.", rule), "A Cas-like smile.");
    assert.equal(fix("CASS!", rule), "CAS!");
    assert.equal(fix("Abut ten came.", "CUSTOM_TYPO_ABUT"), "About ten came.");
    assert.deepEqual(flagged("Cassie and Cassandra saw https://a.org/Cass today."), []);
  });

  it("accepts the listed words as correct spelling", () => {
    for (const variant of ["en-US", "en-GB"] as const) {
      for (const { word } of data.vocabulary.words) {
        assert.ok(checker.lexicon.isAccepted(word, variant));
      }
      assert.ok(!checker.lexicon.isAccepted("Cass", variant));
    }
    const vocabulary = { words: [{ word: "Zorblax", tag: "NNP" }], typos: [] };
    const { lexicon } = new Checker({ ...data, vocabulary });
    assert.deepEqual(lexicon.lookUp("Zorblax"), [{ lemma: "Zorblax", tag: "NNP" }]);
    assert.ok(lexicon.isKnown("ZORBLAX"));
    const roles = checker.lexicon.lookUp("Betaed").map(({ tag }) => tag);
    assert.deepEqual(roles, ["VBD", "VBN"]);
  });
});

describe("a complete check", () => {
  const text = "It is fine.\n\nIt depends of you. It is fine.\nWe discuss about it.";

  it("reports positions in the whole text", () => {
    assert.ok(flagged(text).includes("depends of"));
    assert.ok(flagged(text).includes("discuss about"));
  });

  it("gives the same result when sentences were checked before", () => {
    const before = checker.check(text, "en-US");
    const changed = `He go. ${text}`;
    checker.check(changed, "en-US");
    assert.deepEqual(checker.check(text, "en-US"), before);
    assert.deepEqual(checker.check(changed, "en-US"), new Checker(data).check(changed, "en-US"));
  });

  it("only uses the rules of the chosen variant", () => {
    const has = (variant: Variant, rule: string): boolean =>
      checker.check("The eggplants are fresh.", variant).some((i) => i.ruleId.startsWith(rule));
    assert.ok(has("en-GB", "EGGPLANT"));
    assert.ok(!has("en-US", "EGGPLANT"));
  });

  it("gives a reason and a source for every error", () => {
    const issues: Issue[] = checker.check(text, "en-US");
    assert.ok(issues.every((issue) => issue.message !== "" && issue.source !== ""));
  });

  it("accepts an abbreviation at the end of a sentence", () => {
    assert.deepEqual(flagged("I have an MSc."), []);
  });
});

describe("speed (Q4)", () => {
  const path = "data/sources/ud-english-ewt-2.11/en_ewt-ud-dev.conllu";
  const treebank = readFileSync(join(PROJECT_DIR, path), "utf8");
  const sentences = [...treebank.matchAll(/^# text = (.+)$/gm)].map((m) => m[1]!);
  const words = sentences.join("\n\n").split(/(?<=\s)(?=\S)/).slice(0, 5000);

  it("checks 5,000 words in 3 seconds and rechecks in 1", () => {
    const fresh = new Checker(data);
    let start = performance.now();
    fresh.check(words.join(""), "en-US");
    assert.ok(performance.now() - start < 3000);

    start = performance.now();
    fresh.check(words.with(2500, "changed ").join(""), "en-US");
    assert.ok(performance.now() - start < 1000);
  });
});
