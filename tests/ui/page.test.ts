/** Tests for the finished page in an invisible browser. */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { buildPage } from "../../scripts/build.ts";
import { Browser, hasBrowser } from "./browser.ts";

const READY = `document.querySelector("#status")?.textContent === "Ready"`;

describe("the page", { skip: hasBrowser ? false : "Edge is not installed" }, () => {
  const folder = mkdtempSync(join(tmpdir(), "nab-page-"));
  const file = join(folder, "page.html");
  let browser: Browser;

  before(async () => {
    writeFileSync(file, buildPage());
    browser = await Browser.start();
  });
  afterEach(async () => {
    // The next test must start with the default settings.
    await browser.run("localStorage.clear()");
  });
  after(async () => {
    await browser.close();
    rmSync(folder, { recursive: true });
  });
  beforeEach(async () => {
    await browser.send("Page.navigate", { url: pathToFileURL(file).href });
    await browser.until(READY);
    // Most tests need all problems. They are off by default.
    await browser.run(`document.querySelector("#possible").click()`);
    // The tests must not touch the real clipboard.
    await browser.run(`navigator.clipboard.writeText = async (text) => { window.copied = text; }`);
  });

  /** Load the page again. Without the mark, the old page could be taken for the new one. */
  const reload = async (): Promise<void> => {
    await browser.run("window.isOld = true");
    await browser.send("Page.reload");
    await browser.until(`window.isOld === undefined && ${READY}`);
  };
  /** Wait until the newest text is checked. */
  const settle = async (): Promise<void> => {
    await browser.until(`document.querySelector("#issues").ariaBusy === "false"`);
  };
  const paste = async (text: string): Promise<void> => {
    await browser.run(`(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", ${JSON.stringify(text)});
      const field = document.querySelector("#text");
      field.focus();
      getSelection().selectAllChildren(field);
      field.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    })()`);
    await settle();
  };
  const rows = (): Promise<string[]> =>
    browser.run(`[...document.querySelectorAll("#issues .change")].map((e) => e.textContent)`);
  const click = async (text: string): Promise<void> => {
    await browser.run(`(() => {
      const found = [...document.querySelectorAll("button")]
        .find((button) => button.querySelector(".change")?.textContent === ${JSON.stringify(text)} ||
          button.textContent === ${JSON.stringify(text)});
      if (found === undefined) throw new Error("no button: " + ${JSON.stringify(text)});
      found.click();
    })()`);
    await settle();
  };
  const LINES = `[...document.querySelectorAll("#text > *")].map((line) => line.textContent)`;
  const shown = async (): Promise<string> => (await browser.run<string[]>(LINES)).join("\n");
  /** Put the cursor into a line, or select up to another place in it. */
  const putCursor = (line: number, from: number, to = from): Promise<void> =>
    browser.run(`(() => {
      const element = document.querySelectorAll("#text > *")[${line}];
      const node = element.firstChild instanceof Text ? element.firstChild : element;
      document.querySelector("#text").focus();
      getSelection().setBaseAndExtent(node, ${from}, node, ${to});
    })()`);
  const press = async (key: string, code: number, more: object = {}): Promise<void> => {
    const event = { key, code: key, windowsVirtualKeyCode: code, ...more };
    await browser.send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
    await browser.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  };
  const type = (text: string): Promise<unknown> => browser.send("Input.insertText", { text });
  const copied = async (): Promise<string> => {
    await click("Copy corrected text");
    return browser.run("window.copied");
  };
  const status = (): Promise<string> =>
    browser.run(`document.querySelector("#status").textContent`);

  it("corrects a text from start to finish", async () => {
    const text = "# We **recieve** it\r\n\r\nI have a apple and `teh`.\r\n\r\nShe don't know.\r\n";
    await paste(text);
    assert.deepEqual(await rows(), ["recieve → receive", "a → an", "don't → doesn't"]);
    assert.equal(await copied(), text);

    await click("recieve → receive");
    await click("receive");
    // The next problem opens by itself.
    await click("an");
    await click("didn't");
    assert.equal(await status(), "No problems found");
    const fixed = text.replace("recieve", "receive").replace("a apple", "an apple").replace("don't", "didn't");
    assert.equal(await copied(), fixed);

    await click("Undo");
    assert.deepEqual(await rows(), ["don't → doesn't"]);
    await click("Redo");
    assert.equal(await copied(), fixed);
  });

  /** List the highlighted parts of the text, in reading order. */
  const highlighted = (): Promise<string[]> =>
    browser.run(`[...CSS.highlights].flatMap(([name, ranges]) => [...ranges].map((part) => {
      const range = document.createRange();
      range.setStart(part.startContainer, part.startOffset);
      range.setEnd(part.endContainer, part.endOffset);
      const { x, y } = range.getBoundingClientRect();
      return { x, y, text: name + ": " + range.toString() };
    })).sort((a, b) => a.y - b.y || a.x - b.x).map(({ text }) => text)`);

  it("highlights every problem in both views", async () => {
    await paste("# We **recieve** it\n\nA line with a apple 😀 and teh `teh` end.\n\n- I *don't* know Khinssa.");
    const expected = ["error: recieve", "error: a", "error: teh", "possible: Khinssa"];
    assert.deepEqual(await highlighted(), expected);
    await click("Show raw Markdown");
    assert.deepEqual(await highlighted(), expected);
    await click("teh → the");
    assert.equal((await highlighted())[2], "error-selected: teh");
  });

  it("opens the problem that is clicked in the text", async () => {
    await paste(`${"Some words that fill the line, and then I recieve a\tletter -- wow 😀. ".repeat(12)}`);
    const place = await browser.run<{ x: number; y: number }>(`(() => {
      const part = [...CSS.highlights.get("error")][2];
      const range = document.createRange();
      range.setStart(part.startContainer, part.startOffset);
      range.setEnd(part.endContainer, part.endOffset);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await browser.send("Input.dispatchMouseEvent", { type, ...place, button: "left", clickCount: 1 });
    }
    const selected = `[...document.querySelectorAll("#issues li")]
      .findIndex((item) => item.classList.contains("selected"))`;
    assert.equal(await browser.run(selected), 2);
  });

  it("has the button for the view under the right edge of the text", async () => {
    const [text, view, undo, copy] = await browser.run<{ right: number; top: number }[]>(`
      ["#editor", "#view", "#undo", "#copy"].map((id) => {
        const { right, top } = document.querySelector(id).getBoundingClientRect();
        return { right, top };
      })`) as [DOMRect, DOMRect, DOMRect, DOMRect];
    assert.equal(view.right, text.right);
    assert.equal(view.top, undo.top);
    assert.equal(copy.top, undo.top);
  });

  it("shows Markdown rendered or raw, but always copies it raw (X5)", async () => {
    const text = "# A **big** title\r\n\r\nSome *words* and a [link](http://a.b).\r\n\r\n- one\r\n- two\r\n";
    await paste(text);
    const visible = (): Promise<string> => browser.run(`document.querySelector("#text").innerText`);
    assert.doesNotMatch(await visible(), /[#*[\]]|http/);
    const styles = await browser.run<string[]>(`["heading1", "bold", "italic", "link"].map((name) => {
      const { fontWeight, fontStyle, fontSize } = getComputedStyle(document.querySelector("#text ." + name));
      return [fontWeight, fontStyle, parseInt(fontSize)].join(" ");
    })`);
    assert.deepEqual(styles, ["700 normal 28", "700 normal 28", "400 italic 17", "400 normal 17"]);
    assert.equal(await copied(), text);

    await click("Show raw Markdown");
    assert.match(await visible(), /# A \*\*big\*\* title/);
    assert.equal(await copied(), text);
    // The choice is remembered.
    await reload();
    assert.equal(await browser.run(`document.querySelector("#view").textContent`), "Show rendered text");
  });

  it("copies parts of rendered text as raw Markdown", async () => {
    await paste("Some **bold words** and *more*.\n\n- An **item**");
    const copy = (code: string): Promise<string> =>
      browser.run(`(() => {
        ${code}
        const clipboardData = new DataTransfer();
        document.querySelector("#text").dispatchEvent(
          new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
        return clipboardData.getData("text/plain");
      })()`);
    const select = `const one = document.querySelector(".bold").firstChild;`;
    assert.equal(await copy(`${select} getSelection().setBaseAndExtent(one, 0, one, 10);`), "**bold words**");
    assert.equal(
      await copy(`${select} getSelection().setBaseAndExtent(one, 5, document.querySelector(".italic").firstChild, 2);`),
      "**words** and *mo*",
    );
    assert.equal(
      await copy(`getSelection().selectAllChildren(document.querySelector("#text"));`),
      "Some **bold words** and *more*.\n\n- An **item**",
    );
  });

  it("can be edited in the rendered view", async () => {
    await paste("# Title\n\nSome **bold** text.\n\n- one");
    const putAfter = (selector: string, at: number): Promise<void> =>
      browser.run(`(() => {
        document.querySelector("#text").focus();
        getSelection().setPosition(document.querySelector("${selector}").firstChild, ${at});
      })()`);
    await putAfter("#text .bold", 4);
    await type("er");
    assert.equal(await shown(), "# Title\n\nSome **bolder** text.\n\n- one");
    await type(" and");
    assert.equal(await shown(), "# Title\n\nSome **bolder** and text.\n\n- one");
    await putAfter("#text .bold", 1);
    for (const key of ["Backspace"]) await press(key, 8);
    for (let i = 0; i < 5; i++) await press("Delete", 46);
    assert.equal(await shown(), "# Title\n\nSome  and text.\n\n- one");
    // At the start of a line, Backspace removes its symbol first.
    await browser.run(`(() => {
      const last = document.querySelector("#text").lastElementChild;
      getSelection().setPosition(last.lastChild, 0);
    })()`);
    await press("Backspace", 8);
    assert.equal(await shown(), "# Title\n\nSome  and text.\n\none");
    await press("Backspace", 8);
    assert.equal(await shown(), "# Title\n\nSome  and text.one");
    await browser.run(`getSelection().setPosition(document.querySelector("#text .line").lastChild, 5)`);
    await press("Enter", 13, { text: "\r" });
    await type("**new** x");
    assert.equal(await shown(), "# Title\n\n**new** x\n\nSome  and text.one");
    assert.equal(await browser.run(`document.querySelector("#text .bold").textContent`), "new");
    for (let i = 0; i < 20; i++) await press("z", 90, { modifiers: 2 });
    assert.equal(await shown(), "");
  });

  /** Return the height from the top of each line of text to the next one. */
  const steps = (): Promise<number[]> =>
    browser.run(`(() => {
      const range = document.createRange();
      const tops = [...document.querySelectorAll("#text .line")].flatMap((line) => {
        if (!(line.firstChild instanceof Text)) return [];
        range.selectNodeContents(line.firstChild);
        return [...range.getClientRects()].map(({ top }) => top);
      });
      const lines = [...new Set(tops)].sort((a, b) => a - b);
      return lines.slice(1).map((top, index) => top - lines[index]);
    })()`);

  it("shows an empty line between paragraphs as half a line", async () => {
    const line = 17 * 1.75;
    const long = "Many words in one long paragraph. ".repeat(3).trim();
    const isClose = async (expected: number[]): Promise<void> => {
      const found = await steps();
      assert.equal(found.length, expected.length, String(found));
      found.forEach((step, index) => {
        assert.ok(Math.abs(step - expected[index]! * line) < 1, `${found} is not ${expected}`);
      });
    };
    await paste(`${long}\n\nSecond.`);
    await isClose([1, 1.5]);
    // A single line break is no new paragraph, and more empty lines are shown.
    await paste("One.\nTwo.\n\nThree.\n\n\nFour.\n\n\n\nFive.");
    await isClose([1, 1.5, 2.5, 3.5]);
    await paste("- one\n- two\n\n```\na\n\nb\n```");
    assert.equal(await browser.run(`document.querySelectorAll("#text .gap").length`), 1);
  });

  it("has the same height for every line in the raw view", async () => {
    await click("Show raw Markdown");
    await paste(`# One.\n\n${"Many words in one long paragraph. ".repeat(6).trim()}\nThree.\n\n\nFour.`);
    const heights = await browser.run<number[]>(`(() => {
      const range = document.createRange();
      const tops = [...document.querySelectorAll("#text .line")].flatMap((line) => {
        range.selectNodeContents(line);
        return [...range.getClientRects()].map(({ top }) => top);
      });
      const lines = [...new Set(tops)].sort((a, b) => a - b);
      return lines.slice(1).map((top, index) => top - lines[index]);
    })()`);
    assert.ok(heights.length >= 7);
    for (const height of heights) assert.ok(Math.abs(height - 17 * 1.75) < 0.5, String(heights));
  });

  it("starts a new paragraph with Enter in the rendered view", async () => {
    await paste("One two.\n\nThree.");
    await putCursor(0, 8);
    await press("Enter", 13, { text: "\r" });
    await type("New.");
    assert.equal(await shown(), "One two.\n\nNew.\n\nThree.");
    await press("Enter", 13, { text: "\r", modifiers: 8 });
    await type("Same.");
    assert.equal(await shown(), "One two.\n\nNew.\nSame.\n\nThree.");
    // Backspace at the start joins two paragraphs in one step, and Delete at the end.
    await putCursor(5, 0);
    await press("Backspace", 8);
    assert.equal(await shown(), "One two.\n\nNew.\nSame.Three.");
    await putCursor(0, 8);
    await press("Delete", 46);
    assert.equal(await shown(), "One two.New.\nSame.Three.");
    // Enter and Backspace undo each other.
    await putCursor(1, 11);
    for (let i = 0; i < 2; i++) await press("Enter", 13, { text: "\r" });
    assert.equal(await shown(), "One two.New.\nSame.Three.\n\n\n");
    for (let i = 0; i < 2; i++) await press("Backspace", 8);
    assert.equal(await shown(), "One two.New.\nSame.Three.");
    // A list needs no empty line between its items.
    await paste("- one");
    await putCursor(0, 0);
    await browser.run(`getSelection().setPosition(document.querySelector("#text .line").lastChild, 3)`);
    await press("Enter", 13, { text: "\r" });
    await type("- two");
    assert.equal(await shown(), "- one\n- two");
  });

  it("shows the cursor of a new paragraph where its text will be", async () => {
    for (const view of ["rendered", "raw"]) {
      await paste("First paragraph.\n\nLast paragraph.");
      if (view === "raw") await click("Show raw Markdown");
      const topOfCursor = (): Promise<number> =>
        browser.run(`(() => {
          let node = getSelection().anchorNode;
          while (!node.classList?.contains("line")) node = node.parentNode;
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getClientRects()[0].top;
        })()`);
      const topOfLast = (): Promise<number> =>
        browser.run(`document.querySelector("#text").lastChild.getBoundingClientRect().top`);
      for (const [line, end] of [[0, 16], [2, 15]] as const) {
        await putCursor(line, end);
        await press("Enter", 13, { text: "\r" });
        const [empty, last] = [await topOfCursor(), await topOfLast()];
        await type("x");
        assert.equal(await topOfCursor(), empty, `${view}, line ${line}`);
        assert.equal(await topOfLast(), last, `the text below moves: ${view}, line ${line}`);
        await press("Backspace", 8);
        assert.equal(await topOfLast(), last, `the text below moves back: ${view}, line ${line}`);
        await press("Backspace", 8);
        assert.equal(await shown(), "First paragraph.\n\nLast paragraph.");
      }
    }
  });

  it("keeps the cursor and the scroll position when the view changes", async () => {
    // A real click, because it can take the focus away from the text.
    const switchView = async (): Promise<void> => {
      const place = await browser.run<{ x: number; y: number }>(`(() => {
        const { x, y, width, height } = document.querySelector("#view").getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      })()`);
      const mouse = { ...place, button: "left", clickCount: 1 };
      await browser.send("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse });
      await browser.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse });
      await settle();
    };
    const part = "# Title\n\nSome **bold** words in a paragraph.\n\n- one\n- two\n\n";
    const source = part.repeat(40).trim();
    const topOf = (line: number): Promise<number> =>
      browser.run(`document.querySelectorAll("#text .line")[${line}].getBoundingClientRect().top`);
    await paste(source);
    const middle = 7 * 20 + 2;
    await browser.run(`(() => {
      const line = document.querySelectorAll("#text .line")[${middle}];
      line.scrollIntoView({ block: "center" });
      document.querySelector("#text").focus();
      getSelection().setPosition(line.querySelector(".bold").firstChild, 2);
    })()`);
    const top = await topOf(middle);
    for (let i = 0; i < 2; i++) {
      await switchView();
      assert.ok(Math.abs((await topOf(middle)) - top) < 2, `${await topOf(middle)} is not ${top}`);
    }
    await switchView();
    await type("X");
    const changed = source.split("\n");
    changed[middle] = "Some **boXld** words in a paragraph.";
    assert.equal(await shown(), changed.join("\n"));

    // Without a cursor on the screen, the text at the top stays there.
    await browser.run(`document.querySelectorAll("#text .line")[${7 * 30}].scrollIntoView()`);
    const topLine = await topOf(7 * 30);
    await switchView();
    assert.ok(Math.abs((await topOf(7 * 30)) - topLine) < 2, `${await topOf(7 * 30)} is not ${topLine}`);

    // An empty new paragraph keeps its cursor and its space.
    await paste("One.\n\nTwo.");
    await putCursor(0, 4);
    await press("Enter", 13, { text: "\r" });
    const last = await topOf(4);
    for (let i = 0; i < 2; i++) await switchView();
    assert.equal(await topOf(4), last);
    await type("New.");
    assert.equal(await shown(), "One.\n\nNew.\n\nTwo.");
  });

  it("can be edited like a normal text field", async () => {
    await click("Show raw Markdown");
    await paste("One two.\r\n\r\nThree.\r\n");
    await putCursor(0, 3);
    await press("Enter", 13, { text: "\r" });
    assert.equal(await shown(), "One\n two.\n\nThree.\n");
    await type("x");
    assert.equal(await shown(), "One\nx two.\n\nThree.\n");
    await press("Backspace", 8);
    await press("Backspace", 8);
    assert.equal(await shown(), "One two.\n\nThree.\n");
    // Across an empty line, in both directions.
    await putCursor(2, 0);
    await press("Backspace", 8);
    assert.equal(await shown(), "One two.\nThree.\n");
    await putCursor(0, 8);
    await press("Delete", 46);
    assert.equal(await shown(), "One two.Three.\n");
    await putCursor(1, 0);
    await type("End");
    await press("Backspace", 8);
    assert.equal(await shown(), "One two.Three.\nEn");
    await putCursor(0, 0, 4);
    await type("A ");
    assert.equal(await copied(), "A two.Three.\r\nEn");
    for (let i = 0; i < 20; i++) await press("z", 90, { modifiers: 2 });
    assert.equal(await shown(), "");
    for (let i = 0; i < 20; i++) await press("y", 89, { modifiers: 2 });
    assert.equal(await shown(), "A two.Three.\nEn");
  });

  it("accepts words from a Chinese keyboard", async () => {
    await paste("Say .\n\nEnd.");
    await putCursor(0, 4);
    for (const text of ["n", "ni", "ni h", "ni hao"]) {
      await browser.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    }
    await type("你好");
    assert.equal(await shown(), "Say 你好.\n\nEnd.");
    await type("!");
    assert.equal(await shown(), "Say 你好!.\n\nEnd.");
    await putCursor(0, 8);
    await press("Enter", 13, { text: "\r" });
    await browser.send("Input.imeSetComposition", { text: "zai", selectionStart: 3, selectionEnd: 3 });
    await type("在");
    assert.equal(await shown(), "Say 你好!.\n\n在\n\nEnd.");
    assert.equal(await copied(), "Say 你好!.\n\n在\n\nEnd.");
  });

  it("copies, cuts and pastes parts of the text", async () => {
    await paste("One.\n\nTwo three.");
    const send = (kind: string, text = ""): Promise<string> =>
      browser.run(`(() => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", ${JSON.stringify(text)});
        document.querySelector("#text").dispatchEvent(
          new ClipboardEvent("${kind}", { clipboardData, bubbles: true, cancelable: true }));
        return clipboardData.getData("text/plain");
      })()`);
    await browser.run(`(() => {
      const lines = document.querySelectorAll("#text > *");
      getSelection().setBaseAndExtent(lines[0].firstChild, 3, lines[2].firstChild, 4);
    })()`);
    assert.equal(await send("copy"), ".\n\nTwo ");
    assert.equal(await send("cut"), ".\n\nTwo ");
    assert.equal(await shown(), "Onethree.");
    await send("paste", "-\r\n<b>x</b>\r\n-");
    assert.equal(await shown(), "One-\n<b>x</b>\n-three.");
    assert.equal(await browser.run(`document.querySelectorAll("#text b").length`), 0);
  });

  it("fixes the same mistake everywhere", async () => {
    await paste("“Yes,” he said. “No,” she said. It’s late… The Khinssa cat met the Khinssa dog.");
    await click("“ → \"");
    await click("Fix all 6");
    assert.equal(
      await copied(),
      "\"Yes,\" he said. \"No,\" she said. It's late... The Khinssa cat met the Khinssa dog.",
    );
  });

  it("checks again after a change by hand", async () => {
    await paste('He said, "go home.');
    assert.deepEqual(await rows(), ['"']);
    await putCursor(0, 'He said, "go home.'.length);
    await type('" I seen teh cat.');
    const count = `document.querySelector("#count").textContent`;
    assert.equal(await browser.run(count), "8 words");
    await browser.until(`document.querySelectorAll("#issues li").length === 2`);
    assert.equal((await rows()).at(-1), "teh → the");
  });

  it("remembers choices, but never the text (T7, U6)", async () => {
    await paste("We met Khinssa. I like red, green and blue. I have a apple.");
    await click("a → an");
    await click("Ignore once");
    await click("Khinssa");
    await click("Add to dictionary");
    // The next problem opens by itself.
    await click("Turn off this rule");
    assert.deepEqual(await rows(), []);
    await click("Undo");
    assert.deepEqual(await rows(), ["a → an"]);

    const stored = await browser.run<string>("JSON.stringify({ ...localStorage })");
    assert.match(stored, /Khinssa/);
    assert.match(stored, /SERIAL_COMMA_ON/);
    assert.doesNotMatch(stored, /apple|We met/);

    await reload();
    assert.equal(await shown(), "");
    await paste("Khinssa likes red, green and blue.");
    assert.deepEqual(await rows(), []);
    await click("Turn on");
    assert.deepEqual(await rows(), ["green and → green, and"]);
  });

  it("hides possible issues and filters by category (U7)", async () => {
    await browser.run("localStorage.clear()");
    await reload();
    await paste("We met Khinssa.");
    assert.deepEqual(await rows(), []);
    assert.equal(await status(), "No errors found (1 possible issue hidden)");
    await browser.run(`document.querySelector("#possible").click()`);
    assert.deepEqual(await rows(), ["Khinssa"]);
    await browser.run(`document.querySelector("#possible").click()`);
    await paste("We met Khinssa. I have a apple. I recieve it.");
    assert.deepEqual(await rows(), ["a → an", "recieve → receive"]);
    assert.equal(await status(), "2 errors (1 possible issue hidden)");
    const button = `document.querySelector("#category")`;
    const isOpen = `document.querySelector("#categories").matches(":popover-open")`;
    const all = `document.querySelector("#categories input")`;
    const toggle = (name: string): Promise<void> =>
      browser.run(`document.querySelector('#categories input[value="${name}"]').click()`);
    assert.equal(await browser.run(`${button}.textContent`), "All");
    assert.ok(await browser.run(`[...document.querySelectorAll("#categories input")].every((box) => box.checked)`));
    await browser.run(`${button}.click()`);
    assert.ok(await browser.run(isOpen));
    assert.ok(await browser.run(`(() => {
      const { left, right, top, bottom } = document.querySelector("#categories").getBoundingClientRect();
      return left >= 0 && right <= innerWidth && bottom <= innerHeight && top >= ${button}.getBoundingClientRect().bottom;
    })()`), "the menu is under its button and inside the window");
    await toggle("Spelling");
    assert.deepEqual(await rows(), ["a → an"]);
    assert.ok(await browser.run(`${all}.indeterminate`));
    assert.match(await browser.run(`${button}.textContent`), /^\d of \d$/);
    await toggle("All");
    await toggle("All");
    assert.deepEqual(await rows(), []);
    assert.equal(await status(), "No problems shown (3 hidden)");
    await toggle("Spelling");
    assert.deepEqual(await rows(), ["recieve → receive"]);
    assert.equal(await browser.run(`${button}.textContent`), "Spelling");
    await toggle("Grammar");
    assert.deepEqual(await rows(), ["a → an", "recieve → receive"]);
    await press("Escape", 27);
    assert.ok(!(await browser.run(isOpen)));
    // The choice stays when the text changes.
    await paste("I have a apple, and I like it .");
    assert.deepEqual(await rows(), ["a → an"]);
  });

  it("shows the approved custom rules", async () => {
    await paste("Harry is mechanic.");
    assert.deepEqual(await rows(), ["mechanic → a mechanic"]);
  });

  it("follows the writing type and its settings", async () => {
    const choose = async (id: string, value: string): Promise<void> => {
      await browser.run(`(() => {
        const menu = document.querySelector("#${id}");
        menu.value = "${value}";
        menu.dispatchEvent(new Event("change"));
      })()`);
      await settle();
    };
    await paste("I'm gonna go. Because he was a great musician.");
    assert.deepEqual(await rows(), []);
    await choose("type", "email");
    assert.deepEqual(await rows(), ["gonna → going to", "Because"]);
    await choose("level-informal", "off");
    await choose("level-contraction", "possible");
    assert.deepEqual(await rows(), ["I'm → I am", "Because"]);
    await choose("type", "fiction");
    assert.deepEqual(await rows(), []);
    await choose("type", "email");
    assert.deepEqual(await rows(), ["I'm → I am", "Because"]);
    await click("Back to the default values");
    assert.deepEqual(await rows(), ["gonna → going to", "Because"]);
  });

  it("explains old words and accepts them for one writing type", async () => {
    const choose = (id: string, value: string): Promise<void> =>
      browser.run(`(() => {
        const menu = document.querySelector("#${id}");
        menu.value = "${value}";
        menu.dispatchEvent(new Event("change"));
      })()`);
    await paste("He runneth home, forswonk.");
    assert.deepEqual(await rows(), []);
    await choose("type", "blog");
    await settle();
    assert.deepEqual(await rows(), ["runneth → runs", "forswonk → forsook"]);
    await click("forswonk → forsook");
    const details = await browser.run<string>(`document.querySelector("#issues .details").innerText`);
    assert.match(details, /Overlabored; exhausted/);
    assert.match(details, /Webster's Unabridged Dictionary, 1913/);
    await click("Add to dictionary");
    assert.deepEqual(await rows(), ["runneth → runs"]);
    await choose("level-old", "everywhere");
    await settle();
    assert.deepEqual(await rows(), []);
  });

  it("has a light and a dark theme, from the first moment on", async () => {
    const back = (): Promise<string> => browser.run("getComputedStyle(document.body).backgroundColor");
    const [light, dark] = ["rgb(244, 243, 239)", "rgb(29, 31, 33)"];
    const setSystem = (value: string): Promise<unknown> =>
      browser.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
    const choose = (theme: string): Promise<void> =>
      browser.run(`(() => {
        const menu = document.querySelector("#theme");
        menu.value = "${theme}";
        menu.dispatchEvent(new Event("change"));
      })()`);
    try {
      await setSystem("light");
      assert.equal(await back(), light);
      await setSystem("dark");
      assert.equal(await back(), dark);
      await choose("light");
      assert.equal(await back(), light);
      await setSystem("light");
      await choose("dark");
      assert.equal(await back(), dark);

      const { identifier } = await browser.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `new MutationObserver(() => {
          if (document.body !== null) window.first ??= getComputedStyle(document.body).backgroundColor;
        }).observe(document, { childList: true, subtree: true });`,
      }) as { identifier: string };
      await browser.send("Page.reload");
      await browser.until(`window.first !== undefined && ${READY}`);
      await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      assert.equal(await browser.run("window.first"), dark);
      assert.equal(await browser.run(`document.querySelector("#theme").value`), "dark");
      await choose("system");
      assert.equal(await back(), light);
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  });

  it("can leave out the custom rules and the custom vocabulary", async () => {
    const toggle = async (id: string): Promise<void> => {
      await browser.run(`document.querySelector("#${id}").click()`);
      await settle();
    };
    const marked = (): Promise<string[]> => highlighted();
    await paste("Harry is mechanic. I recieve “it”. We met Castiel.");
    assert.deepEqual(await marked(), ["error: mechanic", "error: recieve", "possible: “", "possible: ”"]);
    await toggle("custom-rules");
    assert.deepEqual(await marked(), ["error: recieve"]);
    await toggle("custom-vocabulary");
    assert.deepEqual(await marked(), ["error: recieve", "possible: Castiel"]);
    // The choice is remembered.
    await reload();
    await paste("Harry is mechanic. We met Castiel.");
    assert.deepEqual(await marked(), ["possible: Castiel"]);
    await toggle("custom-vocabulary");
    await toggle("custom-rules");
    assert.deepEqual(await marked(), ["error: mechanic"]);
  });

  it("saves and restores a backup without the text", async () => {
    await paste("We met Khinssa and Khorrsa. I'm gonna go.");
    await click("Khinssa");
    await click("Add to dictionary");
    const backup = await browser.run<string>(`(async () => {
      let saved = null;
      const create = URL.createObjectURL;
      URL.createObjectURL = (blob) => { saved = blob; return create.call(URL, blob); };
      HTMLAnchorElement.prototype.click = function () { window.fileName = this.download; };
      document.querySelector("#export").click();
      return saved.text();
    })()`);
    assert.match(await browser.run<string>("window.fileName"), /^nab-settings-\d{4}-\d\d-\d\d\.json$/);
    assert.match(backup, /Khinssa/);
    assert.doesNotMatch(backup, /We met|Khorrsa/);

    const restore = async (content: string): Promise<string> => {
      await browser.run(`(() => {
        const files = new DataTransfer();
        files.items.add(new File([${JSON.stringify(content)}], "backup.json"));
        const input = document.querySelector("#backup");
        input.files = files.files;
        input.dispatchEvent(new Event("change"));
        return new Promise((resolve) => setTimeout(resolve, 100));
      })()`);
      await settle();
      return browser.run(`document.querySelector("#notice").textContent`);
    };
    const words = async (): Promise<string[]> => {
      return (await rows()).map((row) => row.split(" → ")[0]!);
    };
    await click("Remove");
    assert.deepEqual(await words(), ["Khinssa", "Khorrsa"]);
    assert.equal(await restore("{}"), "This is not a settings file of the grammar checker.");
    assert.equal(await restore(backup), "Settings restored. Words: 1, turned-off rules: 0.");
    assert.deepEqual(await words(), ["Khorrsa"]);
  });

  it("warns before closing only with uncopied changes (U10)", async () => {
    const warns = (): Promise<boolean> =>
      browser.run(`!window.dispatchEvent(new Event("beforeunload", { cancelable: true }))`);
    await paste("I have a apple.");
    assert.equal(await warns(), false);
    await click("a → an");
    await click("an");
    assert.equal(await warns(), true);
    await copied();
    assert.equal(await warns(), false);
  });

  it("shows HTML as text and cannot reach the network (T3)", async () => {
    browser.events.length = 0;
    await paste(`<img src="https://example.com/a.png" onerror="window.broken = 1"> I recieve <b>it</b>.`);
    assert.equal(await browser.run(`document.querySelectorAll("#text :is(img, b), #issues :is(img, b)").length`), 0);
    assert.equal(await browser.run("window.broken === undefined"), true);
    for (const attempt of [
      `fetch("https://example.com/")`,
      `new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = resolve;
        image.onerror = reject;
        image.src = "https://example.com/a.png";
      })`,
    ]) {
      assert.equal(await browser.run(`${attempt}.then(() => "reached", () => "blocked")`), "blocked");
    }
    const answered = browser.events.filter(({ method }) => method === "Network.responseReceived");
    assert.deepEqual(answered, []);
  });

  it("has an icon that the browser can show", async () => {
    const size = await browser.run<number>(`new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image.naturalWidth);
      image.onerror = () => reject(new Error("the icon is blocked or damaged"));
      image.src = document.querySelector("link[rel=icon]").href;
    })`);
    assert.ok(size > 0);
  });

  it("stays quick with a long text (Q4, Q5)", async () => {
    const sentence = "The **old** man said that “everything” was *fine*, and he walked home. ";
    const text = (paragraphs: number): string => `${sentence.repeat(20)}\n\n`.repeat(paragraphs);
    // 20,000 words only have to work, 5,000 must also be quick to edit.
    await paste(text(80));
    assert.equal(await status(), "No errors, 3200 possible issues");
    await paste(text(20));
    // Take the best of three, because other programs may use the processor.
    const typing = await browser.run<number>(`(() => {
      const field = document.querySelector("#text");
      field.focus();
      const times = [1, 2, 3].map(() => {
        getSelection().setPosition(field.children[0].firstChild, 3);
        document.body.offsetHeight;
        const start = performance.now();
        document.execCommand("insertText", false, "x");
        document.body.offsetHeight;
        return performance.now() - start;
      });
      return Math.min(...times);
    })()`);
    assert.ok(typing < 300, `one key takes ${typing.toFixed(0)} ms`);
  });
});

describe("the finished file", () => {
  it("contains no addresses to load and no libraries (T1, T3)", () => {
    const html = buildPage();
    assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
    assert.doesNotMatch(html, /<(?:script|img|link|iframe)[^>]*\s(?:src|href)="(?!data:)/i);
    const files = [...html.matchAll(/data-file="([^"]+)"/g)].map((match) => match[1]!);
    assert.ok(files.length > 15);
    assert.ok(files.every((path) => /^(data\/processed|rules)\//.test(path)));
    const modules = [...html.matchAll(/^\/\/ (\S+\.ts)$/gm)].map((match) => match[1]!);
    assert.ok(modules.every((path) => path.startsWith("src/")));
  });
});
