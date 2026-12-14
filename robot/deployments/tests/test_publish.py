"""Focused publication regressions; all examples are fictional and local."""
from datetime import datetime, timezone
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location("deployments_publisher", Path(__file__).resolve().parents[1] / "publish.py")
publisher = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(publisher)
NOW = datetime(2026, 12, 15, 20, tzinfo=timezone.utc)


class Renderer:
    @staticmethod
    def render_edition(edition, archive):
        return "<!doctype html>" + json.dumps([edition, archive], sort_keys=True)

    @staticmethod
    def render_archive(archive):
        return "<!doctype html>" + json.dumps(archive, sort_keys=True)


def fixture(day="2026-12-14", checked="2026-12-14T15:00:00Z"):
    return {
        "schema_version": 1, "date": day, "checked_at": checked,
        "title": "A source-led fixture", "summary": "A fictional publication fixture.",
        "coverage_note": "Fixtures are not deployment evidence.",
        "takeaways": [{"title": "Check conditions", "text": "Read source conditions before comparing a metric."}],
        "entries": [{
            "id": "fictional-pilot", "company": "Example company", "robot": "Example robot",
            "title": "A reported pilot", "environments": ["hotels"], "stage": "pilot",
            "evidence": "vendor", "evidence_note": "A fictional vendor report for testing only.",
            "event_date": "2026-12-10", "freshness": "new", "summary": "Example source summary.",
            "tasks": ["Move a towel."], "constraints": ["Supervision required."],
            "inference": {"location": "Not disclosed", "hardware": "Not disclosed", "model": "Not disclosed",
                          "latency": "Not disclosed", "control": "Not disclosed", "optimization": "Not disclosed",
                          "unknowns": ["End-to-end delay"]},
            "metrics": [{"label": "Fixture metric", "value": "1", "detail": "Fictional count used only in this test."}],
            "implication": "Measure the whole task.",
            "sources": [{"title": "Example source", "url": "https://example.com/report", "publisher": "Example company", "date": "2026-12-10"}],
        }],
        "inference_focus": {"title": "Latency", "summary": "Use consistent definitions.",
                            "points": [{"title": "Whole pipeline", "text": "Include sensing and execution.",
                                        "source_urls": ["https://example.com/report"]}]},
        "experiment": {"title": "Test the delay", "hypothesis": "Delay affects recovery.",
                       "steps": ["Measure total delay.", "Record completion and interventions."],
                       "success": "Report measured delay and task outcomes together.",
                       "limitation": "A proposal, not a measured deployment result."},
    }


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.repo = Path(self.temp.name) / "repo"
        self.root = self.repo / "robot" / "deployments"
        self.root.mkdir(parents=True)

    def tearDown(self):
        self.temp.cleanup()

    def apply(self, edition):
        return publisher.apply(edition, self.root, now=NOW, renderer=Renderer)

    def files(self):
        return {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}

    def test_exact_retry_does_not_rewrite_files_or_create_history(self):
        initial = fixture()
        changed, _ = self.apply(initial)
        self.assertEqual(changed, 6)
        before = self.files()
        changed, _ = self.apply(initial)
        self.assertEqual(changed, 0)
        self.assertEqual(before, self.files())
        self.assertFalse(list(self.root.glob("editions/*/history")))

    def test_next_day_retains_previous_json_and_html(self):
        self.apply(fixture())
        old_json = (self.root / "editions/2026-12-14/edition.json").read_bytes()
        old_html = (self.root / "editions/2026-12-14/index.html").read_bytes()
        self.apply(fixture("2026-12-15", "2026-12-15T15:00:00Z"))
        self.assertEqual(old_json, (self.root / "editions/2026-12-14/edition.json").read_bytes())
        self.assertEqual(old_html, (self.root / "editions/2026-12-14/index.html").read_bytes())
        self.assertEqual(publisher.read_json(self.root / "latest.json")["date"], "2026-12-15")
        self.assertEqual([r["date"] for r in publisher.read_json(self.root / "archive.json")], ["2026-12-15", "2026-12-14"])

    def test_stale_update_and_old_date_leave_all_outputs_untouched(self):
        self.apply(fixture("2026-12-15", "2026-12-15T15:00:00Z"))
        before = self.files()
        for edition in [fixture("2026-12-15", "2026-12-15T14:00:00Z"), fixture("2026-12-14", "2026-12-15T16:00:00Z")]:
            with self.assertRaises(ValueError):
                self.apply(edition)
            self.assertEqual(before, self.files())

    def test_material_same_day_correction_requires_note_and_later_check(self):
        self.apply(fixture())
        before = self.files()
        correction = fixture(checked="2026-12-14T16:00:00Z")
        correction["entries"][0]["summary"] = "Corrected source summary."
        with self.assertRaisesRegex(ValueError, "change_note"):
            self.apply(correction)
        self.assertEqual(before, self.files())
        correction["change_note"] = "Corrected the reported task boundary."
        correction["checked_at"] = "2026-12-14T15:00:00Z"
        with self.assertRaisesRegex(ValueError, "later completed"):
            self.apply(correction)
        self.assertEqual(before, self.files())

    def test_correction_retains_full_snapshot_and_retry_is_noop(self):
        self.apply(fixture())
        old_json = (self.root / "editions/2026-12-14/edition.json").read_bytes()
        old_html = (self.root / "editions/2026-12-14/index.html").read_bytes()
        correction = fixture(checked="2026-12-14T16:00:00Z")
        correction["entries"][0]["summary"] = "Corrected source summary."
        correction["change_note"] = "Corrected the reported task boundary."
        self.apply(correction)
        history = publisher.read_json(self.root / "editions/2026-12-14/history.json")
        self.assertEqual(len(history), 1)
        snapshot = self.root / "editions/2026-12-14/history" / history[0]["id"]
        self.assertEqual(old_json, (snapshot / "edition.json").read_bytes())
        self.assertEqual(old_html, (snapshot / "index.html").read_bytes())
        before = self.files()
        self.assertEqual(self.apply(correction)[0], 0)
        self.assertEqual(before, self.files())

    def test_recheck_advances_time_without_manufacturing_revision(self):
        self.apply(fixture())
        recheck = fixture(checked="2026-12-14T17:00:00Z")
        self.apply(recheck)
        self.assertEqual(publisher.read_json(self.root / "latest.json")["checked_at"], "2026-12-14T17:00:00Z")
        self.assertFalse((self.root / "editions/2026-12-14/history.json").exists())

    def test_unsafe_sources_are_rejected_before_any_writes(self):
        unsafe = ["http://example.com/report", "https://localhost/report", "https://127.0.0.1/report",
                  "https://[::1]/report", "https://0177.0.0.1/report", "https://0x7f.0.0.1/report",
                  "https://example.internal/report", "https://user:secret@example.com/report",
                  "https://example.com/report?token=secret", "https://example.com/report?X-Amz-Signature=secret",
                  "https://example.com/report?sig=secret", "https://example.com/#access_token=secret",
                  "https://example.com/%00", "https://example.com:8443/report"]
        for url in unsafe:
            with self.subTest(url=url):
                edition = fixture()
                edition["entries"][0]["sources"][0]["url"] = url
                with self.assertRaises(ValueError):
                    self.apply(edition)
                self.assertEqual(self.files(), {})
        self.assertEqual(publisher.public_url("https://EXAMPLE.com/report?utm_source=x&v=2"), "https://example.com/report?v=2")

    def test_future_and_inconsistent_dates_are_rejected(self):
        for edition in [fixture("2026-12-16", "2026-12-15T15:00:00Z"),
                        fixture("2026-12-15", "2026-12-16T15:00:00Z"),
                        fixture("2026-12-15", "2026-12-15T02:00:00Z")]:
            with self.assertRaises(ValueError):
                self.apply(edition)
        self.assertEqual(self.files(), {})

    def test_source_required_and_traversal_ids_rejected(self):
        for mutate in [lambda x: x["entries"][0].update(sources=[]),
                       lambda x: x["entries"][0].update(id="../../outside"),
                       lambda x: x["entries"][0].update(summary="<script>alert(1)</script>")]:
            edition = fixture()
            mutate(edition)
            with self.assertRaises(ValueError):
                self.apply(edition)
        self.assertEqual(self.files(), {})

    def test_quiet_review_is_explicit_and_cannot_claim_new_items(self):
        quiet = fixture()
        quiet["quiet"] = True
        with self.assertRaisesRegex(ValueError, "quiet"):
            self.apply(quiet)
        quiet["entries"] = []
        quiet["takeaways"] = []
        quiet["coverage_note"] = "Source review completed; no material new deployment found."
        self.apply(quiet)
        self.assertEqual(publisher.read_json(self.root / "latest.json")["entries"], [])

    def test_ordinary_write_failure_rolls_back_existing_outputs(self):
        self.apply(fixture())
        before = self.files()
        original_replace = publisher.os.replace
        calls = 0
        def fail_once(src, dest):
            nonlocal calls
            calls += 1
            if calls == 3:
                raise OSError("Injected write failure")
            return original_replace(src, dest)
        with patch.object(publisher.os, "replace", side_effect=fail_once):
            with self.assertRaisesRegex(OSError, "Injected"):
                self.apply(fixture(checked="2026-12-14T17:00:00Z"))
        self.assertEqual(before, self.files())

    def test_failed_new_day_does_not_leave_an_unreadable_empty_edition(self):
        self.apply(fixture())
        before = self.files()
        original_replace = publisher.os.replace
        calls = 0
        def fail_once(src, dest):
            nonlocal calls
            calls += 1
            if calls == 3:
                raise OSError("Injected new-day failure")
            return original_replace(src, dest)
        next_day = fixture("2026-12-15", "2026-12-15T15:00:00Z")
        with patch.object(publisher.os, "replace", side_effect=fail_once):
            with self.assertRaisesRegex(OSError, "Injected"):
                self.apply(next_day)
        self.assertEqual(before, self.files())
        self.assertFalse((self.root / "editions/2026-12-15").exists())
        self.apply(next_day)
        self.assertEqual(publisher.read_json(self.root / "latest.json")["date"], "2026-12-15")

    def test_bundle_contains_only_generated_outputs(self):
        subprocess.run(["git", "init", "-q", str(self.repo)], check=True)
        subprocess.run(["git", "-C", str(self.repo), "config", "user.email", "test@example.com"], check=True)
        subprocess.run(["git", "-C", str(self.repo), "config", "user.name", "Local test"], check=True)
        (self.repo / "README.md").write_text("Existing site\n")
        subprocess.run(["git", "-C", str(self.repo), "add", "README.md"], check=True)
        subprocess.run(["git", "-C", str(self.repo), "commit", "-qm", "Initial fixture"], check=True)
        _, edition = self.apply(fixture())
        (self.root / "fieldnotes.js").write_text("// Unreviewed UI edit\n")
        (self.repo / "README.md").write_text("Unrelated site edit\n")
        destination = Path(self.temp.name) / "bundle.json"
        self.assertEqual(publisher.bundle(destination, edition, self.root), 6)
        bundle = publisher.read_json(destination)
        self.assertTrue(bundle["parent"])
        self.assertTrue(bundle["base_tree"])
        self.assertEqual(bundle["branch"], "main")
        names = {x["path"] for x in bundle["tree_elements"]}
        self.assertNotIn("README.md", names)
        self.assertNotIn("robot/deployments/fieldnotes.js", names)
        self.assertTrue(all(publisher.allowed_output(name) for name in names))
        with self.assertRaisesRegex(ValueError, "outside"):
            publisher.bundle(self.repo / "leaked-bundle.json", edition, self.root)

    def test_render_never_changes_check_time_or_retained_data(self):
        self.apply(fixture())
        self.apply(fixture("2026-12-15", "2026-12-15T15:00:00Z"))
        json_before = {p: content for p, content in self.files().items() if p.endswith("edition.json") or p == "latest.json"}
        publisher.render(self.root, now=NOW, renderer=Renderer)
        self.assertEqual(json_before, {p: content for p, content in self.files().items() if p.endswith("edition.json") or p == "latest.json"})


if __name__ == "__main__":
    unittest.main()
