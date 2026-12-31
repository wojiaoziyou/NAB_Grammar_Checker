/** Which rules belong together when the user turns one off. */

/** Groups in LanguageTool that collect many unrelated mistakes. */
const COLLECTIONS = new Set(["COLLOCATION_ERRORS_BOKOMARU", "PREPOSITION_VERB"]);

/** Rules of our own that continue a group of LanguageTool. */
const SAME_TOPIC: Record<string, string> = { EN_SERIAL_COMMA: "SERIAL_COMMA_ON" };

/** Return whether the personal dictionary can settle a problem. */
export function isAboutWord(ruleId: string): boolean {
  return /^(EN_(SPELLING|OLD_WORD|OLD_FORM)|CUSTOM_RARE_WORD)$/.test(ruleId);
}

/** Return the name shared by all rules about the same mistake. */
export function topicOf(ruleId: string): string {
  const group = ruleId.replace(/\[\d+\]$/, "");
  if (COLLECTIONS.has(group)) return ruleId;
  return SAME_TOPIC[group] ?? group;
}
