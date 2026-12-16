"""Transfer integrity checks with fictional commits and temporary local files."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


SPEC = importlib.util.spec_from_file_location("fieldnotes_connector_transfer", Path(__file__).resolve().parents[1] / "connector_transfer.py")
transfer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(transfer)


class ConnectorTransferTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.repo = self.base / "public-repo"
        self.repo.mkdir()
        self.bundle = self.base / "publication.json"
        self.output = self.base / "transfer"

    def tearDown(self):
        self.temp.cleanup()

    def fixture(self, elements=None):
        return {"repository": transfer.REPOSITORY, "branch": "main", "parent": "a" * 40,
                "base_tree": "b" * 40, "message": "Publish a fictional test edition",
                "tree_elements": elements if elements is not None else [
                    {"path": "robot/deployments/index.html", "mode": "100644", "type": "blob", "content": "abcdef"},
                    {"path": "robot/deployments/latest.json", "mode": "100644", "type": "blob", "content": "{}\n"},
                ]}

    def prepare(self, value=None):
        self.bundle.write_bytes(transfer.encoded(value if value is not None else self.fixture()))
        return transfer.prepare_bundle(self.bundle, self.output, self.repo)

    def verify(self):
        return transfer.verify_transfer(self.output / "manifest.json", self.repo)

    def test_unicode_roundtrip_is_bounded_and_duplicate_content_is_uploaded_once(self):
        text = ('<p>🤖 café — 毛巾 "quotes" \\ slash\n</p>\n' * 3500)
        paths = ["robot/deployments/index.html", "robot/deployments/editions/2026-12-15/index.html"]
        manifest = self.prepare(self.fixture([{"path": path, "mode": "100644", "type": "blob", "content": text} for path in paths]))
        self.assertEqual(len(manifest["blobs"]), 1)
        self.assertEqual(len(manifest["tree_elements"]), 2)
        self.assertGreater(len(manifest["blobs"][0]["parts"]), 1)
        for part in manifest["blobs"][0]["parts"]:
            raw = (self.output / part["file"]).read_bytes()
            self.assertLessEqual(len(raw), 32768)
            self.assertEqual(len(raw), part["json_bytes"])
        checked, contents, _ = self.verify()
        data = text.encode("utf-8")
        expected_sha = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
        self.assertEqual(checked["blobs"][0]["sha"], expected_sha)
        self.assertEqual(contents, {expected_sha: text})
        self.assertEqual({row["sha"] for row in checked["tree_elements"]}, {expected_sha})

    def test_scope_metadata_duplicates_and_unsafe_modes_are_rejected(self):
        cases = []
        for name, value in [("repository", "someone/else"), ("branch", "development"),
                            ("parent", "abc"), ("base_tree", "g" * 40)]:
            bad = self.fixture(); bad[name] = value; cases.append(bad)
        for path in ["robot/deployments/render.py", "robot/deployments/../index.html", "/robot/deployments/index.html",
                     "robot//deployments/index.html", "robot/deployments/editions/2026-12-15/../../secret.json"]:
            bad = self.fixture(); bad["tree_elements"][0]["path"] = path; cases.append(bad)
        for mode in ["100755", "120000", "040000"]:
            bad = self.fixture(); bad["tree_elements"][0]["mode"] = mode; cases.append(bad)
        bad = self.fixture(); bad["tree_elements"].append(copy.deepcopy(bad["tree_elements"][0])); cases.append(bad)
        bad = self.fixture(); bad["tree_elements"][0]["content"] = None; cases.append(bad)
        for bad in cases:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                transfer.validate_bundle(bad)
        with self.assertRaisesRegex(ValueError, "Duplicate JSON key"):
            transfer.decode(b'{"branch":"main","branch":"other"}')

    def test_private_artifacts_and_symlinks_are_enforced(self):
        self.bundle.write_bytes(transfer.encoded(self.fixture()))
        with self.assertRaisesRegex(ValueError, "outside the public"):
            transfer.prepare_bundle(self.bundle, self.repo / "accidental-public-transfer", self.repo)
        link = self.base / "bundle-link.json"
        link.symlink_to(self.bundle)
        with self.assertRaisesRegex(ValueError, "symlinks"):
            transfer.prepare_bundle(link, self.output, self.repo)
        directory_link = self.base / "directory-link"
        directory_link.symlink_to(self.repo, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "symlinks"):
            transfer.prepare_bundle(self.bundle, directory_link / "transfer", self.repo)
        manifest = transfer.prepare_bundle(self.bundle, self.output, self.repo)
        chunk = self.output / manifest["blobs"][0]["parts"][0]["file"]
        saved = self.base / "saved-part.json"
        chunk.rename(saved)
        chunk.symlink_to(saved)
        with self.assertRaisesRegex(ValueError, "symlinks"):
            self.verify()

    def test_corruption_is_rejected_even_if_part_checksum_is_rewritten(self):
        manifest = self.prepare(self.fixture([self.fixture()["tree_elements"][0]]))
        part = manifest["blobs"][0]["parts"][0]
        path = self.output / part["file"]
        packet = json.loads(path.read_text())
        packet["content"] = "zbcdef"
        raw = transfer.encoded(packet)
        path.write_bytes(raw)
        with self.assertRaisesRegex(ValueError, "checksum"):
            self.verify()
        part["sha256"] = hashlib.sha256(raw).hexdigest()
        part["json_bytes"] = len(raw)
        (self.output / "manifest.json").write_bytes(transfer.encoded(manifest))
        with self.assertRaisesRegex(ValueError, "blob length/hash"):
            self.verify()

    def test_empty_bundle_is_a_noop_and_cannot_record_git_writes(self):
        manifest = self.prepare(self.fixture([]))
        self.assertTrue(manifest["noop"])
        self.assertEqual(manifest["blobs"], [])
        self.assertEqual(self.verify()[1], {})
        with self.assertRaisesRegex(ValueError, "empty bundle"):
            transfer.update_receipt(self.output / "manifest.json", tree_sha="c" * 40, repo_root=self.repo)

    def test_receipts_resume_safely_and_are_bound_to_the_manifest(self):
        manifest = self.prepare()
        path = self.output / "manifest.json"
        first, second = [blob["sha"] for blob in manifest["blobs"]]
        receipt = transfer.update_receipt(path, uploaded=[first], repo_root=self.repo)
        self.assertEqual(receipt["uploaded_blobs"], [first])
        self.assertIsNone(receipt["commit_sha"])
        with self.assertRaisesRegex(ValueError, "in order"):
            transfer.update_receipt(path, tree_sha="c" * 40, repo_root=self.repo)
        transfer.update_receipt(path, uploaded=[second], repo_root=self.repo)
        transfer.update_receipt(path, tree_sha="c" * 40, repo_root=self.repo)
        transfer.update_receipt(path, commit_sha="d" * 40, repo_root=self.repo)
        finished = transfer.update_receipt(path, ref_updated=True, repo_root=self.repo)
        self.assertTrue(finished["ref_updated"])
        self.assertEqual(set(finished["uploaded_blobs"]), {first, second})
        with self.assertRaisesRegex(ValueError, "Cannot replace"):
            transfer.update_receipt(path, commit_sha="e" * 40, repo_root=self.repo)
        manifest["parent"] = "f" * 40
        path.write_bytes(transfer.encoded(manifest))
        changed, _, checksum = self.verify()
        with self.assertRaisesRegex(ValueError, "different transfer"):
            transfer.receipt_state(path, changed, checksum, self.repo)


if __name__ == "__main__":
    unittest.main()
