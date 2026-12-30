/** Paragraphs as elements of their own, so that the space between them can differ. */

/** Create the element of one line. An empty line needs a break to have a height. */
export function createLine(content: readonly (string | HTMLElement)[]): HTMLElement {
  const line = document.createElement("div");
  const parts = content.filter((part) => part !== "");
  line.className = parts.length > 0 ? "line" : "line blank";
  line.append(...(parts.length > 0 ? parts : [document.createElement("br")]));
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
