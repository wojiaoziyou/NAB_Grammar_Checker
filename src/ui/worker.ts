/** Runs the engine in the background, so that the page never freezes. */

import { readData, withAdditions } from "../engine/data.ts";
import { TextChecker } from "../engine/document.ts";
import type { Additions, EngineData } from "../engine/types.ts";
import type { Answer, Request } from "./messages.ts";

let data: EngineData | null = null;
let checker: TextChecker | null = null;
let used: Additions | null = null;

/** Return a checker with these additions. A new one takes a moment to start. */
function checkerWith(additions: Additions): TextChecker {
  if (data === null) throw new Error("a text came before the rules");
  const isSame =
    used?.customRules === additions.customRules &&
    used.customVocabulary === additions.customVocabulary;
  if (checker === null || !isSame) {
    checker = new TextChecker(withAdditions(data, additions));
    used = additions;
  }
  return checker;
}

function answer(message: Answer): void {
  self.postMessage(message);
}

function handle(request: Request): void {
  if (request.type === "load") {
    data = readData((path) => {
      const content = request.files.get(path);
      if (content === undefined) throw new Error(`the page has no file ${path}`);
      return content;
    });
    checkerWith(request.additions);
    answer({ type: "ready" });
    return;
  }
  const report = checkerWith(request.additions).check(request.text, request);
  answer({ type: "report", id: request.id, report });
}

self.onmessage = ({ data }: MessageEvent<Request>): void => {
  try {
    handle(data);
  } catch (error) {
    // The page shows the message. Without this, it would wait forever.
    answer({ type: "failed", message: String(error) });
  }
};
