/** Tests for the text behind the page and the stored settings. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cutIntoParts } from "../../src/ui/marks.ts";
import { showSpaces, wordCountText } from "../../src/ui/problems.ts";
import {
  BackupError,
  levelsOf,
  parseSettings,
  readBackup,
  withLevel,
  writeBackup,
} from "../../src/ui/settings.ts";
import { moveRange, TextStore } from "../../src/ui/text-store.ts";

describe("the text store", () => {
  it("keeps the original line breaks (X5)", () => {
    const store = new TextStore();
    const text = "One\r\ntwo\nthree\rfour 😀\r\n\r\n";
    store.load(text);
    assert.equal(store.view, "One\ntwo\nthree\nfour 😀\n\n");
    for (let view = 0; view <= store.view.length; view++) {
      assert.equal(store.toView(store.toPlace(view)), view);
    }
    store.type(store.view.replace("two", "2\n2"), 0);
    assert.equal(store.text, text.replace("two", "2\r\n2"));
    store.type(store.view.replace("One\n", "One"), 9999);
    assert.equal(store.text, text.replace("One\r\ntwo", "One2\r\n2"));
  });

  it("undoes typing in one step, but fixes one by one", () => {
    const store = new TextStore();
    store.load("teh cat");
    store.apply([{ start: 0, end: 3, text: "the" }]);
    store.type("the cat s", 0);
    store.type("the cat sa", 100);
    store.type("the cat sat", 200);
    store.undo();
    assert.equal(store.text, "the cat");
    store.undo();
    assert.equal(store.text, "teh cat");
    store.redo();
    store.redo();
    assert.equal(store.text, "the cat sat");
    assert.equal(store.canRedo, false);
  });

  it("knows whether changes were copied (U10)", () => {
    const store = new TextStore();
    store.load("teh");
    assert.equal(store.isUncopied, false);
    store.apply([{ start: 0, end: 3, text: "the" }]);
    assert.equal(store.isUncopied, true);
    store.markCopied();
    assert.equal(store.isUncopied, false);
    store.undo();
    assert.equal(store.isUncopied, false);
  });

  it("moves ignored places with the text", () => {
    const store = new TextStore();
    store.load("a b c");
    store.ignore({ start: 2, end: 3, ruleId: "X" });
    store.apply([{ start: 0, end: 1, text: "long" }]);
    assert.deepEqual(store.ignored, [{ start: 5, end: 6, ruleId: "X" }]);
    store.apply([{ start: 5, end: 6, text: "B" }]);
    assert.deepEqual(store.ignored, []);
  });

  it("moves a range only for changes before it", () => {
    const range = { start: 5, end: 8 };
    assert.deepEqual(moveRange(range, [{ start: 5, end: 5, text: "ab" }]), { start: 7, end: 10 });
    assert.equal(moveRange(range, [{ start: 8, end: 9, text: "" }]), range);
    assert.equal(moveRange(range, [{ start: 6, end: 6, text: "a" }]), null);
  });
});

describe("the highlights", () => {
  it("are never cut in two", () => {
    const line = `${"word ".repeat(100)}\n`;
    const text = line.repeat(20);
    const marks = [
      { start: 3, end: 5, className: "a" },
      { start: 1990, end: 2010, className: "b" },
      { start: 4000, end: 4900, className: "c" },
    ];
    const parts = cutIntoParts(text, marks);
    assert.ok(parts.length > 3);
    assert.equal(parts.map((part) => part.text).join(""), text);
    const shown = parts.flatMap((part) =>
      part.marks.map(({ start, end }) => part.text.slice(start, end)),
    );
    assert.deepEqual(shown, marks.map(({ start, end }) => text.slice(start, end)));
    assert.ok(parts.every((part) => part.text.endsWith("\n")));
  });
});

describe("the list of problems", () => {
  it("only shows spaces where they matter", () => {
    const shown = [" ,", "  ", " but", ", if", "a\r\nb", ""].map(showSpaces);
    assert.deepEqual(shown, ["␣,", "␣␣", "but", ", if", "a ↵ b", "(nothing)"]);
  });
});

describe("the word count", () => {
  it("counts words, but not Markdown signs", () => {
    const text = "## A *short* title\n\n- It's well-known — really!\n\n| 3 | cats |\n|---|---|\n";
    assert.equal(wordCountText(text), "8 words");
    assert.equal(wordCountText("One"), "1 word");
    assert.equal(wordCountText(" \n"), "0 words");
    assert.equal(wordCountText("word ".repeat(1234)), "1,234 words");
  });
});

describe("the settings", () => {
  it("survive missing and damaged data", () => {
    const defaults = {
      variant: "auto", writingType: "fiction", levels: {}, showPossible: false, words: [],
      disabledRules: [],
    };
    for (const stored of [null, "", "{", "[]", "3", '{"variant":"fr","words":[1],"disabledRules":[{}],"levels":{"blog":{"tense":3}}}']) {
      assert.deepEqual(parseSettings(stored), defaults);
    }
  });

  it("remember only levels that differ from the default", () => {
    const settings = { ...parseSettings(null), writingType: "blog" as const };
    settings.levels = withLevel(settings, "informal", "possible");
    assert.deepEqual(settings.levels, { blog: { informal: "possible" } });
    assert.equal(levelsOf(settings).informal, "possible");
    assert.equal(levelsOf({ ...settings, writingType: "fiction" }).informal, "off");
    assert.deepEqual(withLevel(settings, "informal", "off"), {});
  });

  it("come back from a backup file", () => {
    const settings = parseSettings(
      '{"variant":"en-GB","writingType":"email","levels":{"email":{"tense":"off"}},"showPossible":false,' +
        '"words":["Khinssa"],"disabledRules":[{"topic":"GONNA","name":"gonna"}]}',
    );
    assert.equal(settings.levels.email?.tense, "off");
    assert.deepEqual(readBackup(writeBackup(settings)), settings);
    for (const text of ["", "{}", "hello", '{"app":"other","settings":{}}']) {
      assert.throws(() => readBackup(text), BackupError);
    }
  });
});
