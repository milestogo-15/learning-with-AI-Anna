"""PostgreSQL storage for the hosted Alar API."""

from contextlib import closing
from string import ascii_lowercase
import unicodedata

import psycopg

from alar_retrieval import Dictionary
from build_search_index import CORPUS_COMMIT, CORPUS_HASH, english_tokens, fuzzy_eligible


KANNADA_CHARACTERS = ''.join(
    char for char in map(chr, range(0x0C80, 0x0D00)) if unicodedata.category(char)[0] in "LM"
)
HOSTED_INDEX_VERSION = 1
SOURCE_COLUMNS = ("name", "author", "copyright_notice", "repository", "commit_sha",
                  "yaml_sha256", "license", "license_uri")


class DictionaryUnavailable(RuntimeError):
    """A missing connection setting or incompatible database."""


class PostgresConnection:
    def __init__(self, dsn):
        # Supavisor transaction mode does not support prepared statements.
        self.raw = psycopg.connect(dsn, autocommit=True, prepare_threshold=None, connect_timeout=5)

    def execute(self, sql, parameters=None):
        # Shared query templates use SQLite's two namespaces and qmark binds.
        sql = sql.replace("corpus.", "alar.").replace("main.", "alar.").replace("?", "%s")
        return self.raw.execute(sql, parameters)

    def close(self):
        self.raw.close()


def one_edit_variants(key, alphabet):
    for offset in range(len(key) + 1):
        left, right = key[:offset], key[offset:]
        yield from (left + letter + right for letter in alphabet)
        if right:
            yield left + right[1:]
            yield from (left + letter + right[1:] for letter in alphabet if letter != right[0])
        if len(right) >= 2 and right[0] != right[1]:
            yield left + right[1] + right[0] + right[2:]


class PostgresDictionary(Dictionary):
    def __init__(self, dsn):
        self.dsn = dsn
        self.use_english_aliases = True
        with closing(self.connect()) as db:
            metadata = dict(db.raw.execute("SELECT key, value FROM alar.metadata"))
            row = db.raw.execute(f"SELECT {', '.join(SOURCE_COLUMNS)} FROM alar.source").fetchone()
        if (metadata.get("hosted_index_version") != str(HOSTED_INDEX_VERSION) or row is None
                or row[4:6] != (CORPUS_COMMIT, CORPUS_HASH)):
            raise DictionaryUnavailable("Incompatible Alar data in the database")
        self.source = dict(zip(SOURCE_COLUMNS, row))
        self.stats = {
            "entries": int(metadata["entries"]),
            "definition_occurrences": int(metadata["definition_occurrences"]),
            "indexed_english_senses": int(metadata["indexed_english_senses"]),
            "generated_roman_displays": int(metadata["roman_displays"]),
            "validated_roman_displays": 0,
            "english_lookup_aliases": int(metadata["english_aliases"]),
            "search_index_version": HOSTED_INDEX_VERSION,
            "source": self.source,
        }

    def connect(self):
        return PostgresConnection(self.dsn)

    @staticmethod
    def fts_matches(db, expression, limit, pos):
        tokens = ' '.join(english_tokens(expression.replace(' AND ', ' ')))
        query_function = "plainto_tsquery" if ' AND ' in expression else "phraseto_tsquery"
        return db.raw.execute(f"""WITH query AS (SELECT {query_function}('english'::regconfig, %s) AS value)
            SELECT d.entry_id, d.ordinal FROM alar.definition AS d CROSS JOIN query
            WHERE left(ltrim(d.gloss), 1) <> '=' AND d.gloss <> ''
              AND (CAST(%s AS text) IS NULL OR d.pos = %s) AND d.english_vector @@ query.value
            ORDER BY ts_rank_cd(d.english_vector, query.value, 32) DESC, d.entry_id, d.ordinal LIMIT %s""",
                              (tokens, pos, pos, min(limit * 24, 600))).fetchall()

    @staticmethod
    def fuzzy_forms(db, lane, key):
        if not fuzzy_eligible(lane, key):
            return []
        alphabet = KANNADA_CHARACTERS if lane == "kn" else ascii_lowercase
        candidates = sorted(set(one_edit_variants(key, alphabet)))
        if lane == "en":
            rows = db.raw.execute("""SELECT key FROM alar.english_term WHERE key = ANY(%s)
                UNION SELECT key FROM alar.english_alias WHERE key = ANY(%s)
                ORDER BY key LIMIT 24""", (candidates, candidates)).fetchall()
        else:
            rows = db.raw.execute("""SELECT DISTINCT key FROM alar.forms
                WHERE lane = %s AND key = ANY(%s) ORDER BY key LIMIT 24""", (lane, candidates)).fetchall()
        return [row[0] for row in rows]
