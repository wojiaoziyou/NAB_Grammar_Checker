"""Tests for the scripts that prepare the checker's data."""

from __future__ import annotations

import json
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from dataprep import rules, sentences, sources, webster, words
from dataprep.fsa import Cfsa2, FsaFormatError, decode_lemma
from dataprep.selection import Decision, Selection, SelectionError

PROJECT_DIR = Path(__file__).resolve().parents[2]
SOURCES_DIR = PROJECT_DIR / "data" / "sources"
LANGUAGETOOL_DIR = SOURCES_DIR / "languagetool-5.9"
KEEP = Decision(keep=True, reason="test")


def write_selection(path: Path, overrides: list[dict[str, object]]) -> Selection:
    """Create a selection that keeps GRAMMAR, drops STYLE and has ``overrides``."""
    path.write_text(
        json.dumps(
            {
                "categories": {
                    "GRAMMAR": {"keep": True, "reason": "grammar"},
                    "STYLE": {"keep": False, "reason": "style"},
                },
                "overrides": overrides,
            }
        ),
        encoding="utf-8",
    )
    return Selection(path)


def convert(xml: str) -> dict[str, rules.JsonValue]:
    """Convert a single rule given as XML text."""
    located = rules.LocatedRule(ET.fromstring(xml), None, "TEST", 1)
    return rules.convert_rule(located, "GRAMMAR", KEEP)


@pytest.fixture(scope="module")
def converted_rules() -> rules.ConvertedRules:
    """Return LanguageTool's main grammar file converted with the real decisions."""
    output = rules.ConvertedRules()
    selection = Selection(PROJECT_DIR / "rules" / "selection.json")
    path = LANGUAGETOOL_DIR / "rules" / "grammar.xml"
    rules.convert_grammar(path, None, selection, output)
    return output


def test_base_forms_are_decoded() -> None:
    """The stored codes turn irregular forms into their base forms."""
    assert decode_lemma("children", "D") == "child"
    assert decode_lemma("went", "Ego") == "go"
    assert decode_lemma("check", "A") == "check"
    with pytest.raises(FsaFormatError):
        decode_lemma("a", "Z")


def test_other_binary_formats_are_rejected() -> None:
    """A different file version must not be read as garbage words."""
    with pytest.raises(FsaFormatError):
        Cfsa2(b"\\fsa\x05\x00\x00\x00\x00")


def test_dictionary_applies_additions_and_removals() -> None:
    """The word list contains real forms, additions and no removed readings."""
    forms = set(words.read_word_forms(LANGUAGETOOL_DIR / "resource"))
    assert words.WordForm("went", "go", "VBD") in forms
    assert words.WordForm("n't", "not", "RB") in forms
    assert words.WordForm("aboves", "above", "NNS") not in forms


def test_spelling_differs_by_variant_and_allows_swear_words() -> None:
    """Each variant accepts its own spellings, and neither flags swear words."""
    american = words.read_spelling(LANGUAGETOOL_DIR / "hunspell", "en-US").words
    british = words.read_spelling(LANGUAGETOOL_DIR / "hunspell", "en-GB").words
    assert "color" in american and "colour" not in american
    assert "colour" in british and "color" not in british
    for spelling in (american, british):
        assert {"receive", "bullshit"} <= spelling
        assert not {"recieve", "teh", "alot"} & spelling


def test_common_words_have_higher_frequency_levels() -> None:
    """Both variants share one scale, and level 0 means "no data"."""
    levels = dict(words.read_word_frequencies(LANGUAGETOOL_DIR / "hunspell"))
    assert levels["the"] > levels["form"] > levels["locust"]
    assert levels["color"] > 0 and levels["colour"] > 0
    assert 0 not in levels.values()


def test_role_counts_ignore_split_and_empty_words(tmp_path: Path) -> None:
    """Only real words are counted, not their combined or implied forms."""
    path = tmp_path / "sample.conllu"
    rows = [
        ("1-2", "don't", "_"),
        ("1", "do", "VBP"),
        ("2", "n't", "RB"),
        ("2.1", "ghost", "NN"),
        ("3", "Do", "VB"),
        ("4", "do", "VB"),
    ]
    lines = ["\t".join((i, w, "_", "_", tag, *"_____")) for i, w, tag in rows]
    path.write_text("# text\n" + "\n".join(lines) + "\n", encoding="utf-8")
    assert words.read_role_counts(path) == [
        ("do", "VB", 2),
        ("do", "VBP", 1),
        ("n't", "RB", 1),
    ]


def test_articles_listed_twice_allow_both(tmp_path: Path) -> None:
    """A word in both lists accepts "a" and "an"."""
    (tmp_path / "det_a.txt").write_text("# note\nunion\nherb\n", encoding="utf-8")
    (tmp_path / "det_an.txt").write_text("herb\n*MBA\n", encoding="utf-8")
    assert words.read_articles(tmp_path) == [
        ("MBA", "an", "exact"),
        ("herb", "both", "any"),
        ("union", "a", "any"),
    ]


def test_sentence_rules_keep_their_order() -> None:
    """Exceptions such as "Dr." must come before the general full-stop rule."""
    path = LANGUAGETOOL_DIR / "resource" / "segment.srx"
    found = sentences.read_sentence_rules(path)
    title = next(i for i, rule in enumerate(found) if "Prof" in str(rule["before"]))
    general = next(
        i
        for i, rule in enumerate(found)
        if rule["break"] and str(rule["before"]).startswith(r"[\.!?")
    )
    assert not found[title]["break"]
    assert title < general


def test_rule_keeps_every_condition() -> None:
    """Conditions, highlights, suggestions and examples all survive."""
    rule = convert(
        """
        <rule id="TEST" name="test">
          <antipattern><token>so</token><example>so what</example></antipattern>
          <pattern>
            <token/>
            <marker><token postag="VB.*" postag_regexp="yes" skip="-1">go
              <exception scope="next">home</exception></token></marker>
            <or><token>a</token><token>b</token></or>
          </pattern>
          <message>Use <suggestion><match no="2" postag="VBZ"/></suggestion>.</message>
          <example correction="goes|went">He <marker>go</marker> a.</example>
          <example>He goes.</example>
          <example type="triggers_error">Known problem.</example>
        </rule>
        """
    )
    assert rule["pattern"] == {
        "textunits": [
            {},
            {
                "text": "go",
                "tag": "VB.*",
                "tag_regex": True,
                "skip": -1,
                "exceptions": [{"text": "home", "scope": "next"}],
            },
            {"or": [{"text": "a"}, {"text": "b"}]},
        ],
        "marker": [1, 2],
    }
    assert rule["not_when"] == [{"textunits": [{"text": "so"}]}]
    assert rule["message"] == [
        "Use ",
        {"suggestion": [{"match": {"textunit": 2, "postag": "VBZ"}}]},
        ".",
    ]
    assert rule["examples"] == {
        "wrong": [
            {"text": "He go a.", "marker": [3, 5], "corrections": ["goes", "went"]}
        ],
        "right": ["He goes."],
    }


@pytest.mark.parametrize(
    "pattern",
    [
        '<token surprise="yes">a</token>',
        "<token>a</token><unify/>",
        "<or><marker><token>a</token></marker></or>",
    ],
)
def test_unknown_conditions_stop_the_build(pattern: str) -> None:
    """A condition the converter cannot express must never be ignored."""
    with pytest.raises(rules.RuleFormatError):
        convert(
            f'<rule id="T" name="t"><pattern>{pattern}</pattern>'
            "<message>m</message></rule>"
        )


def test_no_textunit_is_lost(converted_rules: rules.ConvertedRules) -> None:
    """The kept rules have exactly as many words as the original XML."""

    def count(item: dict[str, rules.JsonValue]) -> int:
        """Count the text units at one position of a pattern."""
        options = item.get("and", item.get("or"))
        return 1 if options is None else len(options)

    kept = {rule["id"]: rule for rule in converted_rules.kept}
    root = ET.parse(LANGUAGETOOL_DIR / "rules" / "grammar.xml").getroot()
    compared = 0
    for category in root.iter("category"):
        for located in rules.locate_rules(category):
            rule = kept.get(located.label)
            pattern = located.element.find("pattern")
            if rule is None or pattern is None:
                continue
            expected = len(list(pattern.iter("token")))
            assert sum(map(count, rule["pattern"]["textunits"])) == expected
            compared += 1
    assert compared > 4000


def test_kept_rules_can_be_tested(converted_rules: rules.ConvertedRules) -> None:
    """Every kept rule has something to flag and something to leave alone."""
    for rule in converted_rules.kept:
        assert rule["examples"]["wrong"], rule["id"]
        assert rules.has_right_example(rule), rule["id"]


def test_reviewed_rules_match_the_decisions(
    converted_rules: rules.ConvertedRules,
) -> None:
    """Exactly the 13 "Semantics" rules the developer approved are kept."""
    kept = [r["id"] for r in converted_rules.kept if r["category"] == "SEMANTICS"]
    assert sorted(kept) == sorted(
        [f"ORDINAL_NUMBER_SUFFIX[{number}]" for number in range(1, 6)]
        + [f"PH_D[{number}]" for number in range(1, 4)]
        + [f"BACHELOR_ABBR[{number}]" for number in (1, 2, 4)]
        + ["APOSTROPHE_UPPERCASE_LETTER[1]", "BOTH_ENUM[1]"]
    )


def test_overrides_win_and_off_rules_stay_off(tmp_path: Path) -> None:
    """An override beats its category, and rules shipped switched off are dropped."""
    selection = write_selection(
        tmp_path / "selection.json",
        [{"ids": ["A"], "numbers": [2], "keep": True, "reason": "approved"}],
    )
    assert not selection.decide("A", 1, "STYLE", None, None).keep
    assert selection.decide("A", 2, "STYLE", None, "off").keep
    assert not selection.decide("B", 1, "GRAMMAR", None, "off").keep
    assert selection.decide("B", 1, "GRAMMAR", None, None).keep
    with pytest.raises(SelectionError):
        selection.decide("C", 1, "NEW_CATEGORY", None, None)


def test_strict_mode_rules_count_as_off() -> None:
    """Rules that LanguageTool only runs in strict mode are off by default."""
    rule = ET.fromstring('<rule tags="picky"/>')
    assert rules.why_off(rule, None) is not None
    assert rules.why_off(ET.fromstring("<rule/>"), rule) is not None
    switched_on = ET.fromstring('<rule default="on"/>')
    assert rules.why_off(switched_on, ET.fromstring('<g default="off"/>')) is None


def test_misspelled_override_is_reported(tmp_path: Path) -> None:
    """An override that matches nothing stops the build."""
    selection = write_selection(
        tmp_path / "selection.json",
        [{"ids": ["TYPO_IN_ID"], "keep": True, "reason": "approved"}],
    )
    selection.decide("REAL_ID", 1, "GRAMMAR", None, None)
    with pytest.raises(SelectionError, match="TYPO_IN_ID"):
        selection.check_all_used()


def test_changed_or_missing_sources_are_reported(tmp_path: Path) -> None:
    """The build stops if a source is not the exact pinned version."""
    path = tmp_path / "list.txt"
    path.write_bytes(b"original")
    file = sources.SourceFile(path, "https://example.org", sources.sha256_of(path))
    sources.verify((file,))
    path.write_bytes(b"edited")
    with pytest.raises(sources.SourceError, match="changed"):
        sources.verify((file,))
    path.unlink()
    with pytest.raises(sources.SourceError, match="missing"):
        sources.verify((file,))


WEBSTER = """MOISTY
Moist"y, a.

Defn: Moist. [Obs.]

NORFOLK
Nor"folk, n.

Defn: A county.

YCLEPED
Y*cleped", p. p. Etym: [AS. geclipod.]

Defn: Called; named; -- obsolete, except in archaic writings. [Spelt also
yclept.]

GUARA
Gua"ra, n. (Zool.)
(a) The scarlet ibis. See Ibis.
(b) A wild dog.

HUNT
Hunt, v. t.

1. To chase, esp. for food. Shak.
To hunt a deer. Milton.

HUNT; HUNTE
Hunt, n.

Defn: A hunter. [Obs.] Chaucer.
"""


def test_old_words_have_a_label_and_a_short_meaning() -> None:
    """Quotations, authors and labels do not belong to the meaning."""
    found = {row.word: row for row in webster.read_old_words(WEBSTER, frozenset())}
    assert found["moisty"] == ("moisty", "a", "obsolete", "Moist")
    assert found["guara"].definition == "The scarlet ibis"
    assert found["hunt"].definition == "To chase, esp. for food"
    assert found["hunt"].kinds == "v n"
    assert found["yclept"].definition == found["ycleped"].definition


def test_old_words_leave_out_modern_words_and_names() -> None:
    """Names are printed in capitals like all words, so only the list knows them."""
    modern = frozenset({"norfolk", "hunt"})
    found = [row.word for row in webster.read_old_words(WEBSTER, modern)]
    assert found == ["guara", "hunte", "moisty", "ycleped", "yclept"]
