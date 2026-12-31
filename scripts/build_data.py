"""Prepare all data for the grammar checker.

Usage:
    python scripts/build_data.py          check the sources, then build
    python scripts/build_data.py --fetch  also download missing sources
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path

from dataprep import rules, sentences, sources, webster, words
from dataprep.selection import Selection

logger = logging.getLogger("build_data")

PROJECT_DIR = Path(__file__).resolve().parent.parent
SOURCES_DIR = PROJECT_DIR / "data" / "sources"
OUTPUT_DIR = PROJECT_DIR / "data" / "processed"
SELECTION_PATH = PROJECT_DIR / "rules" / "selection.json"


def build_words(languagetool_dir: Path, treebank_dir: Path, output_dir: Path) -> None:
    """Write every word list to ``output_dir``."""
    resource = languagetool_dir / "resource"
    rules_dir = languagetool_dir / "rules"
    tables = {
        "word-forms.tsv": (("form", "lemma", "tag"), words.read_word_forms(resource)),
        "never-suggested.tsv": (
            ("form", "lemma", "tag"),
            words.read_never_suggested(resource),
        ),
        "role-counts.tsv": (
            ("word", "tag", "count"),
            words.read_role_counts(treebank_dir / "en_ewt-ud-train.conllu"),
        ),
        "word-frequency.tsv": (
            ("word", "level"),
            words.read_word_frequencies(languagetool_dir / "hunspell"),
        ),
        "countability.tsv": (("noun", "kind"), words.read_countability(resource)),
        "articles.tsv": (("word", "article", "case"), words.read_articles(rules_dir)),
        "us-gb.tsv": (("american", "british"), words.read_us_gb(resource)),
        "replacements.tsv": (
            ("variant", "wrong", "suggestions"),
            words.read_replacements(rules_dir),
        ),
        "contractions.tsv": (
            ("wrong", "suggestions"),
            words.read_contractions(rules_dir),
        ),
        "multiwords.tsv": (("phrase", "tag"), words.read_multiwords(resource)),
    }
    for name, (header, rows) in tables.items():
        logger.info(
            "%s: %d rows", name, words.write_tsv(output_dir / name, header, rows)
        )

    lists = {
        "proper-names.txt": set(words.data_lines(resource / "specific_case.txt")),
        "spelling-variants.txt": {
            "\t".join(group) for group in words.read_spelling_variants(rules_dir)
        },
    }
    for variant in words.VARIANTS:
        spelling = words.read_spelling(languagetool_dir / "hunspell", variant)
        lists[f"spelling-{variant}.txt"] = set(spelling.words)
        lists[f"spelling-phrases-{variant}.txt"] = set(spelling.phrases)
    for name, entries in lists.items():
        logger.info("%s: %d rows", name, words.write_lines(output_dir / name, entries))

    context_words = words.read_context_words(rules_dir)
    words.write_text(
        output_dir / "context-words.jsonl",
        rules.to_json_lines([dict(row) for row in context_words]),
    )
    logger.info("context-words.jsonl: %d rows", len(context_words))

    sentence_rules = sentences.read_sentence_rules(resource / "segment.srx")
    words.write_text(
        output_dir / "sentence-rules.jsonl", rules.to_json_lines(sentence_rules)
    )
    logger.info("sentence-rules.jsonl: %d rules", len(sentence_rules))


def build_old_words(languagetool_dir: Path, dictionary: Path, output_dir: Path) -> None:
    """Write the words of 1913 that the modern lists do not have."""
    modern: set[str] = set()
    for variant in words.VARIANTS:
        spelling = words.read_spelling(languagetool_dir / "hunspell", variant)
        modern.update(word.lower() for word in spelling.words)
    rows = webster.read_old_words(
        dictionary.read_text(encoding="utf-8"), frozenset(modern)
    )
    count = words.write_tsv(output_dir / "old-words.tsv", webster.OldWord._fields, rows)
    logger.info("old-words.tsv: %d rows", count)


def build_rules(languagetool_dir: Path, selection: Selection, output_dir: Path) -> None:
    """Write the kept rules, the role rules and the list of dropped rules."""
    grammar = rules.ConvertedRules()
    rules_dir = languagetool_dir / "rules"
    rules.convert_grammar(rules_dir / "grammar.xml", None, selection, grammar)
    for variant in words.VARIANTS:
        path = rules_dir / variant / "grammar.xml"
        rules.convert_grammar(path, variant, selection, grammar)
    selection.check_all_used()

    roles = rules.convert_role_rules(
        languagetool_dir / "resource" / "disambiguation.xml"
    )
    words.write_text(
        output_dir / "grammar-rules.jsonl", rules.to_json_lines(grammar.kept)
    )
    words.write_text(output_dir / "role-rules.jsonl", rules.to_json_lines(roles.kept))
    dropped = grammar.dropped + roles.dropped
    words.write_tsv(
        output_dir / "dropped-rules.tsv", rules.DroppedRule._fields, dropped
    )
    logger.info("grammar-rules.jsonl: %d rules", len(grammar.kept))
    logger.info("role-rules.jsonl: %d rules", len(roles.kept))
    logger.info("dropped-rules.tsv: %d rules", len(dropped))


def main() -> None:
    """Check the sources and rebuild everything in ``data/processed``."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="Prepare the grammar checker's data.")
    parser.add_argument(
        "--fetch", action="store_true", help="download missing source files"
    )
    arguments = parser.parse_args()

    files = sources.load_manifest(SOURCES_DIR)
    if arguments.fetch:
        logger.info("Downloaded %d files", sources.fetch_missing(files))
    sources.verify(files)
    logger.info("All %d source files match their checksums", len(files))

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    languagetool_dir = SOURCES_DIR / "languagetool-5.9"
    build_words(languagetool_dir, SOURCES_DIR / "ud-english-ewt-2.11", OUTPUT_DIR)
    dictionary = SOURCES_DIR / "webster-1913" / "dictionary.txt"
    build_old_words(languagetool_dir, dictionary, OUTPUT_DIR)
    build_rules(languagetool_dir, Selection(SELECTION_PATH), OUTPUT_DIR)


if __name__ == "__main__":
    main()
