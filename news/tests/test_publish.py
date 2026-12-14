"""Contract, correction, transaction and publication-scope regression tests."""
import copy
import datetime as dt
import importlib.util
from http.client import BadStatusLine, IncompleteRead
import json
from pathlib import Path
import ssl
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, Mock, patch
from urllib.error import HTTPError
from urllib.request import Request
import xml.etree.ElementTree as ET

SPEC = importlib.util.spec_from_file_location("context_publish", Path(__file__).parents[1] / "publish.py")
publisher = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(publisher)
NOW = dt.datetime(2026, 12, 13, 23, 0, tzinfo=dt.timezone.utc)


def edition(day="2026-12-12"):
    return {
        "schema_version": 1, "date": day, "timezone": "America/New_York",
        "title": "A verified test edition", "intro": "Test publication with a deliberately small coverage set.",
        "edition_kind": "launch", "coverage_note": "One fixture story; this is not a real news briefing.",
        "cutoff_at": day + "T11:45:00-05:00", "published_at": day + "T12:00:00-05:00",
        "takeaways": ["This fixture tests publication behavior."], "watch": [], "corrections": [],
        "stories": [{
            "id": "public-document", "version": 1, "region": "world", "topic": "Institutions",
            "headline": "A document explains a policy", "dek": "Fixture description.",
            "summary": "The document describes how the policy works.", "event_date": day,
            "change": "The document has been published.", "lead": True,
            "sources": [{"id": "original", "publisher": "Example", "title": "Original document",
                         "url": "https://example.org/document", "published_at": day}],
            "sections": [{"id": "context", "title": "Context", "paragraphs": ["The policy has a mechanism."],
                          "source_ids": ["original"]}],
            "key_points": [{"title": f"Point {index + 1}",
                            "text": f"The source supports fixture detail {index + 1}.",
                            "source_ids": ["original"]} for index in range(10)],
            "questions": [{"id": "document-mechanism", "version": 1,
                           "prompt": "What does the document explain?", "options": ["A mechanism", "A preference"],
                           "answer": 0, "explanation": "The source describes the mechanism.",
                           "option_explanations": ["The mechanism is described.", "A preference is not established."],
                           "section_id": "context", "source_ids": ["original"], "durable": True,
                           "concept": {"id": "policy-mechanisms", "title": "Policy mechanisms",
                                       "question": "What is a mechanism?", "answer": "How a policy produces an effect."}}]
        }]
    }


def correction(original):
    changed = copy.deepcopy(original)
    changed["published_at"] = "2026-12-13T17:00:00-05:00"
    changed["stories"][0]["summary"] = "The corrected document explains the updated mechanism."
    changed["stories"][0]["version"] += 1
    changed["stories"][0]["questions"][0]["version"] += 1
    changed["corrections"].append({"story_id": "public-document", "version": changed["stories"][0]["version"],
                                   "note": "Corrected the description of the mechanism.", "at": changed["published_at"]})
    return changed


class Renderer:
    @staticmethod
    def render_edition(data, archive, latest=False):
        return "<!doctype html>" + json.dumps({"date": data["date"], "title": data["title"],
                                               "stories": data["stories"], "latest": latest, "archive": archive})

    @staticmethod
    def render_archive(archive):
        return "<!doctype html>" + json.dumps(archive)


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.repo = Path(self.temp.name)
        self.root = self.repo / "news"
        self.root.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def build(self, draft=None, **kwargs):
        return publisher.build(draft, root=self.root, now=NOW, renderer=kwargs.get("renderer", Renderer))

    def init_git(self):
        for args in [("init", "-b", "main"), ("config", "user.name", "Publication test"),
                     ("config", "user.email", "publication@example.org")]:
            subprocess.run(["git", "-C", str(self.repo), *args], check=True, capture_output=True)
        (self.repo / "README.md").write_text("Repository fixture\n")
        self.commit()

    def commit(self):
        subprocess.run(["git", "-C", str(self.repo), "add", "."], check=True, capture_output=True)
        subprocess.run(["git", "-C", str(self.repo), "commit", "-m", "Fixture"], check=True, capture_output=True)

    def test_valid_edition_and_idempotent_build(self):
        self.assertEqual(publisher.validate(edition(), NOW)["date"], "2026-12-12")
        self.assertGreater(self.build(edition())["changed_files"], 0)
        before = (self.root / "index.html").stat().st_mtime_ns
        self.assertEqual(self.build()["changed_files"], 0)
        self.assertEqual(before, (self.root / "index.html").stat().st_mtime_ns)

    def test_submitted_stories_require_exactly_ten_key_points(self):
        self.assertIsNotNone(publisher.validate(edition(), NOW, require_key_points=True))
        for count in (9, 11):
            data = edition()
            data["stories"][0]["key_points"] = [
                {"title": f"Point {i}", "text": f"Distinct fact {i}.", "source_ids": ["original"]}
                for i in range(count)
            ]
            with self.subTest(count=count), self.assertRaisesRegex(publisher.ValidationError, "key_points"):
                publisher.validate(data, NOW, require_key_points=True)
            # A malformed present field is also invalid on historical reads.
            with self.subTest(historical_count=count), self.assertRaises(publisher.ValidationError):
                publisher.validate(data, NOW)
        data = edition()
        second = copy.deepcopy(data["stories"][0])
        second["id"], second["region"] = "second-story", "us"
        second["questions"][0]["id"] = "second-question"
        del second["key_points"]
        data["stories"].append(second)
        with self.assertRaisesRegex(publisher.ValidationError, "second-story.key_points"):
            publisher.validate(data, NOW, require_key_points=True)

    def test_key_points_validate_sources_structure_and_text_bounds(self):
        changes = (("source_ids", []), ("source_ids", ["missing"]),
                   ("source_ids", ["original", "original"]), ("title", " "),
                   ("title", "t" * 161), ("text", "t" * 1601),
                   ("text", "invalid\x00control"), ("text", 123))
        for key, value in changes:
            data = edition()
            data["stories"][0]["key_points"][0][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(publisher.ValidationError):
                publisher.validate(data, NOW, require_key_points=True)
        data = edition()
        data["stories"][0]["key_points"][0]["unknown"] = "No extra keys"
        with self.assertRaisesRegex(publisher.ValidationError, "unknown fields"):
            publisher.validate(data, NOW)
        data = edition()
        del data["stories"][0]["key_points"][0]["source_ids"]
        with self.assertRaisesRegex(publisher.ValidationError, "missing source_ids"):
            publisher.validate(data, NOW)

    def test_key_points_reject_normalized_duplicate_titles_or_bodies(self):
        for key, original, duplicate in (
            ("title", "Policy cost", "  POLICY\t COST  "),
            ("title", "Policy cost", "ＰＯＬＩＣＹ　ＣＯＳＴ"),
            ("text", "The rule changes costs.", "\nTHE RULE   CHANGES COSTS.\t"),
        ):
            data = edition()
            data["stories"][0]["key_points"][0][key] = original
            data["stories"][0]["key_points"][1][key] = duplicate
            with self.subTest(key=key, duplicate=duplicate), self.assertRaisesRegex(
                publisher.ValidationError, "duplicate normalized key point"
            ):
                publisher.validate(data, NOW)

    def test_legacy_editions_read_but_cannot_be_resubmitted_without_points(self):
        original = edition()
        del original["stories"][0]["key_points"]
        self.assertEqual(publisher.validate(original, NOW), original)
        folder = self.root / "editions" / original["date"]
        folder.mkdir(parents=True)
        (folder / "edition.json").write_text(publisher.encode(original))
        self.build()
        latest = (self.root / "index.html").read_bytes()
        with self.assertRaisesRegex(publisher.ValidationError, "exactly 10 sourced key points"):
            self.build(original)
        self.assertEqual((self.root / "index.html").read_bytes(), latest)
        self.assertFalse((folder / "history").exists())

    def test_adding_key_points_requires_versioned_correction_and_preserves_legacy_history(self):
        self.init_git()
        original = edition()
        del original["stories"][0]["key_points"]
        folder = self.root / "editions" / original["date"]
        folder.mkdir(parents=True)
        (folder / "edition.json").write_text(publisher.encode(original))
        self.build()
        self.commit()
        updated = copy.deepcopy(original)
        updated["stories"][0]["key_points"] = edition()["stories"][0]["key_points"]
        updated["published_at"] = "2026-12-13T17:00:00-05:00"
        with self.assertRaisesRegex(publisher.ValidationError, "correction note"):
            self.build(updated)
        updated["corrections"] = [{"story_id": "public-document", "version": 1,
                                  "note": "Added ten sourced key points without changing the reporting cutoff.",
                                  "at": updated["published_at"]}]
        with self.assertRaisesRegex(publisher.ValidationError, "higher version"):
            self.build(updated)
        updated["stories"][0]["version"] = 2
        updated["stories"][0]["questions"][0]["version"] = 2
        updated["corrections"][0]["version"] = 2
        self.build(updated)
        snapshot = folder / "history" / publisher.fingerprint(original) / "edition.json"
        self.assertEqual(json.loads(snapshot.read_text()), original)
        self.assertEqual(updated["cutoff_at"], original["cutoff_at"])
        self.assertEqual(self.build()["changed_files"], 0)

    def test_validate_command_requires_key_points(self):
        draft = self.repo / "draft.json"
        original = edition()
        del original["stories"][0]["key_points"]
        draft.write_text(publisher.encode(original))
        command = [sys.executable, "-B", str(Path(publisher.__file__)), "validate", str(draft)]
        rejected = subprocess.run(command, capture_output=True, text=True)
        self.assertNotEqual(rejected.returncode, 0)
        self.assertIn("key_points", rejected.stderr)
        draft.write_text(publisher.encode(edition()))
        accepted = subprocess.run(command, capture_output=True, text=True)
        self.assertEqual(accepted.returncode, 0, accepted.stderr)
        self.assertIn("Valid Context edition", accepted.stdout)

    def test_invalid_answer_and_boolean_answer_are_rejected(self):
        for answer in (-1, 2, True, "0"):
            data = edition()
            data["stories"][0]["questions"][0]["answer"] = answer
            with self.subTest(answer=answer), self.assertRaises(publisher.ValidationError):
                publisher.validate(data, NOW)

    def test_question_version_must_match_story(self):
        data = edition()
        data["stories"][0]["questions"][0]["version"] = 2
        with self.assertRaisesRegex(publisher.ValidationError, "version must match"):
            publisher.validate(data, NOW)

    def test_source_and_section_references_are_checked(self):
        for target in ("section_source", "question_source", "question_section"):
            data = edition()
            story = data["stories"][0]
            if target == "section_source":
                story["sections"][0]["source_ids"] = ["missing"]
            elif target == "question_source":
                story["questions"][0]["source_ids"] = ["missing"]
            else:
                story["questions"][0]["section_id"] = "missing"
            with self.subTest(target=target), self.assertRaises(publisher.ValidationError):
                publisher.validate(data, NOW)

    def test_future_edition_uses_new_york_calendar(self):
        # At 00:30 UTC it is still December 13 in New York.
        just_after_utc_midnight = dt.datetime(2026, 12, 14, 0, 30, tzinfo=dt.timezone.utc)
        with self.assertRaisesRegex(publisher.ValidationError, "future New York"):
            publisher.validate(edition("2026-12-14"), just_after_utc_midnight)

    def test_naive_timestamp_and_credential_urls_rejected(self):
        data = edition()
        data["cutoff_at"] = "2026-12-12T11:45:00"
        with self.assertRaises(publisher.ValidationError):
            publisher.validate(data, NOW)
        for url in ("javascript:alert(1)", "https://user:password@example.org/doc", "https://example.org/?api_key=private", "https://127.0.0.1/doc"):
            data = edition()
            data["stories"][0]["sources"][0]["url"] = url
            with self.subTest(url=url), self.assertRaises(publisher.ValidationError):
                publisher.validate(data, NOW)

    def test_missing_correction_or_version_increment_rejected(self):
        original = edition()
        self.build(original)
        data = correction(original)
        data["corrections"] = []
        with self.assertRaisesRegex(publisher.ValidationError, "correction note"):
            self.build(data)
        data = correction(original)
        data["stories"][0]["version"] = 1
        data["stories"][0]["questions"][0]["version"] = 1
        data["corrections"][0]["version"] = 1
        with self.assertRaisesRegex(publisher.ValidationError, "higher version"):
            self.build(data)

    def test_correction_preserves_old_copy_and_invalidates_archive_versions(self):
        original = edition()
        self.build(original)
        newer_day = edition("2026-12-13")
        self.build(newer_day)
        self.build(correction(original))
        history = self.root / "editions" / original["date"] / "history" / publisher.fingerprint(original) / "edition.json"
        self.assertEqual(json.loads(history.read_text()), original)
        archive = json.loads((self.root / "archive.json").read_text())
        self.assertEqual(archive[0]["date"], "2026-12-13")
        self.assertEqual(archive[1]["story_versions"], {"public-document": 2})
        self.assertEqual(self.build()["changed_files"], 0)

    def test_correction_log_cannot_be_rewritten(self):
        original = edition()
        self.build(original)
        revised = correction(original)
        self.build(revised)
        invalid = copy.deepcopy(revised)
        invalid["corrections"][0]["note"] = "Erased the earlier correction."
        with self.assertRaisesRegex(publisher.ValidationError, "preserved verbatim"):
            self.build(invalid)

    def test_validation_failure_does_not_replace_latest_or_create_candidate(self):
        self.build(edition())
        latest = (self.root / "index.html").read_bytes()
        invalid = edition("2026-12-11")
        invalid["stories"][0]["questions"][0]["answer"] = 99
        folder = self.root / "editions" / invalid["date"]
        folder.mkdir()
        (folder / "edition.json").write_text(publisher.encode(invalid))
        with self.assertRaises(publisher.ValidationError):
            self.build(edition("2026-12-13"))
        self.assertEqual((self.root / "index.html").read_bytes(), latest)
        self.assertFalse((self.root / "editions" / "2026-12-13").exists())

    def test_render_failure_leaves_all_output_unchanged(self):
        self.build(edition())
        latest = (self.root / "index.html").read_bytes()

        class BrokenRenderer(Renderer):
            @staticmethod
            def render_archive(archive):
                raise RuntimeError("Rendering failed")

        with self.assertRaises(RuntimeError):
            self.build(edition("2026-12-13"), renderer=BrokenRenderer)
        self.assertEqual((self.root / "index.html").read_bytes(), latest)
        self.assertFalse((self.root / "editions" / "2026-12-13").exists())

    def test_in_place_edit_and_deletion_checked_against_git_head(self):
        self.init_git()
        self.build(edition())
        self.commit()
        path = self.root / "editions" / "2026-12-12" / "edition.json"
        data = json.loads(path.read_text())
        data["stories"][0]["headline"] = "Silently altered the published headline"
        path.write_text(publisher.encode(data))
        with self.assertRaisesRegex(publisher.ValidationError, "correction note"):
            self.build()
        path.unlink()
        with self.assertRaises(publisher.ValidationError):
            self.build()

    def test_bundle_scopes_paths_and_records_parent_lease(self):
        self.init_git()
        self.build(edition())
        (self.repo / "unrelated.txt").write_text("Must remain outside this publication")
        data = publisher.publication_bundle(self.root)
        self.assertTrue(data["tree_elements"])
        self.assertTrue(all(e["path"].startswith("news/") for e in data["tree_elements"]))
        self.assertEqual(data["expected_sha"], data["parent"])
        self.assertFalse(data["force"])
        self.assertEqual(data["branch"], "main")
        (self.root / "source-audit.md").write_text("Private research notes must not be bundled")
        with self.assertRaisesRegex(publisher.ValidationError, "unsupported public path"):
            publisher.publication_bundle(self.root)

    def test_bundle_rejects_credentials_and_symlinks(self):
        self.init_git()
        self.build(edition())
        assets = self.root / "assets"
        assets.mkdir()
        script = assets / "app.js"
        script.write_text("const credential = '" + "ghp_" + "A" * 40 + "';")
        with self.assertRaisesRegex(publisher.ValidationError, "credential"):
            publisher.publication_bundle(self.root)
        script.unlink()
        script.symlink_to(self.repo / "README.md")
        with self.assertRaises(publisher.ValidationError):
            publisher.publication_bundle(self.root)

    def test_duplicate_json_keys_are_rejected(self):
        with self.assertRaisesRegex(publisher.ValidationError, "duplicate key"):
            publisher.decode('{"date":"2026-12-12","date":"2026-12-13"}')

    def test_rss_escapes_text_and_uses_permanent_edition_url(self):
        data = edition()
        data["title"] = "Policy & institutions <explained>"
        data["intro"] = "Facts & context, with <optional> review."
        self.build(data)
        channel = ET.parse(self.root / "feed.xml").getroot().find("channel")
        item = channel.find("item")
        self.assertEqual(item.findtext("title"), data["title"])
        self.assertEqual(item.findtext("description"), data["intro"])
        self.assertEqual(item.findtext("guid"), "https://aditya9729.github.io/news/editions/2026-12-12/")
        self.assertTrue(item.findtext("pubDate").endswith("GMT"))

    def test_bundle_omits_untracked_caches_and_reports_binary_upload(self):
        self.init_git()
        self.build(edition())
        cache = self.root / "__pycache__"
        cache.mkdir()
        (cache / "publish.cpython-311.pyc").write_bytes(b"compiled cache")
        results = self.root / "test-results"
        results.mkdir()
        (results / "capture.png").write_bytes(b"test image")
        assets = self.root / "assets"
        assets.mkdir()
        (assets / "social.png").write_bytes(b"\x89PNG\r\n\x1a\nfixture")
        data = publisher.publication_bundle(self.root)
        self.assertFalse(any("__pycache__" in e["path"] or "test-results" in e["path"] for e in data["tree_elements"]))
        self.assertEqual([e["path"] for e in data["binary_files"]], ["news/assets/social.png"])
        self.assertNotIn("content", data["binary_files"][0])


class LiveVerificationTests(unittest.TestCase):
    def setUp(self):
        self.expected = edition()
        self.urls = [publisher.LIVE_BASE + "/news/",
                     publisher.LIVE_BASE + "/news/editions/2026-12-12/",
                     publisher.LIVE_BASE + "/news/archive.json"]
        self.responses = {url: self.html(self.expected) for url in self.urls[:2]}
        self.responses[self.urls[2]] = publisher.encode(
            publisher.archive_entries([self.expected])).encode("utf-8")
        self.fetch = Mock(side_effect=lambda url: self.responses[url])

    @staticmethod
    def html(data):
        return ('<!doctype html><html><body><script type="application/json" '
                'id="edition-data">' + json.dumps(data, sort_keys=True)
                + '</script></body></html>').encode("utf-8")

    def verify(self):
        return publisher.verify_live(self.expected, now=NOW, fetch=self.fetch)

    def test_success_checks_all_fixed_urls_without_mutating_draft(self):
        before = copy.deepcopy(self.expected)
        result = self.verify()
        self.assertEqual(result["date"], self.expected["date"])
        self.assertEqual(result["published_at"], self.expected["published_at"])
        self.assertEqual(result["story_count"], 1)
        self.assertEqual(result["verified_urls"], self.urls)
        self.assertEqual([call.args[0] for call in self.fetch.call_args_list], self.urls)
        self.assertEqual(self.expected, before)

    def test_expected_draft_is_strictly_validated_before_network_access(self):
        del self.expected["stories"][0]["key_points"]
        with self.assertRaisesRegex(publisher.ValidationError, "key_points"):
            self.verify()
        self.fetch.assert_not_called()

    def test_rejects_stale_latest_or_dated_page(self):
        for url in self.urls[:2]:
            with self.subTest(url=url):
                self.responses[url] = self.html(edition("2026-12-11"))
                with self.assertRaisesRegex(publisher.ValidationError, "edition-data does not match"):
                    self.verify()
                self.responses[url] = self.html(self.expected)

    def test_archive_date_timestamp_versions_and_count_must_match(self):
        for key, wrong in (("date", "2026-12-11"),
                           ("published_at", "2026-12-12T12:01:00-05:00"),
                           ("story_versions", {"public-document": 2}),
                           ("story_count", 2), ("story_count", True)):
            with self.subTest(key=key, wrong=wrong):
                archive = publisher.archive_entries([self.expected])
                archive[0][key] = wrong
                self.responses[self.urls[2]] = publisher.encode(archive).encode("utf-8")
                with self.assertRaisesRegex(publisher.ValidationError, "archive entry does not match"):
                    self.verify()

    def test_archive_rejects_malformed_or_duplicate_entries(self):
        entry = publisher.archive_entries([self.expected])[0]
        for content in ({}, ["not an entry"], [entry, entry], [], [{"date": "invalid"}]):
            with self.subTest(content=content):
                self.responses[self.urls[2]] = publisher.encode(content).encode("utf-8")
                with self.assertRaises(publisher.ValidationError):
                    self.verify()

    def test_expected_edition_must_be_first_and_newest_in_archive(self):
        current = publisher.archive_entries([self.expected])[0]
        older = publisher.archive_entries([edition("2026-12-11")])[0]
        newer = publisher.archive_entries([edition("2026-12-13")])[0]
        for archive in ([newer, current], [current, newer], [older, current]):
            with self.subTest(dates=[entry["date"] for entry in archive]):
                self.responses[self.urls[2]] = publisher.encode(archive).encode("utf-8")
                with self.assertRaisesRegex(publisher.ValidationError, "first and newest"):
                    self.verify()
        self.responses[self.urls[2]] = publisher.encode([current, older]).encode("utf-8")
        self.assertEqual(self.verify()["date"], current["date"])

    def test_rejects_missing_duplicate_unclosed_or_malformed_edition_json(self):
        valid = self.html(self.expected)
        for content in (
            b"<html><body>No edition data</body></html>",
            valid + valid,
            valid.replace(b"</script>", b""),
            valid.replace(b'application/json', b'text/plain'),
            b'<script id="edition-data" type="application/json">{"broken":}</script>',
            b'<script id="edition-data" type="application/json">{"a":1,"a":2}</script>',
        ):
            with self.subTest(content=content[:80]):
                self.responses[self.urls[0]] = content
                with self.assertRaises(publisher.ValidationError):
                    self.verify()

    def test_json_boolean_and_float_do_not_match_expected_integer(self):
        for value in (True, 1.0):
            actual = copy.deepcopy(self.expected)
            actual["schema_version"] = value
            self.responses[self.urls[0]] = self.html(actual)
            with self.subTest(value=value), self.assertRaisesRegex(
                publisher.ValidationError, "edition-data does not match"
            ):
                self.verify()

    def test_http_failure_propagates_without_a_success_result(self):
        error = HTTPError(self.urls[0], 503, "Service unavailable", {}, None)
        self.fetch.side_effect = error
        with self.assertRaises(HTTPError) as caught:
            self.verify()
        self.assertIs(caught.exception, error)

    def test_incomplete_or_malformed_http_has_a_clear_validation_error(self):
        for error in (IncompleteRead(b"partial", 100), BadStatusLine("invalid status")):
            with self.subTest(error=type(error).__name__):
                self.fetch.side_effect = error
                with self.assertRaisesRegex(publisher.ValidationError, "incomplete HTTP response") as caught:
                    self.verify()
                self.assertIs(caught.exception.__cause__, error)

    def test_overflowing_json_number_is_rejected_cleanly(self):
        self.responses[self.urls[0]] = self.html(self.expected).replace(
            b'"schema_version": 1', b'"schema_version": 1e400')
        with self.assertRaisesRegex(publisher.ValidationError, "non-finite number"):
            self.verify()

    def test_tls_context_uses_environment_ca_precedence_and_safe_defaults(self):
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        with tempfile.TemporaryDirectory() as folder:
            first, second = Path(folder) / "first.pem", Path(folder) / "second.pem"
            first.write_text("CA fixture; certificate loading is stubbed in this test.")
            second.write_text("Second CA fixture.")
            for environment, chosen in (
                ({"SSL_CERT_FILE": str(first), "REQUESTS_CA_BUNDLE": str(second)}, first),
                ({"REQUESTS_CA_BUNDLE": str(second), "GIT_SSL_CAINFO": str(first)}, second),
                ({"GIT_SSL_CAINFO": str(first)}, first),
                ({"GIT_SSL_CAINFO": str(Path(folder) / "missing.pem")}, None),
            ):
                with self.subTest(environment=environment), patch.dict(
                    publisher.os.environ, environment, clear=True
                ), patch.object(publisher.ssl, "create_default_context", return_value=context) as create:
                    self.assertIs(publisher._live_ssl_context(), context)
                    if chosen is None:
                        create.assert_called_once_with()
                    else:
                        create.assert_called_once_with(cafile=str(chosen))
                    self.assertTrue(context.check_hostname)
                    self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)

    def test_network_get_has_timeout_and_bounded_response_reads(self):
        for raw, length, valid in ((b"ok", "2", True), (b"large", "33", False),
                                   (b"x" * 33, None, False), (b"short", "7", False)):
            response = MagicMock()
            response.__enter__.return_value = response
            response.status, response.headers = 200, {}
            if length is not None:
                response.headers["Content-Length"] = length
            response.read.return_value = raw
            opener = Mock()
            opener.open.return_value = response
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            with self.subTest(length=length), patch.object(publisher, "MAX_LIVE_BYTES", 32), patch.object(
                publisher, "_live_ssl_context", return_value=context
            ), patch.object(publisher, "build_opener", return_value=opener) as build:
                if valid:
                    self.assertEqual(publisher._fetch_live(self.urls[0]), raw)
                else:
                    with self.assertRaises(publisher.ValidationError):
                        publisher._fetch_live(self.urls[0])
                request = opener.open.call_args.args[0]
                self.assertEqual(request.full_url, self.urls[0])
                self.assertEqual(request.get_method(), "GET")
                self.assertEqual(opener.open.call_args.kwargs["timeout"], publisher.LIVE_TIMEOUT)
                self.assertIs(build.call_args.args[0]._context, context)
                self.assertIsInstance(build.call_args.args[1], publisher._NoLiveRedirects)
                if length == "33":
                    response.read.assert_not_called()
                else:
                    response.read.assert_called_once_with(33)

    def test_redirects_cannot_leave_the_fixed_live_destination(self):
        with self.assertRaises(HTTPError):
            publisher._NoLiveRedirects().redirect_request(
                Request(self.urls[0]), None, 302, "Found", {}, "https://elsewhere.example/")


if __name__ == "__main__":
    unittest.main()
