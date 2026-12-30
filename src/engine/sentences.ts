/** Step 2: split text into sentences. */

import { toJavaScript } from "./regex.ts";
import type { SentenceRuleSpec } from "./types.ts";

export interface TextRange {
  start: number;
  end: number;
}

interface CompiledRule {
  break: boolean;
  pattern: RegExp;
}

export class SentenceSplitter {
  readonly #rules: CompiledRule[];

  /** The first rule that fits a position decides, so the order matters. */
  constructor(specs: SentenceRuleSpec[]) {
    this.#rules = specs.map((spec) => ({
      break: spec.break,
      pattern: new RegExp(
        `(?<=${toJavaScript(spec.before)})(?=${toJavaScript(spec.after)})`,
        spec.break ? "gu" : "uy",
      ),
    }));
  }

  /** Return the sentences of `text`, without the spaces around them. */
  split(text: string): TextRange[] {
    const sentences: TextRange[] = [];
    let start = 0;
    for (const end of [...this.#breaks(text), text.length]) {
      const piece = text.slice(start, end);
      const trimmed = piece.trim();
      if (trimmed !== "") {
        const first = start + piece.indexOf(trimmed);
        sentences.push({ start: first, end: first + trimmed.length });
      }
      start = end;
    }
    return sentences;
  }

  #breaks(text: string): number[] {
    const positions = new Set<number>();
    this.#rules.forEach((rule, index) => {
      if (!rule.break) return;
      for (const match of text.matchAll(rule.pattern)) {
        if (!this.#isException(text, match.index, index)) positions.add(match.index);
      }
    });
    return [...positions].sort((a, b) => a - b);
  }

  #isException(text: string, position: number, ruleIndex: number): boolean {
    for (let i = 0; i < ruleIndex; i++) {
      const rule = this.#rules[i]!;
      if (rule.break) continue;
      rule.pattern.lastIndex = position;
      if (rule.pattern.test(text)) return true;
    }
    return false;
  }
}
