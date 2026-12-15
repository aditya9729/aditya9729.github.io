#!/usr/bin/env python3
"""Validate and publish source-linked daily robot deployment editions."""
from __future__ import annotations

import argparse
import contextlib
from datetime import date, datetime, timedelta, timezone
import fcntl
import hashlib
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit, unquote
from zoneinfo import ZoneInfo


ROOT = Path(__file__).resolve().parent
REPOSITORY = "aditya9729/aditya9729.github.io"
WEB_ROOT = "/robot/deployments/"
NY = ZoneInfo("America/New_York")
ENVIRONMENTS = {"homes", "hotels", "grocery", "manufacturing", "logistics", "packaging", "general"}
STAGES = {"deployed", "pilot", "announced", "demo", "completed", "research"}
EVIDENCE = {"vendor", "customer", "independent", "paper"}
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
EDITION_FIELDS = {
    "schema_version", "date", "checked_at", "title", "summary", "coverage_note",
    "takeaways", "entries", "inference_focus", "experiment", "quiet", "change_note", "editorial", "figures",
}
ENTRY_FIELDS = {
    "id", "company", "robot", "title", "environments", "stage", "evidence",
    "evidence_note", "event_date", "freshness", "summary", "tasks", "constraints",
    "inference", "metrics", "implication", "sources", "form_factor", "workflow", "workflow_note", "deep_dive",
}
OPTIONAL_ENTRY_FIELDS = {"form_factor", "workflow", "workflow_note", "deep_dive"}
INFERENCE_FIELDS = {"location", "hardware", "model", "latency", "control", "optimization", "unknowns"}
TRACKING = {"fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "igshid", "_ga", "_gl"}
SECRET_QUERY = {
    "access_token", "api_key", "apikey", "authorization", "auth", "token",
    "password", "secret", "sig", "signature", "x-api-key", "key",
}
SCOPES = [
    "robot/deployments/index.html", "robot/deployments/latest.json",
    "robot/deployments/archive.json", "robot/deployments/archive/index.html",
    "robot/deployments/editions",
]


def encode(value):
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n"


def read_json(path):
    def pairs(values):
        result = {}
        for key, value in values:
            if key in result:
                raise ValueError("Duplicate JSON key: " + key)
            result[key] = value
        return result
    def constant(value):
        raise ValueError("Non-finite JSON value: " + value)
    return json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=pairs, parse_constant=constant)


def fields(value, allowed, required, where):
    if not isinstance(value, dict):
        raise ValueError(where + " must be an object.")
    missing, extra = set(required) - value.keys(), value.keys() - set(allowed)
    if missing or extra:
        raise ValueError(f"{where}: missing {sorted(missing)}, unsupported {sorted(extra)}.")


def plain(value, name, maximum=1200):
    if not isinstance(value, str) or not value.strip() or len(value) > maximum:
        raise ValueError(f"{name} must be nonempty text of at most {maximum} characters.")
    if any(ord(c) < 32 and c not in "\t\n\r" for c in value) or re.search(r"<\s*/?\s*[!a-zA-Z][^>]*>", value):
        raise ValueError(name + " must be plain text, without HTML or control characters.")
    return " ".join(value.split())


def array(value, name, minimum=0, maximum=12):
    if not isinstance(value, list) or not minimum <= len(value) <= maximum:
        raise ValueError(f"{name} must contain {minimum}–{maximum} items.")
    return value


def text_list(value, name, minimum=0, maximum=12, length=1200):
    result = [plain(x, name, length) for x in array(value, name, minimum, maximum)]
    if len(set(result)) != len(result):
        raise ValueError(name + " contains duplicate items.")
    return result


def timestamp(value, name="checked_at", now=None):
    if not isinstance(value, str) or "T" not in value:
        raise ValueError(name + " must include a time and explicit timezone.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError(name + " must be an ISO timestamp.") from exc
    if parsed.tzinfo is None:
        raise ValueError(name + " must include an explicit timezone.")
    parsed = parsed.astimezone(timezone.utc).replace(microsecond=0)
    clock = now or datetime.now(timezone.utc)
    if parsed > clock + timedelta(minutes=5):
        raise ValueError(name + " is in the future; use the time of a completed source review.")
    return parsed.isoformat().replace("+00:00", "Z")


def time_value(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def dated(value, name, latest, nullable=False):
    if value is None and nullable:
        return None
    if not isinstance(value, str) or not DATE.fullmatch(value):
        raise ValueError(name + " must be YYYY-MM-DD" + (" or null." if nullable else "."))
    try:
        parsed = date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError("Invalid " + name + ".") from exc
    if parsed > latest:
        raise ValueError(name + " is later than the completed review.")
    return value


def public_url(value):
    value = plain(value, "source URL", 2400)
    decoded = unquote(value)
    if any(c.isspace() or ord(c) < 32 for c in decoded) or "\\" in decoded:
        raise ValueError("Source URLs must not contain whitespace, control characters, or backslashes.")
    try:
        u = urlsplit(value)
        port = u.port
        host = (u.hostname or "").rstrip(".").lower().encode("idna").decode("ascii")
    except (ValueError, UnicodeError) as exc:
        raise ValueError("Invalid public HTTPS source URL.") from exc
    if u.scheme != "https" or not host or u.username is not None or u.password is not None or port not in (None, 443):
        raise ValueError("Use permanent public HTTPS URLs without embedded credentials or custom ports.")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        labels = host.split(".")
        if (len(labels) < 2 or any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels)
                or host.endswith((".localhost", ".local", ".internal", ".lan", ".home", ".home.arpa", ".localdomain", ".test", ".invalid"))
                or re.fullmatch(r"(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))*", host)):
            raise ValueError("Private, ambiguous, or invalid source hostname.")
    else:
        if not address.is_global:
            raise ValueError("Private, loopback, and reserved IPs cannot be public sources.")
    query = parse_qsl(u.query, keep_blank_values=True)
    if any(key.lower() in SECRET_QUERY or key.lower().startswith(("x-amz-", "x-goog-")) for key, _ in query):
        raise ValueError("Signed or credential-bearing URLs cannot be published; use a permanent public source.")
    if re.search(r"(?:^|[&?])(?:access_token|api_key|token|password|secret|signature)=", unquote(u.fragment), re.I):
        raise ValueError("The source URL fragment contains a credential parameter.")
    query = [(key, val) for key, val in query if not key.lower().startswith("utm_") and key.lower() not in TRACKING]
    netloc = "[" + host + "]" if ":" in host else host
    return urlunsplit(("https", netloc, u.path or "/", urlencode(query, doseq=True), u.fragment))


def source(value, latest):
    required = {"title", "url", "publisher", "date"}
    fields(value, required, required, "source")
    return {"title": plain(value["title"], "source title", 400), "url": public_url(value["url"]),
            "publisher": plain(value["publisher"], "publisher", 180),
            "date": dated(value["date"], "source date", latest, nullable=True)}


def entry(value, latest):
    fields(value, ENTRY_FIELDS, ENTRY_FIELDS - OPTIONAL_ENTRY_FIELDS, "entry")
    identifier = value["id"]
    if not isinstance(identifier, str) or len(identifier) > 96 or not SLUG.fullmatch(identifier):
        raise ValueError("Entry ids must contain lowercase letters, digits, and single hyphens, up to 96 characters.")
    result = {"id": identifier}
    for name, limit in [("company", 240), ("robot", 240), ("title", 300), ("evidence_note", 1800), ("summary", 2400), ("implication", 2000)]:
        result[name] = plain(value[name], name, limit)
    for name, choices in [("stage", STAGES), ("evidence", EVIDENCE), ("freshness", {"new", "baseline"})]:
        if not isinstance(value[name], str) or value[name] not in choices:
            raise ValueError("Unknown " + name + " label.")
        result[name] = value[name]
    envs = text_list(value["environments"], "environments", 1, 4, 20)
    if not set(envs) <= ENVIRONMENTS:
        raise ValueError("Unknown application environment.")
    result["environments"] = envs
    result["event_date"] = dated(value["event_date"], "event_date", latest, nullable=True)
    result["tasks"] = text_list(value["tasks"], "tasks", 1, 10)
    result["constraints"] = text_list(value["constraints"], "constraints", 1, 10)
    inference = value["inference"]
    fields(inference, INFERENCE_FIELDS, INFERENCE_FIELDS, "inference")
    result["inference"] = {key: plain(inference[key], "inference " + key, 1800) for key in sorted(INFERENCE_FIELDS - {"unknowns"})}
    result["inference"]["unknowns"] = text_list(inference["unknowns"], "inference unknowns", 0, 12)
    result["metrics"] = []
    for metric in array(value["metrics"], "metrics", 0, 10):
        fields(metric, {"label", "value", "detail"}, {"label", "value", "detail"}, "metric")
        result["metrics"].append({"label": plain(metric["label"], "metric label", 240),
                                  "value": plain(metric["value"], "metric value", 240),
                                  "detail": plain(metric["detail"], "metric conditions", 1400)})
    result["sources"] = [source(x, latest) for x in array(value["sources"], "sources", 1, 12)]
    if len({x["url"] for x in result["sources"]}) != len(result["sources"]):
        raise ValueError("Entry sources must use unique URLs.")
    for name, limit in [("form_factor", 240), ("workflow_note", 1200)]:
        if name in value:
            result[name] = plain(value[name], name, limit)
    if "workflow" in value:
        result["workflow"] = []
        for step in array(value["workflow"], "workflow", 2, 6):
            fields(step, {"title", "text"}, {"title", "text"}, "workflow step")
            result["workflow"].append({"title": plain(step["title"], "workflow title", 160),
                                       "text": plain(step["text"], "workflow text", 1000)})
        if not result.get("workflow_note"):
            raise ValueError("A workflow needs a workflow_note explaining its evidence and scope.")
    if "deep_dive" in value:
        result["deep_dive"] = sourced_paragraphs(value["deep_dive"], "deep_dive", {x["url"] for x in result["sources"]}, 1, 6)
    return result


def sourced_paragraphs(value, name, source_urls=None, minimum=1, maximum=6):
    result = []
    for paragraph in array(value, name, minimum, maximum):
        fields(paragraph, {"title", "text", "source_urls"}, {"title", "text", "source_urls"}, name)
        urls = list(dict.fromkeys(public_url(x) for x in array(paragraph["source_urls"], name + " sources", 1, 8)))
        if source_urls is not None and not set(urls) <= source_urls:
            raise ValueError(name + " must cite sources included in its entry.")
        result.append({"title": plain(paragraph["title"], name + " title", 240),
                       "text": plain(paragraph["text"], name + " text", 2400), "source_urls": urls})
    return result


def figures(value):
    result = []
    for figure in array(value, "figures", 0, 5):
        required = {"id", "kind", "title", "caption", "note", "source_urls"}
        fields(figure, required | {"series", "unit", "maximum", "steps"}, required, "figure")
        identifier = figure["id"]
        if not isinstance(identifier, str) or len(identifier) > 96 or not SLUG.fullmatch(identifier):
            raise ValueError("Figure id must be a safe slug.")
        if figure["kind"] not in {"bars", "pipeline"}:
            raise ValueError("Unknown figure kind.")
        row = {"id": identifier, "kind": figure["kind"],
               "title": plain(figure["title"], "figure title", 240),
               "caption": plain(figure["caption"], "figure caption", 1800),
               "note": plain(figure["note"], "figure note", 1800),
               "source_urls": list(dict.fromkeys(public_url(x) for x in array(figure["source_urls"], "figure sources", 1, 8)))}
        if figure["kind"] == "bars":
            if "steps" in figure:
                raise ValueError("A bar chart cannot contain pipeline steps.")
            row["unit"] = plain(figure.get("unit"), "chart unit", 40)
            row["series"] = []
            for item in array(figure.get("series"), "chart series", 2, 8):
                fields(item, {"label", "value", "detail"}, {"label", "value", "detail"}, "chart series")
                n = item["value"]
                if type(n) not in {int, float} or not 0 <= n <= 1e12:
                    raise ValueError("Chart values must be finite nonnegative numbers.")
                row["series"].append({"label": plain(item["label"], "chart label", 240), "value": n,
                                       "detail": plain(item["detail"], "chart detail", 1200)})
            maximum = figure.get("maximum", max(x["value"] for x in row["series"]) or 1)
            if type(maximum) not in {int, float} or not 0 < maximum <= 1e12 or maximum < max(x["value"] for x in row["series"]):
                raise ValueError("Chart maximum must include every bar and be positive.")
            row["maximum"] = maximum
        else:
            if set(figure) & {"series", "unit", "maximum"}:
                raise ValueError("A pipeline cannot contain chart values.")
            row["steps"] = []
            for step in array(figure.get("steps"), "pipeline steps", 2, 5):
                fields(step, {"title", "text"}, {"title", "text"}, "pipeline step")
                row["steps"].append({"title": plain(step["title"], "pipeline title", 160),
                                      "text": plain(step["text"], "pipeline text", 1000)})
        result.append(row)
    if len({x["id"] for x in result}) != len(result):
        raise ValueError("Figure ids must be unique.")
    return result


def validate_edition(value, now=None):
    fields(value, EDITION_FIELDS, EDITION_FIELDS - {"quiet", "change_note", "editorial", "figures"}, "edition")
    if type(value["schema_version"]) is not int or value["schema_version"] != 1:
        raise ValueError("Only schema_version 1 is supported.")
    checked = timestamp(value["checked_at"], now=now)
    check_time = time_value(checked)
    local_day = check_time.astimezone(NY).date()
    result = {"schema_version": 1, "date": dated(value["date"], "edition date", local_day), "checked_at": checked}
    for name, limit in [("title", 240), ("summary", 2400), ("coverage_note", 1800)]:
        result[name] = plain(value[name], name, limit)
    result["quiet"] = value.get("quiet", False)
    if type(result["quiet"]) is not bool:
        raise ValueError("quiet must be a boolean.")
    if "change_note" in value:
        result["change_note"] = plain(value["change_note"], "change_note", 1600)
    result["takeaways"] = []
    for takeaway in array(value["takeaways"], "takeaways", 0 if result["quiet"] else 1, 5):
        fields(takeaway, {"title", "text"}, {"title", "text"}, "takeaway")
        result["takeaways"].append({"title": plain(takeaway["title"], "takeaway title", 240),
                                     "text": plain(takeaway["text"], "takeaway", 1800)})
    result["entries"] = [entry(x, check_time.date()) for x in array(value["entries"], "entries", 0 if result["quiet"] else 1, 20)]
    if len({x["id"] for x in result["entries"]}) != len(result["entries"]):
        raise ValueError("Entry ids must be unique within an edition.")
    if result["quiet"] and any(x["freshness"] == "new" for x in result["entries"]):
        raise ValueError("A quiet edition cannot label a development as new.")
    source_catalogue = {source["url"] for item in result["entries"] for source in item["sources"]}
    if "editorial" in value:
        result["editorial"] = sourced_paragraphs(value["editorial"], "editorial", source_catalogue, minimum=1, maximum=5)
    if "figures" in value:
        result["figures"] = figures(value["figures"])
        if any(not set(figure["source_urls"]) <= source_catalogue for figure in result["figures"]):
            raise ValueError("Figure sources must appear in the edition's entry sources.")
    focus = value["inference_focus"]
    fields(focus, {"title", "summary", "points"}, {"title", "summary", "points"}, "inference_focus")
    result["inference_focus"] = {"title": plain(focus["title"], "inference focus title", 240),
                                  "summary": plain(focus["summary"], "inference focus summary", 2400), "points": []}
    for point in array(focus["points"], "inference focus points", 0, 10):
        fields(point, {"title", "text", "source_urls"}, {"title", "text", "source_urls"}, "inference focus point")
        urls = [public_url(x) for x in array(point["source_urls"], "inference sources", 1, 8)]
        result["inference_focus"]["points"].append({"title": plain(point["title"], "focus point title", 240),
                                                     "text": plain(point["text"], "focus point", 2200), "source_urls": list(dict.fromkeys(urls))})
    experiment = value["experiment"]
    required = {"title", "hypothesis", "steps", "success", "limitation"}
    fields(experiment, required, required, "experiment")
    result["experiment"] = {key: plain(experiment[key], "experiment " + key, 2200 if key != "title" else 240)
                              for key in sorted(required - {"steps"})}
    result["experiment"]["steps"] = text_list(experiment["steps"], "experiment steps", 1, 12, 1800)
    return result


def safe_path(root, relative):
    path = root / relative
    if path.is_symlink() or any(parent.is_symlink() for parent in path.parents if parent != root.parent):
        raise ValueError("Symlinked publication outputs are not supported.")
    if not path.resolve().is_relative_to(root.resolve()):
        raise ValueError("Output escaped the deployments directory.")
    return path


def load_editions(root, now=None):
    editions = {}
    folder = root / "editions"
    if folder.is_symlink():
        raise ValueError("The editions directory must not be a symlink.")
    if folder.exists():
        for directory in sorted(folder.iterdir()):
            if not directory.is_dir() or directory.is_symlink() or not DATE.fullmatch(directory.name):
                raise ValueError("Unexpected item in editions; use dated edition directories only.")
            path = safe_path(root, "editions/" + directory.name + "/edition.json")
            if not path.is_file():
                raise ValueError("A retained edition is missing edition.json: " + directory.name)
            edition = validate_edition(read_json(path), now=now)
            if edition["date"] != directory.name:
                raise ValueError("Stored edition date disagrees with its directory.")
            editions[directory.name] = edition
    latest_path = safe_path(root, "latest.json")
    if latest_path.exists():
        latest = validate_edition(read_json(latest_path), now=now)
        if not editions or latest != editions[max(editions)]:
            raise ValueError("latest.json disagrees with the dated archive. Repair the inconsistent state before updating.")
    elif editions:
        raise ValueError("The archive exists without latest.json. Restore the previous complete publication before updating.")
    return editions


def archive_rows(editions):
    return [{"date": e["date"], "title": e["title"], "url": WEB_ROOT + "editions/" + e["date"] + "/",
             "checked_at": e["checked_at"], "summary": e["summary"]}
            for _, e in sorted(editions.items(), reverse=True)]


def content_identity(edition):
    return {key: value for key, value in edition.items() if key not in {"checked_at", "change_note"}}


def load_renderer(root):
    path = root / "render.py"
    spec = importlib.util.spec_from_file_location("fieldnotes_renderer", path)
    if spec is None or spec.loader is None:
        raise ValueError("The edition renderer is unavailable.")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def snapshot_outputs(root, previous, replacement, archive, renderer):
    prefix = "editions/" + previous["date"] + "/"
    digest = hashlib.sha256(encode(previous).encode()).hexdigest()[:24]
    history_path = safe_path(root, prefix + "history.json")
    history = read_json(history_path) if history_path.exists() else []
    if not isinstance(history, list):
        raise ValueError("Invalid correction history manifest.")
    for row in history:
        fields(row, {"id", "checked_at", "superseded_at", "change_note", "url"},
               {"id", "checked_at", "superseded_at", "change_note", "url"}, "correction history")
        if not isinstance(row["id"], str) or not re.fullmatch(r"[a-f0-9]{24}", row["id"]):
            raise ValueError("Invalid correction snapshot id.")
        if row["url"] != WEB_ROOT + prefix + "history/" + row["id"] + "/":
            raise ValueError("Invalid correction snapshot URL.")
    if any(row["id"] == digest for row in history):
        raise ValueError("This prior edition is already retained as a correction snapshot.")
    history.append({"id": digest, "checked_at": previous["checked_at"], "superseded_at": replacement["checked_at"],
                    "change_note": replacement["change_note"], "url": WEB_ROOT + prefix + "history/" + digest + "/"})
    old_html = safe_path(root, prefix + "index.html")
    html = old_html.read_text(encoding="utf-8") if old_html.exists() else renderer.render_edition(previous, archive)
    return {prefix + "history/" + digest + "/edition.json": encode(previous),
            prefix + "history/" + digest + "/index.html": html,
            prefix + "history.json": encode(history)}


def plan(edition, root, now=None, renderer=None):
    edition = validate_edition(edition, now=now)
    editions = load_editions(root, now=now)
    renderer = renderer or load_renderer(root)
    outputs = {}
    if editions:
        latest = editions[max(editions)]
        if edition["date"] < latest["date"]:
            raise ValueError("This edition is older than the latest published date; the current edition was preserved.")
        if time_value(edition["checked_at"]) < time_value(latest["checked_at"]):
            raise ValueError("A stale review cannot replace a newer completed review.")
    previous = editions.get(edition["date"])
    if previous:
        material = content_identity(previous) != content_identity(edition)
        if not material and "change_note" not in edition and "change_note" in previous:
            edition["change_note"] = previous["change_note"]
        if edition != previous and time_value(edition["checked_at"]) <= time_value(previous["checked_at"]):
            raise ValueError("A changed edition needs a later completed review timestamp.")
        if material:
            if not edition.get("change_note"):
                raise ValueError("A material same-day correction requires an explicit change_note.")
            outputs.update(snapshot_outputs(root, previous, edition, archive_rows(editions), renderer))
    editions[edition["date"]] = edition
    archive = archive_rows(editions)
    latest = editions[max(editions)]
    html = renderer.render_edition(edition, archive)
    outputs.update({"editions/" + edition["date"] + "/edition.json": encode(edition),
                    "editions/" + edition["date"] + "/index.html": html,
                    "index.html": html if edition["date"] == latest["date"] else renderer.render_edition(latest, archive),
                    "latest.json": encode(latest), "archive.json": encode(archive),
                    "archive/index.html": renderer.render_archive(archive)})
    return outputs, edition


def write_transaction(root, outputs):
    changes = {}
    for relative, content in outputs.items():
        if not isinstance(content, str):
            raise ValueError("The renderer must produce UTF-8 text.")
        path = safe_path(root, relative)
        if path.exists() and not path.is_file():
            raise ValueError("A publication output is not a regular file.")
        before, after = path.read_bytes() if path.exists() else None, content.encode("utf-8")
        if before != after:
            if "/history/" in relative and before is not None:
                raise ValueError("Retained correction snapshots are immutable.")
            changes[path] = (before, after)
    staged, replaced, created_dirs = {}, [], set()
    completed = False
    try:
        for path, (_, after) in changes.items():
            parent = path.parent
            while parent.is_relative_to(root) and not parent.exists():
                created_dirs.add(parent)
                parent = parent.parent
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".fieldnotes-stage-", delete=False) as handle:
                handle.write(after)
                handle.flush()
                os.fsync(handle.fileno())
                staged[path] = Path(handle.name)
            os.chmod(staged[path], 0o644)
        for path in sorted(changes, key=lambda p: (p == root / "latest.json", str(p))):
            os.replace(staged[path], path)
            replaced.append(path)
        completed = True
    except Exception:
        for path in reversed(replaced):
            before = changes[path][0]
            if before is None:
                path.unlink(missing_ok=True)
            else:
                with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".fieldnotes-restore-", delete=False) as handle:
                    handle.write(before)
                    backup = Path(handle.name)
                os.chmod(backup, 0o644)
                os.replace(backup, path)
        raise
    finally:
        for path in staged.values():
            path.unlink(missing_ok=True)
        if not completed:
            # Empty new date directories would otherwise resemble corrupt editions
            # to the next run. Remove only directories created by this transaction.
            for directory in sorted(created_dirs, key=lambda p: len(p.parts), reverse=True):
                try:
                    directory.rmdir()
                except OSError:
                    pass
    return len(changes)


@contextlib.contextmanager
def publication_lock(root):
    identity = hashlib.sha256(str(root.resolve()).encode()).hexdigest()[:24]
    with open(Path(tempfile.gettempdir()) / ("robot-deployments-" + identity + ".lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def apply(edition, root=ROOT, now=None, renderer=None):
    root = Path(root).resolve()
    with publication_lock(root):
        outputs, normalized = plan(edition, root, now=now, renderer=renderer)
        return write_transaction(root, outputs), normalized


def render(root=ROOT, now=None, renderer=None):
    root = Path(root).resolve()
    with publication_lock(root):
        editions = load_editions(root, now=now)
        if not editions:
            raise ValueError("No saved edition is available to render.")
        renderer = renderer or load_renderer(root)
        archive = archive_rows(editions)
        latest = editions[max(editions)]
        outputs = {"index.html": renderer.render_edition(latest, archive), "archive.json": encode(archive),
                   "archive/index.html": renderer.render_archive(archive)}
        for day, edition in editions.items():
            outputs["editions/" + day + "/index.html"] = renderer.render_edition(edition, archive)
        # Rendering does not change review timestamps, data, or immutable correction snapshots.
        return write_transaction(root, outputs), latest


def git(root, *args):
    env = os.environ.copy()
    if not env.get("GIT_SSL_CAINFO") and env.get("SSL_CERT_FILE"):
        env["GIT_SSL_CAINFO"] = env["SSL_CERT_FILE"]
    process = subprocess.run(["git", "-C", str(root.parent.parent), *args], text=True, capture_output=True, env=env)
    if process.returncode:
        # Git error text may contain a credential-bearing remote; keep it out of public logs.
        raise ValueError("Git " + args[0] + " failed. Inspect the local checkout/authentication and retry safely.")
    return process.stdout.strip()


def allowed_output(name):
    if name in set(SCOPES[:-1]):
        return True
    return bool(re.fullmatch(r"robot/deployments/editions/\d{4}-\d{2}-\d{2}/(?:edition\.json|index\.html|history\.json|history/[a-f0-9]{24}/(?:edition\.json|index\.html))", name))


def publication_files(root=ROOT):
    root = Path(root).resolve()
    names = set(git(root, "diff", "--name-only", "HEAD", "--", *SCOPES).splitlines())
    names.update(git(root, "ls-files", "--others", "--exclude-standard", "--", *SCOPES).splitlines())
    result = []
    for name in sorted(names):
        if not allowed_output(name):
            raise ValueError("Unexpected file in the generated publication scope: " + name)
        relative = name.removeprefix("robot/deployments/")
        path = safe_path(root, relative)
        if not path.is_file():
            raise ValueError("Publication does not delete saved editions; restore the missing output before continuing.")
        result.append({"path": name, "mode": "100644", "type": "blob", "content": path.read_text(encoding="utf-8")})
    return result


def bundle(path, edition, root=ROOT):
    root, path = Path(root).resolve(), Path(path).resolve()
    if path.is_relative_to(root.parent.parent):
        raise ValueError("Save connector bundles outside the public Git repository.")
    elements = publication_files(root)
    result = {"repository": REPOSITORY, "branch": "main", "parent": git(root, "rev-parse", "HEAD"),
              "base_tree": git(root, "rev-parse", "HEAD^{tree}"),
              "message": "Update deployment brief " + edition["date"] + " (" + edition["checked_at"] + ")",
              "tree_elements": elements}
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        handle.write(encode(result).encode("utf-8"))
        temporary = Path(handle.name)
    os.replace(temporary, path)
    return len(elements)


def push(edition, root=ROOT):
    root = Path(root).resolve()
    if git(root, "branch", "--show-current") != "main":
        raise ValueError("Use a current main checkout for --push, or export a connector bundle.")
    if git(root, "diff", "--cached", "--name-only"):
        raise ValueError("Preserve existing staged work; this publisher requires a clean Git index.")
    remote_url = git(root, "remote", "get-url", "origin")
    if remote_url.rstrip("/").removesuffix(".git") not in {
        "https://github.com/" + REPOSITORY, "git@github.com:" + REPOSITORY,
        "ssh://git@github.com/" + REPOSITORY,
    }:
        raise ValueError("Origin is not the configured website repository; no push was attempted.")
    remote = git(root, "ls-remote", "origin", "refs/heads/main").split()
    head = git(root, "rev-parse", "HEAD")
    if not remote or remote[0] != head:
        raise ValueError("Remote main moved or differs from this checkout. Refresh main, reapply the edition, and publish without force.")
    elements = publication_files(root)
    if not elements:
        return 0
    names = [x["path"] for x in elements]
    git(root, "add", "--", *names)
    if set(git(root, "diff", "--cached", "--name-only").splitlines()) != set(names):
        raise ValueError("The Git index changed during publication; inspect staged files before continuing.")
    git(root, "commit", "-m", "Update deployment brief " + edition["date"] + " (" + edition["checked_at"] + ")", "--", *names)
    # Ordinary fast-forward push; a competing commit fails instead of overwriting it.
    git(root, "push", "origin", "HEAD:refs/heads/main")
    return len(elements)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operations = parser.add_subparsers(dest="operation", required=True)
    update = operations.add_parser("apply", help="Validate a completed source review, preserve history, and render it.")
    update.add_argument("edition", type=Path)
    modes = update.add_mutually_exclusive_group()
    modes.add_argument("--bundle", type=Path)
    modes.add_argument("--push", action="store_true")
    operations.add_parser("render", help="Re-render saved editions without changing their review times.")
    validate = operations.add_parser("validate", help="Check an edition without writing public files.")
    validate.add_argument("edition", type=Path)
    args = parser.parse_args()
    if args.operation == "validate":
        edition = validate_edition(read_json(args.edition))
        print(f"Valid edition {edition['date']}: {len(edition['entries'])} source-linked entries.")
        return
    if args.operation == "render":
        changed, edition = render()
    else:
        changed, edition = apply(read_json(args.edition))
        if args.bundle:
            print(f"Prepared {bundle(args.bundle, edition)} generated files for connector publication.")
        elif args.push:
            print(f"Pushed {push(edition)} generated files. Verify the live page before reporting publication success.")
    print(f"Edition {edition['date']}; checked {edition['checked_at']}; {changed} local files changed.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError) as exc:
        raise SystemExit("Deployment publication stopped: " + str(exc))
