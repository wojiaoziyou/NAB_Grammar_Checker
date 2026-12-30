/**
 * An editable text with one element per line.
 *
 * A normal text field has the same space between all lines. This one behaves
 * like it, but its paragraphs can have more space between them. The browser
 * moves the cursor, and every change to the text is made here.
 */

import { createLine, replaceChanged } from "./lines.ts";
import type { TextRange } from "./text-store.ts";

/** Return the text that an input adds, "" if it deletes, or null for neither. */
function insertedText({ inputType, data, dataTransfer }: InputEvent): string | null {
  if (inputType.startsWith("delete")) return "";
  if (!inputType.startsWith("insert")) return null;
  if (inputType === "insertParagraph" || inputType === "insertLineBreak") return "\n";
  return data ?? dataTransfer?.getData("text/plain") ?? null;
}

export class TextField {
  readonly #element: HTMLElement;
  readonly #onInput: () => void;
  #value = "";
  /** The lines as they were drawn. */
  #lines: string[] = [];

  /** `onInput` is called after every change by the user. */
  constructor(element: HTMLElement, onInput: () => void) {
    this.#element = element;
    this.#onInput = onInput;
    this.#draw("");
    element.addEventListener("beforeinput", (event) => this.#edit(event));
    // The browser itself writes unfinished words, for example of a Chinese keyboard.
    element.addEventListener("input", () => {
      this.#value = this.#read();
      this.#showPlaceholder();
      this.#onInput();
    });
    element.addEventListener("compositionend", () => this.#repair());
    for (const type of ["copy", "cut"] as const) {
      element.addEventListener(type, (event) => {
        const { start, end } = this.selection;
        event.preventDefault();
        if (start === end) return;
        event.clipboardData?.setData("text/plain", this.#value.slice(start, end));
        if (type === "cut") this.replace(start, end, "");
      });
    }
    element.addEventListener("dragstart", (event) => event.preventDefault());
  }

  get value(): string {
    return this.#value;
  }

  /** Show another text, with the cursor at the same place if possible. */
  set value(text: string) {
    const hasFocus = document.activeElement === this.#element;
    const { start } = this.selection;
    this.#draw(text);
    if (hasFocus) this.select(Math.min(start, text.length));
  }

  get selection(): TextRange {
    const selection = getSelection();
    if (selection === null || selection.rangeCount === 0) return { start: 0, end: 0 };
    return this.#toTextRange(selection.getRangeAt(0));
  }

  select(start: number, end = start): void {
    const [from, to] = [this.#nodeAt(start), this.#nodeAt(end)];
    getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  }

  focus(): void {
    this.#element.focus();
  }

  /** Change the text as if the user did it. */
  replace(start: number, end: number, text: string): void {
    const added = text.replace(/\r\n?/g, "\n");
    this.#draw(this.#value.slice(0, start) + added + this.#value.slice(end));
    this.select(start + added.length);
    this.#scrollToCursor();
    this.#onInput();
  }

  #edit(event: InputEvent): void {
    // Unfinished words cannot be stopped, see "input" above.
    if (event.isComposing || event.inputType === "insertCompositionText") return;
    event.preventDefault();
    const text = insertedText(event);
    if (text === null) return;
    const [target] = event.getTargetRanges();
    let { start, end } = target === undefined ? this.selection : this.#toTextRange(target);
    if (start === end && text === "") {
      // The browser does not see the line break between two elements.
      if (event.inputType.endsWith("Forward")) end = Math.min(end + 1, this.#value.length);
      else start = Math.max(start - 1, 0);
      if (start === end) return;
    }
    this.replace(start, end, text);
  }

  #draw(text: string): void {
    const lines = text.split("\n");
    replaceChanged(this.#element, this.#lines, lines, (index) => createLine([lines[index]!]));
    this.#lines = lines;
    this.#value = text;
    this.#showPlaceholder();
  }

  /** Draw everything again, because the browser may have changed the elements. */
  #repair(): void {
    const text = this.#read();
    const { start } = this.selection;
    this.#element.replaceChildren();
    this.#lines = [];
    this.#draw(text);
    this.select(start);
  }

  #read(): string {
    return [...this.#element.childNodes].map((node) => node.textContent).join("\n");
  }

  #showPlaceholder(): void {
    this.#element.classList.toggle("empty", this.#value === "");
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

  /** Turn a place in the text into one in the page. */
  #nodeAt(place: number): { node: Node; offset: number } {
    let rest = place;
    for (const line of this.#element.children) {
      const { length } = line.textContent;
      if (rest <= length) {
        const text = line.firstChild;
        return text instanceof Text ? { node: text, offset: rest } : { node: line, offset: 0 };
      }
      rest -= length + 1;
    }
    throw new RangeError(`the text has no place ${place}`);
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
