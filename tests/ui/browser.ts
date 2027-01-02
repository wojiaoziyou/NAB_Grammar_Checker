/** A small remote control for Edge, for the tests of the page. */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const MAX_WAIT = 30_000;

export const hasBrowser = existsSync(EDGE);

interface Reply {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}

async function waitFor<T>(what: string, find: () => Promise<T | null> | T | null): Promise<T> {
  const end = Date.now() + MAX_WAIT;
  while (Date.now() < end) {
    const found = await find();
    if (found !== null) return found;
    await wait(50);
  }
  throw new Error(`waited too long for ${what}`);
}

export class Browser {
  /** Everything the browser reported, such as errors and network requests. */
  readonly events: Reply[] = [];
  readonly #socket: WebSocket;
  readonly #stop: () => Promise<void>;
  readonly #waiting = new Map<number, (reply: Reply) => void>();
  #lastId = 0;

  private constructor(socket: WebSocket, stop: () => Promise<void>) {
    this.#socket = socket;
    this.#stop = stop;
    socket.addEventListener("message", ({ data }) => {
      const reply = JSON.parse(String(data)) as Reply;
      if (reply.id !== undefined) {
        this.#waiting.get(reply.id)?.(reply);
        return;
      }
      this.events.push(reply);
      // Accept the question whether to leave the page with uncopied work.
      if (reply.method === "Page.javascriptDialogOpening") {
        void this.send("Page.handleJavaScriptDialog", { accept: true });
      }
    });
  }

  /** Start an invisible Edge with an empty profile of its own. */
  static async start(): Promise<Browser> {
    const profile = mkdtempSync(join(tmpdir(), "nab-test-"));
    const edge = spawn(EDGE, [
      "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
      "--no-first-run", "--disable-extensions", "--window-size=1280,800", "about:blank",
    ]);
    const ended = new Promise<void>((resolve) => edge.once("exit", () => resolve()));
    const portFile = join(profile, "DevToolsActivePort");
    const port = await waitFor("Edge", () => {
      const lines = existsSync(portFile) ? readFileSync(portFile, "utf8").split("\n") : [];
      return lines.length > 1 ? lines[0]! : null;
    });
    const url = await waitFor("the page", async () => {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = (await response.json()) as { type: string; webSocketDebuggerUrl: string }[];
      return targets.find(({ type }) => type === "page")?.webSocketDebuggerUrl ?? null;
    });
    const socket = new WebSocket(url);
    await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
    const browser = new Browser(socket, async () => {
      await browser.send("Browser.close");
      await ended;
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    });
    for (const domain of ["Page", "Runtime", "Network", "Log"]) {
      await browser.send(`${domain}.enable`);
    }
    return browser;
  }

  async send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    const id = ++this.#lastId;
    const reply = await new Promise<Reply>((resolve) => {
      this.#waiting.set(id, resolve);
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
    this.#waiting.delete(id);
    if (reply.error !== undefined) throw new Error(`${method}: ${reply.error.message}`);
    return reply.result ?? {};
  }

  /** Run program code in the page and return its result. */
  async run<T>(expression: string): Promise<T> {
    const { result, exceptionDetails } = (await this.send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (exceptionDetails !== undefined) {
      throw new Error(exceptionDetails.exception?.description ?? "error in the page");
    }
    return result.value;
  }

  /** Wait until the expression is true in the page. */
  async until(expression: string): Promise<void> {
    await waitFor(expression, async () => ((await this.run<boolean>(expression)) ? true : null));
  }

  async close(): Promise<void> {
    await this.#stop();
  }
}
