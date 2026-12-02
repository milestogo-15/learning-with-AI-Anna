"""Indexed local search over canonical Alar entries and definitions."""

from contextlib import closing
import sqlite3
from time import perf_counter_ns

from alar_transliteration import ROMAN_RANK, has_kannada, normalized_native, normalized_roman
from build_search_index import (CORPUS_PATH, INDEX_PATH, INDEX_VERSION, database_uri, english_tokens,
                                fuzzy_eligible, sha256, signatures)


def one_edit(left, right):
    """One insertion, deletion, substitution, or adjacent transposition."""
    if left == right or abs(len(left) - len(right)) > 1:
        return False
    if len(left) != len(right):
        short, long = sorted((left, right), key=len)
        index = next((i for i, c in enumerate(short) if c != long[i]), len(short))
        return short[index:] == long[index + 1:]
    changed = [i for i, (a, b) in enumerate(zip(left, right)) if a != b]
    return len(changed) == 1 or (len(changed) == 2 and changed[1] == changed[0] + 1
                                 and left[changed[0]:changed[1] + 1] == right[changed[0]:changed[1] + 1][::-1])


def placeholders(items):
    return ','.join('?' for _ in items)


def language_for(query, language):
    return ("kn" if has_kannada(query) else "en") if language == "auto" else language


class Dictionary:
    def __init__(self, corpus=CORPUS_PATH, index=INDEX_PATH, *, use_english_aliases=True):
        self.corpus = corpus
        self.index = index
        self.use_english_aliases = use_english_aliases
        with closing(self.connect()) as db:
            metadata = dict(db.execute("SELECT key, value FROM metadata"))
            if metadata.get("search_index_version") != str(INDEX_VERSION) or metadata.get("corpus_db_sha256") != sha256(corpus):
                raise ValueError("Run build_search_index.py for this corpus version")
            self.source = dict(db.execute("""SELECT name, author, copyright_notice, repository, commit_sha,
                                             yaml_sha256, license, license_uri FROM corpus.source""").fetchone())
            self.stats = {
                "entries": int(metadata["entries"]),
                "definition_occurrences": db.execute("SELECT count(*) FROM corpus.definition").fetchone()[0],
                "indexed_english_senses": int(metadata["indexed_english_senses"]),
                "generated_roman_displays": int(metadata["roman_displays"]),
                "validated_roman_displays": 0,
                "english_lookup_aliases": int(metadata["english_aliases"]),
                "search_index_version": INDEX_VERSION,
                "source": self.source,
            }

    def connect(self):
        db = sqlite3.connect(database_uri(self.index), uri=True)
        try:
            db.execute("ATTACH DATABASE ? AS corpus", (database_uri(self.corpus),))
        except sqlite3.Error:
            db.close()
            raise
        db.row_factory = sqlite3.Row
        return db

    def records(self, db, matches, pos=None):
        if not matches:
            return []
        ids = tuple(matches)
        fields = db.execute(f"""SELECT e.id, e.word, e.phone, r.roman, r.method FROM corpus.entry e
                               LEFT JOIN main.roman_display r ON r.entry_id = e.id
                               WHERE e.id IN ({placeholders(ids)})""", ids)
        entries = {}
        for entry_id, headword, phone, roman, method in fields:
            match_type, matched_form, ordinal = matches[entry_id]
            entries[entry_id] = dict(entry_id=entry_id, headword=headword, alar_phone=phone,
                                    roman_kannada=roman, transliteration_method=method,
                                    transliteration_status="generated_unreviewed" if method else "unavailable",
                                    match_type=match_type, matched_form=matched_form,
                                    matched_definition_ordinal=ordinal, definitions=[], source=self.source)
        definitions = db.execute(f"""SELECT entry_id, ordinal, source_id, gloss, pos FROM corpus.definition
                                    WHERE entry_id IN ({placeholders(ids)}) AND (CAST(? AS text) IS NULL OR pos = ?)
                                    ORDER BY entry_id, ordinal""", (*ids, pos, pos))
        for entry_id, ordinal, source_id, text, part in definitions:
            entries[entry_id]["definitions"].append(dict(definition_id=source_id, ordinal=ordinal,
                                                          text=text, part_of_speech=part))
        return [entries[entry_id] for entry_id in ids if entry_id in entries]

    @staticmethod
    def form_matches(db, lane, key, limit, pos, prefix=False, raw_roman_query=None):
        predicate = "f.key >= ? AND f.key < ?" if prefix else "f.key = ?"
        args = (key, key + "\U0010ffff") if prefix else (key,)
        # Keep source phone before either generated keyboard key, then short-vowel alternatives.
        rank = " ".join(f"WHEN '{kind}' THEN {priority}" for kind, priority in ROMAN_RANK.items())
        prefix_length = "length(f.key)," if prefix else ""
        return db.execute(f"""SELECT f.entry_id, f.key, f.kind, e.phone FROM main.forms f
                            JOIN corpus.entry e ON e.id = f.entry_id
                            WHERE f.lane = ? AND {predicate}
                            AND (CAST(? AS text) IS NULL OR EXISTS (SELECT 1 FROM corpus.definition d
                                 WHERE d.entry_id = f.entry_id AND d.pos = ?))
                            ORDER BY (f.key <> ?), {prefix_length} CASE f.kind {rank} ELSE 0 END,
                            CASE WHEN e.phone = ? THEN 0 ELSE 1 END, f.key, e.source_ordinal LIMIT ?""",
                          (lane, *args, pos, pos, key, raw_roman_query, limit)).fetchall()

    @staticmethod
    def native_exact(db, query, limit, pos):
        return db.execute("""SELECT e.id FROM corpus.entry e WHERE e.word = ? AND
            (CAST(? AS text) IS NULL OR EXISTS (SELECT 1 FROM corpus.definition d WHERE d.entry_id = e.id AND d.pos = ?))
            ORDER BY e.source_ordinal LIMIT ?""", (query, pos, pos, limit)).fetchall()

    @staticmethod
    def term_matches(db, key, limit, pos, prefix=False):
        predicate = "key >= ? AND key < ?" if prefix else "key = ?"
        args = (key, key + "\U0010ffff") if prefix else (key,)
        return db.execute(f"""WITH ranked AS (
            SELECT entry_id, key, ordinal, prominence,
                   ROW_NUMBER() OVER (PARTITION BY entry_id ORDER BY (key <> ?), prominence, key, ordinal) AS position
            FROM main.english_term WHERE {predicate} AND (CAST(? AS text) IS NULL OR pos = ?))
            SELECT entry_id, key, ordinal FROM ranked WHERE position = 1
            ORDER BY (key <> ?), prominence, key, entry_id, ordinal LIMIT ?""", (key, *args, pos, pos, key, limit)).fetchall()

    @staticmethod
    def fts_matches(db, expression, limit, pos):
        return db.execute("""SELECT s.entry_id, s.ordinal FROM english_fts
            JOIN english_sense s ON s.id = english_fts.rowid
            WHERE english_fts MATCH ? AND (? IS NULL OR s.pos = ?)
            ORDER BY english_fts.rank, english_fts.rowid LIMIT ?""", (expression, pos, pos, min(limit * 24, 600))).fetchall()

    def alias_matches(self, db, key, limit, pos, prefix=False):
        if not self.use_english_aliases:
            return []
        predicate = "key >= ? AND key < ?" if prefix else "key = ?"
        args = (key, key + "\U0010ffff") if prefix else (key,)
        return db.execute(f"""SELECT entry_id, key, ordinal FROM main.english_alias WHERE {predicate}
                              AND (CAST(? AS text) IS NULL OR pos = ?) ORDER BY key, entry_id, ordinal LIMIT ?""",
                          (*args, pos, pos, limit)).fetchall()

    @staticmethod
    def fuzzy_forms(db, lane, key):
        if not fuzzy_eligible(lane, key):
            return []
        candidates = tuple(signatures(key))
        rows = db.execute(f"""SELECT key FROM fuzzy_key WHERE lane = ?
                             AND signature IN ({placeholders(candidates)}) AND key <> ?
                             GROUP BY key ORDER BY key LIMIT 256""", (lane, *candidates, key)).fetchall()
        return [row[0] for row in rows if one_edit(key, row[0])][:24]

    def matches(self, db, query, lane, mode, limit, pos):
        matches = {}
        if lane == "kn":
            key = normalized_native(query)
            for (entry_id,) in self.native_exact(db, query, limit, pos):
                matches[entry_id] = ("exact_headword", query, None)
            if mode != "exact" and len(matches) < limit:
                for entry_id, form, _, _ in self.form_matches(db, lane, key, limit, pos):
                    matches.setdefault(entry_id, ("normalized_headword", form, None))
        elif lane == "roman":
            key = normalized_roman(query)
            for entry_id, form, kind, phone in self.form_matches(db, lane, key, limit, pos, raw_roman_query=query):
                if mode == "exact" and kind != "source_phone":
                    continue
                match_type = ("exact_phone" if phone == query else "normalized_phone") if kind == "source_phone" else kind
                matches[entry_id] = (match_type, form, None)
        else:
            tokens = english_tokens(query)
            key = ' '.join(tokens)
            if not key:
                return {}
            if mode != "exact":
                for entry_id, form, ordinal in self.alias_matches(db, key, limit, pos):
                    matches[entry_id] = ("english_lookup_alias", form, ordinal)
            for entry_id, form, ordinal in self.term_matches(db, key, limit, pos):
                matches.setdefault(entry_id, ("english_gloss_term", form, ordinal))
            if mode != "exact" and len(matches) < limit:
                expression = f'"{key}"'
                for entry_id, ordinal in self.fts_matches(db, expression, limit, pos):
                    matches.setdefault(entry_id, ("english_gloss_fts", key, ordinal))
                if len(tokens) > 1 and len(matches) < limit:
                    expression = ' AND '.join(f'"{token}"' for token in tokens)
                    for entry_id, ordinal in self.fts_matches(db, expression, limit, pos):
                        matches.setdefault(entry_id, ("english_gloss_terms_fts", key, ordinal))

        if not matches and mode in {"auto", "fuzzy"}:
            for form in self.fuzzy_forms(db, lane, key):
                if lane == "en":
                    for entry_id, _, ordinal in self.alias_matches(db, form, limit, pos):
                        matches.setdefault(entry_id, ("fuzzy_english_alias", form, ordinal))
                    for entry_id, _, ordinal in self.term_matches(db, form, limit, pos):
                        matches.setdefault(entry_id, ("fuzzy_english_term", form, ordinal))
                else:
                    for entry_id, _, _, _ in self.form_matches(db, lane, form, limit, pos):
                        matches.setdefault(entry_id, ("fuzzy_headword" if lane == "kn" else "fuzzy_roman", form, None))
                if len(matches) >= limit:
                    break
        return dict(list(matches.items())[:limit])

    def search(self, query, language="auto", mode="auto", limit=10, pos=None):
        start = perf_counter_ns()
        lane = language_for(query, language)
        with closing(self.connect()) as db:
            matches = self.matches(db, query, lane, mode, limit, pos)
            results = self.records(db, matches, pos)
        return dict(query=query, language=lane, mode=mode, results=results,
                    elapsed_ms=round((perf_counter_ns() - start) / 1_000_000, 3))

    def word(self, entry_id):
        with closing(self.connect()) as db:
            return next(iter(self.records(db, {entry_id: ("entry_id", None, None)})), None)

    def suggest(self, query, language="auto", limit=10, pos=None):
        start = perf_counter_ns()
        lane = language_for(query, language)
        key = {"kn": normalized_native, "roman": normalized_roman,
               "en": lambda text: ' '.join(english_tokens(text))}[lane](query)
        candidates = {}
        with closing(self.connect()) as db:
            if key and lane == "en":
                for entry_id, form, ordinal in self.alias_matches(db, key, limit, pos, prefix=True):
                    candidates.setdefault(entry_id, ("english_alias_prefix", form, ordinal))
                for entry_id, form, ordinal in self.term_matches(db, key, limit, pos, prefix=True):
                    candidates.setdefault(entry_id, ("english_term_prefix", form, ordinal))
            elif key:
                for entry_id, form, _, _ in self.form_matches(db, lane, key, limit * 3, pos, prefix=True):
                    candidates.setdefault(entry_id, ("headword_prefix" if lane == "kn" else "roman_prefix", form, None))
            results = self.records(db, dict(list(candidates.items())[:limit]), pos)
        return dict(query=query, language=lane, mode="prefix", results=results,
                    elapsed_ms=round((perf_counter_ns() - start) / 1_000_000, 3))
