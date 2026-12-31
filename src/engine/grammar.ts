/** Step 7: find errors with LanguageTool's grammar rules. */

import { createFilter, type Filter } from "./filters.ts";
import { type Lexicon, startsWithCapital } from "./lexicon.ts";
import {
  type Pattern,
  PatternIndex,
  type PatternMatch,
  type PatternMatcher,
  type SentenceWords,
  wordsOf,
} from "./patterns.ts";
import { toJavaScript } from "./regex.ts";
import type { TextRange } from "./sentences.ts";
import type { Speller } from "./spelling.ts";
import { changeText, fillTexts, matchedWords, type WordSource } from "./suggestions.ts";
import { Token } from "./tokens.ts";
import type { GrammarRuleSpec, Issue, MatchSpec, Variant } from "./types.ts";

export const RULE_SOURCE = "LanguageTool 5.9";

interface GrammarRule {
  readonly spec: GrammarRuleSpec;
  readonly pattern: Pattern | null;
  readonly regexp: RegExp | null;
  readonly notWhen: Pattern[];
  readonly filter: Filter | null;
}

/** A copy of the tokens with the roles from before the role rules. */
function withRawRoles(tokens: readonly Token[]): Token[] {
  return tokens.map((token) => {
    const { text, start, end, spaceBefore, rawReadings, phrases } = token;
    const copy = new Token(text, start, end, spaceBefore, rawReadings);
    copy.phrases = phrases;
    copy.uncertain = token.uncertain;
    copy.role = token.role;
    return copy;
  });
}

export class GrammarRules {
  readonly #matcher: PatternMatcher;
  readonly #lexicon: Lexicon;
  readonly #rules: GrammarRule[];
  readonly #index = new PatternIndex(true);

  constructor(
    specs: GrammarRuleSpec[],
    matcher: PatternMatcher,
    lexicon: Lexicon,
    speller: Speller,
  ) {
    this.#matcher = matcher;
    this.#lexicon = lexicon;
    this.#rules = specs.map((spec) => ({
      spec,
      pattern: spec.pattern === undefined ? null : matcher.compile(spec.pattern),
      regexp:
        spec.regexp === undefined
          ? null
          : new RegExp(
              toJavaScript(spec.regexp.text),
              spec.regexp.case_sensitive ? "gu" : "giu",
            ),
      notWhen: (spec.not_when ?? []).map((pattern) => matcher.compile(pattern)),
      filter: spec.filter === undefined ? null : createFilter(spec.filter, lexicon, speller),
    }));
    this.#rules.forEach((rule, number) => this.#index.add(rule.pattern, number));
  }

  /**
   * Return the errors in one analysed sentence. Without a variant, the rules for
   * American or British English are left out.
   *
   * `only` limits the check to one rule, which is used to test the rules.
   */
  check(
    text: string,
    range: TextRange,
    tokens: readonly Token[],
    variant: Variant | null,
    only: string | null = null,
  ): Issue[] {
    const sentence = wordsOf(tokens);
    const issues: Issue[] = [];
    for (const number of this.#index.candidates(sentence)) {
      const rule = this.#rules[number]!;
      const { spec } = rule;
      if (only !== null && spec.id !== only) continue;
      if (spec.variant !== undefined && spec.variant !== variant) continue;
      if (rule.regexp !== null) {
        issues.push(...this.#checkText(rule, rule.regexp, text, range, tokens, sentence, variant));
      } else if (this.#matcher.canMatch(rule.pattern!, sentence)) {
        issues.push(...this.#checkTokens(rule, rule.pattern!, text, tokens, sentence, variant));
      }
    }
    return issues;
  }

  /** Return the numbers of the tokens that an exception protects. */
  #protected(
    rule: GrammarRule,
    tokens: readonly Token[],
    sentence: SentenceWords,
  ): Set<number> {
    const protectedTokens = new Set<number>();
    for (const pattern of rule.notWhen) {
      if (!this.#matcher.canMatch(pattern, sentence)) continue;
      for (const match of this.#matcher.find(pattern, tokens)) {
        const from = pattern.hasMarker ? match.markedFirst : match.first;
        const to = pattern.hasMarker ? match.markedLast : match.last;
        for (let i = from; i <= to; i++) protectedTokens.add(i);
      }
    }
    return protectedTokens;
  }

  #checkTokens(
    rule: GrammarRule,
    pattern: Pattern,
    text: string,
    sentenceTokens: readonly Token[],
    sentence: SentenceWords,
    variant: Variant | null,
  ): Issue[] {
    let tokens = sentenceTokens;
    if (pattern.usesRawRoles) {
      tokens = withRawRoles(sentenceTokens);
      this.#matcher.sign(tokens);
    }
    let matches = this.#matcher.find(pattern, tokens);
    if (matches.length === 0) return [];
    if (rule.notWhen.length > 0) {
      const blocked = this.#protected(rule, tokens, sentence);
      if (blocked.size > 0) matches = this.#matcher.find(pattern, tokens, blocked);
    }
    return matches
      .map((match) => this.#report(rule, pattern, match, text, tokens, variant))
      .filter((issue) => issue !== null);
  }

  #report(
    rule: GrammarRule,
    pattern: Pattern,
    match: PatternMatch,
    text: string,
    tokens: readonly Token[],
    variant: Variant | null,
  ): Issue | null {
    // The first token only marks the start of the sentence.
    const markedFirst = Math.max(match.markedFirst, match.markedLast === 0 ? 0 : 1);
    let start = tokens[markedFirst]!.start;
    const end = tokens[match.markedLast]!.end;
    const words = matchedWords(match, tokens, text, this.#lexicon);
    // "LLM" and "I" have capitals in the middle of a sentence too. LanguageTool's
    // rules expect them to count, custom rules do not.
    const isOwnRule = rule.spec.source !== undefined;
    const capitalise =
      startsWithCapital(tokens[markedFirst]!.text) && (!isOwnRule || markedFirst === 1);
    const uncertain = this.#matcher.isUncertain(pattern, match, tokens);
    const lastTokens = match.spans.map((span) => (span === null ? null : tokens[span[1]]!));
    const filled = this.#fill(rule, words, capitalise, text.slice(start, end), variant, lastTokens);
    if (filled === null) return null;
    filled.suggestions = this.#fitSpaces(filled.suggestions, text, start, end);
    // A comma belongs directly after the previous word: "Tom like" -> "Tom, like".
    if (markedFirst > 1 && filled.suggestions.some((s) => s.startsWith(","))) {
      const previousEnd = tokens[markedFirst - 1]!.end;
      const space = text.slice(previousEnd, start);
      filled.suggestions = filled.suggestions.map((s) =>
        s.startsWith(",") ? s : space + s,
      );
      start = previousEnd;
    }
    if (start >= end) return null;
    return issueOf(rule.spec, start, end, filled, uncertain);
  }

  #checkText(
    rule: GrammarRule,
    regexp: RegExp,
    text: string,
    range: TextRange,
    tokens: readonly Token[],
    sentence: SentenceWords,
    variant: Variant | null,
  ): Issue[] {
    const issues: Issue[] = [];
    const matches = [...text.slice(range.start, range.end).matchAll(regexp)];
    if (matches.length === 0) return issues;
    const blocked = this.#protected(rule, tokens, sentence);
    for (const found of matches) {
      const marked = found[rule.spec.regexp!.group ?? 0] ?? found[0];
      if (marked === "") continue;
      const start = range.start + found.index + found[0].indexOf(marked);
      const end = start + marked.length;
      const isBlocked = [...blocked].some(
        (i) => tokens[i]!.start < end && tokens[i]!.end > start,
      );
      if (isBlocked) continue;
      const words: WordSource = {
        plain: (number) => found[number] ?? "",
        forms: (spec: MatchSpec) => [changeText(spec, found[spec.token] ?? "")],
      };
      const filled = this.#fill(rule, words, false, marked, variant, []);
      if (filled === null) continue;
      filled.suggestions = this.#fitSpaces(filled.suggestions, text, start, end);
      issues.push(issueOf(rule.spec, start, end, filled, false));
    }
    return issues;
  }

  /** Build the texts of an error, or return null if a filter rejects it. */
  #fill(
    rule: GrammarRule,
    words: WordSource,
    capitalise: boolean,
    marked: string,
    variant: Variant | null,
    tokens: readonly (Token | null)[],
  ): { message: string; suggestions: string[] } | null {
    const { message, suggestions: all } = fillTexts(rule.spec, words, capitalise);
    let suggestions: string[] | null = all;
    if (rule.spec.hide_misspelled_suggestions) {
      suggestions = suggestions.filter((suggestion) =>
        suggestion.split(/\s+/).every((word) => this.#lexicon.isKnown(word)),
      );
      if (suggestions.length === 0) return null;
    }
    if (rule.filter !== null) {
      suggestions = rule.filter({ marked, suggestions, tokens, variant });
      if (suggestions === null) return null;
    }
    suggestions = suggestions.map((suggestion) => this.#chooseArticle(suggestion));
    return { message, suggestions: suggestions.filter((s) => s !== marked) };
  }

  /** Turn "a/an hour" into "an hour". */
  #chooseArticle(suggestion: string): string {
    return suggestion.replace(/^(A|a)\/an (\S+)/, (_, letter: string, word: string) => {
      // The names of these letters start with a vowel sound: "an LLM".
      const isAn = /^\p{Lu}{2,}$/u.test(word)
        ? /^[AEFHILMNORSX]/.test(word)
        : this.#lexicon.articleFor(word) === "an";
      return `${letter}${isAn ? "n" : ""} ${word}`;
    });
  }

  /** Keep a space at either end only where the text has none yet. */
  #fitSpaces(suggestions: string[], text: string, start: number, end: number): string[] {
    const needsStart = start > 0 && !/\s/.test(text[start - 1]!);
    const needsEnd = /^[\p{L}\p{N}]/u.test(text.slice(end, end + 2));
    const fitted = suggestions.map((suggestion) => {
      const core = suggestion.trim();
      if (core === "") return suggestion;
      const before = needsStart && suggestion.startsWith(" ") ? " " : "";
      const after = needsEnd && suggestion.endsWith(" ") ? " " : "";
      return before + core + after;
    });
    return [...new Set(fitted)];
  }
}

function issueOf(
  spec: GrammarRuleSpec,
  start: number,
  end: number,
  filled: { message: string; suggestions: string[] },
  uncertain: boolean,
): Issue {
  const issue: Issue = {
    ruleId: spec.id,
    ruleName: spec.name,
    category: spec.category,
    confidence: uncertain ? "possible" : (spec.confidence ?? "error"),
    start,
    end,
    message: filled.message,
    suggestions: filled.suggestions,
    source: spec.source ?? RULE_SOURCE,
  };
  if (spec.url !== undefined) issue.url = spec.url;
  if (spec.group !== undefined) issue.group = spec.group;
  return issue;
}
