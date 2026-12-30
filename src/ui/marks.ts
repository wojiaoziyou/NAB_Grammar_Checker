/** Draws the highlights behind the text field. */

import type { TextRange } from "./text-store.ts";

/** A highlighted part of the text, as positions in the text field. */
export interface Mark extends TextRange {
  className: string;
}

/** Larger parts mean fewer elements, smaller ones faster typing. */
const PART_LENGTH = 1500;

interface Part {
  text: string;
  /** Positions inside the part. */
  marks: Mark[];
}

/**
 * Cut the text into parts of whole lines.
 *
 * The marks must be sorted and must not overlap. A mark is never cut in two.
 */
export function cutIntoParts(text: string, marks: readonly Mark[]): Part[] {
  const parts: Part[] = [];
  let start = 0;
  let index = 0;
  while (start < text.length) {
    let end = text.indexOf("\n", start + PART_LENGTH) + 1 || text.length;
    const own: Mark[] = [];
    for (; index < marks.length && marks[index]!.start < end; index++) {
      const mark = marks[index]!;
      if (mark.end > end) end = text.indexOf("\n", mark.end - 1) + 1 || text.length;
      own.push({ ...mark, start: mark.start - start, end: mark.end - start });
    }
    parts.push({ text: text.slice(start, end), marks: own });
    start = end;
  }
  return parts;
}

function draw({ text, marks }: Part): HTMLElement {
  const element = document.createElement("div");
  let at = 0;
  for (const { start, end, className } of marks) {
    const mark = document.createElement("mark");
    mark.className = className;
    mark.textContent = text.slice(start, end);
    element.append(text.slice(at, start), mark);
    at = end;
  }
  element.append(text.slice(at));
  return element;
}

export class MarkLayer {
  readonly #element: HTMLElement;
  /** What each child shows, to find the ones that changed. */
  #shown: string[] = [];

  constructor(element: HTMLElement) {
    this.#element = element;
  }

  /** Show the marks. Only parts that changed are drawn again. */
  show(text: string, marks: readonly Mark[]): void {
    // Without a last character, an empty last line would have no height.
    const parts = cutIntoParts(`${text}\u200b`, marks);
    const wanted = parts.map((part) => JSON.stringify(part));
    const shown = this.#shown;
    let first = 0;
    while (first < wanted.length && wanted[first] === shown[first]) first++;
    let last = 0;
    const most = Math.min(wanted.length, shown.length) - first;
    while (last < most && wanted.at(-1 - last) === shown.at(-1 - last)) last++;

    const old = [...this.#element.children].slice(first, shown.length - last);
    const next = this.#element.children[shown.length - last] ?? null;
    for (const child of old) child.remove();
    for (const part of parts.slice(first, parts.length - last)) {
      this.#element.insertBefore(draw(part), next);
    }
    this.#shown = wanted;
  }

  scrollToSelected(): void {
    this.#element.querySelector(".selected")?.scrollIntoView({ block: "center" });
  }
}
