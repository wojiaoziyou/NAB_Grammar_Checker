"""Decide which LanguageTool rules to use, based on ``rules/selection.json``."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path


class SelectionError(Exception):
    """The selection file is incomplete or refers to rules that do not exist."""


@dataclass(frozen=True)
class Decision:
    """Whether to keep a rule, why, and any settings that override the default."""

    keep: bool
    reason: str
    check: str | None = None
    confidence: str | None = None
    group: str | None = None
    extra_right: tuple[str, ...] = ()


@dataclass(frozen=True)
class _Override:
    """A decision for specific rules that replaces their category's decision."""

    rule_id: str
    variant: str | None
    numbers: frozenset[int] | None
    decision: Decision


class Selection:
    """The developer's keep-or-drop decisions."""

    def __init__(self, path: Path) -> None:
        """Load the decisions from ``path``."""
        raw = json.loads(path.read_text(encoding="utf-8"))
        self._categories = {
            name: Decision(
                entry["keep"], entry["reason"], confidence=entry.get("confidence")
            )
            for name, entry in raw["categories"].items()
        }
        self._overrides = [
            _Override(
                rule_id=rule_id,
                variant=entry.get("variant"),
                numbers=frozenset(entry["numbers"]) if "numbers" in entry else None,
                decision=Decision(
                    keep=entry["keep"],
                    reason=entry["reason"],
                    check=entry.get("check"),
                    confidence=entry.get("confidence"),
                    group=entry.get("group"),
                    extra_right=tuple(entry.get("extra_right", ())),
                ),
            )
            for entry in raw["overrides"]
            for rule_id in entry["ids"]
        ]
        self._used: set[int] = set()

    def decide(
        self,
        rule_id: str,
        number: int,
        category: str,
        variant: str | None,
        off_reason: str | None,
    ) -> Decision:
        """Return the decision for one rule.

        ``number`` is the position of the rule within its group, starting at 1.
        Overrides win over everything else. ``off_reason`` says why LanguageTool
        does not run the rule by default; such rules are dropped unless an
        override keeps them.
        """
        for index, override in enumerate(self._overrides):
            if (
                override.rule_id == rule_id
                and override.variant in (None, variant)
                and (override.numbers is None or number in override.numbers)
            ):
                self._used.add(index)
                return override.decision
        if category not in self._categories:
            raise SelectionError(f"no decision for category {category}")
        decision = self._categories[category]
        if decision.keep and off_reason is not None:
            return Decision(False, off_reason)
        return decision

    def check_all_used(self) -> None:
        """Raise ``SelectionError`` if an override matched no rule.

        A misspelled rule id would otherwise silently have no effect.
        """
        unused = [
            override.rule_id
            for index, override in enumerate(self._overrides)
            if index not in self._used
        ]
        if unused:
            raise SelectionError(f"these overrides match no rule: {unused}")
