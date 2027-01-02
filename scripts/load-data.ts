/** Read the engine's data from the project folder. Only for tests and scripts. */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readData, RULE_STATUS } from "../src/engine/data.ts";
import type { EngineData } from "../src/engine/types.ts";

export const PROJECT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const PROCESSED_DIR = join(PROJECT_DIR, "data", "processed");
export const RULE_STATUS_PATH = join(PROJECT_DIR, RULE_STATUS);

/** Read a file of the project with "\n" as the line break. */
export function readProjectFile(path: string): string {
  // The rule tests create this file, so it may not exist yet.
  if (path === RULE_STATUS && !existsSync(RULE_STATUS_PATH)) return "";
  return readFileSync(join(PROJECT_DIR, path), "utf8").replaceAll("\r\n", "\n");
}

/** Load everything. `allRules` ignores the results of earlier rule tests. */
export function loadData(allRules = false): EngineData {
  return readData(readProjectFile, allRules);
}
