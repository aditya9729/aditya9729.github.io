#!/usr/bin/env python3
"""Prepare and verify bounded, resumable GitHub transfers for Fieldnotes content.

This program makes no network requests and holds no credentials. The connected
GitHub tools perform the writes described in CONNECTOR_PUBLISHING.md.
"""
import argparse
import contextlib
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile


REPOSITORY = "aditya9729/aditya9729.github.io"
BRANCH = "main"
REPO_ROOT = Path(__file__).resolve().parents[2]
CHUNK_LIMIT = 32 * 1024
SHA = re.compile(r"[a-f0-9]{40}\Z")
SHA256 = re.compile(r"[a-f0-9]{64}\Z")
GENERATED = {
    "robot/deployments/index.html", "robot/deployments/latest.json",
    "robot/deployments/archive.json", "robot/deployments/archive/index.html",
}
EDITION_PATH = re.compile(
    r"robot/deployments/editions/\d{4}-\d{2}-\d{2}/"
    r"(?:edition\.json|index\.html|history\.json|history/[a-f0-9]{24}/(?:edition\.json|index\.html))\Z"
)


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key: " + key)
        result[key] = value
    return result


def decode(raw):
    def reject_constant(value):
        raise ValueError("Invalid JSON constant: " + value)
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object, parse_constant=reject_constant)


def fields(value, names, label):
    if not isinstance(value, dict) or set(value) != set(names):
        raise ValueError("Unexpected or missing " + label + " fields.")


def sha(value, label="Git SHA"):
    if not isinstance(value, str) or not SHA.fullmatch(value):
        raise ValueError(label + " must be a lowercase 40-character Git SHA.")
    return value


def integer(value, label, minimum=0):
    if type(value) is not int or value < minimum:
        raise ValueError(label + " must be an integer at least " + str(minimum) + ".")
    return value


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def blob_sha(raw):
    return hashlib.sha1(b"blob " + str(len(raw)).encode("ascii") + b"\0" + raw).hexdigest()


def private_path(value, repo_root=REPO_ROOT):
    """Reject links, traversal, and artifacts inside the public repository."""
    path = Path(value).expanduser()
    if ".." in path.parts:
        raise ValueError("Transfer paths must not contain parent traversal.")
    path = path.absolute()
    for parent in (path, *path.parents):
        try:
            if stat.S_ISLNK(parent.lstat().st_mode):
                raise ValueError("Transfer paths must not use symlinks: " + str(parent))
        except FileNotFoundError:
            pass
    if path.resolve().is_relative_to(Path(repo_root).resolve()):
        raise ValueError("Keep transfer bundles, manifests, chunks, and receipts outside the public repository.")
    return path


def read_private(path, repo_root):
    path = private_path(path, repo_root)
    if not path.is_file():
        raise ValueError("Missing transfer file: " + str(path))
    with open(path, "rb") as handle:
        return handle.read()


def output_path(value):
    if (not isinstance(value, str) or "\\" in value or any(x in {"", ".", ".."} for x in value.split("/"))
            or any(ord(c) < 32 for c in value) or value.startswith("/")):
        raise ValueError("Invalid publication path.")
    if value not in GENERATED and not EDITION_PATH.fullmatch(value):
        raise ValueError("Out-of-scope publication path: " + value)
    return value


def header(value):
    if value.get("repository") != REPOSITORY or value.get("branch") != BRANCH:
        raise ValueError("This transfer is only for the configured website main branch.")
    sha(value.get("parent"), "Parent SHA")
    sha(value.get("base_tree"), "Base tree SHA")
    message = value.get("message")
    if (not isinstance(message, str) or not message.strip() or len(message) > 2000
            or any(ord(c) < 32 and c not in "\n\t" for c in message)):
        raise ValueError("Invalid publication commit message.")


def validate_bundle(value):
    fields(value, {"repository", "branch", "parent", "base_tree", "message", "tree_elements"}, "bundle")
    header(value)
    if not isinstance(value["tree_elements"], list):
        raise ValueError("tree_elements must be a list.")
    seen = set()
    for item in value["tree_elements"]:
        fields(item, {"path", "mode", "type", "content"}, "bundle entry")
        path = output_path(item["path"])
        if path in seen:
            raise ValueError("Duplicate publication path: " + path)
        seen.add(path)
        if item["mode"] != "100644" or item["type"] != "blob" or not isinstance(item["content"], str):
            raise ValueError("Only regular UTF-8 content blobs are allowed; deletions and executable/symlink modes are rejected.")
        item["content"].encode("utf-8")
    return value


def chunks(content, identifier):
    """Bound serialized JSON bytes, so escapes and multibyte text remain safe."""
    start, index = 0, 0
    while start < len(content) or (not content and index == 0):
        remaining = content[start:start + CHUNK_LIMIT]
        def packet(count):
            text = remaining[:count]
            return {"schema_version": 1, "blob_sha": identifier, "index": index,
                    "byte_length": len(text.encode("utf-8")), "content": text}
        lo, hi = 0, len(remaining)
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if len(encoded(packet(mid))) <= CHUNK_LIMIT:
                lo = mid
            else:
                hi = mid - 1
        if remaining and lo == 0:
            raise ValueError("Chunk limit cannot hold one character.")
        value = packet(lo)
        yield value, encoded(value)
        start += lo
        index += 1


def write_new(path, raw):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "wb") as handle:
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())


def prepare_bundle(bundle_path, output, repo_root=REPO_ROOT):
    raw = read_private(bundle_path, repo_root)
    bundle = validate_bundle(decode(raw))
    output = private_path(output, repo_root)
    if output.exists():
        raise ValueError("Transfer directory already exists. Resume with verify/receipt, or choose a new directory.")
    unique, tree = {}, []
    for item in bundle["tree_elements"]:
        data = item["content"].encode("utf-8")
        identifier = blob_sha(data)
        if identifier in unique and unique[identifier] != item["content"]:
            raise ValueError("Distinct contents have the same Git blob SHA; transfer stopped.")
        unique[identifier] = item["content"]
        tree.append({"path": item["path"], "mode": "100644", "type": "blob", "sha": identifier})
    manifest = {key: bundle[key] for key in ("repository", "branch", "parent", "base_tree", "message")}
    manifest.update({"schema_version": 1, "source_bundle_sha256": digest(raw), "max_chunk_bytes": CHUNK_LIMIT,
                     "noop": not tree, "blobs": [], "tree_elements": sorted(tree, key=lambda x: x["path"])})
    output.mkdir(parents=True, mode=0o700)
    for identifier, content in sorted(unique.items()):
        data = content.encode("utf-8")
        blob = {"sha": identifier, "sha256": digest(data), "byte_length": len(data), "parts": []}
        for value, part in chunks(content, identifier):
            filename = f"blob-{identifier}-{value['index']:04d}.json"
            write_new(output / filename, part)
            blob["parts"].append({"file": filename, "index": value["index"], "byte_length": value["byte_length"],
                                  "json_bytes": len(part), "sha256": digest(part)})
        manifest["blobs"].append(blob)
    write_new(output / "manifest.json", encoded(manifest))
    return manifest


def verify_transfer(manifest_path, repo_root=REPO_ROOT):
    path = private_path(manifest_path, repo_root)
    if path.name != "manifest.json":
        raise ValueError("Expected manifest.json in a private transfer directory.")
    raw = read_private(path, repo_root)
    manifest = decode(raw)
    fields(manifest, {"schema_version", "repository", "branch", "parent", "base_tree", "message",
                      "source_bundle_sha256", "max_chunk_bytes", "noop", "blobs", "tree_elements"}, "manifest")
    header(manifest)
    if manifest["schema_version"] != 1 or type(manifest["schema_version"]) is not int or manifest["max_chunk_bytes"] != CHUNK_LIMIT:
        raise ValueError("Unsupported transfer format or chunk limit.")
    if not isinstance(manifest["source_bundle_sha256"], str) or not SHA256.fullmatch(manifest["source_bundle_sha256"]):
        raise ValueError("Invalid source bundle checksum.")
    if not isinstance(manifest["blobs"], list) or not isinstance(manifest["tree_elements"], list):
        raise ValueError("Manifest blobs and tree_elements must be lists.")
    contents = {}
    for blob in manifest["blobs"]:
        fields(blob, {"sha", "sha256", "byte_length", "parts"}, "blob")
        identifier = sha(blob["sha"])
        integer(blob["byte_length"], "Blob byte length")
        if identifier in contents or not isinstance(blob["parts"], list) or not blob["parts"]:
            raise ValueError("Duplicate blob or missing parts.")
        pieces = []
        for index, part in enumerate(blob["parts"]):
            fields(part, {"file", "index", "byte_length", "json_bytes", "sha256"}, "part")
            integer(part["index"], "Part index")
            integer(part["byte_length"], "Part byte length")
            integer(part["json_bytes"], "Part JSON byte length", 1)
            if part["file"] != f"blob-{identifier}-{index:04d}.json" or part["index"] != index:
                raise ValueError("Chunk path/index mismatch; traversal and reordered parts are rejected.")
            packet_raw = read_private(path.parent / part["file"], repo_root)
            if (len(packet_raw) != part["json_bytes"] or len(packet_raw) > CHUNK_LIMIT
                    or digest(packet_raw) != part["sha256"]):
                raise ValueError("Chunk size/checksum mismatch.")
            packet = decode(packet_raw)
            fields(packet, {"schema_version", "blob_sha", "index", "byte_length", "content"}, "chunk")
            if (type(packet["schema_version"]) is not int or packet["schema_version"] != 1
                    or packet["blob_sha"] != identifier or type(packet["index"]) is not int or packet["index"] != index
                    or type(packet["byte_length"]) is not int or packet["byte_length"] != part["byte_length"]
                    or not isinstance(packet["content"], str) or len(packet["content"].encode("utf-8")) != part["byte_length"]):
                raise ValueError("Chunk metadata/content mismatch.")
            pieces.append(packet["content"])
        text = "".join(pieces)
        data = text.encode("utf-8")
        if len(data) != blob["byte_length"] or blob_sha(data) != identifier or digest(data) != blob["sha256"]:
            raise ValueError("Reassembled blob length/hash mismatch.")
        contents[identifier] = text
    paths, used = set(), set()
    for item in manifest["tree_elements"]:
        fields(item, {"path", "mode", "type", "sha"}, "tree entry")
        name = output_path(item["path"])
        if name in paths or item["mode"] != "100644" or item["type"] != "blob" or item["sha"] not in contents:
            raise ValueError("Duplicate/unsafe tree entry or missing blob.")
        paths.add(name)
        used.add(item["sha"])
    if used != set(contents) or type(manifest["noop"]) is not bool or manifest["noop"] != (not paths):
        raise ValueError("Unused blobs or inconsistent no-op state.")
    return manifest, contents, digest(raw)


def receipt_state(manifest_path, manifest, manifest_hash, repo_root):
    path = private_path(Path(manifest_path).parent / "receipt.json", repo_root)
    initial = {"schema_version": 1, "manifest_sha256": manifest_hash, "repository": REPOSITORY, "branch": BRANCH,
               "parent": manifest["parent"], "base_tree": manifest["base_tree"], "uploaded_blobs": [],
               "tree_sha": None, "commit_sha": None, "ref_updated": False, "updated_at": None}
    if not path.exists():
        return initial
    value = decode(read_private(path, repo_root))
    fields(value, set(initial), "receipt")
    for key in ("schema_version", "manifest_sha256", "repository", "branch", "parent", "base_tree"):
        if type(value[key]) is not type(initial[key]) or value[key] != initial[key]:
            raise ValueError("Receipt belongs to a different transfer.")
    uploaded = value["uploaded_blobs"]
    available = {blob["sha"] for blob in manifest["blobs"]}
    if not isinstance(uploaded, list) or any(not isinstance(s, str) for s in uploaded) or len(set(uploaded)) != len(uploaded) or not set(uploaded) <= available:
        raise ValueError("Receipt contains unknown or duplicate blobs.")
    for key in ("tree_sha", "commit_sha"):
        if value[key] is not None:
            sha(value[key], key)
    if ((value["tree_sha"] and set(uploaded) != available) or (value["commit_sha"] and not value["tree_sha"])
            or type(value["ref_updated"]) is not bool or (value["ref_updated"] and not value["commit_sha"])):
        raise ValueError("Receipt transfer stages are inconsistent.")
    if value["updated_at"] is not None:
        if not isinstance(value["updated_at"], str) or datetime.fromisoformat(value["updated_at"].replace("Z", "+00:00")).tzinfo is None:
            raise ValueError("Invalid receipt timestamp.")
    return value


@contextlib.contextmanager
def receipt_lock(directory, repo_root):
    path = private_path(directory / ".receipt.lock", repo_root)
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "r+") as handle:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        yield
        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def update_receipt(manifest_path, uploaded=(), tree_sha=None, commit_sha=None, ref_updated=False, repo_root=REPO_ROOT):
    manifest_path = private_path(manifest_path, repo_root)
    manifest, _, manifest_hash = verify_transfer(manifest_path, repo_root)
    with receipt_lock(manifest_path.parent, repo_root):
        value = receipt_state(manifest_path, manifest, manifest_hash, repo_root)
        available = {blob["sha"] for blob in manifest["blobs"]}
        if any(sha(s) not in available for s in uploaded):
            raise ValueError("Cannot record a blob outside this manifest.")
        value["uploaded_blobs"] = sorted(set(value["uploaded_blobs"]) | set(uploaded))
        for key, new in (("tree_sha", tree_sha), ("commit_sha", commit_sha)):
            if new is not None:
                sha(new, key)
                if value[key] is not None and value[key] != new:
                    raise ValueError("Cannot replace a recorded " + key + ". Prepare a fresh transfer after inspecting remote state.")
                value[key] = new
        value["ref_updated"] = value["ref_updated"] or ref_updated
        if manifest["noop"] and (value["uploaded_blobs"] or value["tree_sha"] or value["commit_sha"] or value["ref_updated"]):
            raise ValueError("An empty bundle cannot record Git writes.")
        if ((value["tree_sha"] and set(value["uploaded_blobs"]) != available) or (value["commit_sha"] and not value["tree_sha"])
                or (value["ref_updated"] and not value["commit_sha"])):
            raise ValueError("Record completed transfer stages in order.")
        value["updated_at"] = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        destination = private_path(manifest_path.parent / "receipt.json", repo_root)
        with tempfile.NamedTemporaryFile(dir=manifest_path.parent, prefix=".receipt-", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(encoded(value))
            handle.flush()
            os.fsync(handle.fileno())
        try:
            os.replace(temporary, destination)
        finally:
            temporary.unlink(missing_ok=True)
        return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("prepare", help="Create a new private manifest and bounded chunks.")
    prepare.add_argument("bundle", type=Path)
    prepare.add_argument("--output", required=True, type=Path)
    verify = commands.add_parser("verify", help="Verify all local bytes and return manifest plus resume receipt.")
    verify.add_argument("manifest", type=Path)
    receipt = commands.add_parser("receipt", help="Atomically checkpoint verified connector responses.")
    receipt.add_argument("manifest", type=Path)
    receipt.add_argument("--blob-sha", action="append", default=[])
    receipt.add_argument("--tree-sha")
    receipt.add_argument("--commit-sha")
    receipt.add_argument("--ref-updated", action="store_true")
    args = parser.parse_args()
    if args.command == "prepare":
        value = prepare_bundle(args.bundle, args.output)
        print(json.dumps({"manifest": str(args.output.absolute() / "manifest.json"), "noop": value["noop"],
                          "files": len(value["tree_elements"]), "blobs": len(value["blobs"]),
                          "chunks": sum(len(blob["parts"]) for blob in value["blobs"])}))
    elif args.command == "verify":
        manifest, _, checksum = verify_transfer(args.manifest)
        print(json.dumps({"manifest": manifest, "receipt": receipt_state(args.manifest, manifest, checksum, REPO_ROOT)}, ensure_ascii=False))
    else:
        print(json.dumps(update_receipt(args.manifest, args.blob_sha, args.tree_sha, args.commit_sha, args.ref_updated)))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, KeyError, OSError, UnicodeError) as exc:
        raise SystemExit("Connector transfer stopped: " + str(exc))
