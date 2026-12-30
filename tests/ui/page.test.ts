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

  it("puts every highlight exactly behind its word", async () => {
    const line = "Some words that fill the line, and then I recieve a\tletter — wow 😀. ";
    await paste(`${line.repeat(12)}\n\n- ${line.repeat(9)}\n\nThe end.\n`);
    const sizes = await browser.run<string[]>(
      `["#marks", "#text"].map((id) =>
        [...document.querySelectorAll(id + " > *")].map((line) => line.getBoundingClientRect().top).join())`,
    );
    assert.equal(sizes[0], sizes[1]);
    // Click in the text where the third highlight is. The cursor must land in the word.
    const place = await browser.run<{ x: number; y: number }>(`(() => {
      const { x, y, width, height } = document.querySelectorAll("mark")[2].getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await browser.send("Input.dispatchMouseEvent", { type, ...place, button: "left", clickCount: 1 });
    }
    const near = await browser.run<string>(`(() => {
      const { anchorNode, anchorOffset } = getSelection();
      return anchorNode.textContent.slice(anchorOffset - 7, anchorOffset + 7);
    })()`);
    assert.match(near, /reci|ieve/);
    assert.equal(
      await browser.run(`[...document.querySelectorAll("#issues li")]
        .findIndex((item) => item.classList.contains("selected"))`),
      2,
    );
  });

  it("has more space between paragraphs than between lines", async () => {
    await paste(`${"Many words in one long paragraph. ".repeat(9)}\nNext paragraph.\n\nLast one.`);
    const [line, next, blank] = await browser.run<number[]>(`(() => {
      const [first, second, , last] = document.querySelectorAll("#text > *");
      const range = document.createRange();
      const topOf = (element, at) => {
        range.setStart(element.firstChild, at);
        range.setEnd(element.firstChild, at + 1);
        return range.getBoundingClientRect().top;
      };
      const length = first.textContent.length;
      const tops = [...new Set([...Array(length).keys()].map((at) => topOf(first, at)))];
      return [tops[1] - tops[0], topOf(second, 0) - tops.at(-1), topOf(last, 0) - topOf(second, 0)];
    })()`) as [number, number, number];
    assert.ok(next > line * 1.15 && next < line * 1.6, `${line} and ${next}`);
    assert.ok(blank > line * 1.4 && blank < line * 2.2, `${line} and ${blank}`);
  });

  it("shows the cursor of a new paragraph where its text will be", async () => {
    await paste("First paragraph.\n\nLast paragraph.");
    const topOf = (line: number): Promise<number> =>
      browser.run(`(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelectorAll("#text > *")[${line}]);
        return range.getClientRects()[0].top;
      })()`);
    for (const line of [0, 2]) {
      await putCursor(line, line === 0 ? 16 : 15);
      await press("Enter", 13, { text: "\r" });
      const empty = await topOf(line + 1);
      await type("x");
      assert.equal(await topOf(line + 1), empty);
      await press("Backspace", 8);
      await press("Backspace", 8);
    }
  });

  it("can be edited like a normal text field", async () => {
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
    await putCursor(1, 0);
    await browser.send("Input.imeSetComposition", { text: "zai", selectionStart: 3, selectionEnd: 3 });
    await type("在");
    assert.equal(await shown(), "Say 你好!.\n在\nEnd.");
    assert.equal(await copied(), "Say 你好!.\n在\nEnd.");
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

    await browser.send("Page.reload");
    await browser.until(READY);
    assert.equal(await shown(), "");
    await paste("Khinssa likes red, green and blue.");
    assert.deepEqual(await rows(), []);
    await click("Turn on");
    assert.deepEqual(await rows(), ["green and → green, and"]);
  });

  it("hides possible issues and filters by category (U7)", async () => {
    await browser.run("localStorage.clear()");
    await browser.send("Page.reload");
    await browser.until(READY);
    await paste("We met Khinssa.");
    assert.deepEqual(await rows(), []);
    assert.equal(await status(), "No errors found (1 possible issue hidden)");
    await browser.run(`document.querySelector("#possible").click()`);
    assert.deepEqual(await rows(), ["Khinssa"]);
    await browser.run(`document.querySelector("#possible").click()`);
    await paste("We met Khinssa. I have a apple. I recieve it.");
    assert.deepEqual(await rows(), ["a → an", "recieve → receive"]);
    assert.equal(await status(), "2 errors (1 possible issue hidden)");
    await browser.run(`(() => {
      const list = document.querySelector("#category");
      list.value = "Spelling";
      list.dispatchEvent(new Event("change"));
    })()`);
    assert.deepEqual(await rows(), ["recieve → receive"]);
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
    assert.equal(await browser.run(`document.querySelectorAll("main img, main b").length`), 0);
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
    const sentence = "The old man said that “everything” was fine, and he walked home. ";
    await paste(`${sentence.repeat(20)}\n\n`.repeat(80));
    // Take the best of three, because other programs may use the processor.
    const typing = await browser.run<number>(`(() => {
      const field = document.querySelector("#text");
      field.focus();
      const times = [1, 2, 3].map(() => {
        getSelection().setPosition(field.children[0].firstChild, 5);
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
    assert.ok(files.every((path) => /^(data\/generated|rules)\//.test(path)));
    const modules = [...html.matchAll(/^\/\/ (\S+\.ts)$/gm)].map((match) => match[1]!);
    assert.ok(modules.every((path) => path.startsWith("src/")));
  });
});
