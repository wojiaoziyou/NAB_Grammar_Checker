/** Checks on hyphens and dashes. This tool writes "-" for ranges and "--" for a dash. */

/** What is wrong with a dash, named after its message. */
export type DashMistake = "long" | "range" | "spaces" | "single";

export interface WrongDash {
  start: number;
  end: number;
  right: string;
  mistake: DashMistake;
}

/** Long dashes, two or more hyphens, or one hyphen with a space on both sides. */
const DASH = /[ \t\u00a0]*(?:—+|–+|-{2,})[ \t\u00a0]*|(?<=\S)[ \t\u00a0]+-[ \t\u00a0]+(?=\S)/g;

const DAY = "(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?";
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const RANGE_START = new RegExp(`(?:\\d|\\d ?[ap]\\.?m\\.?|\\b(?:${DAY}|${MONTH}))$`, "i");
const RANGE_END = new RegExp(`^(?:[$€£]?\\d|(?:present|now|today)\\b|(?:${DAY}|${MONTH})\\b)`, "i");

/** Return whether a quotation mark at the end of `before` closes a quotation. */
const isClosed = (before: string): boolean => /\S["']$/.test(before);

/** Return whether the sentence goes on after the dash. */
function goesOn(after: string): boolean {
  return /^(?:[\p{L}\p{N}$€£(\[*_]|["'](?=[\p{L}\p{N}]))/u.test(after);
}

/** Return whether there is something before the dash that belongs to the same sentence. */
function hasStarted(before: string): boolean {
  return /[\p{L}\p{N}.,!?;:%)\]*_]$/u.test(before) || isClosed(before);
}

/** "h--" and "d--n": the dash stands for missing letters. */
function hasMissingLetters(before: string, after: string, hasSpace: boolean): boolean {
  const word = /(?<![\p{L}\p{N}'])[\p{L}]$/u.exec(before)?.[0];
  const isCut = word !== undefined && !/^[aio]$/i.test(word);
  return isCut || (!hasSpace && /^(?![aio](?!\p{L}))\p{L}(?![\p{L}'])/iu.test(after));
}

/** Return how the dash between two parts of a text must be written. */
export function rightDash(before: string, sign: string, after: string): string {
  const dash = sign.trim();
  const hasSpace = sign !== dash;
  const isRange = RANGE_START.test(before) && RANGE_END.test(after);
  // "in 1990 -- 20 people came" is no range, but "1990--2000" is one.
  if (isRange && (/^[-–]$/.test(dash) || !hasSpace)) return "-";
  // "Paris–London"
  if (/^–+$/.test(dash) && !hasSpace && /\p{L}$/u.test(before) && /^\p{L}/u.test(after)) return "-";
  const space = (isWanted: boolean, found: string): string => (isWanted ? " " : found);
  const isMiddle =
    hasStarted(before) && goesOn(after) && !hasMissingLetters(before, after, hasSpace);
  const [left, right] = [/^\s*/.exec(sign)![0], /\s*$/.exec(sign)![0]];
  return `${space(isMiddle, left)}--${space(isMiddle, right)}`;
}

/** Find the dashes that are written in another way. */
export function findDashes(text: string): WrongDash[] {
  const found: WrongDash[] = [];
  for (const { 0: sign, index } of text.matchAll(DASH)) {
    const [before, after] = [text.slice(0, index), text.slice(index + sign.length)];
    const dash = sign.trim();
    // A line of signs, an arrow, a formula, or the Chinese dash, which has its own check.
    if (!/[\p{L}\p{N}]/u.test(before + after) || /[<>=+|]$/.test(before) || /^[<>=+|]/.test(after)) continue;
    if (dash === "——") continue;
    if (dash === "-" && /(?<![\p{L}\p{N}])[\p{L}\p{N}]$/u.test(before) && /^\p{L}(?![\p{L}'])/u.test(after)) continue;
    if (dash === "-" && /\d$/.test(before) && /^\d+(?:[.,]\d+)?\s*=/.test(after)) continue;
    const right = rightDash(before, sign, after);
    if (right === sign) continue;
    const mistake =
      right === "-" ? "range" : dash === "--" ? "spaces" : dash === "-" ? "single" : "long";
    // Only mark the spaces if they change too.
    const left = sign.length - sign.trimStart().length;
    const isSameSpace = right === sign.replace(dash, "--");
    const start = index + (isSameSpace ? left : 0);
    const end = isSameSpace ? start + dash.length : index + sign.length;
    found.push({ start, end, right: isSameSpace ? "--" : right, mistake });
  }
  return found;
}
