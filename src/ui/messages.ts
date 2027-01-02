/** The messages between the page and the background worker. */

import type { TextReport } from "../engine/document.ts";
import type { Additions, Variant } from "../engine/types.ts";
import type { Levels } from "../engine/writing-types.ts";

export type Request =
  /** The contents of the data files, by their path in the project. */
  | { type: "load"; files: ReadonlyMap<string, string>; additions: Additions }
  | {
      type: "check";
      id: number;
      text: string;
      variant: Variant | "auto";
      levels: Levels;
      disabledTopics: ReadonlySet<string>;
      words: ReadonlySet<string>;
      additions: Additions;
    };

export type Answer =
  | { type: "ready" }
  | { type: "report"; id: number; report: TextReport }
  | { type: "failed"; message: string };
