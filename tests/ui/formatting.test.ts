/** Tests for rendered Markdown, whose symbols are hidden but still in the text. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { FormattedText } from "../../src/ui/formatting.ts";

/** Show what is visible, and where each of its characters is in the text. */
function look(text: string): { seen: string; places: number[] } {
  let seen = "";
  const places: number[] = [];
  let at = 0;
  for (const { pieces } of FormattedText.render(text).lines()) {
    for (const piece of pieces) {
      if (!piece.className.split(" ").includes("hidden")) {
        seen += piece.text;
        for (let i = 0; i < piece.text.length; i++) places.push(at + i);
      }
      at += piece.text.length;
    }
    seen += "\n";
    places.push(at++);
  }
  return { seen: seen.slice(0, -1), places: places.slice(0, -1) };
}

/** Replace the marked part "[...]" of the visible text and return the Markdown. */
function change(text: string, selected: string, added: string): string {
  const { seen, places } = look(text);
  const from = seen.indexOf(selected);
  const selection = { start: places[from]!, end: places[from + selected.length - 1]! + 1 };
  const edit = FormattedText.render(text).replace(selection, added);
  return text.slice(0, edit.start) + edit.text + text.slice(edit.end);
}

const TEXTS = [
  "Some **bold words** and *italic* text, then ***both of*** them.",
  "# Big **title** here\n\nText with a [link to *it*](http://a.b/c) inside.",
  "- first **item**\n- second `code x` item\n\n> A quote with ~~old~~ words.",
  "**Whole line bold**\n\n*x* and **y**",
  "A **b _c d_ e** f\ng **h**.",
];
/** A space at the start of a heading is there, but cannot be seen. */
const simplify = (text: string): string => text.replace(/^ +/gm, "");

describe("rendered Markdown", () => {
  it("hides symbols and names the styles", () => {
    const lines = FormattedText.render("## A **b** [c](d)\n\n- e\n\n```\nf\n```\n---").lines();
    assert.deepEqual(lines.map(({ className }) => className), [
      "heading2", "gap", "bullet", "gap", "codeblock", "codeblock", "codeblock", "rule",
    ]);
    assert.equal(look("## A **b** [c](d) \\*e\\* `f` <https://g.h>").seen, "A b c *e* f https://g.h");
  });

  it("shows symbols that have no content yet", () => {
    for (const text of ["# ", "- ", "****", "[](a)", "**open", "2 * 3 * 4", "snake_case_name"]) {
      assert.equal(look(text).seen, text);
    }
  });

  it("hides nothing in raw text", () => {
    const [line] = new FormattedText("# **a**").lines();
    assert.deepEqual(line!.pieces, [{ text: "# **a**", className: "" }]);
  });
});

describe("the space between paragraphs", () => {
  const gaps = (text: string): number[] =>
    FormattedText.render(text).lines().flatMap(({ className }, index) => {
      return className.includes("gap") ? [index] : [];
    });

  it("replaces only the first empty line between two of them", () => {
    assert.deepEqual(gaps("a\n\nb\n\n\nc\nd"), [1, 3]);
    assert.deepEqual(gaps("\n\na\n"), []);
    assert.deepEqual(gaps("```\na\n\nb\n```\n\nc"), [5]);
    // The line of the cursor must be shown, so the next one becomes the gap.
    const names = (text: string, cursor: number): string[] =>
      FormattedText.render(text).lines(cursor).map(({ className }) => className);
    assert.deepEqual(names("a\n\n\nb", 2), ["", "", "gap", ""]);
    // A new paragraph has a gap on both sides, also before it has any text.
    assert.deepEqual(names("a\n\n\n\nb", 3), ["", "gap", "", "gap", ""]);
    assert.deepEqual(names("a\n\nx\n\nb", 4), ["", "gap", "", "gap", ""]);
    assert.deepEqual(names("\n\nb", 0), ["", "gap", ""]);
    assert.deepEqual(names("```\na\n\n\nb\n```", 6), Array(6).fill("codeblock"));
    assert.ok(new FormattedText("a\n\nb").lines().every(({ className }) => className === ""));
  });

  it("needs an empty line, except in lists, quotations and code", () => {
    const breakIn = (text: string): string => FormattedText.render(text).breakAt(text.length);
    for (const text of ["a", "# a", "**a**"]) assert.equal(breakIn(text), "\n\n", text);
    for (const text of ["", "- a", "1. a", "> a", "```\na"]) assert.equal(breakIn(text), "\n", text);
    assert.equal(new FormattedText("a").breakAt(1), "\n");
  });
});

describe("copying rendered Markdown", () => {
  const copy = (text: string, selected: string): string => {
    const { seen, places } = look(text);
    const from = seen.indexOf(selected);
    const end = places[from + selected.length - 1]! + 1;
    return FormattedText.render(text).copy({ start: places[from]!, end });
  };

  it("gives complete raw symbols", () => {
    const [bold, title, list] = TEXTS as [string, string, string];
    assert.equal(copy(bold, "bold words"), "**bold words**");
    assert.equal(copy(bold, "words and it"), "**words** and *it*");
    assert.equal(copy(bold, "old"), "old");
    assert.equal(copy(title, "link to it"), "[link to *it*](http://a.b/c)");
    assert.equal(copy(title, "Big title here"), "# Big **title** here");
    assert.equal(copy(list, "item\nsecond"), "**item**\n- second");
    for (const text of TEXTS) assert.equal(copy(text, look(text).seen), text);
  });

  it("shows the same words as the selection, for every selection", () => {
    for (const text of TEXTS) {
      const { seen, places } = look(text);
      const formatted = FormattedText.render(text);
      for (let i = 0; i < seen.length; i++) {
        for (let j = i + 1; j <= seen.length; j++) {
          const copied = formatted.copy({ start: places[i]!, end: places[j - 1]! + 1 });
          assert.equal(simplify(look(copied).seen), simplify(seen.slice(i, j)), copied);
        }
      }
    }
  });
});

describe("editing rendered Markdown", () => {
  it("keeps the symbols of what is left", () => {
    const [bold, title, list] = TEXTS as [string, string, string];
    assert.equal(change(bold, "bold words", ""), bold.replace("**bold words**", ""));
    assert.equal(change(bold, "bold words", "new"), bold.replace("bold words", "new"));
    assert.equal(change(bold, "words and", ""), bold.replace("words** and", "**").replace("bold **", "bold** "));
    assert.equal(change(title, "Big title here", ""), title.replace("# Big **title** here", ""));
    assert.equal(change(title, "Big title here", "New"), title.replace("Big **title** here", "New"));
    assert.equal(change(list, "item\nsecond", "x"), list.replace("**item**\n- second", "x"));
    assert.equal(change(list, "first item\n", ""), list.replace("- first **item**\n", ""));
  });

  it("changes exactly the selected words, for every selection", () => {
    for (const text of TEXTS) {
      const { seen, places } = look(text);
      const formatted = FormattedText.render(text);
      for (let i = 0; i < seen.length; i++) {
        for (let j = i + 1; j <= seen.length; j++) {
          for (const added of ["", "Q"]) {
            const edit = formatted.replace({ start: places[i]!, end: places[j - 1]! + 1 }, added);
            const changed = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
            const wanted = seen.slice(0, i) + added + seen.slice(j);
            assert.equal(simplify(look(changed).seen), simplify(wanted), changed);
            if (added !== "") assert.equal(changed[edit.cursor - 1], added);
          }
        }
      }
    }
  });

  it("inserts letters, spaces and line breaks at every place", () => {
    for (const text of TEXTS) {
      const { seen, places } = look(text);
      const formatted = FormattedText.render(text);
      for (let i = 0; i <= seen.length; i++) {
        // The cursor may be before or after a hidden symbol.
        for (const place of new Set([places[i] ?? text.length, i > 0 ? places[i - 1]! + 1 : 0])) {
          for (const added of ["Q", " ", "\n"]) {
            const edit = formatted.replace({ start: place, end: place }, added);
            const changed = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
            const wanted = seen.slice(0, i) + added + seen.slice(i);
            assert.equal(simplify(look(changed).seen), simplify(wanted), changed);
          }
        }
      }
    }
  });

  it("splits bold text into two parts with Enter", () => {
    const edit = FormattedText.render("**one two**").replace({ start: 5, end: 5 }, "\n");
    assert.equal(edit.text, "**one**\n **two**");
    const heading = FormattedText.render("# Title").replace({ start: 2, end: 2 }, "\n");
    assert.equal(heading.text, "\n# Title");
  });

  it("removes the symbol of a line with Backspace at its start", () => {
    for (const [text, cursor, wanted] of [
      ["a\n\n# Title", 5, "a\n\nTitle"], ["- item", 2, "item"], ["> - x", 4, "> x"],
      ["a\n\nb", 3, "ab"], ["a\n\n\nb", 3, "a\n\nb"], ["a\n\n\n\nb", 3, "a\n\nb"], ["a\nb", 2, "ab"], ["a\n\n", 3, "a"], ["**a**\n**b**", 8, "**a****b**"],
    ] as const) {
      const edit = FormattedText.render(text).deleteBeside(cursor, "back")!;
      assert.equal(text.slice(0, edit.start) + edit.text + text.slice(edit.end), wanted);
    }
    assert.equal(FormattedText.render("a").deleteBeside(0, "back"), null);
    assert.equal(FormattedText.render("a").deleteBeside(1, "forward"), null);
  });
});
