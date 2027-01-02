# Data

Everything the checker knows comes from the files in this folder and in [`rules/`](../rules). It is all readable text.

## Rebuild

```powershell
python scripts\build_data.py
```

This checks every source file against its recorded checksum, then recreates `data/processed`. It stops if a source file has changed. Add `--fetch` to download missing source files.

Then test the rules on their own examples, which updates `rule-status.tsv`:

```powershell
npm.cmd run check-rules
```

`custom-rules.jsonl` is made from [`rules/custom/rules.json`](../rules/custom/rules.json) by `npm.cmd run custom-rules`.

Do not edit anything in `sources` or `processed` by hand. To keep or drop a LanguageTool rule, edit [`rules/selection.json`](../rules/selection.json) and rebuild.

## Sources

[`sources/sources.json`](sources/sources.json) lists the address and checksum of every file.

| Source | Version | Published | Licence |
|---|---|---|---|
| LanguageTool | 5.9 | 2022-09-28 | LGPL 2.1 |
| Universal Dependencies English Web Treebank | 2.11 | 2022-11-14 | CC BY-SA 4.0 |
| Webster's Unabridged Dictionary (1913), Project Gutenberg edition | Copy from 2019-03-22 | 1913 | Public domain |
| Universal Dependencies English GUM, only for testing | 2.11 | 2022-11-14 | CC BY-NC-SA 4.0 |
| Universal Dependencies English PUD, only for testing | 2.11 | 2022-05-14 | CC BY-SA 3.0 |

GUM may not be used commercially. It is not part of the tool, but keep this in mind if you publish the repository.

LanguageTool's word lists are built from older lists with their own terms. Keep these files with the data:

| Used for | Notice | Terms |
|---|---|---|
| American spelling | `hunspell/README_en_US.txt` | SCOWL and others: free to use, notice must be kept |
| British spelling | `hunspell/README_en_GB.txt` | LGPL |
| Word frequencies | [Word lists from Mozilla's Firefox OS keyboard](https://github.com/mozilla-b2g/gaia/tree/master/apps/keyboard/js/imes/latin/dictionaries) (dated 2013-10-08), taken from Android's open-source keyboard | Apache 2.0 |
| Word roles and base forms | `resource/agid-readme.txt`, `resource/pos-readme.txt`, `resource/12dicts-readme.html` | AGID and WordNet: free to use, notice must be kept. Moby and 12Dicts: public domain |

LanguageTool's build scripts ([US](https://github.com/languagetool-org/languagetool/blob/v5.9/languagetool-language-modules/en/src/main/resources/org/languagetool/resource/en/hunspell/make_en_us_dict.sh), [UK](https://github.com/languagetool-org/languagetool/blob/v5.9/languagetool-language-modules/en/src/main/resources/org/languagetool/resource/en/hunspell/make_en_gb_dict.sh)) name the source of the frequencies. How the words were counted is not documented.

`role-counts.tsv` is made from the treebank, so it is under CC BY-SA 4.0. `old-words.tsv` is made from Webster's dictionary, which is in the public domain. `custom-rules.jsonl` belongs to this project. The other processed files follow LanguageTool's terms. The MIT licence of this repository does not cover the rest of this folder.

## Processed files

| File | Contents |
|---|---|
| `grammar-rules.jsonl` | Grammar rules in use, one per line |
| `custom-rules.jsonl` | The extra rules that are approved. Empty until the first approval |
| `role-rules.jsonl` | Rules that choose between the roles of a word, such as noun or verb |
| `rule-status.tsv` | Rules that fail some of their own examples, and are limited or switched off |
| `sentence-rules.jsonl` | Where a sentence ends, including exceptions such as "Dr." |
| `dropped-rules.tsv` | Every rule that is not used, with the reason |
| `word-forms.tsv` | Each word form with its base form and role |
| `never-suggested.tsv` | Archaic forms that are never suggested, such as "hadst" |
| `role-counts.tsv` | How often people labelled a word with each role |
| `spelling-en-US.txt`, `spelling-en-GB.txt` | Accepted words |
| `spelling-phrases-en-US.txt`, `spelling-phrases-en-GB.txt` | Accepted phrases, such as "à la carte" |
| `word-frequency.tsv` | How common a word is, from 1 (rare) up. Words that are not listed are the rarest or have no data |
| `us-gb.tsv` | American and British spelling pairs |
| `spelling-variants.txt` | Spellings that should not be mixed in one text |
| `countability.tsv` | Uncountable and partly countable nouns |
| `articles.tsv` | Words that break the usual a/an rule |
| `contractions.tsv` | Contractions without an apostrophe, such as "dont" |
| `replacements.tsv` | Wrong words and phrases with suggestions |
| `context-words.jsonl` | Confused words, recognised by the words around them |
| `multiwords.tsv` | Fixed phrases with their role |
| `proper-names.txt` | Names with fixed capital letters |
| `old-words.tsv` | Words of 1913 that the modern lists do not have, with their kind, a label and a short meaning |
