/** The writing types: how strict some checks are for each kind of text. */

/** Rules with one of these groups follow the writing type. */
export type CheckGroup = "fragment" | "informal" | "contraction" | "tense" | "old";

/** What the writing type decides about. */
export type TypeCheck = CheckGroup | "dialogue";

/**
 * "normal" keeps the confidence of each rule. The last two are for old words:
 * where the writer uses them on purpose.
 */
export type Level = "off" | "possible" | "normal" | "speech" | "everywhere";
export type Levels = Readonly<Record<TypeCheck, Level>>;

export const WRITING_TYPES = ["fiction", "blog", "technical", "academic", "email"] as const;
export type WritingType = (typeof WRITING_TYPES)[number];

/** The starting values from section 7 of the requirements. */
export const STARTING_LEVELS: Readonly<Record<WritingType, Levels>> = {
  fiction: {
    fragment: "off", dialogue: "possible", informal: "off", contraction: "off", tense: "possible",
    old: "everywhere",
  },
  blog: {
    fragment: "possible", dialogue: "normal", informal: "off", contraction: "off", tense: "possible",
    old: "off",
  },
  technical: {
    fragment: "possible", dialogue: "normal", informal: "possible", contraction: "off", tense: "possible",
    old: "off",
  },
  academic: {
    fragment: "possible", dialogue: "normal", informal: "possible", contraction: "possible", tense: "possible",
    old: "off",
  },
  email: {
    fragment: "possible", dialogue: "normal", informal: "possible", contraction: "off", tense: "possible",
    old: "off",
  },
};

/** The levels for tests and measurements, where no writing type is chosen. */
export const NEUTRAL_LEVELS: Levels = {
  fragment: "off", dialogue: "normal", informal: "normal", contraction: "off", tense: "normal",
  old: "off",
};

/** Problems that people may make on purpose when a character speaks. */
const SPEECH_CATEGORIES = new Set([
  "GRAMMAR", "COLLOCATIONS", "NONSTANDARD_PHRASES", "STYLE", "SEMANTICS",
]);

/** Return whether speech can excuse a problem. A typo stays a typo. */
export function isExcusedInSpeech(issue: { category: string; ruleId: string }): boolean {
  return SPEECH_CATEGORIES.has(issue.category) && issue.ruleId !== "EN_A_VS_AN";
}
