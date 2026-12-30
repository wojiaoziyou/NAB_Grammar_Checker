"""Load, download and verify the pinned source files."""

from __future__ import annotations

import hashlib
import json
import logging
import urllib.request
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger(__name__)

MANIFEST_NAME = "sources.json"


class SourceError(Exception):
    """A source file is missing or differs from the pinned version."""


@dataclass(frozen=True)
class SourceFile:
    """One pinned file: where it lives, where it came from and its checksum."""

    path: Path
    url: str
    sha256: str


def sha256_of(path: Path) -> str:
    """Return the SHA-256 checksum of the file at ``path``."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_manifest(sources_dir: Path) -> tuple[SourceFile, ...]:
    """Return every file listed in the manifest inside ``sources_dir``."""
    manifest = json.loads((sources_dir / MANIFEST_NAME).read_text(encoding="utf-8"))
    return tuple(
        SourceFile(
            path=sources_dir / source["folder"] / entry["path"],
            url=entry["url"],
            sha256=entry["sha256"],
        )
        for source in manifest["sources"]
        for entry in source["files"]
    )


def fetch_missing(files: tuple[SourceFile, ...]) -> int:
    """Download the files that are not on disk yet and return how many there were."""
    missing = [file for file in files if not file.path.exists()]
    for file in missing:
        logger.info("Downloading %s", file.url)
        file.path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(file.url, timeout=60) as response:
            file.path.write_bytes(response.read())
    return len(missing)


def verify(files: tuple[SourceFile, ...]) -> None:
    """Raise ``SourceError`` if any file is missing or has changed.

    Rules and word lists are only trustworthy while they are exactly the
    versions that were reviewed, so a mismatch stops the build.
    """
    problems = []
    for file in files:
        if not file.path.exists():
            problems.append(f"missing: {file.path}")
        elif sha256_of(file.path) != file.sha256:
            problems.append(f"changed: {file.path}")
    if problems:
        raise SourceError("; ".join(problems))
