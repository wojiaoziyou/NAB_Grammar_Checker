/** The page: shows the text with its problems and applies the user's fixes. */

import type { TextIssue, TextReport } from "../engine/document.ts";
import { isAboutWord, topicOf } from "../engine/topics.ts";
import type { Additions, Variant } from "../engine/types.ts";
import {
  type Level,
  STARTING_LEVELS,
  type TypeCheck,
  type WritingType,
} from "../engine/writing-types.ts";
import type { Answer, Request } from "./messages.ts";
import {
  CATEGORY_NAMES,
  categoriesText,
  categoryOf,
  fixesForAll,
  moveIssue,
  showSpaces,
  statusText,
  wordCountText,
} from "./problems.ts";
import {
  BackupError,
  LEVEL_CHOICES,
  levelsOf,
  loadSettings,
  readBackup,
  saveSettings,
  type Settings,
  type Theme,
  TYPE_CHECKS,
  withLevel,
  writeBackup,
} from "./settings.ts";
import { type Mark, TextField } from "./text-field.ts";
import { type Edit, moveRange, type TextRange, TextStore } from "./text-store.ts";
import { showTheme } from "./theme.ts";

/** Wait for a pause in typing before checking again. */
const TYPING_PAUSE = 700;
/** How many problems the list shows at first, and how many more each time. */
const ROWS = 200;

const CHECK_NAMES: Record<TypeCheck, string> = {
  fragment: "Incomplete sentences",
  dialogue: "Grammar in dialogue",
  informal: "Informal English",
  contraction: "Contractions",
  tense: "Tense and time words",
  old: "Old English",
};
const LEVEL_NAMES: Record<Level, string> = {
  off: "Off",
  possible: "Possible issue",
  normal: "Normal",
  speech: "In dialogue",
  everywhere: "Everywhere",
};

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`the page has no #${id}`);
  return element as T;
}

/** Create an element. The text is never read as HTML. */
function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className !== "") element.className = className;
  element.textContent = text;
  return element;
}

function createButton(text: string, className: string, action: () => void): HTMLButtonElement {
  const button = create("button", className, text);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

/** Start the engine with the program code and the data inside this page. */
function startWorker(additions: Additions): Worker {
  const files = new Map<string, string>();
  for (const element of document.querySelectorAll<HTMLElement>("script[data-file]")) {
    files.set(element.dataset["file"]!, element.textContent);
    element.remove();
  }
  const code = new Blob([byId("engine").textContent], { type: "text/javascript" });
  const worker = new Worker(URL.createObjectURL(code));
  worker.postMessage({ type: "load", files, additions } satisfies Request);
  return worker;
}

const additionsOf = ({ customRules, customVocabulary }: Settings): Additions => {
  return { customRules, customVocabulary };
};

class Page {
  readonly #store = new TextStore();
  #settings = loadSettings();
  readonly #worker = startWorker(additionsOf(this.#settings));

  readonly #text = new TextField(byId("text"), () => this.#takeOverTyping());
  readonly #list = byId<HTMLOListElement>("issues");
  readonly #status = byId("status");
  readonly #notice = byId("notice");
  readonly #category = byId<HTMLButtonElement>("category");
  readonly #categories = byId("categories");
  readonly #possible = byId<HTMLInputElement>("possible");
  readonly #variant = byId<HTMLSelectElement>("variant");
  readonly #type = byId<HTMLSelectElement>("type");
  readonly #theme = byId<HTMLSelectElement>("theme");
  readonly #customRules = byId<HTMLInputElement>("custom-rules");
  readonly #customVocabulary = byId<HTMLInputElement>("custom-vocabulary");

  /** The problems of the last check, moved along with later changes. */
  #issues: TextIssue[] = [];
  #skipped: TextRange[] = [];
  readonly #hiddenCategories = new Set<string>();
  #selected: TextIssue | null = null;
  #maxRows = ROWS;
  /** After a fix, select the first problem from this place on. */
  #continueAt: number | null = null;

  #isReady = false;
  #hasFailed = false;
  /** The number of the newest check. Older answers are out of date. */
  #checkId = 0;
  #isChecking = false;
  #mustCheckAgain = false;
  #timer: number | undefined;

  constructor() {
    this.#worker.addEventListener("message", ({ data }: MessageEvent<Answer>) => {
      this.#receive(data);
    });
    this.#worker.addEventListener("error", ({ message }) => this.#fail(message));
    this.#listenToText();
    this.#listenToButtons();
    this.#addCategories();
    this.#showChoices();
    this.#show();
  }

  // Input

  #takeOverTyping(): void {
    const edit = this.#store.type(this.#text.value, performance.now());
    if (edit === null) return this.#show();
    this.#moveIssues([edit]);
    this.#show();
    this.#checkLater();
  }

  #listenToText(): void {
    const element = byId("text");
    element.addEventListener("paste", (event) => {
      event.preventDefault();
      const pasted = event.clipboardData?.getData("text/plain") ?? "";
      if (pasted === "") return;
      if (this.#text.isEverythingSelected) this.#load(pasted);
      else this.#text.replaceSelection(pasted);
    });
    element.addEventListener("click", () => {
      const { start, end } = this.#text.selection;
      if (start !== end) return;
      const place = this.#store.toPlace(start);
      const found = this.#visibleIssues().find((one) => one.start <= place && place <= one.end);
      if (found !== undefined) this.#select(found, "list");
    });
    document.addEventListener("keydown", (event) => {
      if (!event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const isRedo = key === "y" || (key === "z" && event.shiftKey);
      if (!isRedo && key !== "z") return;
      event.preventDefault();
      this.#travel(isRedo ? "redo" : "undo");
    });
  }

  #listenToButtons(): void {
    const file = byId<HTMLInputElement>("file");
    byId("paste").addEventListener("click", () => void this.#paste());
    byId("open").addEventListener("click", () => file.click());
    byId("copy").addEventListener("click", () => void this.#copy());
    // The cursor must stay in the text.
    byId("view").addEventListener("mousedown", (event) => event.preventDefault());
    byId("view").addEventListener("click", () => {
      this.#settings.isRaw = !this.#settings.isRaw;
      saveSettings(this.#settings);
      this.#showView();
      this.#show();
    });
    byId("undo").addEventListener("click", () => this.#travel("undo"));
    byId("redo").addEventListener("click", () => this.#travel("redo"));
    file.addEventListener("change", () => {
      const chosen = file.files?.[0];
      if (chosen !== undefined) void this.#open(chosen);
      file.value = "";
    });
    document.addEventListener("dragover", (event) => event.preventDefault());
    document.addEventListener("drop", (event) => {
      const dropped = event.dataTransfer?.files[0];
      if (dropped === undefined) return;
      event.preventDefault();
      void this.#open(dropped);
    });
    this.#variant.addEventListener("change", () => {
      this.#settings.variant = this.#variant.value as Variant | "auto";
      this.#changeSettings();
    });
    this.#type.addEventListener("change", () => {
      this.#settings.writingType = this.#type.value as WritingType;
      this.#changeSettings();
    });
    this.#theme.addEventListener("change", () => {
      this.#settings.theme = this.#theme.value as Theme;
      saveSettings(this.#settings);
      showTheme(this.#settings.theme);
    });
    for (const box of [this.#customRules, this.#customVocabulary]) {
      box.addEventListener("change", () => {
        this.#settings.customRules = this.#customRules.checked;
        this.#settings.customVocabulary = this.#customVocabulary.checked;
        this.#changeSettings();
        // The engine starts again, which takes longer than a check.
        if (this.#isChecking) this.#status.textContent = "Loading the rules…";
      });
    }
    const backup = byId<HTMLInputElement>("backup");
    byId("export").addEventListener("click", () => this.#saveBackup());
    byId("import").addEventListener("click", () => backup.click());
    backup.addEventListener("change", () => {
      const chosen = backup.files?.[0];
      if (chosen !== undefined) void this.#restoreBackup(chosen);
      backup.value = "";
    });
    this.#possible.addEventListener("change", () => {
      this.#settings.showPossible = this.#possible.checked;
      saveSettings(this.#settings);
      this.#show();
    });
    window.addEventListener("beforeunload", (event) => {
      if (this.#store.isUncopied) event.preventDefault();
    });
  }

  async #paste(): Promise<void> {
    try {
      this.#load(await navigator.clipboard.readText());
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      // The browser asks for permission, and the user may refuse.
      this.#text.focus();
      this.#text.select(0, this.#text.value.length);
      this.#notice.textContent = "The browser did not allow this. Press Ctrl+V instead.";
    }
  }

  async #open(file: File): Promise<void> {
    try {
      const bytes = await file.arrayBuffer();
      this.#load(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
      this.#notice.textContent = `${file.name} is not a readable UTF-8 text file.`;
    }
  }

  async #copy(): Promise<void> {
    const { text } = this.#store;
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      this.#notice.textContent = "The browser did not allow copying. Click the page and try again.";
      return;
    }
    this.#store.markCopied();
    this.#notice.textContent = "Copied.";
  }

  // Changes to the text

  #load(text: string): void {
    this.#store.load(text);
    this.#maxRows = ROWS;
    this.#issues = [];
    this.#skipped = [];
    this.#selected = null;
    this.#takeOverText();
    byId("editor").scrollTop = 0;
  }

  #applyEdits(edits: readonly Edit[]): void {
    const sorted = this.#store.apply(edits);
    this.#moveIssues(sorted);
    this.#takeOverText();
  }

  #travel(direction: "undo" | "redo"): void {
    const can = direction === "undo" ? this.#store.canUndo : this.#store.canRedo;
    if (!can) return;
    this.#store[direction]();
    this.#issues = [];
    this.#skipped = [];
    this.#continueAt = this.#selected?.start ?? null;
    this.#selected = null;
    this.#takeOverText();
  }

  /** Show the text of the store and check it. */
  #takeOverText(): void {
    this.#notice.textContent = "";
    this.#text.value = this.#store.view;
    this.#show();
    this.#check();
  }

  #moveIssues(edits: readonly Edit[]): void {
    const selected = this.#selected;
    this.#selected = null;
    this.#issues = this.#issues.flatMap((issue) => {
      const moved = moveIssue(issue, edits);
      if (issue === selected) this.#selected = moved;
      return moved ?? [];
    });
    this.#skipped = this.#skipped
      .map((range) => moveRange(range, edits))
      .filter((range) => range !== null);
  }

  // Checking

  #checkLater(): void {
    window.clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => this.#check(), TYPING_PAUSE);
  }

  #check(): void {
    window.clearTimeout(this.#timer);
    this.#checkId++;
    if (!this.#isReady || this.#hasFailed) return;
    if (this.#isChecking) {
      this.#mustCheckAgain = true;
      return;
    }
    this.#isChecking = true;
    this.#worker.postMessage({
      type: "check",
      id: this.#checkId,
      text: this.#store.text,
      variant: this.#settings.variant,
      levels: levelsOf(this.#settings),
      disabledTopics: new Set(this.#settings.disabledRules.map(({ topic }) => topic)),
      words: new Set(this.#settings.words),
      additions: additionsOf(this.#settings),
    } satisfies Request);
    this.#list.ariaBusy = "true";
    this.#showStatus();
  }

  #receive(answer: Answer): void {
    if (answer.type === "failed") return this.#fail(answer.message);
    if (answer.type === "ready") {
      this.#isReady = true;
      return this.#check();
    }
    this.#isChecking = false;
    this.#list.ariaBusy = String(this.#mustCheckAgain);
    if (answer.id === this.#checkId) this.#takeOverReport(answer.report);
    if (this.#mustCheckAgain) {
      this.#mustCheckAgain = false;
      this.#check();
    }
  }

  #fail(message: string): void {
    this.#hasFailed = true;
    this.#status.textContent = `The check stopped with an error. Reload the page. (${message})`;
  }

  #takeOverReport({ issues, skipped, variant }: TextReport): void {
    this.#issues = issues;
    this.#skipped = skipped;
    const names = { "en-US": "American", "en-GB": "British" };
    const main = variant.main === null ? "Not clear" : names[variant.main];
    const counts = `${variant["en-US"]} American, ${variant["en-GB"]} British`;
    const hasWords = variant["en-US"] + variant["en-GB"] > 0;
    byId("detected").textContent = hasWords ? `${main} (${counts} spellings)` : "";

    const visible = this.#visibleIssues();
    const old = this.#selected;
    const place = this.#continueAt;
    this.#continueAt = null;
    this.#selected = null;
    if (place !== null) {
      const next = visible.find(({ start }) => start >= place) ?? visible.at(-1);
      this.#show();
      if (next !== undefined) this.#select(next, "both");
      return;
    }
    if (old !== null) {
      const same = ({ start, ruleId }: TextIssue): boolean =>
        start === old.start && ruleId === old.ruleId;
      this.#selected = visible.find(same) ?? null;
    }
    this.#show();
  }

  // What the page shows

  /** The problems that the user did not hide. */
  #visibleIssues(): TextIssue[] {
    return this.#unignoredIssues().filter(
      (issue) =>
        (this.#possible.checked || issue.confidence === "error") &&
        !this.#hiddenCategories.has(categoryOf(issue)),
    );
  }

  #unignoredIssues(): TextIssue[] {
    const { ignored } = this.#store;
    return this.#issues.filter(
      ({ start, end, ruleId }) =>
        !ignored.some((one) => one.ruleId === ruleId && one.start === start && one.end === end),
    );
  }

  #show(): void {
    this.#showCategories();
    const visible = this.#visibleIssues();
    if (this.#selected !== null && !visible.includes(this.#selected)) this.#selected = null;
    this.#showMarks(visible);
    this.#showList(visible);
    this.#showStatus();
    this.#list.ariaBusy = String(this.#isChecking);
    byId("count").textContent = wordCountText(this.#store.view);
    byId<HTMLButtonElement>("undo").disabled = !this.#store.canUndo;
    byId<HTMLButtonElement>("redo").disabled = !this.#store.canRedo;
    byId<HTMLButtonElement>("copy").disabled = this.#store.text === "";
  }

  #showStatus(): void {
    if (this.#hasFailed) return;
    const isEmpty = this.#store.text.trim() === "";
    if (isEmpty) {
      this.#status.textContent = this.#isReady ? "Ready" : "Loading the rules…";
    } else if (!this.#isReady) {
      this.#status.textContent = "Loading the rules. The check starts in a moment…";
    } else if (this.#isChecking && this.#issues.length === 0) {
      this.#status.textContent = "Checking…";
    } else {
      this.#status.textContent = statusText(this.#visibleIssues(), this.#unignoredIssues());
    }
  }

  /** Fill the menu with a checkbox for all categories and one for each. */
  #addCategories(): void {
    const hidden = this.#hiddenCategories;
    const addBox = (name: string, change: (isChecked: boolean) => void): void => {
      const box = create("input");
      box.type = "checkbox";
      box.value = name;
      box.addEventListener("change", () => {
        change(box.checked);
        this.#show();
      });
      const label = create("label");
      label.append(box, name, create("span", "count"));
      this.#categories.append(label);
    };
    addBox("All", (isChecked) => {
      hidden.clear();
      if (!isChecked) for (const name of CATEGORY_NAMES) hidden.add(name);
    });
    for (const name of CATEGORY_NAMES) {
      addBox(name, (isChecked) => {
        if (isChecked) hidden.delete(name);
        else hidden.add(name);
      });
    }
    this.#categories.addEventListener("beforetoggle", () => {
      const { left, bottom } = this.#category.getBoundingClientRect();
      // Near the right edge of the window, the menu starts further to the left.
      const start = `max(8px, min(${left}px, 100vw - 250px - 8px))`;
      this.#categories.style.inset = `${bottom + 4}px auto auto ${start}`;
      this.#categories.style.maxHeight = `calc(100vh - ${bottom + 4}px - 8px)`;
    });
    window.addEventListener("resize", () => this.#categories.hidePopover());
  }

  #showCategories(): void {
    const hidden = this.#hiddenCategories;
    const categories = this.#unignoredIssues().map(categoryOf);
    for (const label of this.#categories.children) {
      const box = label.querySelector("input")!;
      const isAll = label === this.#categories.firstElementChild;
      const count = isAll ? categories.length : categories.filter((one) => one === box.value).length;
      label.querySelector(".count")!.textContent = String(count);
      box.checked = isAll ? hidden.size === 0 : !hidden.has(box.value);
      box.indeterminate = isAll && hidden.size > 0 && hidden.size < CATEGORY_NAMES.length;
    }
    this.#category.textContent = categoriesText(hidden);
  }

  /** Highlight the problems, and the parts that were not checked. */
  #showMarks(visible: readonly TextIssue[]): void {
    const toMark = ({ start, end }: TextRange, name: string): Mark => ({
      start: this.#store.toView(start),
      end: this.#store.toView(end),
      name,
    });
    const marks = visible.map((issue) => {
      return toMark(issue, issue.confidence + (issue === this.#selected ? "-selected" : ""));
    });
    // Rendered code already looks different from normal text.
    if (this.#text.isRaw) marks.push(...this.#skipped.map((range) => toMark(range, "skipped")));
    marks.sort((one, other) => one.start - other.start);
    let end = 0;
    const separate = marks.filter((mark) => {
      if (mark.start < end) return false;
      end = mark.end;
      return true;
    });
    this.#text.highlight(separate);
  }

  /** Show the first problems. Thousands at once would make the page slow. */
  #showList(visible: readonly TextIssue[]): void {
    if (this.#selected !== null) {
      this.#maxRows = Math.max(this.#maxRows, visible.indexOf(this.#selected) + ROWS / 4);
    }
    const items = visible.slice(0, this.#maxRows).map((issue) => this.#createItem(issue));
    const rest = visible.length - items.length;
    if (rest > 0) {
      const item = create("li", "more");
      const more = createButton(`Show more (${rest} left)`, "", () => {
        this.#maxRows += ROWS;
        this.#show();
      });
      item.append(more);
      items.push(item);
    }
    this.#list.replaceChildren(...items);
  }

  #createItem(issue: TextIssue): HTMLLIElement {
    const isSelected = issue === this.#selected;
    const item = create("li", issue.confidence);
    item.classList.toggle("selected", isSelected);
    const row = createButton("", "row", () => this.#select(issue, "text"));
    row.setAttribute("aria-expanded", String(isSelected));
    const found = showSpaces(this.#store.text.slice(issue.start, issue.end));
    const [first] = issue.suggestions;
    const change = first === undefined ? found : `${found} → ${showSpaces(first.label)}`;
    const badge = issue.confidence === "error" ? "Error" : "Possible";
    row.append(create("span", "badge", badge), create("span", "change", change));
    item.append(row);
    if (isSelected) item.append(this.#createDetails(issue));
    return item;
  }

  #createDetails(issue: TextIssue): HTMLElement {
    const details = create("div", "details");
    details.append(create("p", "", issue.message));

    const fixes = create("div", "buttons");
    let mustEdit = issue.suggestions.length > 0;
    for (const { label, fix } of issue.suggestions) {
      const button = createButton(showSpaces(label), "fix", () => {
        if (fix !== null) this.#fix(issue, [fix]);
      });
      button.disabled = fix === null;
      if (fix !== null) mustEdit = false;
      fixes.append(button);
    }
    const all = fixesForAll(issue, this.#visibleIssues(), this.#store.text);
    if (all.length > 1) {
      fixes.append(createButton(`Fix all ${all.length}`, "", () => this.#fix(issue, all)));
    }
    if (fixes.childElementCount > 0) details.append(fixes);
    if (issue.suggestions.length === 0) {
      details.append(create("p", "hint", "No reliable suggestion. Change it in the text by hand."));
    } else if (mustEdit) {
      const hint = "This would remove formatting, so change it in the text by hand.";
      details.append(create("p", "hint", hint));
    }

    const facts = [categoryOf(issue), `${issue.source}, ${issue.ruleId}`];
    const places = (issue.repeats?.length ?? 0) + 1;
    if (places > 1) facts.unshift(`${places} times in the text`);
    details.append(create("p", "facts", facts.join(" · ")), this.#createActions(issue));
    return details;
  }

  #createActions(issue: TextIssue): HTMLElement {
    const actions = create("div", "buttons");
    const add = (text: string, action: () => void): void => {
      actions.append(createButton(text, "quiet", action));
    };
    add("Ignore once", () => {
      const { start, end, ruleId } = issue;
      this.#continueAt = end;
      this.#store.ignore({ start, end, ruleId });
      this.#show();
      this.#check();
    });
    if (isAboutWord(issue.ruleId)) {
      const word = this.#store.text.slice(issue.start, issue.end);
      add("Add to dictionary", () => {
        this.#continueAt = issue.end;
        this.#settings.words = [...this.#settings.words, word].sort();
        this.#changeSettings();
      });
    } else {
      add("Turn off this rule", () => {
        this.#continueAt = issue.end;
        const rule = { topic: topicOf(issue.ruleId), name: issue.ruleName };
        this.#settings.disabledRules = [...this.#settings.disabledRules, rule];
        this.#changeSettings();
      });
    }
    return actions;
  }

  #fix(issue: TextIssue, edits: readonly Edit[]): void {
    this.#continueAt = issue.start;
    this.#applyEdits(edits);
  }

  /** Open a problem and scroll to it in the list, in the text or in both. */
  #select(issue: TextIssue, scrollTo: "list" | "text" | "both"): void {
    this.#selected = issue === this.#selected && scrollTo === "text" ? null : issue;
    this.#show();
    const row = this.#list.querySelector<HTMLElement>(".selected .row");
    // The list was drawn again, so the focus would be lost.
    if (scrollTo !== "list") row?.focus({ preventScroll: true });
    row?.closest("li")?.scrollIntoView({ block: "nearest" });
    if (scrollTo !== "list" && this.#selected !== null) {
      const { start, end } = this.#selected;
      this.#text.scrollTo({ start: this.#store.toView(start), end: this.#store.toView(end) });
    }
  }

  // Settings

  #changeSettings(): void {
    saveSettings(this.#settings);
    this.#showChoices();
    this.#check();
  }

  #saveBackup(): void {
    const content = new Blob([writeBackup(this.#settings)], { type: "application/json" });
    const link = create("a");
    link.href = URL.createObjectURL(content);
    link.download = `nab-settings-${new Date().toLocaleDateString("sv")}.json`;
    link.click();
    // The download has its own copy after this moment.
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  async #restoreBackup(file: File): Promise<void> {
    try {
      const restored = readBackup(await file.text());
      const lost = this.#settings.words.filter((word) => !restored.words.includes(word));
      const question =
        `The backup does not have ${lost.length} of the words in your dictionary ` +
        `(${lost.slice(0, 5).join(", ")}${lost.length > 5 ? "…" : ""}). Restore it anyway?`;
      if (lost.length > 0 && !window.confirm(question)) return;
      this.#settings = restored;
      this.#changeSettings();
      this.#show();
      const rules = restored.disabledRules.length;
      this.#notice.textContent =
        `Settings restored. Words: ${restored.words.length}, turned-off rules: ${rules}.`;
    } catch (error) {
      if (!(error instanceof BackupError)) throw error;
      this.#notice.textContent = error.message;
    }
  }

  /** Show how strict each check is, with a menu to change it. */
  #showLevels(): void {
    const { writingType, levels } = this.#settings;
    const typeName = this.#type.selectedOptions[0]?.textContent ?? "";
    byId("levels-title").textContent = `Rules for current writing type "${typeName}"`;
    const current = levelsOf(this.#settings);
    const items = TYPE_CHECKS.map((check) => {
      const menu = create("select");
      for (const level of LEVEL_CHOICES[check]) {
        const isStart = level === STARTING_LEVELS[writingType][check];
        const name = LEVEL_NAMES[level] + (isStart ? " (default)" : "");
        menu.append(new Option(name, level, isStart, level === current[check]));
      }
      menu.addEventListener("change", () => {
        this.#settings.levels = withLevel(this.#settings, check, menu.value as Level);
        this.#changeSettings();
      });
      const item = create("li");
      const label = create("label", "", CHECK_NAMES[check]);
      menu.id = `level-${check}`;
      label.htmlFor = menu.id;
      item.append(label, menu);
      return item;
    });
    if (levels[writingType] !== undefined) {
      const item = create("li");
      item.append(
        createButton("Back to the default values", "quiet", () => {
          const { [writingType]: _, ...others } = this.#settings.levels;
          this.#settings.levels = others;
          this.#changeSettings();
        }),
      );
      items.push(item);
    }
    // The menus are drawn again, so the focus would be lost.
    const focused = document.activeElement?.id ?? "";
    byId("levels").replaceChildren(...items);
    if (focused.startsWith("level-")) byId(focused).focus();
  }

  /** Show the text raw or rendered, and offer the other one. */
  #showView(): void {
    const { isRaw } = this.#settings;
    if (this.#text.isRaw !== isRaw) this.#text.isRaw = isRaw;
    byId("view").textContent = isRaw ? "Show rendered text" : "Show raw Markdown";
  }

  #showChoices(): void {
    this.#showView();
    const { words, disabledRules } = this.#settings;
    this.#variant.value = this.#settings.variant;
    this.#type.value = this.#settings.writingType;
    this.#theme.value = this.#settings.theme;
    this.#customRules.checked = this.#settings.customRules;
    this.#customVocabulary.checked = this.#settings.customVocabulary;
    showTheme(this.#settings.theme);
    this.#possible.checked = this.#settings.showPossible;
    this.#showLevels();
    const showList = (id: string, names: string[], button: string, remove: (at: number) => void) => {
      const items = names.map((name, at) => {
        const item = create("li", "", name);
        item.append(createButton(button, "quiet", () => remove(at)));
        return item;
      });
      byId(id).replaceChildren(...(items.length > 0 ? items : [create("li", "hint", "None")]));
    };
    showList("words", words, "Remove", (at) => {
      this.#settings.words = words.toSpliced(at, 1);
      this.#changeSettings();
    });
    const names = disabledRules.map(({ topic, name }) => `${name} (${topic})`);
    showList("rules", names, "Turn on", (at) => {
      this.#settings.disabledRules = disabledRules.toSpliced(at, 1);
      this.#changeSettings();
    });
  }
}

new Page();
