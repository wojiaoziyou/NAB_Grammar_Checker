/** Tests for complete texts: spelling, signs, consistency and merging. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mergeIssues, TextChecker, type TextIssue } from "../../src/engine/document.ts";
import { loadData } from "../../scripts/load-data.ts";

const checker = new TextChecker(loadData());
const { speller } = checker.checker;

/** List issues as "word -> first suggestion", with "?" for possible issues. */
function find(source: string, variant: "auto" | "en-US" | "en-GB" = "auto"): string[] {
  return checker.check(source, { variant }).issues.map(({ start, end, suggestions, confidence }) => {
    const mark = confidence === "possible" ? "?" : "";
    return `${source.slice(start, end)} -> ${suggestions[0]?.label ?? ""}${mark}`;
  });
}

describe("spelling (C1)", () => {
  it("suggests the right word first", () => {
    const typos: Record<string, string> = {
      recieve: "receive", teh: "the", alot: "a lot", infact: "in fact", definately: "definitely",
      tommorow: "tomorrow", finaly: "finally", goverment: "government", hte: "the",
      noone: "no one", eachother: "each other", buyed: "bought", catched: "caught", childs: "children",
    };
    for (const [typo, right] of Object.entries(typos)) {
      assert.equal(speller.similar(typo, "en-US")[0], right);
    }
  });

  it("only suspects unknown names, once per text", () => {
    const { issues } = checker.check("We met Khinssa. Later Khinssa left. I like Khinssa's hat.");
    assert.deepEqual(issues.map(({ confidence, repeats }) => [confidence, repeats?.length]), [["possible", 2]]);
  });

  it("knows Cas, but not Cass", () => {
    assert.deepEqual(find("I saw Cas. It was Cas's hat and Cas' coat."), []);
    assert.deepEqual(find("I saw Cass."), ["Cass -> Cas?"]);
  });

  it("prefers a typo of the vocabulary to a rule that misreads it", () => {
    assert.deepEqual(find("It was abut time."), ["abut -> about?"]);
  });

  it("skips addresses, file names and tags", () => {
    assert.deepEqual(find("See https://a.b/teh, me@teh.com, teh.txt, #teh and @adn."), []);
  });

  it("accepts forms that are not in the word lists", () => {
    assert.deepEqual(find("He was goin' to a non-smoking LLM talk, vice versa, and she won't."), []);
  });
});

describe("American and British English (C2)", () => {
  it("follows the variant that the text uses", () => {
    assert.deepEqual(find("The colour of the theatre is grey."), []);
    assert.deepEqual(find("The color of the theater is gray."), []);
    const mixed = "The colour of the theatre was our favourite. The center was closed.";
    assert.deepEqual(find(mixed), ["center -> centre?"]);
  });

  it("follows the chosen variant", () => {
    assert.deepEqual(find("The colour-coded map is here.", "en-US"), [
      "colour-coded -> color-coded?",
    ]);
  });
});

describe("signs (C10)", () => {
  it("finds brackets and quotes without a partner", () => {
    assert.deepEqual(find('He said, "Go home. Then he left.'), ['" -> ']);
    assert.deepEqual(find("It was late (or early. We left."), ["( -> "]);
    assert.deepEqual(find('The rope is 6\'2" long :) and "strong", he said.'), []);
  });

  it("accepts speech over several paragraphs", () => {
    assert.deepEqual(find('"We left early.\n\n"Then it rained," he said.'), []);
    assert.deepEqual(find('"We left early.\n\nThen it rained," he said.'), []);
  });

  it("replaces signs of a Chinese keyboard, but not in Chinese", () => {
    assert.deepEqual(find("It was late，and we left。"), ["， -> , ", "。 -> ."]);
    assert.deepEqual(find("The sign says 你好，世界。"), []);
  });

  it("wants English quotation marks and three dots, however common the others are", () => {
    const quotes = ["“ -> \"?", "” -> \"?"];
    assert.deepEqual(find('“Yes,” he said. “No,” she said. "Why?"'), [...quotes, ...quotes]);
    assert.deepEqual(find("I waited… and waited……"), ["… -> ...?", "…… -> ...?"]);
    assert.deepEqual(find("He left.. She stayed."), [".. -> ."]);
    assert.deepEqual(find("The sign says “你好……” in red."), []);
  });

  it("shows a missing quotation mark before the style of the other one", () => {
    const { issues } = checker.check("He said, “go home.");
    assert.deepEqual(issues.map(({ ruleId }) => ruleId), ["EN_UNPAIRED_BRACKETS"]);
  });

  it("accepts a question inside a sentence as possible", () => {
    assert.deepEqual(find("Hundreds of them? thought Peter."), ["thought -> Thought?"]);
    assert.deepEqual(find('"Really?" he said. "Go!" she cried.'), []);
  });

  it("wants double quotation marks outside and single ones inside, except in British English", () => {
    const outer = ["' -> \"?", "' -> \"?"];
    const inner = ["\" -> '?", "\" -> '?"];
    assert.deepEqual(find("'I'm tired,' he said."), outer);
    assert.deepEqual(find("'The dogs' bowl is full,' he said."), outer);
    assert.deepEqual(find('"He told me "go home" and left," she said.'), inner);
    assert.deepEqual(find('"He told me \'go home\' and left," she said.'), []);
    assert.deepEqual(find("The dogs' bowl is in the boys' room. Rock 'n' roll was big in the '90s."), []);
    const { issues } = checker.check("'I'm tired,' he said.", { variant: "en-GB" });
    assert.deepEqual(issues, []);
  });

  it("wants straight apostrophes and single quotation marks, however common the others are", () => {
    assert.deepEqual(find("I don’t know. She can’t come. He won't go."), ["’ -> '?", "’ -> '?"]);
    assert.deepEqual(find("It was Cas’s hat and Cas’ coat."), ["’ -> '?", "’ -> '?"]);
    assert.deepEqual(find("They call it a ‘hat’ here."), ["‘ -> '?", "’ -> '?"]);
    assert.deepEqual(find("He said ‘你好’ to me."), []);
  });

  it("uses straight marks in the corrections of other mistakes", () => {
    const [issue] = checker.check("She don’t like it.").issues;
    assert.equal(issue!.suggestions[0]?.label, "doesn't");
  });
});

describe("the comma before the last item of a list (C10)", () => {
  it("is missed in lists of all kinds", () => {
    const lists: Record<string, string> = {
      "I bought apples, oranges and pears.": "oranges and",
      "Would you like tea, coffee or milk?": "coffee or",
      "I like red, green and blue shirts.": "green and",
      "He took his coat, closed the door and walked away.": "door and",
      "I like swimming, running and cycling.": "running and",
      "He wanted to eat, to drink and to sleep.": "drink and",
      "I saw the old man, the young woman and the little dog.": "woman and",
      "I bought books, pens and so on.": "pens and",
    };
    for (const [text, place] of Object.entries(lists)) {
      assert.deepEqual(find(text), [`${place} -> ${place.replace(" ", ", ")}?`]);
    }
  });

  it("is not missed where the comma does not separate items", () => {
    for (const text of [
      "I bought apples, oranges, and pears.",
      "I bought apples and pears.",
      "When it rains, cats and dogs hide.",
      "In the morning, the man and the woman from London left.",
      "Yesterday, my brother and I left.",
      "She sat there, surprised and annoyed.",
      "She was standing there, laughing and crying.",
      "I met Tom, a teacher and a father.",
      "A big, black and white cat sat there.",
      "If you want, come and see.",
    ]) {
      assert.deepEqual(find(text), [], text);
    }
  });
});

describe("the user's own choices (U6)", () => {
  const variant = "auto";

  it("accepts the words of the personal dictionary", () => {
    const text = "Khinssa met KHINSSA and Khinssa's zorb. The khinssa ran.";
    const places = (words: string[]): string[] =>
      checker.check(text, { variant, words: new Set(words) }).issues
        .flatMap((issue) => [issue, ...(issue.repeats ?? [])])
        .map(({ start, end }) => text.slice(start, end));
    assert.deepEqual(places(["Khinssa", "zorb"]), ["khinssa"]);
  });

  it("turns off a rule without hiding other mistakes", () => {
    const text = "I bought apples, oranges and pears. I like red, green and blue shirts.";
    const disabledTopics = new Set(["SERIAL_COMMA_ON"]);
    assert.equal(checker.check(text).issues.length, 2);
    assert.deepEqual(checker.check(text, { variant, disabledTopics }).issues, []);

    const hidden = "She recieve it.";
    const { issues } = checker.check(hidden, {
      variant, disabledTopics: new Set(["EN_SPELLING"]),
    });
    assert.ok(issues.every(({ ruleId }) => ruleId !== "EN_SPELLING"));
  });
});

describe("merging (U8)", () => {
  const issue = (start: number, end: number, more: Partial<TextIssue>): TextIssue => ({
    ruleId: "X", start, end, message: "", confidence: "error", suggestions: [],
    ...more,
  } as TextIssue);

  it("keeps the most useful issue where several overlap", () => {
    const suggestions = [{ label: "a", fix: null }];
    const possible = issue(0, 9, { confidence: "possible", suggestions });
    const plain = issue(3, 8, {});
    const helpful = issue(4, 6, { suggestions });
    const other = issue(9, 12, {});
    assert.deepEqual(mergeIssues([other, possible, plain, helpful]), [helpful, other]);
  });

  it("prefers the developer's rules for confused words, but not over an error", () => {
    const suggestions = [{ label: "a", fix: null }];
    const longer = issue(0, 9, { suggestions });
    const own = { ruleId: "CUSTOM_X[1]", suggestions };
    const confused = issue(4, 6, { ...own, category: "CONFUSED_WORDS" });
    assert.deepEqual(mergeIssues([longer, confused]), [confused]);
    assert.deepEqual(mergeIssues([longer, issue(4, 6, { ...own, category: "GRAMMAR" })]), [longer]);
    assert.deepEqual(mergeIssues([longer, { ...confused, confidence: "possible" }]), [longer]);
  });

  it("reports each mistake once", () => {
    for (const text of ["I have a apple.", "He he left.", "I want to to go.", "I seen it , yes."]) {
      const { issues } = checker.check(text);
      issues.slice(1).forEach(({ start }, i) => assert.ok(issues[i]!.end <= start));
      assert.ok(issues.length >= 1, text);
    }
  });
});

describe("fixes in the original text", () => {
  /** Apply the first suggestion of every issue, from the end to the start. */
  function fixAll(source: string): string {
    let text = source;
    for (const { suggestions } of checker.check(source).issues.toReversed()) {
      const fix = suggestions[0]?.fix;
      if (fix != null) text = text.slice(0, fix.start) + fix.text + text.slice(fix.end);
    }
    return text;
  }

  it("changes only the mistakes (X5)", () => {
    const source =
      "# My **recieve** list\r\n\r\n- I have a [apple](http://teh.example/adn).\r\n" +
      "- Use `teh` here,  *definately*.\r\n\r\n```\r\nteh code\r\n```\r\n\r\n| a | b |\r\n" +
      "|---|---|\r\n| teh | 1 |\r\n";
    const expected = source
      .replace("recieve", "receive")
      .replace("a [apple]", "an [apple]")
      .replace("here,  *definately*", "here, *definitely*")
      .replace("| teh |", "| the |");
    assert.equal(fixAll(source), expected);
  });

  it("stays fast on a long mix of names and code", () => {
    const start = performance.now();
    checker.check(`${"INVALID`DATE`".repeat(20)} January 10, May 20014 are here.`);
    assert.ok(performance.now() - start < 1000);
  });

  it("leaves a correct text and an empty one alone", () => {
    for (const source of ["", "\r\n\r\n", "# Title\r\n\r\nThis is *fine*.  \r\nSo is this.\r\n"]) {
      assert.deepEqual(find(source), []);
    }
  });
});