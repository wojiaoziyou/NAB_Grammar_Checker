"""Convert LanguageTool's XML rules into one readable JSON object per rule.

Unknown XML tags and attributes stop the build. A rule that loses one of its
conditions would still run, but would raise false alarms.
"""

from __future__ import annotations

import json
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, Iterable, Iterator, List, NamedTuple, Union

from dataprep.selection import Decision, Selection

JsonValue = Union[None, bool, int, str, List["JsonValue"], Dict[str, "JsonValue"]]

YES_NO = {"yes": True, "no": False}
TEXTUNIT_FLAGS = {
    "regexp": "regex",
    "case_sensitive": "case_sensitive",
    "inflected": "inflected",
    "negate": "negate",
    "postag_regexp": "tag_regex",
    "negate_pos": "negate_tag",
}
TEXTUNIT_TEXTS = {
    "postag": "tag",
    "chunk": "chunk",
    "chunk_re": "chunk_regex",
    "spacebefore": "space_before",
    "scope": "scope",
}
TEXTUNIT_NUMBERS = ("min", "max", "skip")
MATCH_ATTRIBUTES = (
    "no",
    "case_conversion",
    "regexp_match",
    "regexp_replace",
    "postag",
    "postag_regexp",
    "postag_replace",
    "setpos",
    "include_skipped",
)


class RuleFormatError(Exception):
    """A rule uses XML that the converter does not understand."""


class DroppedRule(NamedTuple):
    """A rule that is not used, and why."""

    rule: str
    variant: str
    category: str
    reason: str
    message: str


class LocatedRule(NamedTuple):
    """A rule element with its group and its position in that group."""

    element: ET.Element
    group: ET.Element | None
    rule_id: str
    number: int

    @property
    def label(self) -> str:
        """Return a unique name such as ``THIS_NNS[4]``."""
        return f"{self.rule_id}[{self.number}]"


@dataclass
class ConvertedRules:
    """The kept rules and a record of every dropped rule."""

    kept: list[dict[str, JsonValue]] = field(default_factory=list)
    dropped: list[DroppedRule] = field(default_factory=list)


def one_line(element: ET.Element) -> str:
    """Return all text inside ``element`` on one line."""
    return re.sub(r"\s+", " ", "".join(element.itertext())).strip()


def _check_attributes(element: ET.Element, allowed: Iterable[str]) -> None:
    """Raise ``RuleFormatError`` if ``element`` has an unexpected attribute."""
    unknown = set(element.attrib) - set(allowed)
    if unknown:
        raise RuleFormatError(f"<{element.tag}> has unknown attributes {unknown}")


def _check_children(element: ET.Element, allowed: Iterable[str]) -> None:
    """Raise ``RuleFormatError`` if ``element`` has an unexpected child."""
    unknown = {child.tag for child in element} - set(allowed)
    if unknown:
        raise RuleFormatError(f"<{element.tag}> has unknown children {unknown}")


def _own_text(element: ET.Element) -> str:
    """Return the text of ``element`` without the text of its children."""
    parts = [element.text or ""]
    parts.extend(child.tail or "" for child in element)
    return "".join(parts).strip()


def convert_match(element: ET.Element) -> dict[str, JsonValue]:
    """Convert <match>, which copies or re-inflects an already matched word."""
    _check_attributes(element, MATCH_ATTRIBUTES)
    _check_children(element, ())
    result: dict[str, JsonValue] = {"textunit": int(element.attrib["no"])}
    for name, value in element.attrib.items():
        if name != "no":
            result[name] = value
    text = _own_text(element)
    if text:
        result["lemma"] = text
    return result


def convert_textunit(element: ET.Element) -> dict[str, JsonValue]:
    """Convert <token> or <exception> into its conditions."""
    _check_attributes(element, (*TEXTUNIT_FLAGS, *TEXTUNIT_TEXTS, *TEXTUNIT_NUMBERS))
    _check_children(element, ("exception", "match"))
    result: dict[str, JsonValue] = {}
    text = _own_text(element)
    if text:
        result["text"] = text
    for name, value in element.attrib.items():
        if name in TEXTUNIT_FLAGS:
            result[TEXTUNIT_FLAGS[name]] = YES_NO[value]
        elif name in TEXTUNIT_TEXTS:
            result[TEXTUNIT_TEXTS[name]] = value
        else:
            result[name] = int(value)
    matches = element.findall("match")
    if len(matches) > 1:
        raise RuleFormatError("a text unit may only copy one other text unit")
    if matches:
        result["same_as"] = convert_match(matches[0])
    exceptions = element.findall("exception")
    if exceptions:
        result["exceptions"] = [convert_textunit(item) for item in exceptions]
    return result


def _convert_item(element: ET.Element) -> dict[str, JsonValue]:
    """Convert one position of a pattern: a text unit or a choice between text units."""
    if element.tag == "token":
        return convert_textunit(element)
    if element.tag in ("and", "or"):
        _check_attributes(element, ())
        _check_children(element, ("token",))
        return {element.tag: [convert_textunit(option) for option in element]}
    raise RuleFormatError(f"unexpected <{element.tag}> in a pattern")


def convert_pattern(element: ET.Element) -> dict[str, JsonValue]:
    """Convert <pattern> or <antipattern>.

    "marker" holds the first word to highlight and the word after the last one.
    """
    _check_attributes(element, ("case_sensitive", "raw_pos"))
    items: list[JsonValue] = []
    result: dict[str, JsonValue] = {"textunits": items}
    for child in element:
        if child.tag == "marker":
            if "marker" in result:
                raise RuleFormatError("a pattern may only have one marker")
            start = len(items)
            items.extend(_convert_item(item) for item in child)
            result["marker"] = [start, len(items)]
        elif child.tag != "example":
            items.append(_convert_item(child))
    if not items:
        raise RuleFormatError("empty pattern")
    for name, value in element.attrib.items():
        result[name] = YES_NO[value]
    return result


def convert_parts(element: ET.Element) -> list[JsonValue]:
    """Convert a message or suggestion into an ordered list of its parts."""
    _check_attributes(element, ("suppress_misspelled",))
    parts: list[JsonValue] = []
    if element.text:
        parts.append(re.sub(r"\s+", " ", element.text))
    for child in element:
        if child.tag == "match":
            parts.append({"match": convert_match(child)})
        elif child.tag == "suggestion":
            parts.append({"suggestion": convert_parts(child)})
        else:
            raise RuleFormatError(f"unexpected <{child.tag}> in <{element.tag}>")
        if child.tail:
            parts.append(re.sub(r"\s+", " ", child.tail))
    return parts


def convert_wrong_example(element: ET.Element) -> dict[str, JsonValue]:
    """Convert an incorrect example into its text, highlight and corrections."""
    result: dict[str, JsonValue] = {"text": "".join(element.itertext())}
    marker = element.find("marker")
    if marker is not None:
        start = len(element.text or "")
        result["marker"] = [start, start + len("".join(marker.itertext()))]
    if element.attrib["correction"]:
        result["corrections"] = list(element.attrib["correction"].split("|"))
    return result


def _convert_examples(rule: ET.Element) -> dict[str, JsonValue]:
    """Split a rule's examples into wrong and right sentences."""
    wrong: list[JsonValue] = []
    right: list[JsonValue] = []
    for example in rule.findall("example"):
        _check_attributes(example, ("correction", "type"))
        if "correction" in example.attrib:
            wrong.append(convert_wrong_example(example))
        elif "type" not in example.attrib:
            right.append("".join(example.itertext()))
        elif example.attrib["type"] != "triggers_error":
            raise RuleFormatError(f"unknown example type {example.attrib['type']}")
        # "triggers_error" marks known false alarms, which prove nothing.
    return {"wrong": wrong, "right": right}


def _convert_regexp(element: ET.Element) -> dict[str, JsonValue]:
    """Convert <regexp>, which searches the raw text of a sentence."""
    _check_attributes(element, ("case_sensitive", "type", "mark"))
    result: dict[str, JsonValue] = {"text": element.text or ""}
    if "case_sensitive" in element.attrib:
        result["case_sensitive"] = YES_NO[element.attrib["case_sensitive"]]
    if "mark" in element.attrib:
        result["group"] = int(element.attrib["mark"])
    return result


def _convert_conditions(located: LocatedRule) -> dict[str, JsonValue]:
    """Convert the parts that grammar rules and role rules share."""
    result: dict[str, JsonValue] = {}
    pattern = located.element.find("pattern")
    if pattern is not None:
        result["pattern"] = convert_pattern(pattern)
    antipatterns = located.element.findall("antipattern")
    if located.group is not None:
        antipatterns = located.group.findall("antipattern") + antipatterns
    if antipatterns:
        result["not_when"] = [convert_pattern(item) for item in antipatterns]
    rule_filter = located.element.find("filter")
    if rule_filter is not None:
        _check_attributes(rule_filter, ("class", "args"))
        result["filter"] = {
            "name": rule_filter.attrib["class"].rsplit(".", 1)[-1],
            "args": rule_filter.attrib["args"],
        }
    return result


def convert_rule(
    located: LocatedRule, category: str, decision: Decision
) -> dict[str, JsonValue]:
    """Convert the conditions, texts and examples of one grammar rule."""
    rule, group = located.element, located.group
    _check_children(
        rule,
        (
            "pattern",
            "regexp",
            "antipattern",
            "filter",
            "message",
            "suggestion",
            "short",
            "url",
            "example",
        ),
    )
    owners = [rule] if group is None else [rule, group]
    names = [owner.attrib["name"] for owner in owners if "name" in owner.attrib]
    result: dict[str, JsonValue] = {"name": names[0], "category": category}
    for name in ("check", "confidence", "group"):
        value = getattr(decision, name)
        if value is not None:
            result[name] = value

    result.update(_convert_conditions(located))
    regexp = rule.find("regexp")
    if regexp is not None:
        result["regexp"] = _convert_regexp(regexp)
    if ("pattern" in result) == ("regexp" in result):
        raise RuleFormatError("a rule needs either a pattern or a regexp")

    message = rule.find("message")
    if message is None:
        raise RuleFormatError("rule without a message")
    result["message"] = convert_parts(message)
    if message.get("suppress_misspelled") == "yes":
        result["hide_misspelled_suggestions"] = True
    suggestions = rule.findall("suggestion")
    if suggestions:
        result["suggestions"] = [convert_parts(item) for item in suggestions]
    for name in ("short", "url"):
        found = [owner.find(name) for owner in owners]
        texts = [one_line(element) for element in found if element is not None]
        if texts:
            result[name] = texts[0]
    examples = _convert_examples(rule)
    examples["right"] = [*examples["right"], *decision.extra_right]
    result["examples"] = examples
    return result


def locate_rules(parent: ET.Element) -> Iterator[LocatedRule]:
    """Yield every rule inside ``parent``, whether grouped or not."""
    unnamed = 0
    for child in parent:
        if child.tag == "rule":
            rule_id = child.get("id")
            if rule_id is None:
                unnamed += 1
                rule_id = f"UNNAMED_{unnamed}"
            yield LocatedRule(child, None, rule_id, 1)
        elif child.tag == "rulegroup":
            for number, rule in enumerate(child.findall("rule"), start=1):
                yield LocatedRule(rule, child, child.attrib["id"], number)


def why_off(*elements: ET.Element | None) -> str | None:
    """Return why LanguageTool does not run a rule by default, or ``None``.

    The most specific setting wins, so pass the rule before its group.
    """
    present = [element for element in elements if element is not None]
    for element in present:
        if "default" in element.attrib:
            if element.attrib["default"] != "on":
                return "switched off by default in LanguageTool"
            break
    if any("picky" in element.get("tags", "").split() for element in present):
        return "only used in LanguageTool's strict mode"
    return None


def has_right_example(rule: dict[str, JsonValue]) -> bool:
    """Return whether correct text is known that ``rule`` must not flag.

    A corrected wrong example counts, because it shows what is correct.
    """
    examples = rule["examples"]
    return bool(examples["right"]) or any(
        "corrections" in example for example in examples["wrong"]
    )


def convert_grammar(
    path: Path, variant: str | None, selection: Selection, output: ConvertedRules
) -> None:
    """Add every rule in the grammar file at ``path`` to ``output``."""
    for category in ET.parse(path).getroot().iter("category"):
        category_id = category.attrib["id"]
        for located in locate_rules(category):
            decision = selection.decide(
                located.rule_id,
                located.number,
                category_id,
                variant,
                why_off(located.element, located.group, category),
            )
            reason = decision.reason
            if decision.keep:
                try:
                    converted = convert_rule(located, category_id, decision)
                except (RuleFormatError, KeyError, ValueError) as error:
                    raise RuleFormatError(f"{located.label}: {error}") from error
                if has_right_example(converted):
                    row: dict[str, JsonValue] = {"id": located.label}
                    if variant is not None:
                        row["variant"] = variant
                    row.update(converted)
                    output.kept.append(row)
                    continue
                reason = "no example of correct text to test it with"
            message = located.element.find("message")
            output.dropped.append(
                DroppedRule(
                    rule=located.label,
                    variant=variant or "all",
                    category=category_id,
                    reason=reason,
                    message="" if message is None else one_line(message),
                )
            )


def _convert_role_rule(located: LocatedRule) -> dict[str, JsonValue]:
    """Convert one role rule: when it applies and what it changes."""
    rule = located.element
    _check_children(rule, ("pattern", "antipattern", "filter", "disambig", "example"))
    change = rule.find("disambig")
    if change is None:
        raise RuleFormatError("role rule without a change")
    _check_attributes(change, ("action", "postag"))
    _check_children(change, ("wd",))

    result: dict[str, JsonValue] = {"id": located.label}
    result.update(_convert_conditions(located))
    result["action"] = change.get("action", "replace")
    if "postag" in change.attrib:
        result["tag"] = change.attrib["postag"]
    readings: list[JsonValue] = []
    for word in change:
        _check_attributes(word, ("pos", "lemma"))
        reading: dict[str, JsonValue] = {"tag": word.attrib["pos"]}
        if "lemma" in word.attrib:
            reading["lemma"] = word.attrib["lemma"]
        readings.append(reading)
    if readings:
        result["readings"] = readings
    examples: list[JsonValue] = []
    for example in rule.findall("example"):
        _check_attributes(example, ("type", "inputform", "outputform"))
        converted: dict[str, JsonValue] = {"text": "".join(example.itertext())}
        converted.update(example.attrib)
        examples.append(converted)
    if examples:
        result["examples"] = examples
    return result


def convert_role_rules(path: Path) -> ConvertedRules:
    """Convert the rules that choose between the possible roles of a word."""
    output = ConvertedRules()
    for located in locate_rules(ET.parse(path).getroot()):
        if located.element.find(".//unify") is not None:
            output.dropped.append(
                DroppedRule(
                    rule=located.label,
                    variant="all",
                    category="ROLE_RULE",
                    reason="needs unification, which is not supported",
                    message="",
                )
            )
            continue
        try:
            output.kept.append(_convert_role_rule(located))
        except (RuleFormatError, KeyError, ValueError) as error:
            raise RuleFormatError(f"{located.label}: {error}") from error
    return output


def to_json_lines(rows: Iterable[dict[str, JsonValue]]) -> list[str]:
    """Return each row as one line of JSON."""
    return [json.dumps(row, ensure_ascii=False) for row in rows]
