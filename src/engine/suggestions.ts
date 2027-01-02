/** Fill in the messages and suggestions of a rule for the words it matched. */

import { type Lexicon, type Reading, startsWithCapital } from "./lexicon.ts";
import type { PatternMatch } from "./patterns.ts";
import { toJavaScript, wholeWord } from "./regex.ts";
import type { Textunit } from "./textunits.ts";
import type { GrammarRuleSpec, MatchSpec, TextPart } from "./types.ts";

/** Tags that ask for an article instead of another form of the word. */
const ANY_ARTICLE = "+DT";
const INDEFINITE_ARTICLE = "+INDT";

const patterns = new Map<string, RegExp>();

function cached(key: string, create: () => RegExp): RegExp {
  let pattern = patterns.get(key);
  if (pattern === undefined) patterns.set(key, (pattern = create()));
  return pattern;
}

function tagPattern(tag: string): RegExp {
  return cached(`tag ${tag}`, () => wholeWord(tag, true));
}

function lowerFirst(word: string): string {
  return /^\p{Lu}[^\p{Lu}]*$/u.test(word)
    ? word.charAt(0).toLowerCase() + word.slice(1)
    : word;
}

function upperFirst(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function convertCase(word: string, conversion: string | undefined, original: string): string {
  switch (conversion) {
    case "alllower":
      return word.toLowerCase();
    case "allupper":
      return word.toUpperCase();
    case "startupper":
      return upperFirst(word);
    case "startlower":
      return word.charAt(0).toLowerCase() + word.slice(1);
    case "preserve":
      if (original.length > 1 && original === original.toUpperCase()) {
        return word.toUpperCase();
      }
      return startsWithCapital(original) ? upperFirst(word) : word;
    default:
      return word;
  }
}

function withArticle(word: string, lexicon: Lexicon): string {
  const article = lexicon.articleFor(word);
  return article === null ? word : `${article === "both" ? "a" : article} ${word}`;
}

/** Return the tag to look for, based on the tags the word has now. */
function targetTag(spec: MatchSpec, readings: readonly Reading[]): string {
  const wanted = spec.postag!;
  const pattern = tagPattern(wanted);
  const current = readings
    .map((reading) => reading.tag)
    .filter((tag): tag is string => tag !== null && pattern.test(tag));
  if (spec.postag_replace === undefined) return current.at(-1) ?? wanted;
  const replace = spec.postag_replace;
  const sources = current.length > 0 ? current : [wanted];
  const replaced = sources.map((tag) => tag.replace(pattern, replace));
  return [...new Set(replaced)].join("|");
}

/** Return the forms of the word that `spec` asks for, such as its plural. */
function inflect(spec: MatchSpec, textunit: Textunit, lexicon: Lexicon): string[] {
  const wanted = spec.postag!;
  if (wanted === INDEFINITE_ARTICLE) return [withArticle(lowerFirst(textunit.text), lexicon)];
  if (wanted === ANY_ARTICLE) {
    const word = lowerFirst(textunit.text);
    return [withArticle(word, lexicon), `the ${word}`];
  }
  const useArticle = wanted.endsWith("\\+INDT");
  const formSpec = useArticle ? { ...spec, postag: wanted.slice(0, -6) } : spec;
  // With another base form, the new word takes over the current form:
  // "had a shower" becomes "took a shower".
  const isPattern =
    spec.postag_regexp === "yes" ||
    spec.postag_replace !== undefined ||
    spec.lemma !== undefined;
  const tag = isPattern ? targetTag(formSpec, textunit.readings) : wanted;
  // Not every tag is marked as a pattern, although some contain "VB.*". A noun
  // can have extra information, such as "NN:UN".
  const pattern = tagPattern(/^NNS?$/.test(tag) ? `${tag}(:.+)?` : tag);
  const lemmas =
    spec.lemma !== undefined
      ? [spec.lemma]
      : [...new Set(textunit.readings.map((reading) => reading.lemma))];
  const forms = new Set<string>();
  for (const lemma of lemmas) {
    if (lemma === null) continue;
    for (const form of lexicon.formsOf(lemma, (candidate) => pattern.test(candidate))) {
      forms.add(useArticle ? withArticle(form, lexicon) : form);
    }
  }
  return [...forms];
}

/** Change the letters and the case of `word` as `spec` asks. */
export function changeText(spec: MatchSpec, word: string): string {
  let changed = word;
  if (spec.regexp_match !== undefined && spec.regexp_replace !== undefined) {
    const source = spec.regexp_match;
    const pattern = cached(
      `replace ${source}`,
      () => new RegExp(toJavaScript(source), "gu"),
    );
    // Java writes a literal character as "\x" in a replacement.
    const replacement = spec.regexp_replace.replace(/\\(.)/g, "$1");
    changed = word.replace(pattern, replacement);
  }
  return convertCase(changed, spec.case_conversion, word);
}

/** Return the word, or the forms of it, that `spec` copies from `textunit`. */
export function copiedForms(spec: MatchSpec, textunit: Textunit, lexicon: Lexicon): string[] {
  if (spec.postag === undefined) return [changeText(spec, spec.lemma ?? textunit.text)];
  return inflect(spec, textunit, lexicon).map((form) =>
    convertCase(form, spec.case_conversion, textunit.text),
  );
}

/** Gives access to the words a message refers to with `\1`, `\2` and so on. */
export interface WordSource {
  plain(number: number): string;
  forms(spec: MatchSpec): string[];
}

/** Read the words from the text units a pattern matched. */
export function matchedWords(
  match: PatternMatch,
  textunits: readonly Textunit[],
  text: string,
  lexicon: Lexicon,
): WordSource {
  const spanAt = (number: number): readonly [number, number] | null =>
    // Some rules count one word too many and mean the last one.
    match.spans[Math.min(number, match.spans.length) - 1] ?? null;
  const textunitAt = (number: number): Textunit | null => {
    const span = spanAt(number);
    return span === null ? null : textunits[span[1]]!;
  };
  return {
    plain: (number) => {
      const span = spanAt(number);
      if (span === null) return "";
      const [first, last] = span;
      return first === last
        ? textunits[first]!.text
        : text.slice(textunits[first]!.start, textunits[last]!.end);
    },
    forms: (spec) => {
      const textunit = textunitAt(spec.textunit);
      if (textunit === null) return [""];
      const forms = copiedForms(spec, textunit, lexicon);
      if (spec.include_skipped === undefined) return forms;
      const following = match.spans.slice(spec.textunit).find((span) => span !== null);
      const until = following === undefined ? textunit.end : textunits[following![0]]!.start;
      const skipped = text.slice(textunit.end, until).trimEnd();
      return spec.include_skipped === "following"
        ? [skipped.trimStart()]
        : forms.map((form) => form + skipped);
    },
  };
}

/** Return every version of `parts`, because one word can have several forms. */
export function expand(parts: readonly TextPart[], words: WordSource): string[] {
  let versions = [""];
  for (const part of parts) {
    let pieces: string[];
    if (typeof part === "string") {
      pieces = [part.replace(/\\(\d+)/g, (_, digits) => words.plain(Number(digits)))];
    } else if ("match" in part) {
      pieces = words.forms(part.match);
    } else {
      pieces = expand(part.suggestion, words);
    }
    versions = versions.flatMap((start) => pieces.map((end) => start + end));
  }
  return versions;
}

export interface FilledTexts {
  message: string;
  suggestions: string[];
}

/** Return whether the rule itself decides the case of the first letter. */
function setsFirstCase(parts: readonly TextPart[]): boolean {
  const first = parts.find((part) => part !== "");
  return (
    typeof first === "object" &&
    "match" in first &&
    first.match.case_conversion !== undefined
  );
}

/** Build the message and suggestions of `rule`. */
export function fillTexts(
  rule: GrammarRuleSpec,
  words: WordSource,
  capitalise: boolean,
): FilledTexts {
  const suggestions: string[] = [];
  const add = (parts: readonly TextPart[]): string[] => {
    const keepCase = !capitalise || setsFirstCase(parts);
    const versions = expand(parts, words)
      .map((version) => version.replace(/ {2,}/g, " "))
      .map((version) => (keepCase ? version : upperFirst(version)));
    suggestions.push(...versions);
    return versions;
  };
  let message = "";
  for (const part of rule.message) {
    message +=
      typeof part === "object" && "suggestion" in part
        ? add(part.suggestion)
            .map((version) => version.trim())
            .join(", ")
        : (expand([part], words)[0] ?? "");
  }
  for (const parts of rule.suggestions ?? []) add(parts);
  return {
    message: message.replace(/\s+/g, " ").trim(),
    suggestions: [...new Set(suggestions)],
  };
}
