/** Old-fashioned English: words of 1913 and verb forms such as "knowest". */

import type { Lexicon } from "./lexicon.ts";

export interface OldWord {
  /** Such as "obsolete", or "" if the dictionary has no label. */
  label: string;
  definition: string;
}

export interface VerbForm {
  verb: string;
  /** "thou goest" or "he goeth" */
  person: "second" | "third";
  /** What people write today, best first. */
  modern: string[];
}

/** Endings of the words in the dictionary, which only lists base forms. */
const INFLECTIONS: readonly [ending: RegExp, base: string, kinds: RegExp][] = [
  [/ies$/, "y", /[nv]/], [/es$/, "", /[nv]/], [/s$/, "", /[nv]/],
  [/ied$/, "y", /v/], [/ed$/, "", /v/], [/ed$/, "e", /v/],
  [/ing$/, "", /v/], [/ing$/, "e", /v/],
];

export class OldWords {
  readonly #lexicon: Lexicon;
  /** The row of each word, read when it is needed. */
  readonly #rows = new Map<string, string>();

  constructor(table: string, lexicon: Lexicon) {
    this.#lexicon = lexicon;
    for (const row of table.split("\n").slice(1)) {
      const end = row.indexOf("\t");
      if (end > 0) this.#rows.set(row.slice(0, end), row);
    }
  }

  find(word: string): OldWord | null {
    const lower = word.toLowerCase();
    const own = this.#read(lower);
    if (own !== null) return own;
    for (const [ending, base, kinds] of INFLECTIONS) {
      if (!ending.test(lower)) continue;
      const found = this.#read(lower.replace(ending, base), kinds);
      if (found !== null) return found;
    }
    return null;
  }

  #read(word: string, kinds = /^/): OldWord | null {
    const row = this.#rows.get(word);
    if (row === undefined) return null;
    const [, kind, label, definition] = row.split("\t");
    return kinds.test(kind!) ? { label: label!, definition: definition! } : null;
  }

  /** Return what "knowest", "camest" or "goeth" is today, or null. */
  readForm(word: string): VerbForm | null {
    const lower = word.toLowerCase();
    const match = /^(.{2,}?)(e?st|eth)$/.exec(lower);
    if (match === null) return null;
    const [, stem, ending] = match as unknown as [string, string, string];
    const isSecond = ending !== "eth";
    const stems = [stem, `${stem}e`, stem.replace(/i$/, "y"), stem.replace(/([^aeiou])\1$/, "$1")];
    // "camest" and "shouldst" add the ending to the past tense.
    const tags = isSecond ? /^(VBP?|VBD|MD)$/ : /^VBP?$/;
    const verb = stems.find((one) => this.#lexicon.lookUp(one).some(({ tag }) => tags.test(tag ?? "")));
    if (verb === undefined) return null;
    const base = this.#lexicon.lookUp(verb).find(({ tag }) => tags.test(tag ?? ""))?.lemma ?? verb;
    if (isSecond) return { verb: base, person: "second", modern: [verb] };
    const modern = this.#lexicon.formsOf(base, (tag) => tag === "VBZ");
    return { verb: base, person: "third", modern };
  }
}
