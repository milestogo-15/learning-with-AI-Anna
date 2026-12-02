"""End-to-end FastAPI tests using only a local loopback HTTP connection."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
import socket
from threading import Thread
from time import monotonic, sleep
import unittest
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener
import unicodedata

import uvicorn

from alar_retrieval import one_edit
from alar_transliteration import roman_keys, script_roman
from build_search_index import english_tokens
from main import app


PREFIX = "/api/v1/dictionary"


class DictionaryHTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.listener = socket.socket()
        cls.addClassCleanup(cls.listener.close)
        cls.listener.bind(("127.0.0.1", 0))
        cls.base = f"http://127.0.0.1:{cls.listener.getsockname()[1]}"
        cls.server = uvicorn.Server(uvicorn.Config(app, log_level="error", access_log=False, lifespan="on"))
        cls.worker = Thread(target=cls.server.run, kwargs={"sockets": [cls.listener]}, daemon=True)
        cls.worker.start()
        cls.addClassCleanup(cls.stop_server)
        deadline = monotonic() + 12
        while cls.worker.is_alive() and not cls.server.started and monotonic() < deadline:
            sleep(0.05)
        if not cls.server.started:
            raise RuntimeError("Local Uvicorn did not start")

    @classmethod
    def stop_server(cls):
        cls.server.should_exit = True
        cls.worker.join(timeout=5)

    @classmethod
    def request(cls, path, parameters=None, data=None):
        url = cls.base + path
        if parameters:
            url += "?" + urlencode(parameters)
        body = json.dumps(data).encode("utf-8") if data is not None else None
        opener = build_opener(ProxyHandler({}))
        request = Request(url, data=body, headers={"Content-Type": "application/json"} if body else {})
        try:
            response = opener.open(request, timeout=10)
        except HTTPError as http_error:
            response = http_error
        with closing(response):
            raw = response.read()
            document = json.loads(raw) if response.headers.get_content_type() == "application/json" else raw.decode()
            return response.code, response.headers, document

    def lookup(self, query, language="auto", **params):
        code, headers, body = self.request(PREFIX + "/search", dict(query=query, language=language, **params))
        self.assertEqual(200, code, body)
        self.assertGreaterEqual(body["elapsed_ms"], 0)
        self.assertIn("Server-Timing", headers)
        return body["results"]

    def test_health_stats_openapi_and_swagger(self):
        code, headers, health = self.request("/health")
        self.assertEqual((200, {"status": "ok"}), (code, health))
        self.assertRegex(headers["X-Request-ID"], r"^[a-f0-9]{32}$")
        code, _, stats = self.request(PREFIX + "/stats")
        self.assertEqual(200, code)
        self.assertEqual((156672, 247674, 207932), (stats["entries"], stats["definition_occurrences"], stats["indexed_english_senses"]))
        self.assertEqual(0, stats["validated_roman_displays"])
        self.assertEqual("ODbL-1.0", stats["source"]["license"])
        code, _, docs = self.request("/docs")
        self.assertEqual(200, code)
        self.assertIn("Swagger UI", docs)
        code, _, schema = self.request("/openapi.json")
        self.assertEqual(200, code)
        self.assertEqual({"/health", *(PREFIX + tail for tail in ("/search", "/stats", "/suggest", "/words/{id}", "/batch-lookup"))}, set(schema["paths"]))
        api_error = schema["paths"][PREFIX + "/search"]["get"]["responses"]["422"]
        self.assertEqual("#/components/schemas/ErrorResponse", api_error["content"]["application/json"]["schema"]["$ref"])

    def test_native_exact_preserves_homographs_and_sense_order(self):
        records = self.lookup("ಒಂದು", "kn", mode="exact")
        self.assertEqual([29078, 29079, 29080, 29081], [item["entry_id"] for item in records])
        self.assertTrue(all(item["match_type"] == "exact_headword" for item in records))
        self.assertEqual([1, 2, 3], [sense["ordinal"] for sense in records[0]["definitions"]])
        self.assertEqual(187663, records[-1]["definitions"][0]["definition_id"])

    def test_normalization_preserves_vowel_marks_and_labels_match(self):
        written = "ಕೋಳಿ"
        decomposed = unicodedata.normalize("NFD", written)
        self.assertNotEqual(written, decomposed)
        self.assertEqual([], self.lookup(decomposed, "kn", mode="exact"))
        records = self.lookup(decomposed, "kn", mode="normalized")
        self.assertEqual({written}, {item["headword"] for item in records})
        self.assertEqual({"normalized_headword"}, {item["match_type"] for item in records})

    def test_roman_forms_keep_source_notation_and_collisions(self):
        records = self.lookup("neeru", "roman", limit=5)
        self.assertEqual((90624, "nīru", "neeru"), (records[0]["entry_id"], records[0]["alar_phone"], records[0]["roman_kannada"]))
        self.assertTrue({"ನೀರು", "ನೇರು"}.issubset({item["headword"] for item in records}))
        self.assertEqual("generated_unreviewed", records[0]["transliteration_status"])
        self.assertEqual("exact_phone", self.lookup("nīru", "roman", mode="exact")[0]["match_type"])
        self.assertEqual([], self.lookup("neeru", "roman", mode="exact"))

    def test_verified_one_edit_fallback_and_empty_for_far_query(self):
        hit = self.lookup("namskara", "roman", mode="fuzzy")[0]
        self.assertEqual((85679, "fuzzy_roman"), (hit["entry_id"], hit["match_type"]))
        self.assertEqual([], self.lookup("namskara", "roman", mode="normalized"))
        self.assertEqual([], self.lookup("zzqwxzqwx", "roman"))
        hit = self.lookup("wtaer", "en", limit=1)[0]
        self.assertEqual((90624, "fuzzy_english_alias"), (hit["entry_id"], hit["match_type"]))

    def test_english_alias_and_fts_are_distinct(self):
        alias = self.lookup("thank you", "en")[0]
        self.assertEqual((83830, "english_lookup_alias", 1), (alias["entry_id"], alias["match_type"], alias["matched_definition_ordinal"]))
        self.assertEqual([], self.lookup("thank you", "en", mode="exact"))
        hits = self.lookup("brewing these seeds", "en")
        self.assertEqual((40218, "english_gloss_fts"), (hits[0]["entry_id"], hits[0]["match_type"]))
        self.assertEqual([], self.lookup('zqzy " OR invalidxyz', "en"))

    def test_pos_and_id_lookup_preserve_actual_definitions(self):
        records = self.lookup("ಕುಡಿ", "kn", pos="VERB")
        self.assertEqual([44559], [item["entry_id"] for item in records])
        self.assertEqual({"verb"}, {sense["part_of_speech"] for sense in records[0]["definitions"]})
        code, _, word = self.request(PREFIX + "/words/19841")
        self.assertEqual(200, code)
        self.assertEqual("= ಇಡ್ಡಲಿ.", word["definitions"][0]["text"])
        self.assertEqual("V. Krishna", word["source"]["author"])

    def test_suggestions_batch_and_request_ids(self):
        code, headers, body = self.request(PREFIX + "/suggest", {"query": "namask", "language": "roman", "limit": 2})
        self.assertEqual(200, code)
        self.assertIn(85679, [item["entry_id"] for item in body["results"]])
        self.assertEqual("prefix", body["mode"])
        params = [{"query": "water", "language": "en", "limit": 1}, {"query": "ಬಸ್ಸು", "mode": "exact"}]
        code, batch_headers, batch = self.request(PREFIX + "/batch-lookup", data={"queries": params})
        self.assertEqual(200, code, batch)
        self.assertNotEqual(headers["X-Request-ID"], batch_headers["X-Request-ID"])
        self.assertEqual([90624, 107950], [part["results"][0]["entry_id"] for part in batch["results"]])

    def test_validation_and_errors_are_structured(self):
        cases = [(PREFIX + "/search", {"query": "  "}, None, 422),
                 (PREFIX + "/search", {"query": "water", "limit": 26}, None, 422),
                 (PREFIX + "/search", {"query": "a" * 101}, None, 422),
                 (PREFIX + "/search", {"query": "a\x00b"}, None, 422),
                 (PREFIX + "/search", {"query": "water", "mode": "missing"}, None, 422),
                 (PREFIX + "/search", {"query": "water", "language": "fr"}, None, 422),
                 (PREFIX + "/search", {"query": "water", "unexpected": "1"}, None, 422),
                 (PREFIX + "/words/900000", None, None, 404),
                 (PREFIX + "/words/9999999999999999999999", None, None, 422),
                 (PREFIX + "/batch-lookup", None, {"queries": [{"query": "water"}] * 21}, 422)]
        for path, params, data, expected in cases:
            with self.subTest(path=path, params=params):
                code, headers, body = self.request(path, params, data)
                self.assertEqual(expected, code, body)
                self.assertEqual(headers["X-Request-ID"], body["error"]["request_id"])
                self.assertEqual("invalid_request" if expected == 422 else "not_found", body["error"]["code"])

    def test_concurrent_queries_use_independent_connections(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.request(PREFIX + "/search", {"query": "water", "limit": 1}), range(8)))
        self.assertTrue(all(code == 200 and body["results"][0]["entry_id"] == 90624 for code, _, body in results))
        self.assertEqual(8, len({headers["X-Request-ID"] for _, headers, _ in results}))


class NormalizationTests(unittest.TestCase):
    def test_english_input_with_accents(self):
        self.assertEqual(["cafe", "milk"], english_tokens("Café, milk"))

    def test_script_roman_uses_virama_and_inherent_vowels(self):
        self.assertEqual("bassu", script_roman("ಬಸ್ಸು"))
        self.assertEqual("nīru", script_roman("ನೀರು"))
        self.assertEqual(("nooru", "generated_from_kannada"), roman_keys("ನೂರು", "nu1ru")[:2])

    def test_one_edit_rule(self):
        self.assertTrue(one_edit("wtaer", "water"))
        self.assertTrue(one_edit("namskara", "namaskara"))
        self.assertTrue(one_edit("bassu", "bessu"))
        self.assertFalse(one_edit("water", "water"))
        self.assertFalse(one_edit("water", "waste"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
