"""Find old words in Webster's Unabridged Dictionary of 1913."""

from __future__ import annotations

import re
from typing import Iterator, NamedTuple

MAX_DEFINITION = 150

HEADWORD = re.compile(r"[A-Z][A-Z' ;-]*")
SINGLE_WORD = re.compile(r"[a-z][a-z'-]+")
# The second line of an entry: Mic"kle, a. Etym: [OE. mikel, ...
KIND = re.compile(r",\s*(?:imp\. & )?(n|v|a|adv|prep|conj|pron|interj|p)\.")
SENSE = re.compile(r"(?:Defn:|\d+\.|\(a\)) *(?!Etym)(.*)", re.DOTALL)
# (a) and (b) may follow the headword without an empty line between them.
SUBSENSE = re.compile(r"\n *(?=\([a-z]\) )")
OTHER_SPELLINGS = re.compile(r"\[(?:Written|Spelt|Spelled) also ([^\]]+)\]")
LABEL = re.compile(r"\[(Obs|Archaic|Poetic|R\.|Prov|Scot|Old|Colloq)")
LABEL_NAMES = {
    "Obs": "obsolete",
    "Archaic": "archaic",
    "Old": "archaic",
    "Poetic": "poetic",
    "R.": "rare",
    "Prov": "dialect",
    "Scot": "dialect",
    "Colloq": "informal",
}


class OldWord(NamedTuple):
    """A word that modern lists do not have, with its first meaning."""

    word: str
    kinds: str
    label: str
    definition: str


def _is_headword(lines: list[str], index: int) -> bool:
    """Return whether an entry starts here: capitals between a blank and a text line."""
    return (
        HEADWORD.fullmatch(lines[index]) is not None
        and (index == 0 or not lines[index - 1])
        and index + 1 < len(lines)
        and bool(lines[index + 1])
    )


def _entries(text: str) -> Iterator[tuple[str, list[str]]]:
    """Yield each headword line with the lines that follow it."""
    lines = text.replace("\r\n", "\n").split("\n")
    starts = [index for index in range(len(lines)) if _is_headword(lines, index)]
    for start, end in zip(starts, starts[1:] + [len(lines)]):
        yield lines[start], lines[start + 1 : end]


def _shorten(text: str) -> str:
    """Return the first sentence without labels, quotations and author names."""
    plain = re.split(r"\s*\[", " ".join(text.split()), maxsplit=1)[0]
    plain = re.split(r"(?<=[a-z)]{2})(?<!esp)(?<!viz)(?<!etc)\. ", plain, maxsplit=1)[
        0
    ].strip(" .;:,-")
    if len(plain) <= MAX_DEFINITION:
        return plain
    return plain[:MAX_DEFINITION].rsplit(" ", 1)[0].rstrip(" ;,:") + "..."


def _first_meaning(body: list[str]) -> tuple[str, str]:
    """Return the label and the shortened text of the first meaning."""
    text = SUBSENSE.sub("\n\n", "\n".join(body))
    for paragraph in text.split("\n\n"):
        sense = SENSE.match(paragraph)
        if sense is None:
            continue
        definition = _shorten(sense.group(1))
        if definition:
            label = LABEL.search(sense.group(1))
            return (LABEL_NAMES[label.group(1)] if label else "", definition)
    return "", ""


def read_old_words(text: str, modern: frozenset[str]) -> list[OldWord]:
    """Return the words of the dictionary that are not in ``modern``, sorted.

    ``modern`` must be in small letters. That also leaves out names such as
    "Norfolk", which the dictionary prints in capitals like any other word.
    """
    kinds: dict[str, list[str]] = {}
    meanings: dict[str, tuple[str, str]] = {}
    for headline, body in _entries(text):
        kind = KIND.search(body[0]) if body else None
        meaning = _first_meaning(body)
        names = [name.strip() for name in headline.lower().split(";")]
        for note in OTHER_SPELLINGS.findall(" ".join(body)):
            others = re.findall(r"[a-z][a-z'-]+", note)
            names += [name for name in others if name not in ("and", "or", "also")]
        for word in names:
            if SINGLE_WORD.fullmatch(word) is None or word in modern:
                continue
            known = kinds.setdefault(word, [])
            if kind is not None and kind.group(1) not in known:
                known.append(kind.group(1))
            if not meanings.get(word, ("", ""))[1]:
                meanings[word] = meaning
    return [
        OldWord(word, " ".join(kinds[word]), *meanings[word])
        for word in sorted(kinds)
        if meanings[word][1]
    ]
