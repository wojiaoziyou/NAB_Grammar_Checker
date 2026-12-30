/** Regular expressions: from the Java syntax of the rules to JavaScript. */

/** Java names that JavaScript does not know, as the content of a character class. */
const JAVA_CLASSES: Record<string, string> = {
  Punct: "!-\\/:-@\\[-`\\{-~",
  Lower: "a-z",
  Upper: "A-Z",
  Alpha: "a-zA-Z",
  IsAlphabetic: "\\p{Alphabetic}",
};

/** These keep their meaning when Java ignores case, but not in JavaScript. */
const CASE_CLASSES = new Set(["Lu", "Ll", "Upper", "Lower"]);

const SYNTAX_CHARACTERS = "^$\\.*+?()[]{}|/";
const MAX_WORDS = 400;

/**
 * Rewrite a Java regular expression for JavaScript's Unicode mode.
 *
 * Unicode mode rejects unnecessary escapes such as `\'` and unknown classes,
 * and inline flags such as `(?i)` need a group of their own.
 */
export function toJavaScript(javaPattern: string): string {
  // [a-z&&[^aeiou]] means: a letter, but not a vowel.
  const pattern = javaPattern.replace(
    /\[([^[\]]*)&&\[\^([^[\]]*)\]\]/g,
    "(?:(?![$2])[$1])",
  );
  let output = "";
  let classDepth = 0;
  let classStart = 0;
  let hasCaseClass = false;
  // For each open group: how many extra groups inline flags have opened in it.
  const extraGroups = [0];
  let i = 0;
  while (i < pattern.length) {
    const char = pattern[i]!;
    if (char === "\\") {
      const property = /^\\p\{(\w+)\}/.exec(pattern.slice(i));
      if (property !== null) {
        const name = property[1]!;
        const known = JAVA_CLASSES[name];
        const isCaseClass = CASE_CLASSES.has(name);
        if (classDepth > 0) {
          output += known ?? property[0];
          hasCaseClass ||= isCaseClass;
        } else {
          const single = known === undefined ? property[0] : `[${known}]`;
          output += isCaseClass ? `(?-i:${single})` : single;
        }
        i += property[0].length;
        continue;
      }
      const next = pattern[i + 1] ?? "\\";
      const needed =
        /[\w]/.test(next) ||
        SYNTAX_CHARACTERS.includes(next) ||
        (next === "-" && classDepth > 0);
      output += needed ? `\\${next}` : next;
      i += 2;
      continue;
    }
    if (classDepth > 0) {
      // Java allows a class inside a class, which simply adds its characters.
      if (char === "[") {
        classDepth++;
      } else if (char === "]") {
        classDepth--;
        if (classDepth === 0) {
          output += "]";
          if (hasCaseClass) {
            output = `${output.slice(0, classStart)}(?-i:${output.slice(classStart)})`;
          }
        }
      } else {
        output += char;
      }
      i++;
      continue;
    }
    if (char === "[") {
      classDepth = 1;
      classStart = output.length;
      hasCaseClass = false;
      output += "[";
      i++;
      if (pattern[i] === "^") {
        output += "^";
        i++;
      }
      continue;
    }
    if (char === "(") {
      const flags = /^\(\?([a-z]*)(?:-([a-z]+))?\)/.exec(pattern.slice(i));
      if (flags !== null) {
        const on = flags[1]!.replace(/[^ims]/g, "");
        const off = (flags[2] ?? "").replace(/[^ims]/g, "");
        if (on !== "" || off !== "") {
          output += `(?${on}${off === "" ? "" : `-${off}`}:`;
          extraGroups[extraGroups.length - 1]!++;
        }
        i += flags[0].length;
        continue;
      }
      extraGroups.push(0);
    } else if (char === ")") {
      output += ")".repeat(extraGroups.pop() ?? 0);
    } else if (char === "]") {
      output += "\\";
    } else if (char === "$" && pattern[i + 1] === "?") {
      // An optional end of the text has no effect. Java allows it.
      i += 2;
      continue;
    } else if (char === "{" && /[*+?]$/.test(output) && !/\\.$/.test(output)) {
      // Java allows repeating a repetition, which has no effect either.
      i = pattern.indexOf("}", i) + 1;
      continue;
    }
    output += char;
    i++;
  }
  return output + ")".repeat(extraGroups[0] ?? 0);
}

/** Compile a Java pattern that must match a whole word. */
export function wholeWord(pattern: string, caseSensitive: boolean): RegExp {
  return new RegExp(`^(?:${toJavaScript(pattern)})$`, caseSensitive ? "u" : "iu");
}

/**
 * Return every word a simple pattern can match, or null if there are too many.
 *
 * `(dis)?advantages?` gives four words. Knowing the words lets the engine skip
 * rules whose words are not in the sentence.
 */
export function possibleWords(pattern: string): string[] | null {
  let position = 0;

  function combine(left: string[], right: string[]): string[] | null {
    if (left.length * right.length > MAX_WORDS) return null;
    return left.flatMap((start) => right.map((end) => start + end));
  }

  function alternatives(): string[] | null {
    const all: string[] = [];
    for (;;) {
      const branch = sequence();
      if (branch === null) return null;
      all.push(...branch);
      if (all.length > MAX_WORDS) return null;
      if (pattern[position] !== "|") return all;
      position++;
    }
  }

  function sequence(): string[] | null {
    let words = [""];
    while (position < pattern.length && !"|)".includes(pattern[position]!)) {
      let piece = atom();
      if (piece === null) return null;
      if (pattern[position] === "?") {
        piece = [...piece, ""];
        position++;
      }
      if ("*+?{".includes(pattern[position] ?? " ")) return null;
      const combined = combine(words, piece);
      if (combined === null) return null;
      words = combined;
    }
    return words;
  }

  function atom(): string[] | null {
    const char = pattern[position++]!;
    if (char === "(") {
      if (pattern[position] === "?") {
        if (pattern[position + 1] !== ":") return null;
        position += 2;
      }
      const inner = alternatives();
      if (inner === null || pattern[position] !== ")") return null;
      position++;
      return inner;
    }
    if (char === "[") {
      const end = pattern.indexOf("]", position);
      const content = pattern.slice(position, end);
      if (end < 0 || !/^[\p{L}\p{N}'’`´‘ʻ"“”.,;:!?]+$/u.test(content)) return null;
      position = end + 1;
      return [...content];
    }
    if (char === "\\") {
      const next = pattern[position++];
      return next === undefined || /\w/.test(next) ? null : [next];
    }
    return ".^$*+?{".includes(char) ? null : [char];
  }

  const words = alternatives();
  return words === null || position < pattern.length ? null : [...new Set(words)];
}
