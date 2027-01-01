/** The choices that the browser remembers. The text is never among them (T7). */

import type { Additions, Variant } from "../engine/types.ts";
import {
  type Level,
  type Levels,
  STARTING_LEVELS,
  type TypeCheck,
  WRITING_TYPES,
  type WritingType,
} from "../engine/writing-types.ts";

const KEY = "nab-grammar-checker";

/** "system" follows the light or dark mode of Windows. */
export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export interface DisabledRule {
  topic: string;
  name: string;
}

export interface Settings extends Additions {
  variant: Variant | "auto";
  writingType: WritingType;
  /** Only the levels that differ from the starting values. */
  levels: Partial<Record<WritingType, Partial<Levels>>>;
  showPossible: boolean;
  /** Show Markdown symbols instead of what they mean. */
  isRaw: boolean;
  theme: Theme;
  words: string[];
  disabledRules: DisabledRule[];
}

export class BackupError extends Error {}

/** What the user can choose for each check. */
export const LEVEL_CHOICES: Readonly<Record<TypeCheck, readonly Level[]>> = {
  fragment: ["off", "possible"],
  dialogue: ["off", "possible", "normal"],
  informal: ["off", "possible"],
  contraction: ["off", "possible"],
  tense: ["off", "possible"],
  old: ["off", "speech", "everywhere"],
};
export const TYPE_CHECKS = Object.keys(LEVEL_CHOICES) as TypeCheck[];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isRule = (value: unknown): value is DisabledRule =>
  isRecord(value) && typeof value["topic"] === "string" && typeof value["name"] === "string";

function readLevels(found: unknown): Settings["levels"] {
  if (!isRecord(found)) return {};
  const levels: Settings["levels"] = {};
  for (const type of WRITING_TYPES) {
    const own = found[type];
    if (!isRecord(own)) continue;
    const changed = TYPE_CHECKS.filter((check) => {
      const isChoice = LEVEL_CHOICES[check].includes(own[check] as Level);
      return isChoice && own[check] !== STARTING_LEVELS[type][check];
    });
    if (changed.length > 0) {
      levels[type] = Object.fromEntries(changed.map((check) => [check, own[check]]));
    }
  }
  return levels;
}

function readSettings(found: unknown): Settings {
  const stored = isRecord(found) ? found : {};
  const { variant, writingType, theme, words, disabledRules } = stored;
  return {
    variant: variant === "en-US" || variant === "en-GB" ? variant : "auto",
    writingType: WRITING_TYPES.find((type) => type === writingType) ?? "fiction",
    levels: readLevels(stored["levels"]),
    showPossible: stored["showPossible"] === true,
    isRaw: stored["isRaw"] === true,
    theme: THEMES.find((one) => one === theme) ?? "system",
    customRules: stored["customRules"] !== false,
    customVocabulary: stored["customVocabulary"] !== false,
    words: Array.isArray(words) ? words.filter((word) => typeof word === "string") : [],
    disabledRules: Array.isArray(disabledRules) ? disabledRules.filter(isRule) : [],
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return undefined;
  }
}

/** Read stored settings. Anything missing or damaged gets its default value. */
export function parseSettings(stored: string | null): Settings {
  return readSettings(parseJson(stored ?? "null"));
}

/** Return how strict the checks of the chosen writing type are. */
export function levelsOf({ writingType, levels }: Settings): Levels {
  return { ...STARTING_LEVELS[writingType], ...levels[writingType] };
}

/** Change one check of the chosen writing type. */
export function withLevel(settings: Settings, check: TypeCheck, level: Level): Settings["levels"] {
  const { writingType, levels } = settings;
  return readLevels({ ...levels, [writingType]: { ...levels[writingType], [check]: level } });
}

export function writeBackup(settings: Settings): string {
  return `${JSON.stringify({ app: KEY, version: 1, settings }, null, 2)}\n`;
}

/** Read a backup file. Throws `BackupError` if it is a different kind of file. */
export function readBackup(text: string): Settings {
  const found = parseJson(text);
  if (!isRecord(found) || found["app"] !== KEY || !isRecord(found["settings"])) {
    throw new BackupError("This is not a settings file of the grammar checker.");
  }
  return readSettings(found["settings"]);
}

export function loadSettings(): Settings {
  return parseSettings(localStorage.getItem(KEY));
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}
