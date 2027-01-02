"""Read LanguageTool's binary word lists, which use the CFSA2 format.

The format is a graph in which every path spells one entry. It comes from the
Java library ``morfologik-stemming``. Reading it here avoids needing Java and
lets the checker ship plain text instead of a binary file.
"""

from __future__ import annotations

from pathlib import Path
from typing import Iterator

MAGIC = b"\\fsa\xc6"
FLAG_NUMBERS = 0x0100
HEADER_SIZE = 8

BIT_TARGET_NEXT = 0x80
BIT_LAST_ARC = 0x40
BIT_FINAL_ARC = 0x20
LABEL_MASK = 0x1F


class FsaFormatError(Exception):
    """The file is not a CFSA2 file this reader supports."""


class Cfsa2:
    """A CFSA2 graph that can list all of its entries."""

    def __init__(self, data: bytes) -> None:
        """Parse the header of ``data``; raise ``FsaFormatError`` if unsupported."""
        if data[: len(MAGIC)] != MAGIC:
            raise FsaFormatError("not a CFSA2 file")
        if int.from_bytes(data[5:7], "big") & FLAG_NUMBERS:
            raise FsaFormatError("numbered CFSA2 files are not supported")
        label_count = data[7]
        self._labels = data[HEADER_SIZE : HEADER_SIZE + label_count]
        self._arcs = data[HEADER_SIZE + label_count :]

    def _read_vint(self, offset: int) -> tuple[int, int]:
        """Return the variable-length number at ``offset`` and the offset after it."""
        value = 0
        shift = 0
        while True:
            byte = self._arcs[offset]
            value |= (byte & 0x7F) << shift
            offset += 1
            shift += 7
            if byte < 0x80:
                return value, offset

    def _after_arc(self, offset: int) -> int:
        """Return the offset just after the arc at ``offset``."""
        flags = self._arcs[offset]
        offset += 1 if flags & LABEL_MASK else 2
        if not flags & BIT_TARGET_NEXT:
            _, offset = self._read_vint(offset)
        return offset

    def _target(self, offset: int) -> int:
        """Return the node the arc at ``offset`` leads to, or 0 if it ends there."""
        flags = self._arcs[offset]
        if flags & BIT_TARGET_NEXT:
            while not self._arcs[offset] & BIT_LAST_ARC:
                offset = self._after_arc(offset)
            return self._after_arc(offset)
        target, _ = self._read_vint(offset + (1 if flags & LABEL_MASK else 2))
        return target

    def entries(self) -> Iterator[bytes]:
        """Yield every entry in the graph, in no particular order."""
        stack = [(self._target(0), b"")]
        while stack:
            offset, prefix = stack.pop()
            while True:
                flags = self._arcs[offset]
                label = flags & LABEL_MASK
                byte = self._labels[label] if label else self._arcs[offset + 1]
                entry = prefix + bytes([byte])
                if flags & BIT_FINAL_ARC:
                    yield entry
                target = self._target(offset)
                if target:
                    stack.append((target, entry))
                if flags & BIT_LAST_ARC:
                    break
                offset = self._after_arc(offset)


def read_entries(path: Path, encoding: str) -> Iterator[str]:
    """Yield every entry of the word list at ``path`` as text."""
    for entry in Cfsa2(path.read_bytes()).entries():
        yield entry.decode(encoding)


def decode_lemma(form: str, encoded: str) -> str:
    """Return the base form stored for ``form``.

    The first letter of ``encoded`` says how many letters to cut from the end
    of ``form`` (A = 0, B = 1, ...). The rest is what to add.

    Example: ``decode_lemma("children", "D")`` returns ``"child"``.
    """
    cut = ord(encoded[0]) - ord("A")
    if not 0 <= cut <= len(form):
        raise FsaFormatError(f"cannot decode the base form of {form!r}")
    return form[: len(form) - cut] + encoded[1:]
