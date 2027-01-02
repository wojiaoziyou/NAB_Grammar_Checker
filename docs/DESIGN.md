# System Design

Based on [REQUIREMENTS.md](REQUIREMENTS.md).

## 1. Summary

The tool is **one HTML file**. Double-click it, paste text, fix errors, copy the text back. All checking happens inside the page, so there is no server and no installation.

- **Checker and page:** TypeScript
- **Data preparation:** Python scripts, run once by the developer of NAB Grammar Checker, not needed to use the tool
- **Libraries inside the finished file:** none, so T1 is easy to verify

## 2. Why this design

These results come from a PoC experiment with LanguageTool (LT) 5.9.

| Finding | Effect on the design |
|---|---|
| The core rules ("he go", "didn't went", missing articles) depend on LT's phrase chunker | Write our own phrase grouper by hand |
| With a simple handwritten grouper, 4,710 rules ran and caught about 95% of their own error examples | Reusing LT rules is worthwhile |
| Rule matching for 10,000 words: Python 42 s, JavaScript 5 s, same results | Use TypeScript |
| Rechecking one sentence took under 0.4 s, even in Python | Recheck only the changed sentence |

Spelling, Markdown handling and the page were not tested.

## 3. How a check works

```text
Pasted Markdown
  1. Markdown reader     finds checkable text, remembers original positions
  2. Sentence splitter   handles Dr., e.g., 3.5, dialogue
  3. Word splitter       don't -> do + n't
  4. Word lookup         all possible roles and base forms of each word
  5. Role rules          "a check" -> noun, "I check" -> verb
  6. Phrase grouper      [their free plan] = singular noun phrase
  7. Checks              grammar rules, spelling, punctuation, consistency
  8. Merger              removes duplicates, applies the writing type
Highlighted text and error list
```

**1. Markdown reader.** Text is extracted with a map back to its original position (X4). Skipped inline code and URLs become a neutral placeholder word to avoid wrongly flagging as a missing word.

**4. Word lookup.** LT's dictionary, converted to plain text (about 386,000 rows of word form, base form and role). Unknown words get a likely role from their ending.

**5. Role rules.** LT's handwritten disambiguation rules remove the roles that do not fit the sentence. Like in LT, they run after the phrase grouper, because some of them look at phrases.

**6. Phrase grouper.** Handwritten program code that replaces the trained chunker. To find phrases, it guesses the most likely role of each word. It starts from the human-checked counts, and written rules then remove the roles that do not fit the words before and after. On unseen texts, 94% of the guesses match the human labels. If that guess is not clear, any error that depends on the word is shown as "possible". It never reports errors itself.

**7. Checks.** Five kinds:

| Kind | Covers |
|---|---|
| Imported LT rules | C2 to C10, C12, C14, C20, and a few spelling rules in C1 |
| Extra rules (created, reviewed and approved by the developer of NAB Grammar Checker) | Gaps found in testing, see section 6 |
| Spelling | C1. Suggestions are ranked by how similar they are and how common the word is |
| Word checks | C12 to C14: repeated words, capitals in names, confused words. LT's word lists with our own code |
| Whole-text checks | C10, C11, C15: spaces, brackets, quotes, full-width marks, US/UK spelling |

**When is an unknown word an error?** Only if it is probably a slip: a common word is one or two letters away. Names, foreign words and made-up words such as "starfighter" are shown as "possible", and only once per text with the number of times they appear.

**US or UK?** The tool counts the words that are clearly American or British. The majority decides, and the others are shown as "possible". If there is no majority, both are accepted.

**8. Merger.** When errors overlap, "error" wins over "possible", then the one with a suggestion wins, then the longer one. The others are hidden, not shown as separate warnings (U8).

**Quotation marks and dots.** In a sentence that is all English, `“ ”`, `‘ ’` and `…` are always possible issues, with `"`, `'` and `...` as the suggestion. This includes the apostrophe in "don’t". It does not matter how often the text uses them (developer of NAB Grammar Checker's rule). They stay in sentences with Chinese or Japanese. If another problem overlaps one of these marks, that problem is shown first. The false-flag test does not count them, because its texts use them on purpose.

**Hyphens and dashes.** One hyphen (`-`) joins words or is used as an en-dash for ranges ("well-known", "2020-2024", "pages 15-20"). Two hyphens (`--`) are an em-dash, with a space on both sides in the middle of a sentence, or no space if the usage is a word or sentence breaking off ("What the h--"). Anything else, such as a long dash character, `---` or a single hyphen with spaces, is a possible issue. In headings and lists, a single hyphen with spaces is accepted ("Chapter 1 - The start"). The tool never suggests a long dash character.

**Levels of quotation marks.** American English uses `"` outside and `'` for a quotation inside another one. Anything else is a possible issue, unless the text is British. Apostrophes such as "dogs'" and "'90s" are left alone.

**Oxford comma.** Always shown as "possible". LT's own rules only cover lists of single nouns, so our own code adds longer nouns, adjectives, adverbs and verbs. The parts of the list must be alike, because a comma does not always mean a list ("When it rains, cats and dogs hide").

**Writing types.** Each type decides how strict six kinds of checks are. The starting values are in section 7 of the requirements, and the user can change them for each type.

| Check | How it works |
|---|---|
| Incomplete sentences | LT's 8 `SENTENCE_FRAGMENT` rules, which LT itself ships switched off. Never in headings, lists or speech |
| Grammar in dialogue | Everything between quotation marks, also over several paragraphs. Only grammar and word choice are affected, so a typo stays an error. Speech in single quotation marks is not recognised, because they look like apostrophes |
| Informal words | LT's rules for words such as "gonna", our own code for "ain't", and the extra rule for question word order ("What you want?") |
| Contractions | LT only knows "wasn't" and "it's", so our own code covers the others. The message is adapted from LT |
| Old-fashioned English | Words from Webster's 1913, and old verb forms such as "knowest" and "goeth", which our own code recognises. They are accepted everywhere, only in dialogue, or nowhere. Where they are not accepted, they are possible issues with their meaning or modern form |
| Tense and time words | LT's `PERFECT_TENSE_SINCE`. `MISSING_PAST_TENSE` fails its own examples, so it is off. The extra rule `CUSTOM_PAST_TIME` covers words such as "yesterday" and "last week" |

**Old words must not hide typos.** Many old words look like typos: "wich" is also an old word for a village. So an old word that looks like a modern one is never accepted silently. It stays an error if the modern word is common, and is a possible issue otherwise. The dictionary's label and an added ending ("moisty") make an old word more likely. "Knowest" needs a "thou" in its sentence. A capital letter in the middle of a sentence means a name.

A fix only changes the letters that differ, so bold text and links stay as they are. If a fix would remove formatting or code, the suggestion is shown but must be made by hand.

Checking runs in a background worker so the page stays responsive. Results are kept per sentence. After a fix, only the changed sentence and the whole-text checks run again.

## 4. Data

| Data | Source | Licence | Human-made? |
|---|---|---|---|
| Grammar and role rules | LT 5.9 | LGPL 2.1 | Handwritten |
| Word roles and base forms | LT 5.9, built from AGID, Moby and WordNet | See their readme files | Compiled word lists |
| Countable and uncountable nouns, a/an exceptions, US/UK pairs | LT 5.9 text files | LGPL 2.1 | Word lists |
| Old words and their meanings | Webster's Unabridged Dictionary, 1913, Project Gutenberg edition | Public domain | Dictionary written by people |
| Spelling lists, US and UK | LT 5.9 | SCOWL terms (US), LGPL (UK) | Word lists |
| Word frequencies | LT 5.9, taken from Android's and Mozilla's keyboard word lists (2013) | Apache 2.0 | Plain numbers. How the words were counted is not documented |
| Word-role counts | UD English Web Treebank 2.11, main part, about 205,000 words. The development part is kept for testing | CC BY-SA 4.0 | Annotations corrected by hand |
| Correct texts for testing, not part of the tool | UD English GUM 2.11 and PUD 2.11 | CC BY-NC-SA 4.0 and CC BY-SA 3.0 | Written and labelled by people |

**Left out on purpose:**

- Anything trained or online: the OpenNLP models, `spelling_correction_model.bin`, n-gram data, and rules that call remote services.
- LT rules for things that will never be included (section 10 of the requirements): its style, redundancy, plain English, repetition, creative writing and academic tone categories, and 58 of its 71 "Semantics" rules. There are three exceptions: 42 rules for informal words such as "gonna", because the writing types need them (section 7 of the requirements), the 8 rules for a missing Oxford comma, which the developer of NAB Grammar Checker asked for, and 30 rules that LT files as style or redundancy but that check grammar or spelling. The developer of NAB Grammar Checker reviewed those 30 one by one manually.
- Rules that LT ships switched off, except the 8 for incomplete sentences, and 4 rules that have no example of correct text.
- Rules that LT only uses in its strict mode, such as curly quotes and long dashes. The exceptions are 8 rules for full-width commas, "either ... nor", "make it working" and missing nouns, and 3 that were already approved.

In total, **4,944 grammar rules are kept and 696 are dropped**. The decisions are in `rules/selection.json`, and every dropped rule is listed with its reason in `data/processed/dropped-rules.tsv`.

**LT's "Semantics" category**, reviewed rule by rule.

| Rules | LT rule ID | Decision |
|---|---|---|
| 5 | `ORDINAL_NUMBER_SUFFIX` (2th) | Keep |
| 3 | `PH_D` (PHD) | Keep |
| 1 | `APOSTROPHE_UPPERCASE_LETTER` (He'S) | Keep |
| 3 | `BACHELOR_ABBR`, rules 1, 2 and 4 (B. Sc., MSc., B.Sc) | Keep as spelling (C1) |
| 1 | `BOTH_ENUM` ("both" with three things) | Keep as "possible" |
| 20 | `TWELFTH_OF_NEVER`, `INVALID_DATE` (June 31st, January 10 - 1) | Leave out: calendar facts |
| 5 | `DATE_WEEKDAY` (weekday doesn't match a full date) | Leave out: calendar facts |
| 4 | `YEAR_20001`, `WINTER_DDDDD` (May 20014) | Leave out: the developer of NAB Grammar Checker's decision |
| 4 | `DATE_WEEKDAY_WITHOUT_YEAR` | Leave out: assumes the current year |
| 5 | `DATE_NEW_YEAR` | Leave out: old dates are often intended |
| 16 | `DATE_FUTURE_VERB_PAST` | Leave out: wrong for stories set in the future, and off by default in LT |
| 1 | `BACHELOR_ABBR`, rule 3 | Leave out: it flags "MSc", which is correct |
| 3 | `LIGHTYEAR`, `SQUARE_ROOT`, `TWICE_AS_COLD` | Leave out: facts |

The "MSc." rule must not flag "I have an MSc.", where the full stop only ends the sentence. It fails that test, so it is switched off.

**Rules that fail their own examples.** `npm.cmd run check-rules` tests every rule and writes the result to `data/processed/rule-status.tsv`:

| Result | What happens |
|---|---|
| Flags none of its correct examples | Used as it is |
| Flags up to 10% of its correct examples | Limited to "possible" (58 rules) |
| Flags more than 10%, or misses all of its wrong examples | Switched off (80 rules) |

In addition, `rules/selection.json` limits rules to "possible" if they give advice that many careful writers ignore, such as optional commas, or if they flagged correct text in the tuning texts.

**Webster's 1913:** its 53,000 words that modern lists do not have, with a label such as "obsolete" and a short meaning, are in `old-words.tsv`. They are only used for old-fashioned English (see section 3). The dictionary itself (28 MB) is not in Git; use `--fetch` to download it again.

Everything is stored as readable text. The version, download address, licence and checksum of each source are recorded in `data/sources/sources.json`.

## 5. Project layout

```text
data/sources/       downloaded originals, with licences and checksums
data/processed/     readable files made by the scripts
rules/selection.json  which LT rules are kept or dropped, and why
rules/custom/       extra rules, created, reviewed and approved by the developer of NAB Grammar Checker
rules/custom/rules.json  the extra rules, with their approval
rules/custom/vocabulary.json  the developer's own words and typos
rules/built-in.json   texts for checks that are program code, such as a/an
scripts/            Python: convert the dictionary, rules and counts
                    TypeScript: test the rules and measure the speed
src/engine/         TypeScript: steps 1 to 8, no page code
src/ui/             the page, and its icon made by the developer of NAB Grammar Checker
tests/              rule tests, sample texts, speed test
dist/               the finished HTML file, not in Git
.github/workflows/  builds and publishes the page when a version is tagged
```

## 6. Extra rules

These cover mistakes that LT misses. AI or the developer drafts the whole rule: pattern, explanation, suggestion and examples. The developer reviews, changes, approves the needed ones or deletes the unwanted ones.

The rules are in `rules/custom/rules.json`:

| Field | Meaning |
|---|---|
| `id`, `name` | Extra rules always start with `CUSTOM_` |
| `check` | The requirement it belongs to, such as C4 |
| `confidence` | `error` or `possible` |
| `group` | Only if the writing type changes it, such as `tense` |
| `variant` | Only if the rule is for American (`en-US`) or British English (`en-GB`). It is off if the variant of the text is unknown |
| `origin` | `ai-drafted`, or `developer` if the developer of NAB Grammar Checker writes or overwrites it, or `NAB custom addition` for a draft that the developer has reviewed and taken over |
| `explanation` | The reason shown on the page |
| `reference` | Link to a human-written grammar page, if there is one |
| `patterns` | What to find, with suggestions. Same format as LT's rules in `grammar-rules.jsonl`, plus `role`: the most likely role of a word |
| `rare_word` | For `CUSTOM_RARE_WORD` only (not using patterns): finds rare words that are one letter away from a very common one. It has the limits for both frequencies, the shortest length, and the words that are never flagged. Words in the vocabulary or the personal dictionary are never flagged either |
| `wrong` | Examples that must be flagged, with the marked place and the corrections |
| `right` | Examples that must not be flagged |
| `approved`, `checksum` | Set by the `approve` command below, only when the developer of NAB Grammar Checker decides so |

```powershell
npm.cmd run custom-rules                      # test all rules, publish the approved ones
npm.cmd run custom-rules -- evidence          # what each rule finds in correct texts
npm.cmd run custom-rules -- approve CUSTOM_X  # approve rules as they are now
npm.cmd run custom-rules -- reject CUSTOM_X   # turn rules off again
```

Only approved rules are written to `data/processed/custom-rules.jsonl`, which the checker reads. Drafts are never in the page.

- A rule **cannot be approved** without an origin, an explanation and both kinds of examples, or if one of its examples gives another result (T4, T6).
- The checksum covers the whole rule. If an approved rule is changed later, its approval is reset to `false`.
- The page labels these rules, for example "Source: the developer of NAB Grammar Checker" (for the rules that are created, reviewed, and approved by the developer manually, with or without AI drafting). They are never mixed in with LT rules.
- Drafts come in small batches. Each one shows the rule, its examples and any false flags it caused in the test texts, so there is evidence to judge it by.

LT rules already have explanations and wrong examples. More than half have no example of correct text, so each corrected example becomes the "right" case. If a rule has neither, it stays off.

### Custom vocabulary

`rules/custom/vocabulary.json` includes words and typos that the developer of NAB Grammar Checker decides and adds directly, because they are used frequently in the writing:

- **Words** are always accepted, for example the name "Cas". Both possessives, "Cas's" and "Cas'", are accepted automatically. A word can have the style `informal`, for example "idjit" for "idiot" or "thru" for "through". It then follows the setting for informal words of the writing type, like "gonna".
- **Typos** are always flagged, for example "Cass", with "Cas" as the suggestion. Each one is an `error` or `possible`: "Cass" is `possible` typo for "Cas" (manually written rule by the developer of NAB Grammar Checker). Each one has examples that are tested.

This file is part of the tool. Words added on the page later (U6) go into the personal dictionary in the browser.

### Custom rules

| Sentence | Required (section 9 of the requirements) |
|---|---|
| this whole AI bullshits start | Error |
| Are their free plan | Error |
| know with confident that | Error |
| like locust passing | Possible |
| they don't have LLM | Possible |
| webpage ads lines | Possible |
| free plan is correctly | Possible |
| what else they might use AI for? | Possible |
| Yesterday I go to school. | Possible |
| Although it was late, but he stayed. | Possible |
| I bought car. | Possible |

1. 16 rules to cover the above initially unfound issues using a draft paragraph written by the developer of NAB Grammar Checker
2. 29 rules to cover common typos between a rare word and a neighboring common word with little difference in typing, including `CUSTOM_RARE_WORD` that compares how common the words are
3. 10 rules to cover the agreement of subject and verb, and agreement between indefinite pronouns and nouns, e.g.: "everyone", "everybody", "each", "every", "another" for singular; "both", "all", "other" for plural
4. 3 rules to cover countable/uncountable nouns: "few", "fewer", "number", "many" for countable; "less", "amount", "much" for uncountable nouns
5. 2 rules for "toward" (American) or "towards" (British), similarly for "upward", "downward", "backward", "forward" 
6. commonly confused words:
   1. error:
      1. a lot, allot
      2. accept, except
      3. ado, adieu
      4. adverse, averse
      5. affect, effect
      6. afflict, inflict
      7. allowed, aloud
      8. allusion, illusion
      9. anecdote, antidote
      10. appraise, apprise
      11. Arab, Arabic
      12. bail, bale
      13. bare, bear
      14. base, bass
      15. bazaar, bizarre
      16. berth, birth
      17. boarder, border
      18. born, borne
      19. breach, breech
      20. broach, brooch
      21. buy, by
      22. cache, cachet, cash
      23. callus, callous
      24. canvas, canvass
      25. capital, capitol
      26. censor, sensor
      27. cereal, serial
      28. chord, cord
      29. cite, sight, site
      30. climactic, climatic
      31. coarse, course
      32. confident, confidant
      33. conscience, conscious
      34. contingent, contingency
      35. copyright, copywriter
      36. crotch, crutch
      37. dear, deer
      38. decent, descent
      39. demur, demure
      40. dual, duel
      41. elicit, illicit
      42. eminent, imminent
      43. entomology, etymology
      44. exercise, exorcise
      45. extant, extent
      46. faint, feint
      47. faze, phase
      48. flair, flare
      49. flesh, flush
      50. gambit, gamut
      51. grisly, grizzly
      52. hail, hale
      53. hear, here
      54. hew, hue
      55. hoard, horde
      56. hostel, hostile
      57. indict, indite
      58. inherent, inherit
      59. instance, instant
      60. lead, led
      61. levee, levy
      62. lightening, lightning
      63. loan, lone
      64. loath, loathe
      65. lose, loose
      66. main, mane
      67. manner, manor
      68. marinade, marinate
      69. marital, martial
      70. medal, meddle, metal, mettle
      71. militate, mitigate
      72. moral, morale
      73. muscle, mussel
      74. naval, navel
      75. overdo, overdue
      76. "part and parcel", partial
      77. passed, past
      78. peak, peek
      79. pedal, peddle, petal
      80. perquisite, prerequisite
      81. perspective, prospective
      82. photogenic, photographic
      83. plain, plane
      84. pore, pour
      85. precede, proceed
      86. precedent, president
      87. premier, premiere
      88. prophet, profit
      89. prostate, prostrate
      90. rain, reign, rein
      91. reek, wreak
      92. respectfully, respectively
      93. sense, since
      94. septic, skeptic
      95. stationary, stationery
      96. statue, statute
      97. steal, steel
      98. suit, suite
      99. taut, tout, taught
      100. their, there
      101. to, too
      102. undo, undue
      103. vain, vein, vane
      104. waive, wave
      105. want, won't
      106. who's, whose
      107. your, you're

   2. possible
      1. formerly, formally
      2. adapt, adopt
      3. aisle, isle
      4. all ready, already
      5. all together, altogether
      6. ascent, assent
      7. assure, ensure, insure
      8. brake, break
      9. cannon, canon
      10. complement, compliment
      11. complementary, complimentary
      12. council, counsel
      13. disburse, disperse
      14. discreet, discrete
      15. elusive, illusive
      16. emigrate, immigrate, migrate
      17. flaunt, flout
      18. flesh out, flush out
      19. gig, jig
      20. hanged, hung
      21. imply, infer
      22. lay, lie, laid
      23. mantel, mantle
      24. palate, palette, pallet
      25. parameter, perimeter
      26. peremptory, preemptive
      27. personal, personnel
      28. practice, practise (verb in British English)
      29. predominant, predominate
      30. set, sit
      31. troop, troupe

7. other rules:
   1. comma splice
   2. comma after an introduction word (e.g.: "First, ")
   3. "very like" -> "really like"
   4. "open the light" -> "turn on the light"
   5. "felt happily" -> "felt happy"
   6. "between" for 2 things, "among" for 3+ things


## 7. The page

```text
+------------------------------------------------------------------+
| NAB   [Paste] [Open file]   English [Automatic v]   British (..) |
+--------------------------------------+---------------------------+
| I just remembered all those          | 5 errors, 3 possible      |
| misfortune ...                       | [ ] Show possible issues  |
| ~~~~~~~~~~                           | Category [All v]          |
|                                      | ------------------------- |
|                                      | Error  teh -> the         |
|                                      | Error  misfortune -> ...  |
|                                      |   Why: ...                |
|                                      |   [misfortunes] [Fix all] |
|                                      |   Grammar, LT 5.9 THIS_NNS|
|                                      |   [Ignore once] [Rule off]|
+--------------------------------------+---------------------------+
| [Undo] [Redo]  1,234 words  [Raw]          [Copy corrected text] |
+------------------------------------------------------------------+
```

- Errors have a red underline and shade, possible issues a blue one. The list also names each kind (U1).
- Possible issues are hidden by default. The status line says how many there are.
- Clicking a highlight opens its problem in the list, and the other way round. After a fix, the next problem opens by itself.
- **Fix all** corrects the same mistake everywhere, for example all curly quotation marks.
- Markdown is shown rendered: bold, italic, headings, lists, links, quotations and code look like what they mean. A button under the text can switch between raw and rendered text, and the choice is cached in the browser.
- The Markdown symbols are always in the text and only hidden, so every copy is raw Markdown, also of a part of the text. Tables, pictures and HTML stay as they are written.
- Changes in the rendered view never leave half a pair of symbols behind. The code applies them to the visible letters and then writes the symbols around what is left. A test tries every possible selection in several texts.
- The browser draws the highlights over the text, so they fit both views.
- The text can be edited, because some mistakes must be fixed by hand, such as a missing quotation mark. The page checks again after a short pause.
- In the rendered view, an empty line between two paragraphs is shown as a gap of half a line. Only more empty lines are shown as such, and a single line break has no gap. Enter starts a new paragraph and writes the empty line, Shift+Enter makes a single line break. In lists, quotations and code, Enter also makes a single one. The raw view shows every line with the same height. Switching the view keeps the cursor and the scroll position. A normal text field cannot do both, so the page has its own, with one element per line. The browser only moves the cursor, and our code makes every change.
- The page shows every line break in the same way, but keeps the original text with its Windows line breaks separately and copies that (X5).
- "Turn off this rule" also turns off LT's related rules about the same mistake. Two of LT's groups collect unrelated mistakes, and there only the one rule is turned off.
- "Ignore once" and the undo history stay in memory and disappear when the page closes.
- The word count at the bottom changes with the text. Markdown signs on their own are not counted, but words inside code and links are.
- The category menu has a checkbox for each category, and "all" are on at the start. All categories are always visible in the menu regardless they are enabled or disabled.
- The page has light and dark colors. It follows Windows, unless "Settings" says otherwise. A small script at the top of the page sets the colors before the data is loaded.
- "NAB additions" in "Settings" can turn off all custom rules, or the custom vocabulary added by the developer of the NAB Grammer Checker. The engine then starts again without them, using only the default rules from LanguageTool.
- The writing type is chosen at the top and starts with Fiction. Its checks can be changed under "Settings".

**The finished file.** `npm.cmd run build` writes `dist/nab-grammar-checker.html` (28 MB). It holds the page, its icon, the engine and all data as readable text. Our own script only removes the types and joins the files, so nobody else's program code is in it. The file is not in Git, because it can be built again at any time.

**Releases.** Pushing a tag such as `1.2.3` to GitHub starts `.github/workflows/release.yml`. It checks the types, runs the tests that need no downloaded texts, builds the page and adds it to the release of that tag. Tags such as `1.2.3-beta.12345678` become pre-releases. The page is the same, byte for byte, as one built on Windows from the same files.

## 8. Saved settings and privacy

- The browser stores settings, the personal dictionary and disabled rules. Text is never stored (T7).
- Clearing browser data would delete these, so "Settings" can save and restore a **backup file**. The page asks before a backup removes words from the dictionary.
- A Content Security Policy in the page tells the browser to block all network requests (T3).
- The browser's own spelling check and writing suggestions are off for the text field, because Edge can send text to Microsoft for them. The page also asks Grammarly and LanguageTool's extension to stay away, but it cannot force other browser extensions to do so.
- Pasted text is always shown as plain text, so HTML inside it cannot run.

## 9. Testing

| Test | Checks |
|---|---|
| Rule examples | Every enabled rule flags its wrong examples and ignores its right ones |
| The developer's sample testing passage, manually written | Section 9 of the requirements |
| False flags | Correct texts of different kinds. Some are kept aside and never used for tuning |
| Markdown | Pasting and copying without fixes gives exactly the same text. Highlights are in the right place |
| Speed | 5,000 words under 3 s, recheck under 1 s |
| Trust | No runtime libraries, no excluded files in the build, network requests blocked |
| Page | An invisible Edge uses the finished page: paste, fix, undo, copy, settings, and a text of 20,000 words |

## 10. Build order

Each milestone must pass its check before the next one starts.

| # | Milestone | Done when |
|---|---|---|
| 1 | Data preparation (**done**) | All data is readable text with recorded sources and licences |
| 2 | Engine: steps 2 to 7 with LT rules (**done**) | Rules that fail their examples are limited or off, and the speed target is met |
| 3 | Phrase grouper and false-flag tuning (**done**) | No more than 1 false flag per 1,000 words for "error" rules |
| 4 | Markdown, spelling, whole-text checks and merger (**done**) | Markdown and position tests pass |
| 5 | The page (**done**) | The developer can check a real text from start to finish |
| 6 | Extra rules (**done**) | The developer has approved or rejected every draft, and the sample testing passage gives the required results; filled the last gaps: C3 and parts of C4, C5, C6, C8 and C9 |
| 7 | Writing types, settings and backup (**done**) | All "must" requirements pass. |

## 11. Risks

| Risk | Plan |
|---|---|
| Speed: a first check of 5,000 words takes about 1.3 to 2.3 s, and the limit is 3 s. While other programs use most of the processor, it can take twice as long | The speed test runs with every change |
| Opening the page takes 3 to 6 s until the rules are ready, or longer on a busy computer | It happens in the background, so a text can be pasted right away |
| A wrong word role causes a wrong warning | Unclear roles lower the confidence to "possible" |
| Extra rules raise false flags | Run the false-flag test after every new rule |
| "With confident" and similar mistakes have endless variations | Cover common patterns and accept that some are missed |
| Publishing the tool | LGPL and CC BY-SA material must keep its notices and terms, separate from our MIT code. Check before publishing |

## 12. Needed on this computer

- **To use the tool:** a current version of Edge or Chrome. Double-click `dist/nab-grammar-checker.html`.
- **To build it:** a newer Node.js, then `npm.cmd run build`. The Python scripts use only the standard library.
