#!/usr/bin/env python3
"""Validate and build Context editions; export scoped, reviewable Git changes."""
from __future__ import annotations

import argparse
import datetime as dt
from email.utils import format_datetime
import hashlib
from html.parser import HTMLParser
from http.client import HTTPException
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import re
import ssl
import subprocess
import tempfile
import unicodedata
from urllib.parse import parse_qsl, urlsplit
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
REPOSITORY = "aditya9729/aditya9729.github.io"
TIMEZONE = "America/New_York"
NY = ZoneInfo(TIMEZONE)
UTC = dt.timezone.utc
ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
DAY = re.compile(r"\d{4}-\d{2}-\d{2}\Z")
MAX_JSON_BYTES = 4 * 1024 * 1024
LIVE_BASE = "https://aditya9729.github.io"
MAX_LIVE_BYTES = 12 * 1024 * 1024
LIVE_TIMEOUT = 15
REGIONS = {"world", "us", "india"}


class ValidationError(ValueError):
    """A draft or publication would violate the public edition contract."""


def fail(label, message):
    raise ValidationError(f"{label}: {message}")


def clock(now=None):
    value = now or dt.datetime.now(UTC)
    if value.tzinfo is None or value.utcoffset() is None:
        fail("clock", "timezone-aware current time required")
    return value.astimezone(UTC)


def encode(value):
    return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"


def fingerprint(value):
    payload = json.dumps(value, ensure_ascii=False, sort_keys=True,
                         separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail("JSON", f"duplicate key {key!r}")
        result[key] = value
    return result


def decode(content, label="JSON"):
    if len(content.encode("utf-8")) > MAX_JSON_BYTES:
        fail(label, "edition exceeds the 4 MiB limit")
    try:
        return json.loads(content, object_pairs_hook=_pairs,
                          parse_constant=lambda value: fail(label, f"invalid number {value}"))
    except (json.JSONDecodeError, UnicodeError) as exc:
        fail(label, f"invalid UTF-8 JSON ({exc})")


def load(path):
    path = Path(path)
    if path.is_symlink() or not path.is_file():
        fail(str(path), "expected a regular JSON file")
    if path.stat().st_size > MAX_JSON_BYTES:
        fail(str(path), "edition exceeds the 4 MiB limit")
    return decode(path.read_text(encoding="utf-8"), str(path))


def obj(value, label, required, optional=()):
    if not isinstance(value, dict):
        fail(label, "expected an object")
    missing = set(required) - value.keys()
    extra = value.keys() - set(required) - set(optional)
    if missing:
        fail(label, "missing " + ", ".join(sorted(missing)))
    if extra:
        fail(label, "unknown fields " + ", ".join(sorted(extra)))
    return value


def text(value, label, maximum=6000):
    if not isinstance(value, str) or not value.strip():
        fail(label, "expected nonempty plain text")
    if len(value) > maximum:
        fail(label, f"exceeds {maximum} characters")
    if any(ord(c) < 32 and c not in "\n\t" for c in value) or "\x7f" in value:
        fail(label, "contains control characters")
    return value


def ident(value, label):
    if not isinstance(value, str) or len(value) > 100 or not ID.fullmatch(value):
        fail(label, "expected a lowercase kebab-case ID, up to 100 characters")
    return value


def integer(value, label, minimum=1, maximum=1000000):
    if type(value) is not int or not minimum <= value <= maximum:
        fail(label, f"expected integer in [{minimum}, {maximum}]")
    return value


def boolean(value, label):
    if type(value) is not bool:
        fail(label, "expected a boolean")


def array(value, label, minimum=0, maximum=30):
    if not isinstance(value, list) or not minimum <= len(value) <= maximum:
        fail(label, f"expected a list with {minimum}–{maximum} entries")
    return value


def texts(value, label, minimum=1, maximum=30, chars=6000):
    for index, item in enumerate(array(value, label, minimum, maximum)):
        text(item, f"{label}[{index}]", chars)


def date(value, label):
    if not isinstance(value, str) or not DAY.fullmatch(value):
        fail(label, "expected YYYY-MM-DD")
    try:
        return dt.date.fromisoformat(value)
    except ValueError:
        fail(label, "invalid calendar date")


def timestamp(value, label, now):
    if not isinstance(value, str) or "T" not in value or len(value) > 40:
        fail(label, "expected an ISO-8601 timestamp with timezone")
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        fail(label, "invalid ISO-8601 timestamp")
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        fail(label, "timestamp must include a timezone")
    if parsed > now:
        fail(label, "timestamp is in the future")
    return parsed


def public_url(value, label):
    text(value, label, 2500)
    if any(c.isspace() or ord(c) < 32 for c in value) or "\\" in value:
        fail(label, "URL contains whitespace or a backslash")
    try:
        parsed = urlsplit(value)
        host = parsed.hostname
        parsed.port
    except ValueError:
        fail(label, "invalid URL")
    if parsed.scheme != "https" or not host or parsed.username or parsed.password:
        fail(label, "requires a public HTTPS URL without embedded credentials")
    if host == "localhost" or host.endswith((".localhost", ".local")) or "." not in host:
        fail(label, "requires a public host")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None
    if address is not None and not address.is_global:
        fail(label, "private/local network URLs cannot be published")
    sensitive = {"token", "access_token", "api_key", "apikey", "password", "secret", "authorization",
                 "x-amz-signature", "x-amz-credential", "x-amz-security-token", "sig"}
    if any(key.casefold() in sensitive for key, _ in parse_qsl(parsed.query)):
        fail(label, "URL contains a credential-like query parameter")


def references(value, available, label, minimum=1):
    array(value, label, minimum, 30)
    for ref in value:
        ident(ref, label)
    if len(set(value)) != len(value) or not set(value) <= set(available):
        fail(label, "contains duplicate or missing references")


def validate(edition, now=None, *, require_key_points=False):
    """Validate version-1 content, requiring ten key points for submitted drafts.

    Historical editions may lack key_points. If the field is present, its full
    contract is enforced in every mode. Validation does not assert factual accuracy.
    """
    now = clock(now)
    obj(edition, "edition", ("schema_version", "date", "title", "intro", "cutoff_at",
        "published_at", "timezone", "edition_kind", "takeaways", "stories", "watch", "corrections"),
        ("coverage_note",))
    if type(edition["schema_version"]) is not int or edition["schema_version"] != 1:
        fail("schema_version", "only version 1 is supported")
    day = date(edition["date"], "edition.date")
    if day > now.astimezone(NY).date():
        fail("edition.date", "future New York edition cannot be published")
    if edition["timezone"] != TIMEZONE:
        fail("edition.timezone", f"must be {TIMEZONE}")
    if edition["edition_kind"] not in ("morning", "launch", "update"):
        fail("edition_kind", "must be morning, launch, or update")
    cut = timestamp(edition["cutoff_at"], "cutoff_at", now)
    published = timestamp(edition["published_at"], "published_at", now)
    if cut > published or published.astimezone(NY).date() < day:
        fail("edition timestamps", "cutoff must precede publication, which cannot precede the edition date")
    text(edition["title"], "title", 300)
    text(edition["intro"], "intro", 6000)
    if "coverage_note" in edition:
        text(edition["coverage_note"], "coverage_note", 3000)
    texts(edition["takeaways"], "takeaways", 1, 12, 1800)
    stories = array(edition["stories"], "stories", 1, 30)
    story_map, question_ids, leads = {}, set(), set()
    # A date-only source may use its publisher's timezone, including next-day India coverage.
    latest_global_day = now.astimezone(ZoneInfo("Pacific/Kiritimati")).date()
    for story in stories:
        obj(story, "story", ("id", "version", "region", "topic", "headline", "dek", "summary",
            "event_date", "change", "sections", "sources"),
            ("lead", "related_ids", "terms", "explainer", "questions", "key_points"))
        sid = ident(story["id"], "story.id")
        if sid in story_map:
            fail(sid, "duplicate story ID")
        story_map[sid] = story
        integer(story["version"], f"{sid}.version")
        if not isinstance(story["region"], str) or story["region"] not in REGIONS:
            fail(sid, "invalid region")
        for key, limit in (("topic", 160), ("headline", 400), ("dek", 1800), ("summary", 6000), ("change", 5000)):
            text(story[key], f"{sid}.{key}", limit)
        if date(story["event_date"], f"{sid}.event_date") > latest_global_day:
            fail(sid, "event_date is later than the current date anywhere in the world")
        if "lead" in story:
            boolean(story["lead"], f"{sid}.lead")
            if story["lead"]:
                if story["region"] in leads:
                    fail(sid, "only one lead is allowed per region")
                leads.add(story["region"])
        source_ids = set()
        for source in array(story["sources"], f"{sid}.sources", 1, 30):
            obj(source, f"{sid}.source", ("id", "publisher", "title", "url", "published_at"))
            source_id = ident(source["id"], f"{sid}.source.id")
            if source_id in source_ids:
                fail(sid, "duplicate source ID")
            source_ids.add(source_id)
            text(source["publisher"], f"{sid}.publisher", 250)
            text(source["title"], f"{sid}.source.title", 800)
            public_url(source["url"], f"{sid}.source.url")
            if isinstance(source["published_at"], str) and DAY.fullmatch(source["published_at"]):
                if date(source["published_at"], f"{sid}.source.published_at") > latest_global_day:
                    fail(sid, "source date is in the future")
            else:
                timestamp(source["published_at"], f"{sid}.source.published_at", now)
        if require_key_points and "key_points" not in story:
            fail(f"{sid}.key_points", "new drafts require exactly 10 sourced key points per story")
        if "key_points" in story:
            points = array(story["key_points"], f"{sid}.key_points", 10, 10)
            titles, bodies = set(), set()
            for index, point in enumerate(points):
                label = f"{sid}.key_points[{index}]"
                obj(point, label, ("title", "text", "source_ids"))
                for key, limit, seen in (("title", 160, titles), ("text", 1600, bodies)):
                    value = text(point[key], f"{label}.{key}", limit)
                    normalized = " ".join(unicodedata.normalize("NFKC", value).casefold().split())
                    if normalized in seen:
                        fail(f"{label}.{key}", f"duplicate normalized key point {key}")
                    seen.add(normalized)
                references(point["source_ids"], source_ids, f"{label}.source_ids")
        sections = {}
        for section in array(story["sections"], f"{sid}.sections", 1, 16):
            obj(section, f"{sid}.section", ("id", "title", "paragraphs", "source_ids"))
            section_id = ident(section["id"], f"{sid}.section.id")
            if section_id in sections:
                fail(sid, "duplicate section ID")
            sections[section_id] = section
            text(section["title"], f"{sid}.section.title", 300)
            texts(section["paragraphs"], f"{sid}.paragraphs", 1, 30, 20000)
            references(section["source_ids"], source_ids, f"{sid}.section.source_ids")
        for term in array(story.get("terms", []), f"{sid}.terms", 0, 30):
            obj(term, f"{sid}.term", ("term", "definition"))
            text(term["term"], f"{sid}.term", 250)
            text(term["definition"], f"{sid}.definition", 4000)
        if "explainer" in story:
            exp = obj(story["explainer"], f"{sid}.explainer", ("type", "title", "intro", "items"))
            if exp["type"] not in ("tabs", "timeline"):
                fail(sid, "unknown explainer type")
            text(exp["title"], f"{sid}.explainer.title", 300)
            text(exp["intro"], f"{sid}.explainer.intro", 4000)
            for item in array(exp["items"], f"{sid}.explainer.items", 1, 20):
                obj(item, f"{sid}.explainer.item", ("label", "title", "body"))
                for key, limit in (("label", 160), ("title", 300), ("body", 6000)):
                    text(item[key], f"{sid}.explainer.{key}", limit)
        for q in array(story.get("questions", []), f"{sid}.questions", 0, 12):
            obj(q, f"{sid}.question", ("id", "version", "prompt", "options", "answer", "explanation",
                "option_explanations", "section_id", "source_ids", "concept", "durable"))
            qid = ident(q["id"], f"{sid}.question.id")
            if qid in question_ids:
                fail(qid, "question IDs must be unique across the edition")
            question_ids.add(qid)
            if integer(q["version"], f"{qid}.version") != story["version"]:
                fail(qid, "question version must match its story version")
            text(q["prompt"], f"{qid}.prompt", 2000)
            texts(q["options"], f"{qid}.options", 2, 6, 1800)
            if len({v.strip().casefold() for v in q["options"]}) != len(q["options"]):
                fail(qid, "answer options must be distinct")
            integer(q["answer"], f"{qid}.answer", 0, len(q["options"]) - 1)
            text(q["explanation"], f"{qid}.explanation", 5000)
            texts(q["option_explanations"], f"{qid}.option_explanations", len(q["options"]), len(q["options"]), 4000)
            ident(q["section_id"], f"{qid}.section_id")
            if q["section_id"] not in sections:
                fail(qid, "question section_id is missing from its story")
            references(q["source_ids"], source_ids, f"{qid}.source_ids")
            concept = obj(q["concept"], f"{qid}.concept", ("id", "title", "question", "answer"))
            ident(concept["id"], f"{qid}.concept.id")
            for key, limit in (("title", 400), ("question", 2000), ("answer", 5000)):
                text(concept[key], f"{qid}.concept.{key}", limit)
            boolean(q["durable"], f"{qid}.durable")
    if len(stories) < 9 or {s["region"] for s in stories} != REGIONS:
        if not edition.get("coverage_note"):
            fail("coverage_note", "explain a smaller edition or incomplete regional coverage")
    for sid, story in story_map.items():
        references(story.get("related_ids", []), set(story_map) - {sid}, f"{sid}.related_ids", 0)
    for item in array(edition["watch"], "watch", 0, 20):
        obj(item, "watch item", ("title", "detail"))
        text(item["title"], "watch.title", 400)
        text(item["detail"], "watch.detail", 6000)
    for correction in array(edition["corrections"], "corrections", 0, 300):
        obj(correction, "correction", ("story_id", "version", "note", "at"))
        sid = ident(correction["story_id"], "correction.story_id")
        if sid not in story_map:
            fail("correction", "story_id is missing from the edition")
        if integer(correction["version"], "correction.version") > story_map[sid]["version"]:
            fail("correction", "version exceeds the current story version")
        text(correction["note"], "correction.note", 5000)
        if timestamp(correction["at"], "correction.at", now) > published:
            fail("correction", "correction time cannot exceed published_at")
    if len(encode(edition).encode("utf-8")) > MAX_JSON_BYTES:
        fail("edition", "exceeds the 4 MiB limit")
    return edition


def validate_transition(previous, current, now=None):
    """Require an append-only correction record for any same-date rewrite."""
    if previous == current:
        return False
    now = clock(now)
    for key in ("schema_version", "date", "timezone"):
        if previous[key] != current[key]:
            fail("correction", f"cannot change {key} on an existing edition")
    old_time = timestamp(previous["published_at"], "old.published_at", now)
    new_time = timestamp(current["published_at"], "new.published_at", now)
    if new_time < old_time:
        fail("correction", "publication time cannot move backwards")
    prior_log = previous["corrections"]
    if current["corrections"][:len(prior_log)] != prior_log:
        fail("correction", "previous correction history must be preserved verbatim")
    added = current["corrections"][len(prior_log):]
    # A regenerated timestamp by itself is not a material editorial change.
    old_content = {k: v for k, v in previous.items() if k != "published_at"}
    new_content = {k: v for k, v in current.items() if k != "published_at"}
    if old_content == new_content:
        fail("published_at", "do not refresh the timestamp of unchanged reporting")
    if not added:
        fail("correction", "a changed published edition requires an explicit new correction note")
    if any(timestamp(c["at"], "correction.at", now) < old_time for c in added):
        fail("correction", "new correction notes cannot predate the prior publication")
    before = {s["id"]: s for s in previous["stories"]}
    after = {s["id"]: s for s in current["stories"]}
    if not before.keys() <= after.keys():
        fail("correction", "retain published stories; explain retractions in a corrected version")
    for sid, story in after.items():
        old_story = before.get(sid)
        if old_story == story:
            continue
        if old_story and story["version"] <= old_story["version"]:
            fail(sid, "changed stories require a higher version and matching updated questions")
        if not any(c["story_id"] == sid and c["version"] == story["version"] for c in added):
            fail(sid, "changed or added story needs a correction note for its current version")
    return True


def git(root, *args, check=True):
    return subprocess.run(["git", "-C", str(root), *args], check=check,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          text=True)


def _git_baseline(root):
    probe = git(root.parent, "rev-parse", "--show-toplevel", check=False)
    if probe.returncode:
        return {}, set()
    repo = Path(probe.stdout.strip()).resolve()
    if root.resolve() != repo / "news":
        fail("repository", "news directory must be directly inside the repository root")
    result = git(repo, "ls-tree", "-r", "--name-only", "HEAD", "--", "news/editions", check=False)
    if result.returncode:
        fail("repository", "an existing HEAD commit is required")
    baseline, tracked = {}, set()
    for name in result.stdout.splitlines():
        relative = name.removeprefix("news/")
        if re.fullmatch(r"editions/\d{4}-\d{2}-\d{2}/(?:history/[a-f0-9]{24}/)?edition\.json", relative):
            tracked.add(relative)
            baseline[relative] = decode(git(repo, "show", f"HEAD:{name}").stdout, name)
    return baseline, tracked


def _safe_path(root, path):
    root = root.resolve()
    path = Path(path)
    if not path.is_absolute():
        path = root / path
    if ".." in path.parts:
        fail(str(path), "parent traversal is not a publication path")
    if not path.resolve().is_relative_to(root):
        fail(str(path), "path escapes news directory")
    cursor = path
    while cursor != root:
        if cursor.is_symlink():
            fail(str(path), "symlinks are not supported in publication paths")
        cursor = cursor.parent
    return path


def collect(root, now):
    editions, histories = {}, {}
    folder = root / "editions"
    if folder.exists():
        for directory in sorted(folder.iterdir()):
            if not directory.is_dir() or not DAY.fullmatch(directory.name):
                fail(str(directory), "only dated edition directories belong in editions/")
            _safe_path(root, directory)
            edition = validate(load(directory / "edition.json"), now)
            if edition["date"] != directory.name:
                fail(str(directory), "directory date differs from edition.date")
            editions[directory.name] = edition
            history_dir = directory / "history"
            if history_dir.exists():
                for past in sorted(history_dir.iterdir()):
                    if not past.is_dir() or not re.fullmatch(r"[a-f0-9]{24}", past.name):
                        fail(str(past), "unexpected history path")
                    _safe_path(root, past)
                    old = validate(load(past / "edition.json"), now)
                    if old["date"] != directory.name or fingerprint(old) != past.name:
                        fail(str(past), "historical edition fingerprint or date does not match")
                    histories[str((past / "edition.json").relative_to(root))] = old
    return editions, histories


def archive_entries(editions):
    return [{"date": e["date"], "title": e["title"], "intro": e["intro"],
             "published_at": e["published_at"], "story_count": len(e["stories"]),
             "regions": [r for r in ("world", "us", "india") if any(s["region"] == r for s in e["stories"])],
             "url": f'/news/editions/{e["date"]}/',
             "story_versions": {s["id"]: s["version"] for s in e["stories"]}}
            for e in sorted(editions, key=lambda e: e["date"], reverse=True)]


class _NoLiveRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise HTTPError(req.full_url, code, "Live verification refuses redirects", headers, fp)


def _live_ssl_context():
    for name in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "GIT_SSL_CAINFO"):
        candidate = os.environ.get(name)
        if candidate and Path(candidate).is_file():
            return ssl.create_default_context(cafile=candidate)
    return ssl.create_default_context()


def _fetch_live(url):
    """Bounded HTTPS GET; preserve certificate verification and reject redirects."""
    opener = build_opener(HTTPSHandler(context=_live_ssl_context()), _NoLiveRedirects())
    request = Request(url, method="GET", headers={
        "Accept": "text/html, application/json", "Accept-Encoding": "identity",
        "Cache-Control": "no-cache", "User-Agent": "Context-publication-verifier/1"})
    with opener.open(request, timeout=LIVE_TIMEOUT) as response:
        if response.status != 200:
            fail(url, f"expected HTTP 200, received {response.status}")
        length = response.headers.get("Content-Length")
        if length is not None:
            try:
                length = int(length)
            except (TypeError, ValueError):
                fail(url, "invalid Content-Length")
            if not 0 <= length <= MAX_LIVE_BYTES:
                fail(url, "response exceeds the live verification size limit")
        content = response.read(MAX_LIVE_BYTES + 1)
        if len(content) > MAX_LIVE_BYTES:
            fail(url, "response exceeds the live verification size limit")
        if length is not None and length != len(content):
            fail(url, "response length differs from Content-Length")
        return content


class _EditionDataParser(HTMLParser):
    def __init__(self, label):
        super().__init__(convert_charrefs=False)
        self.label, self.parts = label, []
        self.found = self.active = self.complete = False

    def handle_starttag(self, tag, attrs):
        if ("id", "edition-data") not in attrs:
            return
        fields = dict(attrs)
        if (self.found or tag != "script" or len(fields) != len(attrs)
                or fields.get("type") != "application/json" or "src" in fields):
            fail(self.label, "expected one inline application/json edition-data script")
        self.found = self.active = True

    def handle_data(self, data):
        if self.active:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if self.active and tag == "script":
            self.active, self.complete = False, True


def _same_json(actual, expected):
    # Unlike Python equality, distinguish JSON true/1 and 1.0/1.
    try:
        return (json.dumps(actual, sort_keys=True, allow_nan=False)
                == json.dumps(expected, sort_keys=True, allow_nan=False))
    except ValueError:
        fail("live JSON", "contains a non-finite number")


def verify_live(expected, *, now=None, fetch=None):
    """Read-only check of the authorized site's latest page, dated page and archive.

    An injected fetch(url) returns bytes and may raise network errors; the default
    fetch uses verified TLS, fixed timeouts and bounded reads.
    """
    validate(expected, now, require_key_points=True)
    fetch = fetch or _fetch_live
    urls = [LIVE_BASE + "/news/", LIVE_BASE + f'/news/editions/{expected["date"]}/',
            LIVE_BASE + "/news/archive.json"]

    def read(url):
        try:
            raw = fetch(url)
        except HTTPException as exc:
            raise ValidationError(f"{url}: invalid or incomplete HTTP response") from exc
        if not isinstance(raw, bytes) or len(raw) > MAX_LIVE_BYTES:
            fail(url, "expected a bounded byte response")
        return raw.decode("utf-8")

    for url in urls[:2]:
        parser = _EditionDataParser(url)
        parser.feed(read(url))
        parser.close()
        if not parser.complete or parser.active:
            fail(url, "missing or unclosed edition-data script")
        actual = decode("".join(parser.parts), url)
        if not _same_json(actual, expected):
            fail(url, "edition-data does not match the expected draft")

    archive = decode(read(urls[2]), urls[2])
    if not isinstance(archive, list):
        fail(urls[2], "expected an archive list")
    by_date = {}
    for entry in archive:
        if not isinstance(entry, dict):
            fail(urls[2], "invalid archive entry")
        day = date(entry.get("date"), "archive.date").isoformat()
        if day in by_date:
            fail(urls[2], "duplicate archive date")
        by_date[day] = entry
    if not _same_json(by_date.get(expected["date"]), archive_entries([expected])[0]):
        fail(urls[2], "archive entry does not match the expected date, publication, stories or metadata")
    if archive[0]["date"] != expected["date"] or max(by_date) != expected["date"]:
        fail(urls[2], "expected edition must be first and newest in the archive")
    return {"date": expected["date"], "published_at": expected["published_at"],
            "story_count": len(expected["stories"]), "verified_urls": urls}


def render_feed(archive):
    """Build RSS with XML escaping and stable, dated edition identifiers."""
    origin = "https://aditya9729.github.io"
    rss = ET.Element("rss", {"version": "2.0"})
    channel = ET.SubElement(rss, "channel")
    for key, value in (("title", "Context · World, U.S. and India"),
                       ("link", origin + "/news/"),
                       ("description", "Daily news with context, sources and optional comprehension exercises."),
                       ("language", "en-us")):
        ET.SubElement(channel, key).text = value
    if archive:
        newest = max(dt.datetime.fromisoformat(e["published_at"].replace("Z", "+00:00")) for e in archive)
        ET.SubElement(channel, "lastBuildDate").text = format_datetime(newest.astimezone(UTC), usegmt=True)
    for edition in archive:
        item = ET.SubElement(channel, "item")
        link = origin + edition["url"]
        ET.SubElement(item, "title").text = edition["title"]
        ET.SubElement(item, "link").text = link
        ET.SubElement(item, "guid", {"isPermaLink": "true"}).text = link
        ET.SubElement(item, "description").text = edition["intro"]
        published = dt.datetime.fromisoformat(edition["published_at"].replace("Z", "+00:00"))
        ET.SubElement(item, "pubDate").text = format_datetime(published.astimezone(UTC), usegmt=True)
    ET.indent(rss, space="  ")
    return ET.tostring(rss, encoding="unicode", xml_declaration=True) + "\n"


def _renderer(root):
    path = root / "render.py"
    if not path.is_file():
        fail("renderer", "news/render.py is required for build (validate works independently)")
    spec = importlib.util.spec_from_file_location("context_news_render", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def prepare(root=ROOT, edition=None, now=None, renderer=None):
    """Validate every existing edition and history, then render without writing."""
    root, now = Path(root).resolve(), clock(now)
    editions, histories = collect(root, now)
    before_disk = dict(editions)
    baseline, tracked = _git_baseline(root)
    for relative, old in baseline.items():
        validate(old, now)
        if not (root / relative).is_file():
            fail(relative, "published edition/history deletion is not allowed")
        if "/history/" in relative and histories.get(relative) != old:
            fail(relative, "historical snapshots are immutable")
    if edition is not None:
        validate(edition, now, require_key_points=True)
        editions[edition["date"]] = edition
    if not editions:
        fail("build", "provide at least one verified dated edition")
    output = {}
    previous_versions = [(day, old) for day, old in before_disk.items()]
    previous_versions += [(relative.split("/")[1], old) for relative, old in baseline.items() if "/history/" not in relative]
    previous_versions += [(old["date"], old) for old in histories.values()]
    for day, old in previous_versions:
        if day not in editions:
            fail(day, "published editions cannot be removed")
        if validate_transition(old, editions[day], now):
            relative = f"editions/{day}/history/{fingerprint(old)}/edition.json"
            if relative not in histories:
                output[root / relative] = encode(old)
    archive = archive_entries(editions.values())
    render = renderer or _renderer(root)
    for day, current in sorted(editions.items()):
        output[root / "editions" / day / "edition.json"] = encode(current)
        output[root / "editions" / day / "index.html"] = render.render_edition(current, archive, latest=False)
    output[root / "archive.json"] = encode(archive)
    output[root / "feed.xml"] = render_feed(archive)
    output[root / "archive" / "index.html"] = render.render_archive(archive)
    output[root / "index.html"] = render.render_edition(editions[max(editions)], archive, latest=True)
    for path, content in output.items():
        _safe_path(root, path)
        if not isinstance(content, str) or not content:
            fail(str(path), "renderer returned empty or non-text output")
    return output, archive


def write_outputs(output, root):
    """Stage complete text first; replace individual files atomically, latest last."""
    root = Path(root).resolve()
    staged = []
    try:
        for path, content in output.items():
            path = _safe_path(root, path)
            if path.exists() and path.read_text(encoding="utf-8") == content:
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile("w", encoding="utf-8", newline="\n",
                                             dir=path.parent, prefix=".context-", delete=False) as handle:
                temporary = Path(handle.name)
                staged.append((path, temporary))
                handle.write(content)
                handle.flush()
                os.fsync(handle.fileno())
            os.chmod(temporary, 0o644)
        for path, temporary in sorted(staged, key=lambda pair: (pair[0] == root / "index.html", str(pair[0]))):
            os.replace(temporary, path)
    finally:
        for _, temporary in staged:
            temporary.unlink(missing_ok=True)
    return len(staged)


def build(edition=None, root=ROOT, now=None, renderer=None):
    output, archive = prepare(root, edition, now, renderer)
    changed = write_outputs(output, root)
    return {"edition_count": len(archive), "latest": archive[0]["date"], "changed_files": changed}


def allowed_public_path(name):
    fixed = {"news/index.html", "news/archive/index.html", "news/archive.json", "news/feed.xml",
             "news/publish.py", "news/render.py", "news/package.json", "news/SCHEMA.md", "news/PUBLISHING.md",
             "news/README.md", "news/CONTRIBUTING.md", "news/EDITORIAL.md", "news/.gitignore",
             "news/EDITORIAL-POLICY.md", "news/templates/edition.html"}
    return name in fixed or bool(re.fullmatch(
        r"news/(?:assets/[a-z0-9][a-z0-9._/-]*\.(?:css|js|mjs|svg)"
        r"|tests/(?:test_[a-z0-9_]+\.py|[a-z0-9][a-z0-9_.-]*\.(?:mjs|js))"
        r"|editions/\d{4}-\d{2}-\d{2}/(?:edition\.json|index\.html|history/[a-f0-9]{24}/edition\.json))", name))


def public_text(content, path):
    # Reject high-confidence credentials; paths are also positively allowlisted.
    patterns = [r"-{5}BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-{5}",
                r"\bgh[pousr]_[A-Za-z0-9]{30,}\b", r"\bgithub_pat_[A-Za-z0-9_]{50,}\b",
                r"\bsk-(?:proj-)?[A-Za-z0-9_-]{35,}\b", r"\bAKIA[0-9A-Z]{16}\b"]
    if any(re.search(pattern, content) for pattern in patterns):
        fail(path, "possible credential detected; keep private inputs outside the checkout")


def publication_bundle(root=ROOT, message=None):
    root = Path(root).resolve()
    repo = Path(git(root.parent, "rev-parse", "--show-toplevel").stdout.strip()).resolve()
    if root != repo / "news":
        fail("bundle", "expected repository-root news/ directory")
    parent = git(repo, "rev-parse", "HEAD").stdout.strip()
    base_tree = git(repo, "rev-parse", "HEAD^{tree}").stdout.strip()
    names = set(filter(None, git(repo, "diff", "--name-only", "-z", "HEAD", "--", "news/").stdout.split("\0")))
    transient = {"__pycache__", "node_modules", ".pytest_cache", ".mypy_cache", ".ruff_cache",
                 ".venv", "venv", "test-results", "playwright-report", "coverage", ".cache"}
    untracked = filter(None, git(repo, "ls-files", "--others", "--exclude-standard", "-z", "--", "news/").stdout.split("\0"))
    for name in untracked:
        parts = Path(name).parts
        if (any(part in transient for part in parts) or Path(name).name.startswith(".context-")
                or Path(name).suffix in {".pyc", ".pyo", ".tmp", ".log", ".swp"}):
            continue
        names.add(name)
    elements, binary_files = [], []
    for name in sorted(names):
        if not allowed_public_path(name) and name != "news/assets/social.png":
            fail(name, "unsupported public path; review it explicitly before publication")
        path = _safe_path(root, repo / name)
        if path.is_symlink() or not path.is_file():
            fail(name, "deletions and symlinks are not allowed in a publication bundle")
        if path.stat().st_size > 12 * 1024 * 1024:
            fail(name, "public text file is unexpectedly large")
        if name == "news/assets/social.png":
            raw = path.read_bytes()
            if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
                fail(name, "social.png must contain PNG image bytes")
            binary_files.append({"path": name, "mode": "100644", "type": "blob",
                                 "sha256": hashlib.sha256(raw).hexdigest(), "size_bytes": len(raw)})
            continue
        content = path.read_text(encoding="utf-8")
        public_text(content, name)
        elements.append({"path": name, "mode": "100644", "type": "blob", "content": content})
    if git(repo, "rev-parse", "HEAD").stdout.strip() != parent:
        fail("bundle", "HEAD changed while exporting; rebuild against the new head")
    return {"repository": REPOSITORY, "branch": "main", "parent": parent,
            "expected_sha": parent, "base_tree": base_tree, "force": False,
            "message": message or "Publish Context news editions", "tree_elements": elements,
            "binary_files": binary_files}


def export_bundle(path, root=ROOT, message=None):
    root, path = Path(root).resolve(), Path(path).absolute()
    if path.resolve().is_relative_to(root.parent) or path.is_symlink():
        fail("bundle", "save the bundle outside the repository, not through a symlink")
    data = publication_bundle(root, message)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(encode(data))
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return data


def push(root=ROOT, message=None):
    """Optional ordinary Git transport; never invoked by build unless --push is set."""
    root, repo = Path(root).resolve(), Path(root).resolve().parent
    if git(repo, "branch", "--show-current").stdout.strip() != "main":
        fail("push", "use an up-to-date checkout of main")
    if git(repo, "diff", "--cached", "--quiet", check=False).returncode:
        fail("push", "existing staged changes must be resolved before publication")
    remote = git(repo, "remote", "get-url", "--push", "origin").stdout.strip()
    if remote not in {f"https://github.com/{REPOSITORY}.git", f"https://github.com/{REPOSITORY}", f"git@github.com:{REPOSITORY}.git"}:
        fail("push", "origin does not match the publication repository")
    bundle = publication_bundle(root, message)
    if bundle["binary_files"]:
        fail("push", "binary social artwork needs the connector upload workflow")
    remote_head = git(repo, "ls-remote", "--exit-code", "origin", "refs/heads/main").stdout.split()[0]
    if remote_head != bundle["parent"]:
        fail("push", "remote main moved; fetch, reconcile and rebuild before retrying")
    paths = [entry["path"] for entry in bundle["tree_elements"]]
    if not paths:
        return False
    git(repo, "add", "--", *paths)
    staged = set(filter(None, git(repo, "diff", "--cached", "--name-only", "-z").stdout.split("\0")))
    if staged != set(paths):
        fail("push", "staged paths changed unexpectedly; inspect the index")
    git(repo, "commit", "-m", bundle["message"])
    # The remote must fast-forward. A concurrent writer causes a safe rejection.
    git(repo, "push", "origin", "HEAD:refs/heads/main")
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    checker = commands.add_parser("validate", help="validate one JSON draft without writing")
    checker.add_argument("edition", type=Path)
    live = commands.add_parser("verify-live", help="compare a draft with live pages and archive without writing")
    live.add_argument("edition", type=Path)
    builder = commands.add_parser("build", help="validate all editions, then render publication")
    builder.add_argument("--edition", type=Path, help="add a draft or an explicitly corrected edition")
    transport = builder.add_mutually_exclusive_group()
    transport.add_argument("--bundle", type=Path, help="export changed news/ text for GitHub connector")
    transport.add_argument("--push", action="store_true", help="commit scoped changes and ordinary fast-forward push")
    builder.add_argument("--message", help="publication commit message")
    args = parser.parse_args()
    if args.command == "validate":
        edition = validate(load(args.edition), require_key_points=True)
        print(f'Valid Context edition {edition["date"]}: {len(edition["stories"])} stories.')
        return
    if args.command == "verify-live":
        result = verify_live(load(args.edition))
        print(f'Verified live Context edition {result["date"]} ({result["published_at"]}): '
              f'{result["story_count"]} stories; latest, dated page and archive match.')
        return
    candidate = load(args.edition) if args.edition else None
    result = build(candidate)
    print(f'Built {result["edition_count"]} edition(s); latest {result["latest"]}; {result["changed_files"]} changed generated file(s).')
    if args.bundle:
        bundle = export_bundle(args.bundle, message=args.message)
        print(f'Prepared {len(bundle["tree_elements"])} public news/ files; expected parent {bundle["parent"]}.')
        if bundle["binary_files"]:
            print("Upload binary_files as Git blobs, then add their blob SHAs to the same tree before committing.")
    elif args.push:
        changed = push(message=args.message)
        print("Git push completed; verify live Pages before reporting publication." if changed else "No publication changes; verify the live edition.")


if __name__ == "__main__":
    try:
        main()
    except (ValidationError, OSError, UnicodeError, subprocess.SubprocessError) as error:
        raise SystemExit(f"Context publication stopped: {error}") from error
