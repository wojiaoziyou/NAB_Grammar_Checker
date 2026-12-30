/**
 * The text on the page, with undo.
 *
 * A text field turns every line break into "\n". The store keeps the original
 * text, so that a copy only differs where the user changed something (X5).
 * "Place" means a position in the original, "view" one in the text field.
 */

export interface TextRange {
  start: number;
  end: number;
}

export interface Edit extends TextRange {
  text: string;
}

/** A place where the user does not want to see a rule. */
export interface IgnoredPlace extends TextRange {
  ruleId: string;
}

interface State {
  text: string;
  /** The text as it was pasted or last copied. */
  saved: string;
  ignored: readonly IgnoredPlace[];
}

const MAX_UNDO = 200;
/** Typing without a longer pause is undone in one step. */
const TYPING_PAUSE = 1000;

/**
 * Move a range along with the text around it.
 *
 * The edits must be sorted. Returns null if one of them changes the range.
 */
export function moveRange<T extends TextRange>(range: T, edits: readonly Edit[]): T | null {
  let moved = 0;
  for (const edit of edits) {
    if (edit.start >= range.end) break;
    if (edit.end > range.start) return null;
    moved += edit.text.length - (edit.end - edit.start);
  }
  return moved === 0 ? range : { ...range, start: range.start + moved, end: range.end + moved };
}

export class TextStore {
  #state: State = { text: "", saved: "", ignored: [] };
  #undo: State[] = [];
  #redo: State[] = [];
  #view = "";
  /** The places of every "\r" that the text field leaves out. */
  #hidden: number[] = [];
  #lastTyped = -Infinity;

  get text(): string {
    return this.#state.text;
  }

  /** The text for the text field. */
  get view(): string {
    return this.#view;
  }

  get ignored(): readonly IgnoredPlace[] {
    return this.#state.ignored;
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /** Whether the text has changes that were not copied yet (U10). */
  get isUncopied(): boolean {
    return this.#state.text !== this.#state.saved;
  }

  /** Replace everything with a new text. */
  load(text: string): void {
    this.#push({ text, saved: text, ignored: [] });
  }

  /** Change several places at once. The edits must not overlap. */
  apply(edits: readonly Edit[]): Edit[] {
    const sorted = [...edits].sort((a, b) => a.start - b.start);
    this.#push(this.#changed(sorted));
    return sorted;
  }

  /** Take over what the user typed. Returns the change, or null if there is none. */
  type(view: string, time: number): Edit | null {
    const old = this.#view;
    if (view === old) return null;
    let start = 0;
    while (start < view.length && view[start] === old[start]) start++;
    let end = old.length;
    let viewEnd = view.length;
    while (end > start && viewEnd > start && old[end - 1] === view[viewEnd - 1]) {
      end--;
      viewEnd--;
    }
    const lineBreak = this.text.includes("\r\n") ? "\r\n" : "\n";
    const edit = {
      start: this.toPlace(start),
      end: this.toPlace(end),
      text: view.slice(start, viewEnd).replaceAll("\n", lineBreak),
    };
    const state = this.#changed([edit]);
    if (time - this.#lastTyped < TYPING_PAUSE) this.#show(state);
    else this.#push(state);
    this.#lastTyped = time;
    return edit;
  }

  ignore(place: IgnoredPlace): void {
    this.#push({ ...this.#state, ignored: [...this.#state.ignored, place] });
  }

  markCopied(): void {
    this.#state = { ...this.#state, saved: this.#state.text };
  }

  undo(): void {
    this.#travel(this.#undo, this.#redo);
  }

  redo(): void {
    this.#travel(this.#redo, this.#undo);
  }

  toView(place: number): number {
    return place - this.#countHidden((hidden) => hidden < place);
  }

  toPlace(view: number): number {
    return view + this.#countHidden((hidden, index) => hidden - index < view);
  }

  /** Count from the start while `isBefore` holds, with a binary search. */
  #countHidden(isBefore: (hidden: number, index: number) => boolean): number {
    let low = 0;
    let high = this.#hidden.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (isBefore(this.#hidden[middle]!, middle)) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  #changed(edits: readonly Edit[]): State {
    const { text, saved, ignored } = this.#state;
    const parts: string[] = [];
    let at = 0;
    for (const edit of edits) {
      parts.push(text.slice(at, edit.start), edit.text);
      at = edit.end;
    }
    parts.push(text.slice(at));
    const moved = ignored.map((place) => moveRange(place, edits));
    return { text: parts.join(""), saved, ignored: moved.filter((place) => place !== null) };
  }

  #push(state: State): void {
    this.#undo.push(this.#state);
    if (this.#undo.length > MAX_UNDO) this.#undo.shift();
    this.#redo = [];
    this.#lastTyped = -Infinity;
    this.#show(state);
  }

  #travel(from: State[], to: State[]): void {
    const state = from.pop();
    if (state === undefined) return;
    to.push(this.#state);
    this.#lastTyped = -Infinity;
    this.#show(state);
  }

  #show(state: State): void {
    this.#state = state;
    this.#hidden = [...state.text.matchAll(/\r(?=\n)/g)].map(({ index }) => index);
    this.#view = state.text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  }
}
