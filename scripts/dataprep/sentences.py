"""Convert LanguageTool's sentence-splitting rules (SRX format)."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path

NAMESPACE = "{http://www.lisa.org/srx20}"
# The order matters: the first rule that fits a position decides.
# "ByTwoLineBreaks" keeps lines that were only wrapped in one sentence.
RULE_SETS = ("ByTwoLineBreaks", "GeneralImportant", "English")


def read_sentence_rules(path: Path) -> list[dict[str, object]]:
    """Return ordered rules that say where a sentence does or does not end.

    Each rule has "break" (whether to split), and the regular expressions
    "before" and "after" for the text on either side of the position.
    """
    rule_sets = {
        rule_set.attrib["languagerulename"]: rule_set
        for rule_set in ET.parse(path).getroot().iter(f"{NAMESPACE}languagerule")
    }
    rules: list[dict[str, object]] = []
    for name in RULE_SETS:
        for rule in rule_sets[name].iter(f"{NAMESPACE}rule"):
            rules.append(
                {
                    "break": rule.attrib["break"] == "yes",
                    "before": rule.findtext(f"{NAMESPACE}beforebreak") or "",
                    "after": rule.findtext(f"{NAMESPACE}afterbreak") or "",
                }
            )
    return rules
