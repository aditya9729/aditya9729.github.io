"""Source integrity and backward compatibility for richer fieldnotes; no network."""
from collections import Counter
from copy import deepcopy
from html.parser import HTMLParser
from pathlib import Path
import tempfile
import unittest

if __package__:
    from .test_publish import NOW, fixture, publisher
else:
    from test_publish import NOW, fixture, publisher


SOURCE_ROOT = Path(__file__).resolve().parents[1]
REAL_RENDERER = publisher.load_renderer(SOURCE_ROOT)
SOURCE_URL = "https://example.com/report"


def chart(identifier="timing"):
    return {
        "id": identifier, "kind": "bars", "title": "Fictional timing measurements",
        "caption": "A local chart fixture, not a robot benchmark.",
        "note": "Both measurements use the same fictional protocol.",
        "source_urls": [SOURCE_URL], "unit": "ms", "maximum": 100,
        "series": [
            {"label": "First configuration", "value": 20, "detail": "Fictional complete-path mean."},
            {"label": "Second configuration", "value": 35.5, "detail": "Same fictional measurement boundary."},
        ],
    }


def pipeline(identifier="timing-title"):
    return {
        "id": identifier, "kind": "pipeline", "title": "Fictional observation path",
        "caption": "A local source-linked pipeline fixture.",
        "note": "A reported architecture does not establish measured performance.",
        "source_urls": [SOURCE_URL],
        "steps": [
            {"title": "Observe", "text": "Capture the input."},
            {"title": "Act", "text": "Execute the validated output."},
        ],
    }


class DocumentReferences(HTMLParser):
    """Collect actual rendered IDs and IDREF attributes, including SVG labels."""
    def __init__(self):
        super().__init__()
        self.ids = []
        self.elements = {}
        self.references = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        identifier = attributes.get("id")
        if identifier:
            self.ids.append(identifier)
            self.elements[identifier] = (tag, attributes)
        for name in ("aria-labelledby", "aria-describedby", "aria-controls"):
            if attributes.get(name):
                self.references.extend((name, target) for target in attributes[name].split())


class DepthPublicationTests(unittest.TestCase):
    def test_legacy_edition_validates_and_renders_without_depth_fields(self):
        legacy = fixture()
        normalized = publisher.validate_edition(legacy, now=NOW)
        self.assertEqual(normalized["entries"], legacy["entries"])
        self.assertNotIn("figures", normalized)
        self.assertNotIn("deep_dive", normalized["entries"][0])
        document = REAL_RENDERER.render_edition(
            normalized, publisher.archive_rows({normalized["date"]: normalized})
        )
        parsed = DocumentReferences()
        parsed.feed(document)
        self.assertEqual(parsed.elements["entry-fictional-pilot"][0], "article")
        self.assertIn(SOURCE_URL, document)

    def test_deep_dive_cannot_attach_a_source_absent_from_its_entry(self):
        edition = fixture()
        edition["entries"][0]["deep_dive"] = [{
            "title": "Unsupported attribution", "text": "This citation must be rejected.",
            "source_urls": ["https://example.org/unrelated-report"],
        }]
        with self.assertRaisesRegex(ValueError, "cite sources included in its entry"):
            publisher.validate_edition(edition, now=NOW)

    def test_charts_reject_invalid_numbers_and_mixed_figure_kinds(self):
        for bad in (-1, float("nan"), float("inf"), float("-inf"), True, False):
            for field in ("value", "maximum"):
                with self.subTest(number=repr(bad), field=field):
                    edition = fixture()
                    figure = chart()
                    if field == "value":
                        figure["series"][0]["value"] = bad
                    else:
                        figure["maximum"] = bad
                    edition["figures"] = [figure]
                    with self.assertRaises(ValueError):
                        publisher.validate_edition(edition, now=NOW)
        mixed_bar = chart()
        mixed_bar["steps"] = pipeline()["steps"]
        mixed_pipeline = pipeline()
        mixed_pipeline.update(unit="ms", maximum=100, series=chart()["series"])
        for figure in (mixed_bar, mixed_pipeline):
            with self.subTest(kind=figure["kind"]):
                edition = fixture()
                edition["figures"] = [figure]
                with self.assertRaises(ValueError):
                    publisher.validate_edition(edition, now=NOW)

    def test_depth_roundtrip_and_rendered_id_references_remain_unambiguous(self):
        edition = fixture()
        item = edition["entries"][0]
        item.update(
            environments=["manufacturing", "logistics", "packaging"], stage="completed",
            form_factor="Fictional wheeled bimanual platform.",
            workflow=deepcopy(pipeline()["steps"]),
            workflow_note="An editorial breakdown, not a claim of a fully autonomous service.",
            deep_dive=[{
                "title": "Read the measured boundary", "text": "Interpretation of the entry's cited evidence.",
                "source_urls": [SOURCE_URL],
            }],
        )
        edition["editorial"] = [{
            "title": "A sourced introduction", "text": "A fictional summary with a traceable source.",
            "source_urls": [SOURCE_URL],
        }]
        # These valid slugs used to collide with a figure's generated heading ID.
        edition["figures"] = [chart("timing"), pipeline("timing-title")]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "deployments"
            root.mkdir()
            _, normalized = publisher.apply(edition, root, now=NOW, renderer=REAL_RENDERER)
            saved = publisher.read_json(root / "latest.json")
            dated = publisher.read_json(root / "editions" / edition["date"] / "edition.json")
            self.assertEqual(saved, normalized)
            self.assertEqual(dated, normalized)
            for name in ("environments", "stage", "form_factor", "workflow", "workflow_note", "deep_dive"):
                self.assertEqual(saved["entries"][0][name], item[name])
            self.assertEqual(saved["figures"], edition["figures"])
            self.assertEqual(saved["editorial"], edition["editorial"])
            document = (root / "index.html").read_text()

        parsed = DocumentReferences()
        parsed.feed(document)
        counts = Counter(parsed.ids)
        self.assertEqual({key: n for key, n in counts.items() if n != 1}, {})
        for attribute, target in parsed.references:
            with self.subTest(attribute=attribute, target=target):
                self.assertEqual(counts[target], 1, "Every ARIA reference must identify one rendered element")
        headings = []
        for identifier in ("timing", "timing-title"):
            tag, attrs = parsed.elements["figure-" + identifier]
            self.assertEqual(tag, "figure")
            heading = attrs["aria-labelledby"]
            self.assertEqual(parsed.elements[heading][0], "h3")
            headings.append(heading)
        self.assertEqual(len(set(headings)), 2)


if __name__ == "__main__":
    unittest.main()
