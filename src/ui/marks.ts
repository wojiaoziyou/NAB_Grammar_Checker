/** Draws the highlights behind the text field. */

import { createLine, replaceChanged } from "./lines.ts";
import type { TextRange } from "./text-store.ts";

/** A highlighted part of the text, as positions in the text field. */
export interface Mark extends TextRange {
  className: string;
}

interface Line {
  text: string;
  /** Positions inside the line. */
  marks: Mark[];
}

/**
 * Give each line its marks.
 *
 * The marks must be sorted and must not overlap. A mark over several lines
 * becomes one mark in each of them.
 */
export function cutIntoLines(text: string, marks: readonly Mark[]): Line[] {
  let start = 0;
  let index = 0;
  return text.split("\n").map((line) => {
    const end = start + line.length;
    const own: Mark[] = [];
    while (index < marks.length && marks[index]!.start < end) {
      const mark = marks[index]!;
      const from = Math.max(mark.start, start);
      const to = Math.min(mark.end, end);
      if (from < to) own.push({ ...mark, start: from - start, end: to - start });
      if (mark.end > end) break;
      index++;
    }
    start = end + 1;
    return { text: line, marks: own };
  });
}

function draw({ text, marks }: Line): HTMLElement {
  const content: (string | HTMLElement)[] = [];
  let at = 0;
  for (const { start, end, className } of marks) {
    const mark = document.createElement("mark");
    mark.className = className;
    mark.textContent = text.slice(start, end);
    content.push(text.slice(at, start), mark);
    at = end;
  }
  return createLine([...content, text.slice(at)]);
}

export class MarkLayer {
  readonly #element: HTMLElement;
  /** What each line shows, to find the ones that changed. */
  #shown: string[] = [];

  constructor(element: HTMLElement) {
    this.#element = element;
  }

  /** Show the marks. Only lines that changed are drawn again. */
  show(text: string, marks: readonly Mark[]): void {
    const lines = cutIntoLines(text, marks);
    const wanted = lines.map((line) => JSON.stringify(line));
    replaceChanged(this.#element, this.#shown, wanted, (index) => draw(lines[index]!));
    this.#shown = wanted;
  }

  scrollToSelected(): void {
    this.#element.querySelector(".selected")?.scrollIntoView({ block: "center" });
  }
}
