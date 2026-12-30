/** Runs the engine in the background, so that the page never freezes. */

import { readData } from "../engine/data.ts";
import { TextChecker } from "../engine/document.ts";
import type { Answer, Request } from "./messages.ts";

let checker: TextChecker | null = null;

function answer(message: Answer): void {
  self.postMessage(message);
}

function handle(request: Request): void {
  if (request.type === "load") {
    checker = new TextChecker(
      readData((path) => {
        const content = request.files.get(path);
        if (content === undefined) throw new Error(`the page has no file ${path}`);
        return content;
      }),
    );
    answer({ type: "ready" });
    return;
  }
  if (checker === null) throw new Error("a text came before the rules");
  answer({ type: "report", id: request.id, report: checker.check(request.text, request) });
}

self.onmessage = ({ data }: MessageEvent<Request>): void => {
  try {
    handle(data);
  } catch (error) {
    // The page shows the message. Without this, it would wait forever.
    answer({ type: "failed", message: String(error) });
  }
};
