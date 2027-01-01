/** The checking engine: turns plain text into a list of errors. */

import { checkArticles } from "./articles.ts";
import { checkContractions } from "./contractions.ts";
import { GrammarRules } from "./grammar.ts";
import { RoleGuesser } from "./guess.ts";
import { Lexicon } from "./lexicon.ts";
import { checkLists } from "./lists.ts";
import { PatternMatcher } from "./patterns.ts";
import { groupPhrases } from "./phrases.ts";
import { RareWords } from "./rare-words.ts";
import { RoleChooser } from "./roles.ts";
import { SentenceSplitter, type TextRange } from "./sentences.ts";
import { Speller } from "./spelling.ts";
import { BuiltInTexts } from "./texts.ts";
import { type Textunit, toTextunits } from "./textunits.ts";
import { InformalWords, TypoCheck } from "./vocabulary.ts";
import { WordChecks } from "./words.ts";
import type {
  EngineData,
  GrammarRuleSpec,
  Issue,
  Variant,
} from "./types.ts";

/** Sentences to remember, enough for a text of about 100,000 words. */
const MAX_REMEMBERED = 8000;

/**
 * Leave out "is -> are" in "This books is heavy." when "books -> book" is reported.
 *
 * Together, the two corrections would give "This book are heavy."
 */
function withoutContradictions(issues: readonly Issue[], sentence: string): Issue[] {
  const singular = /(^|[^\p{L}])(this|that|another|each|every)(\s+[\p{L}'-]+){1,2}$/iu;
  return issues.filter((issue) => {
    if (!issue.ruleId.startsWith("AGREEMENT_SENT_START[")) return true;
    return !issues.some((noun) => {
      const isBefore = noun.end < issue.start && sentence.slice(noun.end, issue.start).trim() === "";
      return isBefore && noun.confidence === "error" && singular.test(sentence.slice(0, noun.end));
    });
  });
}

export class Checker {
  readonly lexicon: Lexicon;
  readonly texts: BuiltInTexts;
  readonly speller: Speller;
  readonly #splitter: SentenceSplitter;
  readonly #matcher: PatternMatcher;
  readonly #guesser: RoleGuesser;
  readonly #roles: RoleChooser;
  readonly #grammar: GrammarRules;
  readonly #words: WordChecks;
  readonly #typos: TypoCheck;
  readonly #informalWords: InformalWords;
  readonly #rareWords: RareWords[];
  /** Results per sentence, so a fix only rechecks the sentence it changed. */
  readonly #remembered = new Map<string, Issue[]>();

  constructor(data: EngineData) {
    this.lexicon = new Lexicon(data);
    this.texts = new BuiltInTexts(data.builtInChecks);
    this.speller = new Speller(data, this.lexicon, this.texts);
    this.speller.prepare();
    this.#words = new WordChecks(data, this.texts);
    this.#splitter = new SentenceSplitter(data.sentenceRules);
    this.#matcher = new PatternMatcher(this.lexicon);
    this.#guesser = new RoleGuesser(this.lexicon);
    this.#roles = new RoleChooser(
      data.roleRules,
      data.multiwords,
      this.#matcher,
      this.lexicon,
    );
    const { words, typos } = data.vocabulary;
    const settled = [...words.map(({ word }) => word), ...typos.map(({ wrong }) => wrong)];
    this.#rareWords = data.customRules.flatMap((rule) => {
      if (rule.rare_word === undefined) return [];
      return new RareWords(rule, rule.rare_word, this.lexicon, settled);
    });
    const patternRules = data.customRules.filter((rule) => rule.rare_word === undefined);
    const enabled = [...data.grammarRules, ...patternRules]
      .filter((rule) => data.ruleStatus.get(rule.id) !== "off")
      .map((rule) => ({
        ...rule,
        confidence: data.ruleStatus.get(rule.id) ?? rule.confidence,
      })) as GrammarRuleSpec[];
    this.#grammar = new GrammarRules(enabled, this.#matcher, this.lexicon, this.speller);
    this.#typos = new TypoCheck(data.vocabulary.typos);
    this.#informalWords = new InformalWords(data.vocabulary.words);
  }

  sentences(text: string): TextRange[] {
    return this.#splitter.split(text);
  }

  /** Split a sentence into words and find the role of each (steps 3 to 6). */
  analyse(text: string, range: TextRange, untilRoleRule: string | null = null): Textunit[] {
    const textunits = toTextunits(text, range, this.lexicon);
    groupPhrases(textunits, this.#guesser);
    this.#roles.choose(textunits, text, untilRoleRule);
    return textunits;
  }

  /**
   * Return the errors in plain `text`, in reading order.
   *
   * Without a variant, both American and British English are accepted.
   */
  check(text: string, variant: Variant | null): Issue[] {
    return this.sentences(text).flatMap((range) => {
      const key = `${variant}\n${text.slice(range.start, range.end)}`;
      let issues = this.#remembered.get(key);
      if (issues === undefined) {
        issues = this.#checkSentence(text.slice(range.start, range.end), variant);
        if (this.#remembered.size >= MAX_REMEMBERED) this.#remembered.clear();
        this.#remembered.set(key, issues);
      }
      return issues.map((issue) => ({
        ...issue,
        start: issue.start + range.start,
        end: issue.end + range.start,
      }));
    });
  }

  #checkSentence(sentence: string, variant: Variant | null): Issue[] {
    const range = { start: 0, end: sentence.length };
    const textunits = this.analyse(sentence, range);
    const issues = [
      ...this.#grammar.check(sentence, range, textunits, variant),
      ...checkArticles(textunits, this.lexicon, this.texts),
      ...checkLists(textunits, this.texts),
      ...checkContractions(textunits, this.texts),
      ...this.#typos.check(textunits),
      ...this.#informalWords.check(textunits),
      ...this.#rareWords.flatMap((rule) => rule.check(textunits, variant)),
      ...this.speller.check(textunits, sentence, variant),
      ...this.#words.check(textunits, sentence, variant),
    ];
    return withoutContradictions(issues, sentence).sort((a, b) => a.start - b.start || a.end - b.end);
  }

  /** Return the errors one rule finds. Used to test the rules one by one. */
  checkRule(text: string, ruleId: string, variant: Variant): Issue[] {
    return this.sentences(text).flatMap((range) => {
      const textunits = this.analyse(text, range);
      const rare = this.#rareWords.find(({ spec }) => spec.id === ruleId);
      if (rare !== undefined) return rare.check(textunits, variant);
      return this.#grammar.check(text, range, textunits, variant, ruleId);
    });
  }
}
