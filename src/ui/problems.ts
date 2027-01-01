/** What the page shows for each problem. No access to the page itself. */

import type { TextIssue } from "../engine/document.ts";
import { ENGLISH_MARKS_ID } from "../engine/signs.ts";
import { topicOf } from "../engine/topics.ts";
import { type Edit, moveRange } from "./text-store.ts";

const CATEGORIES: Record<string, string> = {
  TYPOS: "Spelling",
  COMPOUNDING: "Hyphens and joined words",
  GRAMMAR: "Grammar",
  COLLOCATIONS: "Word combinations",
  NONSTANDARD_PHRASES: "Word combinations",
  CONFUSED_WORDS: "Confused words",
  CASING: "Capital letters",
  PUNCTUATION: "Punctuation",
  TYPOGRAPHY: "Punctuation",
  AMERICAN_ENGLISH: "American and British",
  BRITISH_ENGLISH: "American and British",
  AMERICAN_ENGLISH_STYLE: "American and British",
};

const OTHER_CATEGORY = "Word choice";
/** Everything that the page can filter by. */
export const CATEGORY_NAMES = [...new Set([...Object.values(CATEGORIES), OTHER_CATEGORY])];

export function categoryOf({ ruleId, category }: TextIssue): string {
  // LanguageTool files the Oxford comma under style.
  if (topicOf(ruleId) === "SERIAL_COMMA_ON") return "Punctuation";
  return CATEGORIES[category] ?? OTHER_CATEGORY;
}

/** "1,234 words". Signs on their own, such as "#" and "-", are not words. */
export function wordCountText(text: string): string {
  const words = text.match(/\S*[\p{L}\p{N}]\S*/gu)?.length ?? 0;
  return `${words.toLocaleString("en-US")} ${words === 1 ? "word" : "words"}`;
}

/** Make spaces visible where nothing but signs and spaces changes. */
export function showSpaces(text: string): string {
  if (text === "") return "(nothing)";
  const lines = text.replace(/\s*\r?\n\s*/g, " ↵ ");
  if (/[\p{L}\p{N}]/u.test(lines)) return lines.trim();
  return lines.replace(/^\s+|\s+$/g, (spaces) => "␣".repeat(spaces.length));
}

/** Issues with the same key are the same mistake with the same correction. */
function mistakeKey(issue: TextIssue, text: string): string {
  if (issue.ruleId === ENGLISH_MARKS_ID) return issue.ruleId;
  return [issue.ruleId, text.slice(issue.start, issue.end), issue.suggestions[0]?.label].join("\n");
}

/** Return the edits that correct the same mistake everywhere in the text. */
export function fixesForAll(
  issue: TextIssue,
  issues: readonly TextIssue[],
  text: string,
): Edit[] {
  const key = mistakeKey(issue, text);
  const same = issues.filter((other) => mistakeKey(other, text) === key);
  const places = same.flatMap((one) => [one, ...(one.repeats ?? [])]);
  return places.map((one) => one.suggestions[0]?.fix ?? null).filter((fix) => fix !== null);
}

/** Move an issue and its fixes along with the text, or return null. */
export function moveIssue(issue: TextIssue, edits: readonly Edit[]): TextIssue | null {
  const moved = moveRange(issue, edits);
  if (moved === null || moved === issue) return moved;
  const suggestions = issue.suggestions.map(({ label, fix }) => ({
    label,
    fix: fix === null ? null : moveRange(fix, edits),
  }));
  if (issue.repeats === undefined) return { ...moved, suggestions };
  const repeats = issue.repeats
    .map((one) => moveIssue(one, edits))
    .filter((one) => one !== null);
  return { ...moved, suggestions, repeats };
}

/** "2 errors (3 possible issues hidden)" */
export function statusText(visible: readonly TextIssue[], all: readonly TextIssue[]): string {
  const hidden = all.filter((issue) => !visible.includes(issue));
  if (hidden.length === 0) return countText(visible);
  if (hidden.some(({ confidence }) => confidence === "error")) {
    const shown = visible.length === 0 ? "No problems shown" : countText(visible);
    return `${shown} (${hidden.length} hidden)`;
  }
  const count = visible.length === 0 ? "No errors found" : countText(visible);
  return `${count} (${hidden.length} possible ${hidden.length === 1 ? "issue" : "issues"} hidden)`;
}

/** What the button of the category menu says: "All", "Spelling" or "3 of 9". */
export function categoriesText(hidden: ReadonlySet<string>): string {
  const chosen = CATEGORY_NAMES.filter((name) => !hidden.has(name));
  if (chosen.length === CATEGORY_NAMES.length) return "All";
  if (chosen.length < 2) return chosen[0] ?? "None";
  return `${chosen.length} of ${CATEGORY_NAMES.length}`;
}

/** "3 errors, 1 possible issue" */
export function countText(issues: readonly TextIssue[]): string {
  const errors = issues.filter(({ confidence }) => confidence === "error").length;
  const possible = issues.length - errors;
  if (issues.length === 0) return "No problems found";
  const parts = [
    `${errors === 0 ? "No" : errors} ${errors === 1 ? "error" : "errors"}`,
    `${possible} possible ${possible === 1 ? "issue" : "issues"}`,
  ];
  return possible === 0 ? parts[0]! : parts.join(", ");
}
