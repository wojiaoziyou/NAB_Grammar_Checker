/**
 * An editable text with one element per line, raw or rendered.
 *
 * The browser moves the cursor, and every change to the text is made here. The
 * elements always hold the complete text, with hidden Markdown symbols. That is
 * why places in the text can be found by counting characters.
 */

import { type Change, FormattedText } from "./formatting.ts";
import { createLine, replaceChanged } from "./lines.ts";
import type { TextRange } from "./text-store.ts";

/** A highlighted part of the text. */
export interface Mark extends TextRange {
  /** The name of the highlight in the style sheet. */
  name: string;
}

/**
 * Return the text that an input adds, "" if it deletes, or null for neither.
 *
 * `lineBreak` is what the Enter key adds.
 */
function insertedText(event: InputEvent, lineBreak: string): string | null {
  const { inputType, data, dataTransfer } = event;
  if (inputType.startsWith("delete")) return "";
  if (!inputType.startsWith("insert")) return null;
  if (inputType === "insertParagraph" || inputType === "insertLineBreak") return lineBreak;
  return data ?? dataTransfer?.getData("text/plain") ?? null;
}

function textNodesIn(line: Node): Text[] {
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode() !== null) nodes.push(walker.currentNode as Text);
  return nodes;
}

const isHidden = (node: Text): boolean => node.parentElement!.classList.contains("hidden");

export class TextField {
  readonly #element: HTMLElement;
  readonly #onInput: () => void;
  #formatted = new FormattedText("");
  #isRaw = false;
  /** Whether Shift was held. The browser reports Enter and Shift+Enter alike. */
  #hasShift = false;
  /** What each line shows, to find the ones that changed. */
  #shown: string[] = [];

  /** `onInput` is called after every change by the user. */
  constructor(element: HTMLElement, onInput: () => void) {
    this.#element = element;
    this.#onInput = onInput;
    this.#draw("");
    element.addEventListener("keydown", ({ shiftKey }) => {
      this.#hasShift = shiftKey;
    });
    element.addEventListener("beforeinput", (event) => this.#edit(event));
    // The browser itself writes unfinished words, for example of a Chinese keyboard.
    element.addEventListener("input", () => {
      this.#formatted = this.#format(this.#read());
      this.#showPlaceholder();
      this.#onInput();
    });
    element.addEventListener("compositionend", () => this.#repair());
    for (const type of ["copy", "cut"] as const) {
      element.addEventListener(type, (event) => {
        const { selection } = this;
        event.preventDefault();
        if (selection.start === selection.end) return;
        event.clipboardData?.setData("text/plain", this.#formatted.copy(selection));
        if (type === "cut") this.replaceSelection("");
      });
    }
    element.addEventListener("dragstart", (event) => event.preventDefault());
  }

  get value(): string {
    return this.#formatted.text;
  }

  /** Show another text, with the cursor at the same place if possible. */
  set value(text: string) {
    const hasFocus = document.activeElement === this.#element;
    const { start } = this.selection;
    this.#draw(text);
    if (hasFocus) this.select(Math.min(start, text.length));
  }

  get isRaw(): boolean {
    return this.#isRaw;
  }

  /**
   * Show the Markdown symbols, or hide them and show what they mean.
   *
   * The cursor stays in the text and at the same height on the screen, although
   * the lines above it change. Without a visible cursor, the first line stays.
   */
  set isRaw(isRaw: boolean) {
    const { value, selection } = this;
    const hasCursor = this.#element.contains(getSelection()?.anchorNode ?? null);
    const view = this.#element.closest("#editor");
    const kept = this.#placeToKeep(hasCursor ? selection.start : null, view);
    const top = this.#topOf(kept);
    this.#isRaw = isRaw;
    const isShown = hasCursor && !this.#format(value).isInGap(selection.start);
    this.#draw(value, isShown ? selection.start : null);
    if (hasCursor) this.select(selection.start, selection.end);
    if (view !== null) view.scrollTop += this.#topOf(kept) - top;
  }

  get selection(): TextRange {
    const selection = getSelection();
    if (selection === null || selection.rangeCount === 0) return { start: 0, end: 0 };
    return this.#toTextRange(selection.getRangeAt(0));
  }

  get isEverythingSelected(): boolean {
    return this.#formatted.isEverything(this.selection);
  }

  select(start: number, end = start): void {
    const [from, to] = [this.#nodeAt(start), this.#nodeAt(end)];
    getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  }

  focus(): void {
    this.#element.focus();
  }

  /** Replace the selection as if the user typed the text. */
  replaceSelection(text: string): void {
    this.#apply(this.#formatted.replace(this.selection, text.replace(/\r\n?/g, "\n")));
  }

  /** Draw the highlights. The marks must be sorted. */
  highlight(marks: readonly Mark[]): void {
    const ranges = new Map<string, StaticRange[]>();
    const lines = [...this.#element.children];
    let line = 0;
    let lineStart = 0;
    let length = lines[0]!.textContent.length;
    let nodes = textNodesIn(lines[0]!);
    let index = 0;
    let nodeStart = 0;
    /** Find a place. The places only move forward, so nothing is read twice. */
    const find = (place: number, isEnd: boolean): { node: Node; offset: number } => {
      while (place > lineStart + length) {
        lineStart += length + 1;
        length = lines[++line]!.textContent.length;
        nodes = textNodesIn(lines[line]!);
        index = 0;
        nodeStart = lineStart;
      }
      for (; index < nodes.length; nodeStart += nodes[index++]!.length) {
        const node = nodes[index]!;
        const offset = place - nodeStart;
        if (isEnd ? offset <= node.length : offset < node.length) return { node, offset };
      }
      return { node: lines[line]!, offset: lines[line]!.childNodes.length };
    };
    for (const { start, end, name } of marks) {
      const [from, to] = [find(start, false), find(end, true)];
      const range = new StaticRange({
        startContainer: from.node, startOffset: from.offset, endContainer: to.node, endOffset: to.offset,
      });
      const known = ranges.get(name);
      if (known === undefined) ranges.set(name, [range]);
      else known.push(range);
    }
    CSS.highlights.clear();
    for (const [name, found] of ranges) {
      const highlight = new Highlight();
      for (const range of found) highlight.add(range);
      CSS.highlights.set(name, highlight);
    }
  }

  /** Scroll until the place is in the middle of the visible area. */
  scrollTo({ start, end }: TextRange): void {
    const view = this.#element.closest("#editor");
    const [from, to] = [this.#nodeAt(start), this.#nodeAt(end)];
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    if (view === null) return;
    const { top, height } = view.getBoundingClientRect();
    const place = range.getBoundingClientRect();
    view.scrollTop += place.top + place.height / 2 - top - height / 2;
  }

  #edit(event: InputEvent): void {
    // Unfinished words cannot be stopped, see "input" above.
    if (event.isComposing || event.inputType === "insertCompositionText") return;
    event.preventDefault();
    const { selection } = this;
    const lineBreak = this.#hasShift ? "\n" : this.#formatted.breakAt(selection.start);
    const text = insertedText(event, lineBreak);
    if (text === null) return;
    const isCursor = selection.start === selection.end;
    const direction = event.inputType.endsWith("Forward") ? "forward" : "back";
    if (text === "" && isCursor) {
      const isAtSymbol = direction === "back" && this.#formatted.isAfterPrefix(selection.start);
      const [target] = event.getTargetRanges();
      const range = target === undefined ? selection : this.#toTextRange(target);
      // The browser does not always see the line breaks between two elements.
      const isAtBreak = range.start === range.end || this.value.slice(range.start, range.end).includes("\n");
      const change =
        isAtSymbol || isAtBreak
          ? this.#formatted.deleteBeside(selection.start, direction)
          : this.#formatted.replace(range, "");
      if (change !== null) this.#apply(change);
      return;
    }
    this.#apply(this.#formatted.replace(selection, text));
  }

  #apply({ start, end, text, cursor }: Change): void {
    this.#draw(this.value.slice(0, start) + text + this.value.slice(end), cursor);
    this.select(cursor);
    this.#scrollToCursor();
    this.#onInput();
  }

  #format(text: string): FormattedText {
    return this.#isRaw ? new FormattedText(text) : FormattedText.render(text);
  }

  #draw(text: string, cursor: number | null = null): void {
    this.#formatted = this.#format(text);
    const lines = this.#formatted.lines(cursor);
    const wanted = lines.map((line) => JSON.stringify(line));
    replaceChanged(this.#element, this.#shown, wanted, (index) => createLine(lines[index]!));
    this.#shown = wanted;
    this.#showPlaceholder();
  }

  /** Draw everything again, because the browser may have changed the elements. */
  #repair(): void {
    const text = this.#read();
    const { start } = this.selection;
    this.#element.replaceChildren();
    this.#shown = [];
    this.#draw(text);
    this.select(start);
    this.#onInput();
  }

  #read(): string {
    return [...this.#element.childNodes].map((node) => node.textContent).join("\n");
  }

  #showPlaceholder(): void {
    this.#element.classList.toggle("empty", this.value === "");
  }

  #toTextRange(range: AbstractRange): TextRange {
    return {
      start: this.#placeOf(range.startContainer, range.startOffset),
      end: this.#placeOf(range.endContainer, range.endOffset),
    };
  }

  /** Turn a place in the page into one in the text. */
  #placeOf(node: Node, offset: number): number {
    if (!this.#element.contains(node)) return 0;
    const lines = [...this.#element.childNodes];
    const isField = node === this.#element;
    const line = isField ? offset : lines.findIndex((one) => one.contains(node));
    let place = 0;
    for (const before of lines.slice(0, line)) place += before.textContent!.length + 1;
    // "After the last line" is the end of the text.
    if (isField) return Math.min(place, this.#read().length);
    const range = document.createRange();
    range.setStart(lines[line]!, 0);
    range.setEnd(node, offset);
    return place + range.toString().length;
  }

  /** Turn a place in the text into one in the page, next to a visible letter. */
  #nodeAt(place: number): { node: Node; offset: number } {
    let rest = place;
    for (const line of this.#element.children) {
      const { length } = line.textContent;
      // A gap between paragraphs has no place for the cursor.
      if (rest === 0 && line.classList.contains("gap")) return this.#nodeAt(place - 1);
      if (rest > length) {
        rest -= length + 1;
        continue;
      }
      let best: { node: Node; offset: number } | null = null;
      for (const node of textNodesIn(line)) {
        if (rest < 0) break;
        if (rest <= node.length) {
          if (!isHidden(node)) return { node, offset: rest };
          best = { node, offset: rest };
        }
        rest -= node.length;
      }
      return best ?? { node: line, offset: 0 };
    }
    throw new RangeError(`the text has no place ${place}`);
  }

  /** Return the cursor, or the first line on the screen if the cursor is not there. */
  #placeToKeep(cursor: number | null, view: Element | null): { place: number; isLine: boolean } {
    const { top, bottom } = (view ?? this.#element).getBoundingClientRect();
    if (cursor !== null) {
      const kept = { place: cursor, isLine: false };
      const height = this.#topOf(kept);
      if (top <= height && height < bottom) return kept;
    }
    let place = 0;
    for (const line of this.#element.children) {
      const isText = line.textContent.trim() !== "";
      if (isText && line.getBoundingClientRect().bottom > top) return { place, isLine: true };
      place += line.textContent.length + 1;
    }
    return { place: 0, isLine: true };
  }

  /** Return where a place, or the line it is in, starts on the screen. */
  #topOf({ place, isLine }: { place: number; isLine: boolean }): number {
    const { node, offset } = this.#nodeAt(place);
    const range = document.createRange();
    range.setStart(node, offset);
    // Hidden symbols and empty lines have no place of their own.
    const letter = isLine ? undefined : range.getClientRects()[0];
    const line = (node instanceof Element ? node : node.parentElement!).closest(".line")!;
    return (letter ?? line.getBoundingClientRect()).top;
  }

  #scrollToCursor(): void {
    const range = getSelection()?.getRangeAt(0);
    if (range === undefined) return;
    const node = range.startContainer;
    // An empty line has no place for the cursor that could be measured.
    const cursor = range.getClientRects()[0] ?? (node as Element).getBoundingClientRect?.();
    const view = this.#element.closest("#editor");
    if (cursor === undefined || view === null) return;
    const { top, bottom } = view.getBoundingClientRect();
    if (cursor.top < top) view.scrollTop -= top - cursor.top + cursor.height;
    if (cursor.bottom > bottom) view.scrollTop += cursor.bottom - bottom + cursor.height;
  }
}
