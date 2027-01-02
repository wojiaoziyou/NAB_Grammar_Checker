/** Step 4: what the dictionary knows about a word. */

import type { EngineData, Variant, VocabularySpec } from "./types.ts";

/** One possible role of a word. Unknown words have no lemma and no tag. */
export interface Reading {
  readonly lemma: string | null;
  readonly tag: string | null;
}

export type Article = "a" | "an" | "both";

/** Short forms that only make sense in special places. */
const CONTRACTION_FORMS = new Set(["ne'er", "e'er", "o'er", "ol'", "ma'am", "n't"]);

function* rows(table: string): Generator<string[]> {
  let start = table.indexOf("\n") + 1;
  while (start > 0 && start < table.length) {
    let end = table.indexOf("\n", start);
    if (end < 0) end = table.length;
    if (end > start) yield table.slice(start, end).split("\t");
    start = end + 1;
  }
}

function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export function startsWithCapital(word: string): boolean {
  return /^\p{Lu}/u.test(word);
}

/**
 * The table of word forms.
 *
 * It has almost 400,000 rows, so it only remembers where each word is and reads
 * the rows when they are needed. The rows are sorted by form.
 */
class WordForms {
  readonly #table: string;
  /** Where the rows of each form start. */
  readonly #byForm = new Map<string, number>();
  /** Where the forms of each base form are, except the base form itself. */
  readonly #byLemma = new Map<string, number[]>();

  constructor(table: string) {
    this.#table = table;
    let previous = "";
    let start = table.indexOf("\n") + 1;
    while (start < table.length) {
      const formEnd = table.indexOf("\t", start);
      const lemmaEnd = table.indexOf("\t", formEnd + 1);
      const form = table.slice(start, formEnd);
      const lemma = table.slice(formEnd + 1, lemmaEnd);
      if (form !== previous) this.#byForm.set(form, start);
      previous = form;
      if (lemma !== form) {
        const rows = this.#byLemma.get(lemma);
        if (rows === undefined) this.#byLemma.set(lemma, [start]);
        else rows.push(start);
      }
      start = table.indexOf("\n", lemmaEnd) + 1;
    }
  }

  #row(start: number): { form: string; lemma: string; tag: string } {
    const end = this.#table.indexOf("\n", start);
    const [form, lemma, tag] = this.#table.slice(start, end).split("\t");
    return { form: form!, lemma: lemma!, tag: tag! };
  }

  readings(form: string): Reading[] {
    const readings: Reading[] = [];
    let start = this.#byForm.get(form) ?? this.#table.length;
    while (start < this.#table.length) {
      const row = this.#row(start);
      if (row.form !== form) break;
      readings.push({ lemma: row.lemma, tag: row.tag });
      start = this.#table.indexOf("\n", start) + 1;
    }
    return readings;
  }

  formsOf(lemma: string): { form: string; tag: string }[] {
    const own = this.readings(lemma).filter((reading) => reading.lemma === lemma);
    return [
      ...own.map((reading) => ({ form: lemma, tag: reading.tag! })),
      ...(this.#byLemma.get(lemma) ?? []).map((start) => this.#row(start)),
    ];
  }
}

export class Lexicon {
  readonly #forms: WordForms;
  readonly #lookedUp = new Map<string, Reading[]>();
  readonly #counts = new Map<string, Map<string, number>>();
  readonly #tagTotals = new Map<string, number>();
  readonly #frequency = new Map<string, number>();
  readonly #articles = new Map<string, Article>();
  readonly #neverSuggested: ReadonlySet<string>;
  readonly #spelling: Record<Variant, string>;
  readonly #accepted = new Map<Variant, Set<string>>();
  readonly #vocabulary: VocabularySpec;
  /** The roles of each word in the developer's vocabulary. */
  readonly #ownWords = new Map<string, string[]>();

  constructor(data: EngineData) {
    this.#forms = new WordForms(data.wordForms);
    for (const [word, tag, count] of rows(data.roleCounts)) {
      let counts = this.#counts.get(word!);
      if (counts === undefined) this.#counts.set(word!, (counts = new Map()));
      counts.set(tag!, Number(count));
      this.#tagTotals.set(tag!, (this.#tagTotals.get(tag!) ?? 0) + Number(count));
    }
    for (const [word, level] of rows(data.wordFrequency)) {
      this.#frequency.set(word!, Number(level));
    }
    for (const [word, article, letterCase] of rows(data.articles)) {
      const key = letterCase === "exact" ? word! : word!.toLowerCase();
      this.#articles.set(key, article as Article);
    }
    this.#neverSuggested = new Set(data.neverSuggested.split("\n"));
    this.#spelling = data.spelling;
    this.#vocabulary = data.vocabulary;
    for (const { word, tag } of data.vocabulary.words) {
      this.#ownWords.set(word, [...(this.#ownWords.get(word) ?? []), tag]);
    }
  }

  /** Return the possible roles of `word`, or an empty list if it is unknown. */
  lookUp(word: string): Reading[] {
    let readings = this.#lookedUp.get(word);
    if (readings === undefined) {
      readings = this.#withOwnWord(word, this.#findReadings(word));
      this.#lookedUp.set(word, readings);
    }
    return readings;
  }

  /** Add the roles from the developer's vocabulary, if the word is listed there. */
  #withOwnWord(word: string, found: Reading[]): Reading[] {
    const lower = word.toLowerCase();
    const isUpper = word === word.toUpperCase();
    const forms = [word];
    if (isUpper) forms.push(capitalise(lower));
    if (isUpper || word === capitalise(lower)) forms.push(lower);
    const own = forms.find((form) => this.#ownWords.has(form));
    if (own === undefined) return found;
    const tags = this.#ownWords.get(own)!;
    const missing = tags.filter((tag) => !found.some((reading) => reading.tag === tag));
    return [...found, ...missing.map((tag) => ({ lemma: own, tag }))];
  }

  #findReadings(word: string): Reading[] {
    const lower = word.toLowerCase();
    const found = this.#forms.readings(word);
    if (word === lower) return this.#informalEnding(word, found);
    const isUpper = word === word.toUpperCase();
    // "The" and "THE" are "the", but "eBay" is not "ebay".
    if (!isUpper && word !== capitalise(lower)) return found;
    const all = [...found];
    for (const reading of this.#forms.readings(lower)) {
      if (!all.some((r) => r.tag === reading.tag && r.lemma === reading.lemma)) {
        all.push(reading);
      }
    }
    if (all.length === 0 && isUpper) {
      all.push(...this.#forms.readings(capitalise(lower)));
    }
    return this.#informalEnding(lower, all);
  }

  /** Treat "goin'" as "going". */
  #informalEnding(lower: string, found: Reading[]): Reading[] {
    if (found.length > 0 || !lower.endsWith("in'")) return found;
    return this.#forms.readings(`${lower.slice(0, -1)}g`);
  }

  isKnown(word: string): boolean {
    return this.lookUp(word).length > 0;
  }

  /** Return how often people gave `word` each role. */
  roleCounts(word: string): ReadonlyMap<string, number> | undefined {
    return this.#counts.get(word.toLowerCase());
  }

  /** Return how many labelled words have a role that passes `accepts`. */
  countTags(accepts: (tag: string) => boolean): number {
    let total = 0;
    for (const [tag, count] of this.#tagTotals) if (accepts(tag)) total += count;
    return total;
  }

  /** Return how common `word` is, from 0 (rare or no data) to 22. */
  frequency(word: string): number {
    return this.#frequency.get(word) ?? this.#frequency.get(word.toLowerCase()) ?? 0;
  }

  /** Return every correctly spelled word of `variant`. */
  acceptedWords(variant: Variant): ReadonlySet<string> {
    let accepted = this.#accepted.get(variant);
    if (accepted === undefined) {
      accepted = new Set(this.#spelling[variant].split("\n"));
      for (const { word } of this.#vocabulary.words) accepted.add(word);
      for (const { wrong } of this.#vocabulary.typos) accepted.delete(wrong);
      this.#accepted.set(variant, accepted);
    }
    return accepted;
  }

  /** Return whether `word` is spelled correctly in `variant`. */
  isAccepted(word: string, variant: Variant): boolean {
    const accepted = this.acceptedWords(variant);
    const lower = word.toLowerCase();
    return (
      accepted.has(word) ||
      (word === capitalise(lower) && accepted.has(lower)) ||
      (word === word.toUpperCase() &&
        (accepted.has(lower) || accepted.has(capitalise(lower))))
    );
  }

  /** Return the forms of `lemma` whose tag passes `accepts`, common ones first. */
  formsOf(lemma: string, accepts: (tag: string) => boolean): string[] {
    const forms = new Set<string>();
    for (const { form, tag } of this.#forms.formsOf(lemma)) {
      const isUsable =
        !form.startsWith("'") &&
        !CONTRACTION_FORMS.has(form) &&
        !this.#neverSuggested.has(`${form}\t${lemma}\t${tag}`);
      if (isUsable && accepts(tag)) forms.add(form);
    }
    return [...forms].sort(
      (a, b) => this.frequency(b) - this.frequency(a) || (a < b ? -1 : 1),
    );
  }

  /** Return the article `word` needs, or null if that cannot be decided. */
  articleFor(word: string): Article | null {
    const first = word.split(/[-']/)[0]!;
    // In "A-levels", the letter itself decides, not the first part.
    const spoken = (first === "" || first.toLowerCase() === "a" ? word : first).replace(
      /[^αa-zA-Z0-9.;,:']/g,
      "",
    );
    if (spoken === "") return null;
    const listed = this.#articles.get(spoken) ?? this.#articles.get(spoken.toLowerCase());
    if (listed !== undefined) return listed;
    // Abbreviations are read in different ways: "an MBA", "a NATO", "an F1".
    const isUpper = spoken.length > 1 && spoken === spoken.toUpperCase();
    if (/^.+\p{Lu}/u.test(spoken) || (isUpper && /\p{L}/u.test(spoken))) return null;
    if (/^[aeiou]/i.test(spoken)) return "an";
    return /^[a-z]/i.test(spoken) ? "a" : null;
  }
}
