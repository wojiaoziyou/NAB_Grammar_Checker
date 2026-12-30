/** The choices that the browser remembers. The text is never among them (T7). */

import type { Variant } from "../engine/types.ts";

const KEY = "nab-grammar-checker";

export interface DisabledRule {
  topic: string;
  name: string;
}

export interface Settings {
  variant: Variant | "auto";
  showPossible: boolean;
  words: string[];
  disabledRules: DisabledRule[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isRule = (value: unknown): value is DisabledRule =>
  isRecord(value) && typeof value["topic"] === "string" && typeof value["name"] === "string";

/** Read stored settings. Anything missing or damaged gets its default value. */
export function parseSettings(stored: string | null): Settings {
  let found: unknown = null;
  try {
    found = JSON.parse(stored ?? "null");
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const { variant, showPossible, words, disabledRules } = isRecord(found) ? found : {};
  return {
    variant: variant === "en-US" || variant === "en-GB" ? variant : "auto",
    showPossible: showPossible !== false,
    words: Array.isArray(words) ? words.filter((word) => typeof word === "string") : [],
    disabledRules: Array.isArray(disabledRules) ? disabledRules.filter(isRule) : [],
  };
}

export function loadSettings(): Settings {
  return parseSettings(localStorage.getItem(KEY));
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}
