"""Build the derivative search index from the verified Step 1 SQLite database."""

import argparse
from contextlib import closing
from hashlib import file_digest
import json
import os
from pathlib import Path
import re
import sqlite3
import unicodedata
from uuid import uuid4

from alar_transliteration import ASCII, has_kannada, normalized_native, roman_keys


ROOT = Path(__file__).resolve().parent
CORPUS_PATH = ROOT / "alar.sqlite3"
INDEX_PATH = ROOT / "alar_search.sqlite3"
ALIAS_PATH = ROOT / "english_lookup_aliases.json"
INDEX_VERSION = 2
CORPUS_COMMIT = "8651ccf8e92184ca17e234eeb6c947d8d52dd5c4"
CORPUS_HASH = "9242a255d166736b81eec1035fddcaa6f5a4af76fdaf33e53784ff2aba891294"
ENGLISH_TOKEN = re.compile(r"[a-z0-9]+")
LABEL = re.compile(r"[a-z0-9]+(?:[ '-][a-z0-9]+){0,4}\Z", re.I | re.ASCII)
LEADING_TAG = re.compile(r"^(?:\([^()]{1,24}\)\s*)+")
LEADING_ARTICLE = re.compile(r"^(?:a |an |the |to )")
FUZZY_MIN = {"en": 5, "kn": 4, "roman": 5}
FUZZY_MAX = 24

SCHEMA = """
CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE roman_display (entry_id INTEGER PRIMARY KEY, roman TEXT NOT NULL, method TEXT NOT NULL);
CREATE TABLE forms (
    lane TEXT NOT NULL, key TEXT NOT NULL, entry_id INTEGER NOT NULL, kind TEXT NOT NULL,
    PRIMARY KEY (lane, key, entry_id)
) WITHOUT ROWID;
CREATE TABLE english_sense (
    id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, ordinal INTEGER NOT NULL, pos TEXT NOT NULL
);
CREATE TABLE english_term (
    key TEXT NOT NULL, entry_id INTEGER NOT NULL, ordinal INTEGER NOT NULL, pos TEXT NOT NULL,
    prominence INTEGER NOT NULL, PRIMARY KEY (key, entry_id, ordinal)
) WITHOUT ROWID;
CREATE TABLE english_alias (
    key TEXT NOT NULL, entry_id INTEGER NOT NULL, ordinal INTEGER NOT NULL, pos TEXT NOT NULL,
    PRIMARY KEY (key, entry_id, ordinal)
) WITHOUT ROWID;
CREATE VIRTUAL TABLE english_fts USING fts5(gloss, content='', tokenize='porter unicode61');
CREATE TABLE fuzzy_key (
    lane TEXT NOT NULL, signature TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (lane, signature, key)
) WITHOUT ROWID;
"""


def database_uri(path):
    return Path(path).resolve().as_uri() + "?mode=ro"


def sha256(path):
    with Path(path).open("rb") as handle:
        return file_digest(handle, "sha256").hexdigest()


def english_tokens(text):
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return ENGLISH_TOKEN.findall("".join(char for char in decomposed if not unicodedata.combining(char)))


def gloss_labels(gloss):
    """Recognize short glosses, dash labels, and trailing synonyms in source punctuation."""
    gloss = LEADING_TAG.sub("", gloss.strip()).casefold()
    blocks = gloss.strip(". ").split(";")
    first, last = blocks[0].strip(), blocks[-1].strip()
    lead = re.split(r"\s[-–—]\s|:\s", first, maxsplit=1)
    segments = [(first, 0)] if len(blocks) == 1 else [(last, 2)]
    if len(lead) == 2:
        segments.insert(0, (lead[0], 1))
    labels = {}
    for segment, prominence in segments:
        if not LABEL.fullmatch(segment):
            continue
        token_key = " ".join(english_tokens(segment))
        labels.setdefault(token_key, prominence)
        stripped = LEADING_ARTICLE.sub("", token_key)
        if stripped != token_key:
            labels.setdefault(stripped, prominence + 1)
    return labels


def fuzzy_eligible(lane, key):
    if not FUZZY_MIN[lane] <= len(key) <= FUZZY_MAX or not key or not all(c.isalpha() or (lane == "kn" and has_kannada(c)) for c in key):
        return False
    return has_kannada(key) if lane == "kn" else bool(ASCII.fullmatch(key))


def signatures(key):
    return sorted({key} | {key[:index] + key[index + 1:] for index in range(len(key))})


def require_corpus(db):
    row = db.execute("SELECT commit_sha, yaml_sha256 FROM source").fetchone()
    if row != (CORPUS_COMMIT, CORPUS_HASH):
        raise ValueError("The database source does not match the verified Alar pin")
    if db.execute("PRAGMA quick_check").fetchone() != ("ok",):
        raise ValueError("The canonical dictionary failed SQLite quick_check")


def populate_index(db, corpus):
    entries = 0
    for entry_id, word, phone in corpus.execute("SELECT id, word, phone FROM entry ORDER BY id"):
        display, method, aliases = roman_keys(word, phone)
        db.execute("INSERT INTO forms VALUES ('kn', ?, ?, 'normalized_headword')", (normalized_native(word), entry_id))
        db.executemany("INSERT INTO forms VALUES ('roman', ?, ?, ?)",
                       ((key, entry_id, kind) for key, kind in aliases.items()))
        if display is not None:
            db.execute("INSERT INTO roman_display VALUES (?, ?, ?)", (entry_id, display, method))
        entries += 1

    senses = 0
    definitions = corpus.execute("SELECT entry_id, ordinal, gloss, pos FROM definition ORDER BY entry_id, ordinal")
    for entry_id, ordinal, gloss, pos in definitions:
        if not gloss.strip() or gloss.lstrip().startswith("="):
            continue
        senses += 1
        db.execute("INSERT INTO english_sense VALUES (?, ?, ?, ?)", (senses, entry_id, ordinal, pos))
        db.execute("INSERT INTO english_fts(rowid, gloss) VALUES (?, ?)", (senses, gloss))
        db.executemany("INSERT INTO english_term VALUES (?, ?, ?, ?, ?)", (
            (key, entry_id, ordinal, pos, priority) for key, priority in gloss_labels(gloss).items()
        ))

    aliases = json.loads(ALIAS_PATH.read_text(encoding="utf-8"))
    for alias in aliases:
        actual = corpus.execute("""SELECT e.word, d.source_id, d.gloss, d.pos
                                   FROM entry e JOIN definition d ON d.entry_id = e.id
                                   WHERE e.id = ? AND d.ordinal = ?""", (alias["entry_id"], alias["ordinal"])).fetchone()
        if (actual is None or actual[:2] != (alias["headword"], alias["definition_id"])
                or actual[2].lstrip().startswith("=") or not re.search(alias["cue"], actual[2], re.I)):
            raise ValueError(f"Unverified English lookup alias {alias['term']!r}")
        db.execute("INSERT INTO english_alias VALUES (?, ?, ?, ?)",
                   (alias["term"], alias["entry_id"], alias["ordinal"], actual[3]))

    keys = db.execute("""SELECT DISTINCT lane, key FROM forms
                         UNION ALL SELECT 'en', key FROM (SELECT key FROM english_term UNION SELECT key FROM english_alias)""")
    db.executemany("INSERT INTO fuzzy_key VALUES (?, ?, ?)", (
        (lane, signature, key) for lane, key in keys if fuzzy_eligible(lane, key)
        for signature in signatures(key)
    ))
    db.execute("INSERT INTO english_fts(english_fts) VALUES ('optimize')")
    db.execute("INSERT INTO english_fts(english_fts) VALUES ('integrity-check')")
    return {"entries": entries, "indexed_english_senses": senses,
            "roman_displays": db.execute("SELECT count(*) FROM roman_display").fetchone()[0],
            "english_term_rows": db.execute("SELECT count(*) FROM english_term").fetchone()[0],
            "english_aliases": len(aliases),
            "fuzzy_rows": db.execute("SELECT count(*) FROM fuzzy_key").fetchone()[0]}


def build_index(corpus_path, index_path):
    corpus_path, index_path = Path(corpus_path).resolve(), Path(index_path).resolve()
    if corpus_path == index_path:
        raise ValueError("Use a separate path for the derived search index")
    if index_path.exists():
        with closing(sqlite3.connect(database_uri(index_path), uri=True)) as old:
            if not old.execute("SELECT 1 FROM metadata WHERE key = 'search_index_version'").fetchone():
                raise ValueError("Destination is not an Alar search index")
    digest = sha256(corpus_path)
    staging = index_path.with_name(f".{index_path.name}.{uuid4().hex}.staged")
    index_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with closing(sqlite3.connect(database_uri(corpus_path), uri=True)) as corpus, closing(sqlite3.connect(staging)) as db:
            require_corpus(corpus)
            db.executescript(SCHEMA)
            with db:
                counts = populate_index(db, corpus)
                if digest != sha256(corpus_path):
                    raise ValueError("Corpus changed during index creation")
                metadata = {"search_index_version": INDEX_VERSION, "corpus_db_sha256": digest, **counts}
                db.executemany("INSERT INTO metadata VALUES (?, ?)", metadata.items())
            if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise ValueError("Search index integrity check failed")
        os.replace(staging, index_path)
    finally:
        staging.unlink(missing_ok=True)
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus", type=Path, default=CORPUS_PATH)
    parser.add_argument("--index", type=Path, default=INDEX_PATH)
    args = parser.parse_args()
    try:
        print(json.dumps(build_index(args.corpus, args.index), indent=2))
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, f"Index build failed: {error}\n")
