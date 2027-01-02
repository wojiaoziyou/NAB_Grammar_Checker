/** Turns lines of formatted text into elements of the page. */

import type { LineView, Piece } from "./formatting.ts";

function createPiece({ text, className }: Piece): Node {
  if (className === "") return document.createTextNode(text);
  const piece = document.createElement("span");
  piece.className = className;
  piece.textContent = text;
  if (!className.includes("bullet")) return piece;
  // The symbol is hidden, and the style of the outer element shows a dot.
  const dot = document.createElement("span");
  dot.className = "dot";
  dot.append(piece);
  return dot;
}

/** Create the element of one line. An empty line needs a break to have a height. */
export function createLine({ text, className, pieces }: LineView): HTMLElement {
  const line = document.createElement("div");
  line.className = `line ${text === "" ? "blank" : ""} ${className}`.trim();
  if (text === "") line.append(document.createElement("br"));
  else line.append(...pieces.map(createPiece));
  return line;
}

/**
 * Replace only the children that changed. Drawing a long text again takes time.
 *
 * `old` and `wanted` describe each child, `create` makes the one with a number.
 */
export function replaceChanged(
  parent: HTMLElement,
  old: readonly string[],
  wanted: readonly string[],
  create: (index: number) => HTMLElement,
): void {
  const most = Math.min(old.length, wanted.length);
  let first = 0;
  while (first < most && old[first] === wanted[first]) first++;
  let last = 0;
  while (last < most - first && old.at(-1 - last) === wanted.at(-1 - last)) last++;

  const next = parent.children[old.length - last] ?? null;
  for (const child of [...parent.children].slice(first, old.length - last)) child.remove();
  for (let index = first; index < wanted.length - last; index++) {
    parent.insertBefore(create(index), next);
  }
}
