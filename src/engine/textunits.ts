/** Step 3: split a sentence into words. */

import type { Lexicon, Reading } from "./lexicon.ts";
import type { TextRange } from "./sentences.ts";

export const SENTENCE_START = "SENT_START";
export const SENTENCE_END = "SENT_END";

/**
 * Everything about a word that a rule can look at.
 *
 * Equal words share one signature, so each condition is tested only once.
 */
export interface Signature {
  /**
   * Test results per condition: 0 = not tested, 1 = no, 2 = yes. Four results
   * share one byte, because there are thousands of conditions.
   */
  results: Uint8Array;
}

export class Textunit {
  /** The word with straight apostrophes, which is what the rules expect. */
  readonly text: string;
  readonly lower: string;
  readonly start: number;
  readonly end: number;
  readonly spaceBefore: boolean;
  readings: readonly Reading[];
  /** The roles before the role rules ran. */
  rawReadings: readonly Reading[];
  /** Position in a phrase, such as "B-NP-singular". */
  phrases: readonly string[] = ["O"];
  /** The most likely role, guessed by the phrase grouper. */
  role = "";
  /** The role was a guess, so errors that depend on it are only "possible". */
  uncertain = false;
  ignoreSpelling = false;
  signature: Signature | null = null;

  constructor(
    text: string,
    start: number,
    end: number,
    spaceBefore: boolean,
    readings: readonly Reading[],
  ) {
    this.text = text;
    this.lower = text.toLowerCase();
    this.start = start;
    this.end = end;
    this.spaceBefore = spaceBefore;
    this.readings = readings;
    this.rawReadings = readings;
  }

  hasTag(tag: string): boolean {
    return this.readings.some((reading) => reading.tag === tag);
  }
}

const URL_OR_EMAIL =
  /(?:https?|ftp):\/\/[^\s<>()[\]"“”]+|\bwww\.[^\s<>()[\]"“”]+|[\w.!#$%&*+/=?^`{|}~-]+@(?:[\w-]+\.)+\p{L}{2,}|\b[\w-]{2,}(?:\.[\w-]{2,}){1,2}\/[^\s<>()[\]"“”]*/gu;

/** Characters that are words of their own. "&", "%" and "$" are not included. */
const SEPARATOR =
  /[\s\u115f\u1160\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb¦‖∣|,.;()[\]{}=*#∗+×·÷<>!?:~/\\"«»„”“‘`´‛′›‹…¿¡‼⁇⁈⁉™®‽\u2012-\u2015─ㅡ✓●○◆➢■□★❏➔↵❖▪❑•⮚≥→⇾⇉⇒⇨⇛¹²³⁰ⁱ⁴-⁹_]/u;

const CONTRACTIONS = [
  /^(fo'c'sle|rec'[ds]|ok'd|cc'[ds]|dj'd|[pd]m'd|rsvp'd)$/i,
  /^('?)(are|is|were|was|do|does|did|have|has|had|wo|would|ca|could|sha|should|must|ai|ought|might|need|may|am|dare|das|dass|hai|used|use)(n't)$/i,
  /^(.+)('m|'re|'ll|'ve|'d|'s)(['-]?)$/i,
  /^('t)(was|were|is)$/i,
];

/** Split `piece`, which has no separators, into words. Keeps every character. */
function splitPiece(piece: string, lexicon: Lexicon): string[] {
  let parts = [piece];
  if (piece.includes("'")) {
    for (const pattern of CONTRACTIONS) {
      const match = pattern.exec(piece);
      if (match !== null) {
        parts = match.slice(1).filter((part) => part !== "");
        break;
      }
    }
  }
  return parts.flatMap((part) => {
    const [, before, word, after] = /^(-*)(.*?)(-*)$/s.exec(part)!;
    const inner =
      word === "" || !word!.includes("'") || lexicon.isKnown(word!)
        ? [word!]
        : word!.split(/(')/);
    return [...before!, ...inner, ...after!].filter((item) => item !== "");
  });
}

function* pieces(text: string): Generator<string> {
  let start = 0;
  const plain = function* (part: string): Generator<string> {
    let word = "";
    for (const char of part) {
      if (SEPARATOR.test(char)) {
        if (word !== "") yield word;
        yield char;
        word = "";
      } else {
        word += char;
      }
    }
    if (word !== "") yield word;
  };
  for (const match of text.matchAll(URL_OR_EMAIL)) {
    const address = match[0].replace(/[.,;:!?'"]+$/, "");
    yield* plain(text.slice(start, match.index));
    yield address;
    start = match.index + address.length;
  }
  yield* plain(text.slice(start));
}

/** Split a sentence into words. The first text unit marks the sentence start. */
export function toTextunits(text: string, range: TextRange, lexicon: Lexicon): Textunit[] {
  const sentence = text.slice(range.start, range.end);
  const startReading = [{ lemma: null, tag: SENTENCE_START }];
  const textunits = [new Textunit("", range.start, range.start, false, startReading)];
  let position = range.start;
  let spaceBefore = false;
  for (const piece of pieces(sentence)) {
    if (/^[\s\u200b\ufeff]+$/.test(piece)) {
      spaceBefore = true;
      position += piece.length;
      continue;
    }
    const isAddress = piece.length > 3 && /[/@]|^www\./.test(piece);
    const straight = piece.length > 1 ? piece.replaceAll("’", "'") : piece;
    for (const part of isAddress ? [piece] : splitPiece(straight, lexicon)) {
      const end = position + part.length;
      // A closing quote must stay curly. Only apostrophes in words are changed.
      const word = part.length > 1 ? part : text.slice(position, end);
      const known = lexicon.lookUp(word);
      const readings = known.length > 0 ? known : [{ lemma: null, tag: null }];
      textunits.push(new Textunit(word, position, end, spaceBefore, readings));
      position = end;
      spaceBefore = false;
    }
  }
  const last = textunits[textunits.length - 1]!;
  last.readings = [...last.readings, { lemma: null, tag: SENTENCE_END }];
  last.rawReadings = last.readings;
  return textunits;
}
