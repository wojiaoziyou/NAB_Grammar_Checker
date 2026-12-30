"""Build the word lists: roles, spelling, frequency, countability and variants."""

from __future__ import annotations

import re
from collections import Counter
from pathlib import Path
from typing import Iterable, Iterator, NamedTuple

from dataprep.fsa import decode_lemma, read_entries

VARIANTS = ("en-US", "en-GB")
# LanguageTool adds fake words for its own tests.
TEST_WORD = re.compile(r"TestWord", re.IGNORECASE)


class WordForm(NamedTuple):
    """One way to read a word, such as children / child / NNS."""

    form: str
    lemma: str
    tag: str


class SpellingList(NamedTuple):
    """Accepted single words and accepted phrases for one English variant."""

    words: frozenset[str]
    phrases: frozenset[str]


def data_lines(path: Path) -> Iterator[str]:
    """Yield the lines of a LanguageTool list without comments and blank lines."""
    with path.open(encoding="utf-8") as lines:
        for line in lines:
            text = line.split("#", 1)[0].strip()
            if text:
                yield text


def split_fields(line: str, separator: str, path: Path) -> list[str]:
    """Split ``line`` into two or more fields, or raise ``ValueError``."""
    fields = [field.strip() for field in line.split(separator)]
    if len(fields) < 2 or not all(fields):
        raise ValueError(f"unexpected line in {path.name}: {line!r}")
    return fields


def read_word_forms(resource_dir: Path) -> list[WordForm]:
    """Return LanguageTool's dictionary with its corrections applied, sorted."""
    forms = set()
    for entry in read_entries(resource_dir / "english.dict", "iso-8859-1"):
        form, encoded, tag = entry.split("+")
        forms.add(WordForm(form, decode_lemma(form, encoded), tag))
    for line in data_lines(resource_dir / "added.txt"):
        forms.add(WordForm(*line.split("\t")))
    for line in data_lines(resource_dir / "removed.txt"):
        forms.discard(WordForm(*line.split("\t")))
    return sorted(forms)


def read_never_suggested(resource_dir: Path) -> list[WordForm]:
    """Return archaic and broken forms that must not appear in suggestions."""
    forms = set()
    for name in ("filter-archaic.txt", "do-not-synthesize.txt"):
        for line in data_lines(resource_dir / name):
            forms.add(WordForm(*line.split("\t")))
    return sorted(forms)


def _spelling_entries(hunspell_dir: Path, variant: str) -> Iterator[tuple[str, int]]:
    """Yield (word, frequency level) from the binary spelling list of ``variant``.

    The list stores the level as a letter: A is 0, B is 1, and so on.
    """
    separator = {"en-US": "+", "en-GB": "_"}[variant]
    dictionary = hunspell_dir / f"{variant.replace('-', '_')}.dict"
    for entry in read_entries(dictionary, "utf-8"):
        word, found, letter = entry.rpartition(separator)
        if not found or not re.fullmatch("[A-Z]", letter):
            raise ValueError(f"no frequency letter in {dictionary.name}: {entry!r}")
        yield word, ord(letter) - ord("A")


def read_word_frequencies(hunspell_dir: Path) -> list[tuple[str, int]]:
    """Return (word, level) rows; a higher level means a more common word.

    Level 0 is left out because LanguageTool uses it both for the rarest words
    and for words without any frequency data.
    """
    levels: dict[str, int] = {}
    for variant in VARIANTS:
        for word, level in _spelling_entries(hunspell_dir, variant):
            if level > 0:
                levels[word] = max(level, levels.get(word, 0))
    return sorted(levels.items())


def read_spelling(hunspell_dir: Path, variant: str) -> SpellingList:
    """Return the accepted spellings for ``variant`` ("en-US" or "en-GB")."""
    accepted = {word for word, _ in _spelling_entries(hunspell_dir, variant)}
    for name in ("spelling.txt", f"spelling_{variant}.txt"):
        for line in data_lines(hunspell_dir / name):
            accepted.update(line.split("|"))
    accepted.difference_update(data_lines(hunspell_dir / "prohibit.txt"))
    accepted = {word for word in accepted if not TEST_WORD.search(word)}
    phrases = frozenset(word for word in accepted if " " in word)
    return SpellingList(frozenset(accepted - phrases), phrases)


def read_role_counts(conllu_path: Path) -> list[tuple[str, str, int]]:
    """Count how often people labelled each word with each role.

    Returns (lower-case word, role tag, count) rows, most frequent role first.
    """
    counts: Counter[tuple[str, str]] = Counter()
    with conllu_path.open(encoding="utf-8") as lines:
        for line in lines:
            fields = line.rstrip("\n").split("\t")
            # Ids such as "3-4" and "8.1" are not real words of the sentence.
            if len(fields) == 10 and fields[0].isdigit():
                counts[(fields[1].lower(), fields[4])] += 1
    rows = [(word, tag, count) for (word, tag), count in counts.items()]
    return sorted(rows, key=lambda row: (row[0], -row[2], row[1]))


def read_countability(resource_dir: Path) -> list[tuple[str, str]]:
    """Return (noun, "uncountable" or "partly") rows.

    A noun in both lists counts as "partly", which is the more careful choice.
    """
    kinds = dict.fromkeys(data_lines(resource_dir / "uncountable.txt"), "uncountable")
    for noun in data_lines(resource_dir / "partlycountable.txt"):
        kinds[noun] = "partly"
    return sorted(kinds.items())


def read_articles(rules_dir: Path) -> list[tuple[str, str, str]]:
    """Return (word, "a", "an" or "both", "exact" or "any" case) rows."""
    articles: dict[tuple[str, str], str] = {}
    for article in ("a", "an"):
        for line in data_lines(rules_dir / f"det_{article}.txt"):
            key = (line.lstrip("*"), "exact" if line.startswith("*") else "any")
            known = articles.get(key, article)
            articles[key] = article if known == article else "both"
    return sorted((word, article, case) for (word, case), article in articles.items())


def read_us_gb(resource_dir: Path) -> list[tuple[str, str]]:
    """Return (American spelling, British spelling) rows."""
    path = resource_dir / "en-US-GB.txt"
    rows = set()
    for line in data_lines(path):
        american, british = split_fields(line, ";", path)
        rows.add((american, british))
    return sorted(rows)


def read_spelling_variants(rules_dir: Path) -> list[tuple[str, ...]]:
    """Return groups of spellings that should not be mixed in one text."""
    path = rules_dir / "coherency.txt"
    # A few lines in the original file end with a stray separator.
    lines = (line.rstrip(";") for line in data_lines(path))
    return sorted({tuple(split_fields(line, ";", path)) for line in lines})


def read_replacements(rules_dir: Path) -> list[tuple[str, str, str]]:
    """Return (variant or "all", wrong text, suggestions split by "|") rows."""
    paths = {"all": rules_dir / "replace.txt"}
    paths.update({name: rules_dir / name / "replace.txt" for name in VARIANTS})
    rows = set()
    for variant, path in paths.items():
        for line in data_lines(path):
            wrong, right = split_fields(line, "=", path)
            rows.update((variant, text, right) for text in wrong.split("|"))
    return sorted(rows)


def read_contractions(rules_dir: Path) -> list[tuple[str, str]]:
    """Return (contraction without apostrophe, suggestions split by "|") rows."""
    path = rules_dir / "contractions.txt"
    rows = set()
    for line in data_lines(path):
        wrong, right = split_fields(line, "=", path)
        rows.add((wrong, right))
    return sorted(rows)


def read_multiwords(resource_dir: Path) -> list[tuple[str, str]]:
    """Return (fixed phrase, role tag) rows."""
    path = resource_dir / "multiwords.txt"
    rows = set()
    for line in data_lines(path):
        phrase, tag = split_fields(line, "\t", path)
        rows.add((phrase, tag))
    return sorted(rows)


def read_context_words(rules_dir: Path) -> list[dict[str, str]]:
    """Return pairs of confused words with the nearby words that identify each."""
    names = (
        "word1",
        "word2",
        "match1",
        "match2",
        "context1",
        "context2",
        "explanation1",
        "explanation2",
    )
    rows = []
    for line in data_lines(rules_dir / "wrongWordInContext.txt"):
        fields = line.split("\t")
        if len(fields) not in (6, 8):
            raise ValueError(f"unexpected line in wrongWordInContext.txt: {line!r}")
        rows.append(dict(zip(names, fields)))
    return rows


def write_tsv(
    path: Path, header: tuple[str, ...], rows: Iterable[tuple[object, ...]]
) -> int:
    """Write ``rows`` as tab-separated text and return how many there were."""
    lines = ["\t".join(header)]
    for row in rows:
        cells = [str(cell) for cell in row]
        if any("\t" in cell or "\n" in cell for cell in cells):
            raise ValueError(f"a value contains a tab or line break: {row!r}")
        lines.append("\t".join(cells))
    write_text(path, lines)
    return len(lines) - 1


def write_lines(path: Path, entries: Iterable[str]) -> int:
    """Write one sorted entry per line and return how many there were."""
    lines = sorted(entries)
    write_text(path, lines)
    return len(lines)


def write_text(path: Path, lines: Iterable[str]) -> None:
    """Write ``lines`` as UTF-8 with the same line endings on every system."""
    path.write_bytes("".join(f"{line}\n" for line in lines).encode("utf-8"))
