# Requirements

## 1. Goal

A local English grammar checker for one user on one Windows 11 computer. Paste a finished Markdown text, see the errors with reasons, click to fix them, and copy the text back.

## 2. Trust rules

These rules override every other requirement.

| ID | Requirement |
|---|---|
| T1 | No LLM, neural network or trained model of any kind, either in the tool or in its dependencies. |
| T2 | Allowed: written rules, word lists, and plain frequency counts stored in readable tables. |
| T3 | No network access while running. The page is only reachable from this computer and loads nothing from the internet. |
| T4 | Rules and explanations come from human-written sources. The only exception is extra rules for mistakes that LanguageTool misses but appears in the developer of NAB's sample text: AI may assist drafting some, but each finalized rule is ensured to have human review and approval. The source or label is recorded and shown with the error. |
| T5 | Reused rules and data are pinned to an exact version with their licence recorded. Sources published before ChatGPT (30 November 2022) are preferred. |
| T6 | A rule without a recorded source, or without test examples, cannot be enabled. |
| T7 | Text is never saved to disk or written to logs. |

Notes:

- The program code, design and requirement documents, and the extra rules are written with AI help as prototype drafts. The imported rules and explanations are human-written. No AI runs in the finished tool.
- An early publication date is strong evidence that a source was written by people, but it is not absolute proof.
- Published grammar books and dictionaries are usually under copyright. We can link to them, but not copy their explanations.

## 3. Decisions so far

| Topic | Decision |
|---|---|
| "No AI" line | Rules plus readable frequency counts |
| Reuse | Dictionaries and human-readable rules from open-source projects |
| Interface | Local page in the browser |
| Corrections | Click to apply, then copy the text back |
| English variant | American or British, as long as each text is consistent |
| Uncertain errors | Shown separately as "possible issue", and can be hidden |
| Writing types | Fiction, blog, technical, academic, email |
| Typical length | 1,000 to 5,000 words |
| Saved to disk | Settings, personal dictionary and ignored rules only |

## 4. What it checks

Priority: **M** = must be included, **S** = should be, if it works reliably.
Confidence: **Error** = almost certainly wrong, **Possible** = needs human judgement.

| ID | Category | Error Example | Priority | Confidence |
|---|---|---|---|---|
| C1 | Typos | recieve | M | Error |
| C2 | a / an | a hour, an university | M | Error |
| C3 | Missing or extra article | I bought car | M | Possible |
| C4 | Number agreement in a noun phrase | those misfortune, this bullshits | M | Error |
| C5 | Uncountable nouns | informations, an advice | M | Error |
| C6 | Subject-verb agreement | he go, Are their plan | M | Error if the subject is close, otherwise Possible |
| C7 | Verb form after a helper verb | can goes, didn't went, have went | M | Error |
| C8 | Tense that conflicts with a time word | Yesterday I go | M | Possible |
| C9 | Prepositions and collocations | discuss about, depend of, with confident | M | Error for fixed patterns, otherwise Possible |
| C10 | Punctuation and spacing | double spaces, space before a comma, unclosed quotes or brackets, "red, green and blue" without the Oxford comma | M | Error. Oxford comma: Possible |
| C11 | Full-width and curly punctuation | ，。“ ” ‘ ’ … used in English text. Correct: , . " ' ... | M | Error for full-width marks, possible for curly ones and the dots |
| C12 | Capital letters | i think, on monday | M | Error |
| C13 | Repeated words | the the | M | Error, except "had had" and "that that" |
| C14 | Commonly confused words | its/it's, then/than, could of | M | Depends on the pattern |
| C15 | Consistency within one text | colour and color | M | Possible |
| C16 | Question word order | what else they might use? | S | Possible, follows "Informal words" in section 7 |
| C17 | Double connectors | Although..., but... | S | Possible |
| C18 | Comma splices | It was late, I went home. | S | Possible |
| C19 | Missing subject or verb | Is very difficult. | S | Possible |
| C20 | Ordinal numbers | my 2th try | S | Error |

**C15, spelling variant:** the tool detects whether the text is mostly American or British, shows the result, and flags the minority spellings. The user can change the detected variant. If there is no clear majority, it only reports the mix.

### Chinese-speaker priorities

Articles, tense, prepositions, singular/plural and punctuation get the most rules and the most testing. C5, C11, C17 and C19 are included mainly for this reason.

## 5. Text handling

| ID | Requirement |
|---|---|
| X1 | Paste a complete Markdown text. Opening a `.md` file is a "should". |
| X2 | Do not check code blocks, inline code, URLs, link targets, HTML tags or front matter. |
| X3 | Check normal text inside headings, lists, tables, quotes, bold, italics and link labels. |
| X4 | Highlights appear in exactly the right place in the original Markdown. |
| X5 | Copied text is identical to the pasted text, apart from the fixes the user applied. |
| X6 | Abbreviations, decimals, ellipses and dialogue do not break sentence detection (Dr., e.g., 3.5). |

## 6. Interface

| ID | Requirement |
|---|---|
| U1 | Errors are highlighted in the text, in red for "error" and blue for "possible issue". The list also names the kind. |
| U2 | Each error shows the problem, the reason, suggestions, the category and the source. |
| U3 | Click a suggestion to apply it. Undo is available. |
| U4 | The text is rechecked after each fix, because one fix can cause or reveal another error. |
| U5 | If there is no reliable suggestion, the tool says so. |
| U6 | Options for each error: ignore once, turn off this rule, or add to the personal dictionary (typos only). |
| U7 | "Possible issues" are hidden by default and can be shown, and errors can be filtered by category. |
| U8 | Overlapping problems are combined, so one mistake gives one warning. |
| U9 | One button copies the corrected Markdown. |
| U10 | The page warns before closing if there is uncopied work, because text is not saved. |
| U11 | Markdown is shown rendered by default, and a button switches to the raw text. Copying always gives the raw Markdown. |

## 7. Writing types

The user picks one for each check. The same rules are used, with different settings:

| Check | Fiction | Blog | Technical | Academic | Email |
|---|---|---|---|---|---|
| Sentence fragments | Off | Possible | Possible | Possible | Possible |
| Grammar inside quoted dialogue | Possible | Normal | Normal | Normal | Normal |
| Informal words (gonna, ain't) | Off | Off | Possible | Possible | Possible |
| Contractions (don't) | Off | Off | Off | Possible | Off |
| Tense conflicts | Possible | Possible | Possible | Possible | Possible |
| Old-fashioned English (goeth, moisty) | Everywhere | Off | Off | Off | Off |

"Normal" means the rule keeps its own confidence level. These are starting values and can be changed.

## 8. Quality

| ID | Requirement |
|---|---|
| Q1 | Every rule has at least one incorrect example it must flag and one correct example it must not flag. |
| Q2 | False flags matter more than missed errors. A rule that often misfires is downgraded to "possible" or turned off. |
| Q3 | "Error" rules are tested on correct, human-written texts. Target: no more than 1 false flag per 1,000 words. |
| Q4 | A 5,000-word text is checked in under 3 seconds, and a recheck after a fix takes under 1 second. |
| Q5 | Texts of up to 20,000 words still work, but may be slower. |

Q3 was measured in milestone 4: 0.65 false flags per 1,000 words of unseen text. Details are in the design plan. For Q5, a first check of 20,000 words takes about 6 s, and a recheck 0.3 s.

## 9. First acceptance test

Sample passage from README.md before beta correction. The tool must give these results:

| Original | Expected fix | Required result |
|---|---|---|
| this whole AI bullshits start | bullshit starts | Error |
| Are their free plan | Is their free plan | Error |
| all those misfortune | misfortunes | Error |
| know with confident that | confidence | Error |
| like locust passing | locusts | Possible |
| they don't have LLM | an LLM | Possible, once "LLM" is known as a countable noun |
| webpage ads lines | ad lines | Possible |
| free plan is correctly | correct | Possible |
| what else they might use AI for? | might they | Possible (C16, should), off in Fiction and Blog |

## 10. Not in the current tool

### Possible future TODOs

- Checking while typing
- *a* or *the* when it depends on the wider context
- Tense consistency across paragraphs
- Other languages, other operating systems, or more than one user

### Will never be included

- Style advice such as passive voice, wordiness and long sentences
- Rephrasing or rewriting
- Meaning, facts or logic checking

## 11. Possible sources to check during design

| Source | Use | To check |
|---|---|---|
| LanguageTool 5.9 (2022-09-28), LGPL 2.1 | Rules with explanations and examples | Which rules work without its trained OpenNLP models |
| ESDB / SCOWL | Spelling, US/UK variants, basic inflections | Licence and a suitable version |
| CMU Pronouncing Dictionary | a / an | Licence and version |
| Wiktionary | Countable and uncountable nouns | Share-alike licence, and a snapshot from before December 2022 |
| Webster's Unabridged Dictionary 1913 | Old words and their meanings, for stories in an old style | Public-domain dictionary ([source](https://raw.githubusercontent.com/pgaskin/dictserver/master/data/dictionary.txt)) |
| Public-domain grammar books | Explanations | Whether the advice is out of date |

This repository uses the MIT licence. Reused material keeps its own licence, so it must be stored separately with its notices.

## 12. Miscellaneous

1. **Frequency counts:** many published tables were made by running a trained tagger over a large text collection. The finished table is readable, but a model helped to produce it -> only accept counts that were checked or labeled by people. Exception, approved by the developer: LanguageTool's word frequencies, which only rank spelling suggestions.
2. **Missing rules:** if LanguageTool misses one of the common mistakes that the developer of NAB Grammar Checker would commonly make, AI drafts the rule based on the sample text and explanation, labelled as AI-drafted initially. The developer approves, changes or rejects each one (T4).
3. **Swear words:** accept them as normal words and never flag them.
