/** Tests for reading Markdown: what is checked, and where it is (X2 to X5). */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PLACEHOLDER, readMarkdown, toFix } from "../../src/engine/markdown.ts";

/** Return the plain text of every block, with "@" for placeholders. */
function texts(source: string): string[] {
  return readMarkdown(source).blocks.map(({ text }) => text.replaceAll(PLACEHOLDER, "@"));
}

/** Check that every character is found at its place in the original. */
function assertPlaces(source: string): void {
  for (const block of readMarkdown(source).blocks) {
    assert.equal(block.starts.length, block.text.length);
    for (let i = 0; i < block.text.length; i++) {
      const original = source.slice(block.starts[i], block.ends[i]);
      const isHidden = block.placeholders.some((p) => p.start <= i && i < p.end);
      const isRewritten = isHidden || /^[&<\\\r\n]/.test(original);
      if (!isRewritten) assert.equal(original, block.text[i], `place ${i} of ${block.text}`);
      if (i > 0) assert.ok(block.starts[i]! >= block.starts[i - 1]!);
    }
  }
}

const EVERYTHING = `---
title: teh front matter
---

# A *big* title #

Some **bold**, _italic_ and ***both*** with \`code teh\` and [a **label**](http://x.y "t").
A second line  \r
with a break, 2 * 3 * 4, snake_case_name and \\*stars\\*.

Under
=====

> A quotation with ~~old~~ text
> on two lines.
>
> > [!note] A callout

- one item
- [ ] a task
  that goes on
  1. deeper

    more of the item

| Name | What \`a|b\` does |
|------|:----:|
| x \\| y | **is** good |

\`\`\`js
const teh = 1;
\`\`\`

<!-- a comment -->
<div class="teh">Inside</div> a&nbsp;tag &amp; more<br>end

$$
teh = 1
$$

The formula $x_1 + y$ costs $5 and $6. A note[^1] and ![teh image](teh.png).

[^1]: The text of the note.
[ref]: http://teh.example
See [ref], [this][ref], [[Page|the page]], <http://a.b/teh> and [not a link].
`;

describe("Markdown", () => {
  it("finds the text and skips the rest", () => {
    assert.deepEqual(texts(EVERYTHING), [
      "A big title",
      "Some bold, italic and both with @ and a label.\nA second line\nwith a break, " +
        "2 * 3 * 4, snake_case_name and *stars*.",
      "Under",
      "A quotation with old text\non two lines.",
      "A callout",
      "one item",
      "a task\nthat goes on",
      "deeper",
      "more of the item",
      "Name",
      "What @ does",
      "x | y",
      "is good",
      "\nInside a tag & more\nend",
      "The formula @ costs $5 and $6. A note and .",
      "The text of the note.",
      "See ref, this, the page, @ and [not a link].",
    ]);
    assert.ok(!texts(EVERYTHING).join().includes("teh"));
    const kinds = readMarkdown(EVERYTHING).skipped.map(({ kind }) => kind);
    assert.deepEqual(kinds, ["front matter", "code", "formula", "link target"]);
  });

  it("knows the place of every character", () => {
    assertPlaces(EVERYTHING);
    assertPlaces(EVERYTHING.replaceAll(/\r?\n/g, "\r\n"));
    assertPlaces("“Quotes” — *and* emoji 😀 **with 😀 text**");
  });

  it("treats fiction as normal text", () => {
    assert.deepEqual(texts("“Hi,” he said.\n\n***\n\n*Why?* she thought."), [
      "“Hi,” he said.",
      "Why? she thought.",
    ]);
    assert.deepEqual(texts("It was\n1986. A good year."), ["It was\n1986. A good year."]);
  });

  it("skips indented code, but not the text of a list", () => {
    assert.deepEqual(texts("Text\n\n    code teh\n    more\n\nEnd"), ["Text", "End"]);
    assert.deepEqual(texts("- a\n\n    b"), ["a", "b"]);
  });

  it("survives unfinished formatting", () => {
    for (const source of ["**bold", "`code", "[a](b", "[[", "```\ncode", "> ", "|", "<", "&", "\\", "$", "$$"]) {
      assertPlaces(source);
    }
    assert.deepEqual(texts("**bold and `code"), ["**bold and `code"]);
  });
});

describe("fixes", () => {
  /** Replace `old` with `replacement` and return the new source, or null. */
  function apply(source: string, old: string, replacement: string): string | null {
    const block = readMarkdown(source).blocks[0]!;
    const start = block.text.indexOf(old);
    assert.ok(start >= 0);
    const fix = toFix(block, start, start + old.length, replacement);
    return fix && source.slice(0, fix.start) + fix.text + source.slice(fix.end);
  }

  it("keeps the formatting around a change", () => {
    assert.equal(apply("those **misfortune** here", "those misfortune", "those misfortunes"), "those **misfortunes** here");
    assert.equal(apply("a **hour**", "a hour", "an hour"), "an **hour**");
    assert.equal(apply("**Tom** like it", "Tom like", "Tom, like"), "**Tom**, like it");
    assert.equal(apply("[He](x) go", "He go", "He goes"), "[He](x) goes");
    assert.equal(apply("He *go* home", "go", "goes"), "He *goes* home");
  });

  it("refuses a change that would remove formatting or code", () => {
    assert.equal(apply("dis**cuss ab**out it", "discuss about", "talk to"), null);
    assert.equal(apply("use `x` now", `use ${PLACEHOLDER}`, "try"), null);
  });
});
