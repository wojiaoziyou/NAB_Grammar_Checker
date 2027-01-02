/** Tests for the single steps of the engine. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Checker } from "../../src/engine/checker.ts";
import { RoleGuesser } from "../../src/engine/guess.ts";
import { type PatternMatch, PatternMatcher } from "../../src/engine/patterns.ts";
import { possibleWords, wholeWord } from "../../src/engine/regex.ts";
import type { Textunit } from "../../src/engine/textunits.ts";
import type { PatternSpec } from "../../src/engine/types.ts";
import { loadData } from "../../scripts/load-data.ts";

const checker = new Checker(loadData());

function analyse(sentence: string): Textunit[] {
  return checker.analyse(sentence, { start: 0, end: sentence.length });
}

function rolesOf(sentence: string, word: string): (string | null)[] {
  const textunit = analyse(sentence).find(({ text }) => text === word);
  assert.ok(textunit, `"${word}" is not a word of "${sentence}"`);
  return textunit.readings.map((reading) => reading.tag);
}

describe("regular expressions", () => {
  it("translates Java syntax", () => {
    assert.ok(wholeWord("(?i)abc", true).test("ABC"));
    assert.ok(!wholeWord("a|(?-i)B", false).test("b"));
    assert.ok(wholeWord("\\p{Punct}", true).test("!"));
    assert.ok(wholeWord("[\\p{L}&&[^aeiou]]+", true).test("xyz"));
    assert.ok(!wholeWord("[\\p{L}&&[^aeiou]]+", true).test("xay"));
    assert.ok(wholeWord("[[ab]c]\\'", true).test("c'"));
    // Java keeps \p{Lu} strict, even when it ignores the case of letters.
    assert.ok(!wholeWord("\\p{Lu}[\\p{Ll}x]+", false).test("abc"));
    assert.ok(wholeWord("\\p{Lu}[\\p{Ll}x]+", false).test("Abc"));
  });

  it("lists the words of a simple pattern", () => {
    const words = possibleWords("(dis)?advantages?|th[eo]se");
    assert.deepEqual(new Set(words), new Set([
      "advantage", "advantages", "disadvantage", "disadvantages", "these", "those",
    ]));
    assert.equal(possibleWords("ab+"), null);
    assert.equal(possibleWords("(?!no).*"), null);
  });
});

describe("sentences", () => {
  function split(text: string): string[] {
    return checker.sentences(text).map(({ start, end }) => text.slice(start, end));
  }

  it("ignores full stops that do not end a sentence", () => {
    for (const text of [
      "Dr. Smith paid 3.5 dollars, e.g. for tea.",
      "Well... maybe not.",
      '"Stop!" he said.',
    ]) {
      assert.deepEqual(split(text), [text]);
    }
  });

  it("splits sentences and paragraphs, but not wrapped lines", () => {
    assert.deepEqual(split("It rained. We\nleft early! Why?"), [
      "It rained.",
      "We\nleft early!",
      "Why?",
    ]);
    assert.deepEqual(split("A title\n\nSome text"), ["A title", "Some text"]);
  });
});

describe("words", () => {
  it("splits contractions, quotes and punctuation", () => {
    const words = analyse("“I don’t,” she's said (twice)").map(({ text }) => text);
    assert.deepEqual(words, [
      "", "“", "I", "do", "n't", ",", "”", "she", "'s", "said", "(", "twice", ")",
    ]);
  });

  it("keeps addresses and hyphenated words together", () => {
    const words = analyse("See https://a.org/b?c=1, or mail a.b@c.org re well-known x-y.");
    assert.deepEqual(
      words.map(({ text }) => text).slice(1),
      ["See", "https://a.org/b?c=1", ",", "or", "mail", "a.b@c.org", "re", "well-known", "x-y", "."],
    );
  });

  it("knows where every word is in the text", () => {
    const text = "It’s  Anna’s “big” café—isn’t it?";
    for (const textunit of analyse(text).slice(1)) {
      const original = text.slice(textunit.start, textunit.end);
      assert.equal(original.replaceAll("’", "'"), textunit.text.replaceAll("’", "'"));
    }
  });
});

describe("roles and phrases", () => {
  it("uses the neighbouring words to choose a role", () => {
    assert.ok(!rolesOf("I need a check.", "check").includes("VB"));
    assert.ok(!rolesOf("You should check it.", "check").some((tag) => /^NN/.test(tag!)));
  });

  it("finds noun phrases and their number", () => {
    const phrases = analyse("The old books were here.").map((textunit) => textunit.phrases);
    assert.deepEqual(phrases[1], ["B-NP-plural"]);
    assert.deepEqual(phrases[2], ["I-NP-plural"]);
    assert.deepEqual(phrases[3], ["E-NP-plural"]);
    assert.deepEqual(phrases[4], ["B-VP"]);
  });
});

describe("guessed roles", () => {
  const guesser = new RoleGuesser(checker.lexicon);

  /** Compare with "word/ROLE" for every word whose role is given. */
  function expectRoles(labelled: string): void {
    const pairs = labelled.split(" ").map((pair) => pair.split("/"));
    const textunits = analyse(pairs.map(([word]) => word).join(" "));
    const roles = guesser.guess(textunits);
    pairs.forEach(([word, role], index) => {
      if (role !== undefined) assert.equal(roles[index + 1]!.tag, role, `${word}: ${labelled}`);
    });
  }

  it("looks at the words before and after", () => {
    expectRoles("They show/VBP the show/NN");
    expectRoles("It can/MD work/VB");
    expectRoles("Her/PRP$ name is known");
    expectRoles("I saw her/PRP there");
    expectRoles("Do people often visit/VB us");
    expectRoles("Visitors show/VBP the way");
    expectRoles("a complex/JJ question");
  });

  it("tells the past tense from the participle", () => {
    expectRoles("She called/VBD me");
    expectRoles("She was called/VBN back");
    expectRoles("He has never used/VBN it");
    expectRoles("the parts used/VBN by them");
  });

  it("handles sentences with a missing or wrong word", () => {
    expectRoles("I would like hang/VB out");
    expectRoles("She can goes/VBZ home");
  });
});

describe("phrase boundaries", () => {
  function phrases(sentence: string): string[] {
    return analyse(sentence).slice(1).map((textunit) => textunit.phrases.join("+"));
  }

  it("treats both possessive forms alike", () => {
    const expected = ["B-NP-singular+E-NP-singular", "B-NP-singular", "E-NP-singular", "B-VP"];
    assert.deepEqual(phrases("Cas's book fell"), expected);
    assert.deepEqual(phrases("Cas' book fell"), expected);
  });

  it("joins two names and separates the day", () => {
    assert.deepEqual(phrases("Jack and Mary left"), [
      "B-NP-singular", "I-NP-singular", "E-NP-singular", "B-VP",
    ]);
    const [, , name, day] = phrases("I saw Cas yesterday");
    assert.equal(name, "B-NP-singular+E-NP-singular");
    assert.equal(day, "B-NP-singular+E-NP-singular");
  });

  it('separates "to school" from "to go"', () => {
    assert.equal(phrases("He walks to school")[2], "B-PP");
    assert.equal(phrases("He wants to go")[2], "I-VP");
  });
});

describe("patterns", () => {
  function find(spec: PatternSpec, sentence: string, blocked?: number[]): PatternMatch[] {
    const matcher = new PatternMatcher(checker.lexicon);
    const pattern = matcher.compile(spec);
    const textunits = analyse(sentence);
    for (const textunit of textunits) textunit.signature = null;
    matcher.sign(textunits);
    return matcher.find(pattern, textunits, blocked ? new Set(blocked) : null);
  }
  const count = (...args: Parameters<typeof find>): number => find(...args).length;

  it("handles optional, repeated and skipped words", () => {
    const optional = { textunits: [{ text: "very", min: 0 }, { text: "big" }] };
    assert.ok(count(optional, "a big dog") > 0);
    const [match] = find({ textunits: [{ text: "a" }, ...optional.textunits] }, "a very big dog");
    assert.deepEqual(match!.spans, [[1, 1], [2, 2], [3, 3]]);

    const repeated = { textunits: [{ text: "a" }, { text: "very", max: 2 }, { text: "big" }] };
    assert.equal(count(repeated, "a very very big dog"), 1);
    assert.equal(count(repeated, "a very very very big dog"), 0);
    const atLeast = { textunits: [{ text: "very", min: 3 }] };
    assert.equal(count(atLeast, "a very very big dog"), 0);
    assert.equal(count(atLeast, "a very very very big dog"), 1);

    const skipping = { textunits: [{ text: "a", skip: 1 }, { text: "dog" }] };
    assert.equal(count(skipping, "a big dog"), 1);
    assert.equal(count(skipping, "a very big dog"), 0);
  });

  it("respects exceptions, base forms and blocked words", () => {
    const go = { text: "go", inflected: true };
    assert.equal(count({ textunits: [go] }, "She went home."), 1);
    assert.equal(count({ textunits: [go] }, "She went home.", [2]), 0);
    for (const exception of [
      { text: "went" },
      { text: "home", scope: "next" },
      { text: "she", scope: "previous" },
    ]) {
      assert.equal(count({ textunits: [{ ...go, exceptions: [exception] }] }, "She went home."), 0);
    }
  });

  it("finds repeated words", () => {
    const twice = { textunits: [{ tag: "IN" }, { same_as: { textunit: 0 } }] };
    assert.equal(count(twice, "It is in in the box."), 1);
    assert.equal(count(twice, "It is in of the box."), 0);
  });
});
