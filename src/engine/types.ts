/** The data the engine needs, and the results it returns. */

import type { CheckGroup } from "./writing-types.ts";

export type Variant = "en-US" | "en-GB";
export type Confidence = "error" | "possible";
/** "possible" limits a rule to possible issues, "off" disables it. */
export type RuleStatus = "possible" | "off";

/** Conditions for one word of a pattern. Every condition must hold. */
export interface WordSpec {
  text?: string;
  regex?: boolean;
  case_sensitive?: boolean;
  /** Compare the base form instead of the word itself. */
  inflected?: boolean;
  negate?: boolean;
  tag?: string;
  tag_regex?: boolean;
  negate_tag?: boolean;
  chunk?: string;
  chunk_regex?: string;
  /** A regular expression for the likely role. Only custom rules use it. */
  role?: string;
  space_before?: string;
  /** Which word an exception looks at: this one, the next or the previous. */
  scope?: string;
  /** 0 means the word may be missing. */
  min?: number;
  /** How often the word may repeat; -1 means any number of times. */
  max?: number;
  /** How many words may follow before the next one; -1 means any number. */
  skip?: number;
  exceptions?: WordSpec[];
  same_as?: MatchSpec;
}

export type PositionSpec = WordSpec | { and: WordSpec[] } | { or: WordSpec[] };

export interface PatternSpec {
  textunits: PositionSpec[];
  /** First highlighted position, and the position after the last one. */
  marker?: [number, number];
  case_sensitive?: boolean;
  /** Use the roles from before the role rules ran. */
  raw_pos?: boolean;
}

/** Copies a matched word, optionally changing its case, spelling or form. */
export interface MatchSpec {
  textunit: number;
  case_conversion?: string;
  regexp_match?: string;
  regexp_replace?: string;
  postag?: string;
  postag_regexp?: string;
  postag_replace?: string;
  setpos?: string;
  include_skipped?: string;
  lemma?: string;
}

export type TextPart = string | { match: MatchSpec } | { suggestion: TextPart[] };

export interface FilterSpec {
  name: string;
  args: string;
}

export interface WrongExample {
  text: string;
  marker?: [number, number];
  corrections?: string[];
}

/** When a rare word is probably a slip. The levels are those of `Lexicon.frequency`. */
export interface RareWordSpec {
  rare_at_most: number;
  common_at_least: number;
  min_length: number;
  never_flag: string[];
}

export interface GrammarRuleSpec {
  /** Compares how common words are, instead of a pattern. Custom rules only. */
  rare_word?: RareWordSpec;
  id: string;
  variant?: Variant;
  name: string;
  category: string;
  check?: string;
  confidence?: Confidence;
  group?: CheckGroup;
  pattern?: PatternSpec;
  regexp?: { text: string; case_sensitive?: boolean; group?: number };
  not_when?: PatternSpec[];
  filter?: FilterSpec;
  message: TextPart[];
  hide_misspelled_suggestions?: boolean;
  suggestions?: TextPart[][];
  short?: string;
  url?: string;
  /** Where the rule comes from, if it is not from LanguageTool. */
  source?: string;
  examples: { wrong: WrongExample[]; right: string[] };
}

export interface RoleRuleSpec {
  id: string;
  pattern: PatternSpec;
  not_when?: PatternSpec[];
  filter?: FilterSpec;
  action: string;
  tag?: string;
  readings?: { tag: string; lemma?: string }[];
  examples?: { text: string; type: string; inputform?: string; outputform?: string }[];
}

export interface SentenceRuleSpec {
  break: boolean;
  before: string;
  after: string;
}

/** Texts for checks that are program code instead of a pattern. */
export interface BuiltInCheckSpec {
  id: string;
  name: string;
  check: string;
  category: string;
  confidence: Confidence;
  source: string;
  url?: string;
  group?: CheckGroup;
  messages: Record<string, string>;
  examples: { wrong: WrongExample[]; right: string[] };
}

/** Two words that are often confused, with words that show which one is meant. */
export interface ContextWordsSpec {
  word1: string;
  word2: string;
  match1: string;
  match2: string;
  context1: string;
  context2: string;
  explanation1?: string;
  explanation2?: string;
}

/** A word the developer always wants to have corrected. */
export interface TypoSpec {
  id: string;
  wrong: string;
  right: string;
  confidence: Confidence;
  explanation: string;
  origin: string;
  examples: { wrong: string[]; right: string[] };
}

/** A word that is always spelled correctly. */
export interface OwnWordSpec {
  word: string;
  tag: string;
  /** Informal words follow the writing type, like "gonna". */
  style?: "informal";
  /** What to suggest instead of an informal word. */
  standard?: string;
}

/** The developer's own words and typos. */
export interface VocabularySpec {
  words: OwnWordSpec[];
  typos: TypoSpec[];
}

/** Which additions of this project are used, next to the rules and words of others. */
export interface Additions {
  customRules: boolean;
  customVocabulary: boolean;
}

/** The contents of the files in `data/processed` and `rules`. */
export interface EngineData {
  wordForms: string;
  /** Archaic forms such as "hadst". */
  neverSuggested: string;
  roleCounts: string;
  wordFrequency: string;
  articles: string;
  /** Words of 1913 that modern lists do not have. */
  oldWords: string;
  multiwords: string;
  spelling: Record<Variant, string>;
  spellingPhrases: Record<Variant, string>;
  spellingVariants: string;
  usGb: string;
  contractions: string;
  replacements: string;
  properNames: string;
  contextWords: ContextWordsSpec[];
  grammarRules: GrammarRuleSpec[];
  /** The approved rules from `rules/custom/rules.json`. */
  customRules: GrammarRuleSpec[];
  roleRules: RoleRuleSpec[];
  sentenceRules: SentenceRuleSpec[];
  builtInChecks: BuiltInCheckSpec[];
  vocabulary: VocabularySpec;
  /** Rules that fail some of their own examples. */
  ruleStatus: ReadonlyMap<string, RuleStatus>;
}

/** One problem found in the text. */
export interface Issue {
  ruleId: string;
  ruleName: string;
  category: string;
  confidence: Confidence;
  /** Position in the checked text. */
  start: number;
  end: number;
  message: string;
  suggestions: string[];
  source: string;
  url?: string;
  /** An unknown word that may be right, such as a name. */
  unknownWord?: string;
  /** An old word that looks like a typo is shown even where old words are fine. */
  isDoubtful?: boolean;
  /** Rules with a group are switched by the writing type. */
  group?: CheckGroup;
}
