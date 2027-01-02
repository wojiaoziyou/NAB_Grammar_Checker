/** The messages of checks that are program code, from `rules/built-in.json`. */

import type { BuiltInCheckSpec, Confidence, Issue } from "./types.ts";

interface Options {
  confidence?: Confidence;
  /** Values for the {names} in the message. */
  values?: Record<string, string>;
}

export class BuiltInTexts {
  readonly #specs: ReadonlyMap<string, BuiltInCheckSpec>;

  constructor(specs: readonly BuiltInCheckSpec[]) {
    this.#specs = new Map(specs.map((spec) => [spec.id, spec]));
  }

  /** Return whether the check `id` is in use. */
  has(id: string): boolean {
    return this.#specs.has(id);
  }

  /** Create an issue with one of the messages of the check `id`. */
  issue(
    id: string,
    message: string,
    place: { start: number; end: number },
    suggestions: readonly string[],
    options: Options = {},
  ): Issue {
    const spec = this.#specs.get(id);
    const text = spec?.messages[message];
    if (spec === undefined || text === undefined) {
      throw new Error(`built-in.json has no message "${message}" for ${id}`);
    }
    const values: Record<string, string> = {
      suggestions: suggestions.join(", "),
      ...options.values,
    };
    const issue: Issue = {
      ruleId: id,
      ruleName: spec.name,
      category: spec.category,
      confidence: options.confidence ?? spec.confidence,
      start: place.start,
      end: place.end,
      message: text.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? ""),
      suggestions: [...suggestions],
      source: spec.source,
    };
    if (spec.url !== undefined) issue.url = spec.url;
    if (spec.group !== undefined) issue.group = spec.group;
    return issue;
  }
}
