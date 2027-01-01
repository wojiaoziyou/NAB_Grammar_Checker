/**
 * Build the finished tool: one HTML file with the program code and the data.
 *
 * Usage: npm.cmd run build
 *
 * The code is only joined and its types are removed. It stays readable, and no
 * other program or library becomes part of the page (T1, T3).
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { readData } from "../src/engine/data.ts";
import { PROJECT_DIR, readProjectFile } from "./load-data.ts";

const OUTPUT = join(PROJECT_DIR, "dist", "nab-grammar-checker.html");
const UI = join(PROJECT_DIR, "src", "ui");
const ICON = join(UI, "icon.png");

const IMPORT = /^import\s+\{([^}]*)\}\s+from\s+"([^"]+)";?/gm;
const EXPORT = /^export (?=(?:async )?(?:function\*?|class|const|let) (\w+))/gm;

/** Join a module and everything it imports into one script. */
export function joinModules(entry: string): string {
  const joined = new Map<string, string>();
  const names = new Map<string, string>();
  const addModule = (path: string, importers: readonly string[]): void => {
    if (joined.has(path)) return;
    if (importers.includes(path)) throw new Error(`${path} imports itself in a circle`);
    const exported: string[] = [];
    const code = stripTypeScriptTypes(readFileSync(path, "utf8").replaceAll("\r\n", "\n"))
      .replace(IMPORT, (_, list: string, target: string) => {
        if (!target.startsWith(".")) throw new Error(`${path} imports ${target}`);
        const imported = resolve(dirname(path), target);
        addModule(imported, [...importers, path]);
        const parts = list.split(",").map((part) => part.trim()).filter((part) => part !== "");
        const fields = parts.map((part) => part.replace(/\s+as\s+/, ": "));
        return `const { ${fields.join(", ")} } = ${names.get(imported)};`;
      })
      .replace(EXPORT, (_, name: string) => {
        exported.push(name);
        return "";
      });
    if (/^(import|export)\b/m.test(code)) throw new Error(`cannot join ${path}`);
    names.set(path, `module${names.size + 1}`);
    joined.set(
      path,
      `// ${relative(PROJECT_DIR, path).replaceAll("\\", "/")}\n` +
        `const ${names.get(path)} = (() => {\n${code}\nreturn { ${exported.join(", ")} };\n})();\n`,
    );
  };
  addModule(entry, []);
  // The space that the types leave behind is of no use.
  const code = [...joined.values()].join("\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  return `"use strict";\n${code}`;
}

/** Leave out the examples of rules, which only the tests need. */
function withoutExamples(rules: string): string {
  const lines = rules.split("\n").filter((line) => line !== "");
  return lines
    .map((line) => {
      const { examples: _examples, ...rule } = JSON.parse(line) as Record<string, unknown>;
      return `${JSON.stringify(rule)}\n`;
    })
    .join("");
}

/** Return the data files that the engine reads, as parts of the page. */
function embedData(): string {
  const files = new Map<string, string>();
  readData((path) => {
    const content = readProjectFile(path);
    files.set(path, content);
    return content;
  });
  return [...files]
    .map(([path, content]) => {
      const isJson = /\.jsonl?$/.test(path);
      const used = path.endsWith(".jsonl") ? withoutExamples(content) : content;
      const safe = isJson ? used.replaceAll("<", "\\u003c") : used;
      return `<script type="text/plain" data-file="${path}">${checkScript(path, safe)}</script>`;
    })
    .join("\n");
}

/** Make sure that the browser reads the text to its end and does not change it. */
function checkScript(name: string, text: string): string {
  if (/<\/?script|\r|\0/i.test(text)) throw new Error(`${name} cannot be part of an HTML page`);
  return text;
}

const hashOf = (text: string): string =>
  `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

export function buildPage(): string {
  const readUi = (name: string): string =>
    readFileSync(join(UI, name), "utf8").replaceAll("\r\n", "\n");
  const style = readUi("page.css");
  // Both scripts of the page use the same names, so this one gets its own scope.
  const start = checkScript("start.ts", `(() => {\n${joinModules(join(UI, "start.ts"))}})();\n`);
  const page = checkScript("page.ts", joinModules(join(UI, "page.ts")));
  // Block everything except the parts of this file (T3).
  const policy = [
    "default-src 'none'",
    `script-src ${hashOf(start)} ${hashOf(page)}`,
    `style-src ${hashOf(style)}`,
    "worker-src blob:",
    // Only images inside this file, for the icon.
    "img-src data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  const parts: Record<string, string> = {
    policy,
    icon: `data:image/png;base64,${readFileSync(ICON).toString("base64")}`,
    start,
    style,
    page,
    data: embedData(),
    engine: checkScript("worker.ts", joinModules(join(UI, "worker.ts"))),
  };
  return readUi("page.html").replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const part = parts[name];
    if (part === undefined) throw new Error(`page.html has an unknown part ${name}`);
    return part;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const html = buildPage();
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, html);
  console.log(`${OUTPUT}: ${(Buffer.byteLength(html) / 1e6).toFixed(1)} MB`);
}
