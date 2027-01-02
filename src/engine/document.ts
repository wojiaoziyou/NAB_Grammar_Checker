/** Check a complete Markdown text (steps 1 to 8). */

import { Checker } from "./checker.ts";
import { ConsistencyChecks, type VariantCount } from "./consistency.ts";
import {
  type Block,
  type Fix,
  type MarkdownText,
  PLACEHOLDER,
  readMarkdown,
  toFix,
} from "./markdown.ts";
import { EAST_ASIAN, ENGLISH_MARKS_ID, SignChecks, toEnglishMarks } from "./signs.ts";
import { isAboutWord, topicOf } from "./topics.ts";
import { isExcusedInSpeech, type Levels, NEUTRAL_LEVELS } from "./writing-types.ts";
import type { EngineData, Issue, Variant } from "./types.ts";

/** A suggestion that can be applied to the original text. */
export interface Suggestion {
  /** What to show. */
  label: string;
  /** The change, or null if it must be made by hand. */
  fix: Fix | null;
}

/** An issue with its place in the original text. */
export interface TextIssue extends Omit<Issue, "suggestions"> {
  suggestions: Suggestion[];
  /** The other places of the same unknown word. Only the first is reported. */
  repeats?: TextIssue[];
}

export interface TextReport {
  issues: TextIssue[];
  variant: { used: Variant | null } & VariantCount;
  skipped: MarkdownText["skipped"];
}

export interface CheckOptions {
  /** "auto" finds out whether the text is American or British. */
  variant: Variant | "auto";
  /** Topics of the rules that the user turned off, see `topicOf`. */
  disabledTopics?: ReadonlySet<string>;
  /** How strict the checks of the writing type are. */
  levels?: Levels;
  /** The user's personal dictionary. */
  words?: ReadonlySet<string>;
}

/** Return whether the dictionary has the word, also as "Word" or "WORD". */
function hasWord(words: ReadonlySet<string>, word: string): boolean {
  if (words.has(word)) return true;
  const isUpper = word === word.toUpperCase();
  return [...words].some((own) => {
    if (own.toLowerCase() !== word.toLowerCase()) return false;
    return isUpper || word === own.charAt(0).toUpperCase() + own.slice(1);
  });
}

/** Return whether the developer's own typos or rules for confused words found the issue. */
function isOwnWordFix({ ruleId, category }: TextIssue): boolean {
  if (ruleId.startsWith("CUSTOM_TYPO_")) return true;
  return ruleId.startsWith("CUSTOM_") && category === "CONFUSED_WORDS";
}

/**
 * Keep one issue where several overlap (U8).
 *
 * Errors win over possible issues. After that, issues with a suggestion win, and
 * then the developer's own typos and confused words, because a grammar rule can
 * misread them, and then the longer one, because it takes more of the text into
 * account. The style of a quotation mark comes last, so that it never hides a mistake.
 */
export function mergeIssues(issues: readonly TextIssue[]): TextIssue[] {
  const rank = (issue: TextIssue): number =>
    issue.ruleId === ENGLISH_MARKS_ID
      ? -1
      : (issue.confidence === "error" ? 4 : 0) +
        (issue.suggestions.length > 0 ? 2 : 0) +
        (isOwnWordFix(issue) ? 1 : 0);
  const sorted = [...issues].sort(
    (a, b) => rank(b) - rank(a) || b.end - b.start - (a.end - a.start) || a.start - b.start,
  );
  const kept: TextIssue[] = [];
  for (const issue of sorted) {
    if (!kept.some((other) => issue.start < other.end && other.start < issue.end)) {
      kept.push(issue);
    }
  }
  return kept.sort((a, b) => a.start - b.start);
}

export class TextChecker {
  readonly checker: Checker;
  readonly #signs: SignChecks;
  readonly #consistency: ConsistencyChecks;

  constructor(data: EngineData) {
    this.checker = new Checker(data);
    this.#signs = new SignChecks(this.checker.texts);
    this.#consistency = new ConsistencyChecks(
      data,
      this.checker.lexicon,
      this.checker.speller,
      this.checker.texts,
    );
  }

  check(source: string, options: CheckOptions = { variant: "auto" }): TextReport {
    const { blocks, skipped } = readMarkdown(source);
    const count = this.#consistency.countVariants(blocks);
    const used = options.variant === "auto" ? count.main : options.variant;
    const { disabledTopics, words, levels = NEUTRAL_LEVELS } = options;
    const { unpaired, quotes } = this.#signs.pairs(blocks);
    const issues: TextIssue[] = [];
    const add = (index: number, found: Issue): void => {
      const block = blocks[index]!;
      const isQuoted = quotes[index]!.some(
        ({ start, end }) => start <= found.start && found.end <= end,
      );
      const issue = applyLevels(found, levels, isQuoted, block);
      if (issue === null) return;
      // This comes before merging, so that they never hide another mistake.
      if (disabledTopics?.has(topicOf(issue.ruleId))) return;
      const word = block.text.slice(issue.start, issue.end);
      if (isAboutWord(issue.ruleId) && words !== undefined && hasWord(words, word)) return;
      const placed = place(block, issue);
      if (placed !== null) issues.push(placed);
    };
    blocks.forEach((block, index) => {
      for (const issue of this.checker.check(block.text, used)) add(index, issue);
      const sentences = this.checker.sentences(block.text);
      for (const issue of this.#signs.check(block, sentences)) add(index, issue);
      for (const issue of this.#signs.quoteLevels(block.text, quotes[index]!, used)) add(index, issue);
    });
    const found = [...unpaired, ...this.#consistency.check(blocks)];
    for (const { block, issue } of found) add(block, issue);
    return {
      issues: mergeIssues(joinUnknown(issues)),
      variant: { used, ...count },
      skipped,
    };
  }
}

/** Let the writing type decide about an issue. Returns null if it is off. */
function applyLevels(issue: Issue, levels: Levels, isQuoted: boolean, block: Block): Issue | null {
  if (issue.group === "fragment") {
    // Headings and lists are rarely sentences, and people speak in fragments.
    if (isQuoted || block.kind !== "paragraph") return null;
  }
  if (issue.group === "old") {
    const isWanted = levels.old === "everywhere" || (levels.old === "speech" && isQuoted);
    return isWanted && !issue.isDoubtful ? null : issue;
  }
  const chosen = issue.group === undefined ? [] : [levels[issue.group]];
  if (isQuoted && isExcusedInSpeech(issue)) chosen.push(levels.dialogue);
  if (chosen.includes("off")) return null;
  return chosen.includes("possible") ? { ...issue, confidence: "possible" } : issue;
}

/** Report an unknown word only once, together with its other places. */
function joinUnknown(issues: readonly TextIssue[]): TextIssue[] {
  const firsts = new Map<string, TextIssue>();
  return issues.filter((issue) => {
    if (issue.unknownWord === undefined) return true;
    const first = firsts.get(issue.unknownWord.toLowerCase());
    if (first === undefined) {
      issue.repeats = [];
      firsts.set(issue.unknownWord.toLowerCase(), issue);
      return true;
    }
    first.repeats!.push(issue);
    return false;
  });
}

/** Move an issue from its block to the original text. */
function place(block: Block, issue: Issue): TextIssue | null {
  const { start, end } = issue;
  // Nothing can be said about code or a formula.
  if (block.placeholders.some((p) => p.start <= start && end <= p.end)) return null;
  // Quoted Chinese or Japanese follows its own rules.
  if (EAST_ASIAN.test(block.text.slice(start, end))) return null;
  const suggestions = issue.suggestions.map((suggestion) => {
    // Taking out a word can leave a space before a comma.
    const tidy = suggestion.replace(/(?<=\S) (?=[,.;:!?]$)/, "");
    const label = EAST_ASIAN.test(tidy) ? tidy : toEnglishMarks(tidy);
    return { label, fix: toFix(block, start, end, label) };
  });
  return {
    ...issue,
    start: block.starts[start]!,
    end: block.ends[end - 1]!,
    suggestions: suggestions.filter(({ label }) => !label.includes(PLACEHOLDER)),
  };
}
