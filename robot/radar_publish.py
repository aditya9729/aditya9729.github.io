#!/usr/bin/env python3
"""Validate, merge, render and publish public Robotics Radar observations."""
import argparse
import contextlib
import copy
from datetime import date, datetime, timedelta, timezone
import fcntl
import hashlib
import html
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent / 'radar'
REPOSITORY = 'aditya9729/aditya9729.github.io'
BASE = 'https://aditya9729.github.io/robot/radar/'
NY = ZoneInfo('America/New_York')
KINDS = {'research', 'release', 'deployment', 'idea'}
EVIDENCE = {'paper', 'code', 'company_report', 'proposal', 'dataset', 'weights'}
SLUG = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')
ARXIV = re.compile(r'(?P<base>\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?/\d{7})(?P<version>v\d+)?', re.I)
ENTRY_FIELDS = {'id', 'title', 'organization', 'kind', 'url', 'summary', 'topics', 'source_date', 'evidence', 'date_note', 'arxiv_id', 'related_source'}
PROVENANCE = {'first_seen_at', 'last_seen_at', 'updated_at'}
LANDSCAPE_FIELDS = {'id', 'name', 'category', 'focus', 'source_url', 'source_title', 'source_date', 'evidence', 'watch_for', 'evidence_note'}
TRACKING = {'fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid', '_ga', '_gl'}
SECRET_QUERY = {'access_token', 'api_key', 'apikey', 'authorization', 'auth', 'token', 'password', 'secret', 'x-amz-signature', 'x-goog-signature'}
SCOPES = ['robot/radar/data.json', 'robot/radar/index.html', 'robot/radar/history']


def encode(value):
    return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False, sort_keys=True) + '\n'


def read_json(path):
    def pairs(values):
        result = {}
        for key, val in values:
            if key in result:
                raise ValueError(f'Duplicate JSON key: {key}')
            result[key] = val
        return result
    return json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=pairs,
                      parse_constant=lambda value: (_ for _ in ()).throw(ValueError('Non-finite JSON value.')))


def fields(value, allowed, required, where):
    if not isinstance(value, dict):
        raise ValueError(f'{where} must be an object.')
    missing, extra = set(required) - value.keys(), value.keys() - allowed
    if missing or extra:
        raise ValueError(f'{where}: missing {sorted(missing)}, unsupported {sorted(extra)}.')


def text(value, name, maximum=400):
    if not isinstance(value, str) or not value.strip() or len(value) > maximum:
        raise ValueError(f'{name} must be nonempty text of at most {maximum} characters.')
    if any(ord(c) < 32 and c not in '\t\n\r' for c in value) or re.search(r'<\s*/?\s*[!a-zA-Z][^>]*>', value):
        raise ValueError(f'{name} must be plain text, without HTML or control characters.')
    return ' '.join(value.split())


def slug(value):
    if not isinstance(value, str) or len(value) > 96 or not SLUG.fullmatch(value):
        raise ValueError('Use a stable lowercase id containing letters, digits and single hyphens (up to 96 characters).')
    return value


def stamp(value, name='checked_at', now=None):
    if not isinstance(value, str):
        raise ValueError(f'{name} must be an ISO timestamp with an explicit timezone.')
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    except ValueError as exc:
        raise ValueError(f'{name} must be an ISO timestamp with an explicit timezone.') from exc
    if parsed.tzinfo is None or 'T' not in value:
        raise ValueError(f'{name} must include time and timezone; a publication date is not a check timestamp.')
    parsed = parsed.astimezone(timezone.utc).replace(microsecond=0)
    clock = now or datetime.now(timezone.utc)
    if parsed > clock + timedelta(minutes=5):
        raise ValueError(f'{name} is in the future. Record the actual completed check time.')
    return parsed.isoformat().replace('+00:00', 'Z')


def time_value(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00'))


def source_date(value, checked_at):
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        raise ValueError('source_date must be YYYY-MM-DD or null when the date is not established.')
    try:
        parsed = date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError('Invalid source_date.') from exc
    if parsed > time_value(checked_at).date():
        raise ValueError('A source_date cannot be later than the completed check.')
    return value


def public_url(value):
    value = text(value, 'URL', 2400)
    if any(c.isspace() for c in value) or '\\' in value:
        raise ValueError('Use an unambiguous public HTTPS URL without whitespace or backslashes.')
    try:
        u = urlsplit(value)
        port = u.port
        host = (u.hostname or '').rstrip('.').lower().encode('idna').decode('ascii')
    except (ValueError, UnicodeError) as exc:
        raise ValueError('Invalid public HTTPS URL.') from exc
    if u.scheme != 'https' or not host or u.username is not None or u.password is not None or port not in (None, 443):
        raise ValueError('Use a public HTTPS source URL without credentials or a custom port.')
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        if ('.' not in host or host.endswith(('.localhost', '.local', '.internal', '.lan', '.home', '.home.arpa', '.localdomain', '.invalid', '.test'))
                or host in {'localhost', 'localhost.localdomain'}
                or not re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?', host)):
            raise ValueError('Private or invalid hostnames cannot be published.')
        # Reject alternate numeric spellings that browsers may interpret as a local IP.
        if re.fullmatch(r'(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))*', host):
            raise ValueError('Use a named public host or a canonical global IP address.')
    else:
        if not address.is_global:
            raise ValueError('Private, loopback and reserved IP addresses cannot be published.')
    query = parse_qsl(u.query, keep_blank_values=True)
    if any(key.lower() in SECRET_QUERY for key, _ in query):
        raise ValueError('Credential-bearing or signed query URLs cannot be published; use the permanent public source.')
    query = [(key, val) for key, val in query if not key.lower().startswith('utm_') and key.lower() not in TRACKING]
    netloc = '[' + host + ']' if ':' in host else host
    return urlunsplit(('https', netloc, u.path or '/', urlencode(query, doseq=True), u.fragment))


def arxiv_parts(value):
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    if candidate.startswith('https://'):
        u = urlsplit(candidate)
        if u.hostname not in {'arxiv.org', 'www.arxiv.org', 'export.arxiv.org'}:
            return None
        found = re.fullmatch(r'/(?:abs|pdf|html)/(.+?)/?', u.path)
        if not found:
            return None
        candidate = found[1].removesuffix('.pdf')
    found = ARXIV.fullmatch(candidate)
    return (found['base'].lower(), found['version'].lower() if found['version'] else '') if found else None


def canonical_url(url):
    found = arxiv_parts(url)
    if found:
        return 'https://arxiv.org/abs/' + found[0]
    u = urlsplit(url)
    path = u.path.rstrip('/') or '/'
    return urlunsplit((u.scheme, u.netloc, path, urlencode(sorted(parse_qsl(u.query, keep_blank_values=True)), doseq=True), ''))


def keys(entry):
    if entry['kind'] == 'idea':
        return {'idea:' + entry['id']}
    result = {'signal-url:' + canonical_url(entry['url'])}
    if entry.get('arxiv_id'):
        result.add('signal-arxiv:' + entry['arxiv_id'])
    return result


def entry_row(row, checked_at, stored=False):
    required = ENTRY_FIELDS - {'date_note', 'arxiv_id', 'related_source'}
    allowed = ENTRY_FIELDS | (PROVENANCE if stored else {'updated_at'})
    fields(row, allowed, required | (PROVENANCE if stored else set()), 'entry')
    out = {'id': slug(row['id']), 'title': text(row['title'], 'title', 300),
           'organization': text(row['organization'], 'organization', 240),
           'kind': row['kind'], 'url': public_url(row['url']),
           'summary': text(row['summary'], 'summary', 1800),
           'source_date': source_date(row['source_date'], checked_at), 'evidence': row['evidence']}
    if out['kind'] not in KINDS or out['evidence'] not in EVIDENCE:
        raise ValueError('Unknown radar kind or evidence label.')
    if (out['kind'] == 'idea') != (out['evidence'] == 'proposal'):
        raise ValueError('Our ideas must use kind=idea and evidence=proposal, separate from reported evidence.')
    if not isinstance(row['topics'], list) or not 1 <= len(row['topics']) <= 12:
        raise ValueError('Include 1–12 concrete topic labels.')
    topics = [text(x, 'topic', 80) for x in row['topics']]
    if len({x.casefold() for x in topics}) != len(topics):
        raise ValueError('Topic labels must be unique.')
    out['topics'] = sorted(topics, key=str.casefold)
    if row.get('date_note') is not None:
        out['date_note'] = text(row['date_note'], 'date_note', 500)
    if row.get('related_source') is not None:
        out['related_source'] = public_url(row['related_source'])
    linked = arxiv_parts(out['url'])
    supplied = arxiv_parts(row['arxiv_id']) if row.get('arxiv_id') else None
    if row.get('arxiv_id') and not supplied:
        raise ValueError('arxiv_id must be an actual arXiv identifier.')
    if linked and supplied and linked[0] != supplied[0]:
        raise ValueError('arxiv_id disagrees with the primary source URL.')
    if supplied or linked:
        out['arxiv_id'] = (supplied or linked)[0]
    if stored:
        for field in PROVENANCE:
            out[field] = stamp(row[field], field)
        if not (out['first_seen_at'] <= out['updated_at'] <= out['last_seen_at'] <= checked_at):
            raise ValueError('Entry provenance must satisfy first_seen ≤ updated ≤ last_seen ≤ checked_at.')
    elif 'updated_at' in row:
        if stamp(row['updated_at'], 'updated_at') > checked_at:
            raise ValueError('Input updated_at cannot be after this check; the publisher owns provenance timestamps.')
    return out


def landscape_row(row, checked_at):
    fields(row, LANDSCAPE_FIELDS, LANDSCAPE_FIELDS - {'evidence_note'}, 'landscape row')
    out = {'id': slug(row['id'])}
    for key, limit in [('name', 180), ('category', 120), ('focus', 1200), ('source_title', 300), ('watch_for', 1200)]:
        out[key] = text(row[key], key, limit)
    out['source_url'] = public_url(row['source_url'])
    out['source_date'] = source_date(row['source_date'], checked_at)
    if row['evidence'] not in EVIDENCE - {'proposal'}:
        raise ValueError('Landscape rows need source evidence; watch_for is the editorial question.')
    out['evidence'] = row['evidence']
    if row.get('evidence_note') is not None:
        out['evidence_note'] = text(row['evidence_note'], 'evidence_note', 650)
    return out


def unique_entries(entries):
    ids, identities = set(), set()
    for entry in entries:
        if entry['id'] in ids or identities & keys(entry):
            raise ValueError('Existing data has duplicate IDs or source identities; reconcile it before applying a batch.')
        ids.add(entry['id']); identities.update(keys(entry))


def validate_data(data):
    fields(data, {'schema_version', 'checked_at', 'entries', 'landscape'}, {'schema_version', 'checked_at', 'entries', 'landscape'}, 'data')
    if data['schema_version'] != 1 or type(data['schema_version']) is not int:
        raise ValueError('Only schema_version 1 is supported.')
    checked = stamp(data['checked_at'])
    if not isinstance(data['entries'], list) or not isinstance(data['landscape'], list):
        raise ValueError('entries and landscape must be arrays.')
    if len(data['entries']) > 20000 or len(data['landscape']) > 1000:
        raise ValueError('Radar size exceeds the supported public archive.')
    entries = [entry_row(x, checked, stored=True) for x in data['entries']]
    landscape = [landscape_row(x, checked) for x in data['landscape']]
    unique_entries(entries)
    if len({x['id'] for x in landscape}) != len(landscape):
        raise ValueError('Landscape IDs must be unique.')
    return {'schema_version': 1, 'checked_at': checked, 'entries': entries, 'landscape': landscape}


def validate_batch(batch):
    fields(batch, {'checked_at', 'entries', 'landscape'}, {'checked_at', 'entries'}, 'batch')
    checked = stamp(batch['checked_at'])
    if not isinstance(batch['entries'], list) or len(batch['entries']) > 200:
        raise ValueError('An hourly batch must contain at most 200 entries.')
    if not isinstance(batch.get('landscape', []), list) or len(batch.get('landscape', [])) > 100:
        raise ValueError('A landscape batch must contain at most 100 rows.')
    return {'checked_at': checked, 'entries': [entry_row(x, checked) for x in batch['entries']],
            'landscape': [landscape_row(x, checked) for x in batch.get('landscape', [])]}


def changed_fields(old, new):
    changed = [key for key in ('title', 'organization', 'kind', 'summary', 'topics', 'source_date', 'evidence', 'date_note', 'related_source')
               if old.get(key) != new.get(key)]
    a, b = arxiv_parts(old['url']), arxiv_parts(new['url'])
    if a and b and a[0] == b[0]:
        if a[1] and b[1] and a[1] != b[1]:
            changed.append('url')
    elif canonical_url(old['url']) != canonical_url(new['url']):
        changed.append('url')
    return changed


def load_history(root):
    path = root / 'history/index.json'
    value = read_json(path) if path.exists() else {'schema_version': 1, 'entries': {}, 'landscape': {}}
    fields(value, {'schema_version', 'entries', 'landscape'}, {'schema_version', 'entries', 'landscape'}, 'history index')
    if value['schema_version'] != 1:
        raise ValueError('Unsupported history schema.')
    for collection in ('entries', 'landscape'):
        if not isinstance(value[collection], dict):
            raise ValueError('Invalid history index.')
        for identity, paths in value[collection].items():
            slug(identity)
            if not isinstance(paths, list) or len(paths) != len(set(paths)):
                raise ValueError('Invalid duplicate history path.')
            for name in paths:
                if not isinstance(name, str) or not re.fullmatch(r'history/' + collection + '/' + re.escape(identity) + r'/[a-f0-9]{20}\.json', name):
                    raise ValueError('Invalid history path.')
                target = root / name
                if not target.is_file() or target.is_symlink():
                    raise ValueError('A retained history snapshot is missing or is a filesystem link.')
                snapshot = read_json(target)
                if snapshot.get('id') != identity or snapshot.get('collection') != collection:
                    raise ValueError('History snapshot does not match its index.')
    return value


def archive(history, writes, collection, old, checked_at, changed):
    digest = hashlib.sha256(encode(old).encode()).hexdigest()[:20]
    name = f'history/{collection}/{old["id"]}/{digest}.json'
    paths = history[collection].setdefault(old['id'], [])
    if name not in paths:
        paths.append(name)
        writes[name] = encode({'schema_version': 1, 'collection': collection, 'id': old['id'],
                              'archived_at': checked_at, 'changed_fields': changed, 'previous': old})


def merge(current, batch, history):
    current = copy.deepcopy(current)
    history = copy.deepcopy(history)
    checked = batch['checked_at']
    if current and checked < current['checked_at']:
        raise ValueError('This check predates the current radar. Fetch current main and perform a new check; old data was preserved.')
    entries = {x['id']: x for x in (current['entries'] if current else [])}
    landscape = {x['id']: x for x in (current['landscape'] if current else [])}
    writes, seen, seen_landscape, material = {}, set(), {}, False
    for candidate in batch['entries']:
        matches = [x for x in entries.values() if x['id'] == candidate['id'] or keys(x) & keys(candidate)]
        if len(matches) > 1:
            raise ValueError('The input ID and source refer to different existing entries. Correct the ID before retrying.')
        old = matches[0] if matches else None
        if old:
            if not keys(old) & keys(candidate):
                raise ValueError(f'Entry ID {candidate["id"]} already belongs to another source or idea. Use a new ID.')
            if old.get('arxiv_id') and candidate.get('arxiv_id') and old['arxiv_id'] != candidate['arxiv_id']:
                raise ValueError('A known arXiv identity cannot be reassigned to another paper. Correct the source identity or use a new entry.')
            candidate = {**candidate, 'id': old['id']}
            if old.get('arxiv_id') and not candidate.get('arxiv_id'):
                candidate['arxiv_id'] = old['arxiv_id']
            a, b = arxiv_parts(old['url']), arxiv_parts(candidate['url'])
            if a and b and a[1] and b[1] and int(b[1][1:]) < int(a[1][1:]):
                raise ValueError('An older arXiv source version cannot replace the current version.')
            changed = changed_fields(old, candidate)
            if old['id'] in seen and changed:
                raise ValueError('The same source has conflicting summaries or revisions in one batch. Submit one verified row.')
            if changed:
                material = True
                archive(history, writes, 'entries', old, checked, changed)
                candidate['updated_at'] = checked
            else:
                candidate['updated_at'] = old['updated_at']
                # Keep a stable verified link on representation-only abs/html/pdf retries.
                candidate['url'] = old['url']
            candidate['first_seen_at'] = old['first_seen_at']
            candidate['last_seen_at'] = checked
        else:
            material = True
            candidate = {**candidate, 'first_seen_at': checked, 'last_seen_at': checked, 'updated_at': checked}
        entries[candidate['id']] = candidate
        seen.add(candidate['id'])
    for candidate in batch['landscape']:
        identity = candidate['id']
        if identity in seen_landscape and candidate != seen_landscape[identity]:
            raise ValueError('A landscape ID has conflicting rows in one batch.')
        seen_landscape[identity] = candidate
        old = landscape.get(identity)
        if old != candidate:
            material = True
            if old:
                archive(history, writes, 'landscape', old, checked, [k for k in sorted(LANDSCAPE_FIELDS) if old.get(k) != candidate.get(k)])
            landscape[identity] = candidate
    if current and checked == current['checked_at'] and material:
        raise ValueError('This timestamp already identifies a different completed check. Use the actual time of a new check, not a rewrite of that batch.')
    result = {'schema_version': 1, 'checked_at': checked,
              'entries': sorted(entries.values(), key=lambda x: (x['updated_at'], x['first_seen_at'], x['source_date'] or '', x['id']), reverse=True),
              'landscape': sorted(landscape.values(), key=lambda x: (x['category'].casefold(), x['name'].casefold(), x['id']))}
    return validate_data(result), history, writes


def esc(value):
    return html.escape(str(value), quote=True)


def topic_slug(value):
    return re.sub(r'[^a-z0-9]+', '-', value.casefold()).strip('-') or 'other'


def display_date(value):
    return date.fromisoformat(value).strftime('%b %-d, %Y') if value else 'Undated'


def display_time(value):
    moment = time_value(value).astimezone(NY)
    return moment.strftime('%b %-d, %Y · %-I:%M %p %Z')


def evidence_label(row):
    return {'paper': 'Author-reported paper', 'code': 'Public code', 'company_report': 'Company-reported evidence',
            'proposal': 'Our proposal · untested', 'dataset': 'Public dataset', 'weights': 'Public model weights'}[row['evidence']]


def render_html(data, history, template):
    cards = []
    for row in data['entries']:
        identity = row['id']
        kind_label = {'research': 'Research', 'release': 'Release', 'deployment': 'Deployment', 'idea': 'Our idea'}[row['kind']]
        source = ('Source date: ' + display_date(row['source_date'])) if row['source_date'] else ('Our proposal' if row['kind'] == 'idea' else 'Source undated')
        notes = ('<details class="signal-source-notes"><summary>Source and version notes</summary><p>' + esc(row['date_note']) + '</p></details>') if row.get('date_note') else ''
        search = ' '.join([row['title'], row['organization'], row['summary'], row['kind'], *row['topics']]).casefold()
        topic_tokens = ' '.join(topic_slug(x) for x in row['topics'])
        paths = history['entries'].get(identity, [])
        earlier = f'<a href="/robot/radar/{esc(paths[-1])}">Earlier summary ({len(paths)})</a>' if paths else ''
        related = f'<a class="signal-related" href="{esc(row["related_source"])}" rel="noopener">Supporting source ↗</a>' if row.get('related_source') else ''
        discovered = 'Proposed' if row['kind'] == 'idea' else 'Discovered'
        updated = (' · Updated ' + display_time(row['updated_at'])) if row['updated_at'] != row['first_seen_at'] else ''
        cards.append(f'''<article class="signal" id="{identity}" data-kind="{row['kind']}" data-topics="{esc(topic_tokens)}" data-search="{esc(search)}">
<div class="signal-top"><span class="signal-tag">{kind_label}</span><span class="signal-evidence">{esc(evidence_label(row))}</span></div>
<h3 class="signal-title"><a href="{esc(row['url'])}" rel="noopener">{esc(row['title'])} ↗</a></h3>
<p class="signal-meta">{esc(row['organization'])} · {esc(source)}</p>
<p class="signal-summary">{esc(row['summary'])}</p>
{notes}
<div class="signal-footer"><span>{discovered} {esc(display_time(row['first_seen_at']))}{esc(updated)}</span><a href="/robot/radar/#{identity}">Permalink</a>{related}{earlier}</div></article>''')
    landscape = []
    for row in data['landscape']:
        dated = ('Source date: ' + display_date(row['source_date'])) if row['source_date'] else 'Source undated'
        note = '<p class="landscape-evidence">' + esc(row['evidence_note']) + '</p>' if row.get('evidence_note') else ''
        landscape.append(f'''<li class="landscape-row" id="landscape-{row['id']}"><h3>{esc(row['name'])}</h3>
<p class="landscape-meta">{esc(row['category'])} · {esc(evidence_label(row))} · {esc(dated)}</p><p>{esc(row['focus'])}</p>{note}
<p><strong>Watch for:</strong> {esc(row['watch_for'])}</p><a href="{esc(row['source_url'])}" rel="noopener">{esc(row['source_title'])} ↗</a></li>''')
    topics = sorted({x for row in data['entries'] for x in row['topics']}, key=str.casefold)
    options = ''.join(f'<option value="{esc(topic_slug(x))}">{esc(x)}</option>' for x in topics)
    latest = max((row['source_date'] for row in data['entries'] if row['source_date']), default=None)
    replacements = {
        'RADAR_ENTRIES': ''.join(cards) or '<p class="radar-empty">No verified signals have been added yet. A completed check can find nothing new.</p>',
        'RADAR_LANDSCAPE': ''.join(landscape) or '<li class="landscape-row">No sourced landscape rows have been added yet.</li>',
        'RADAR_CHECKED_AT': f'<time datetime="{esc(data["checked_at"])}">{esc(display_time(data["checked_at"]))}</time>',
        'RADAR_COUNT': str(len(data['entries'])),
        'RADAR_LATEST_ENTRY': esc(display_date(latest) if latest else 'No dated sources yet'),
        'RADAR_TOPIC_OPTIONS': options,
        'RADAR_DATA_JSON': json.dumps(data, ensure_ascii=False, allow_nan=False, sort_keys=True).replace('<', r'\u003c').replace('\u2028', r'\u2028').replace('\u2029', r'\u2029'),
    }
    found = set(re.findall(r'\{\{([A-Z_]+)\}\}', template))
    if found - replacements.keys() or not {'RADAR_ENTRIES', 'RADAR_CHECKED_AT'} <= found:
        raise ValueError('Radar template has unsupported or missing required placeholders.')
    return re.sub(r'\{\{([A-Z_]+)\}\}', lambda match: replacements[match[1]], template)


def safe_destination(root, relative):
    path = root / relative
    if path.is_symlink() or any(p.is_symlink() for p in path.parents if p != root.parent):
        raise ValueError('Refusing to replace a filesystem link in the radar.')
    if not path.resolve().is_relative_to(root.resolve()):
        raise ValueError('Output path escapes the radar directory.')
    return path


def write_transaction(root, outputs):
    """Validate first; stage complete bytes, replace files, roll back ordinary I/O failures."""
    changes = {}
    for relative, content in outputs.items():
        path = safe_destination(root, relative)
        if path.exists() and not path.is_file():
            raise ValueError('A radar output is not a regular file.')
        before = path.read_bytes() if path.exists() else None
        after = content.encode('utf-8')
        if before != after:
            if relative.startswith('history/') and relative != 'history/index.json' and before is not None:
                raise ValueError('A retained history snapshot is immutable.')
            changes[path] = (before, after)
    staged, replaced = {}, []
    try:
        for path, (_, after) in changes.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.radar-stage-', delete=False) as f:
                f.write(after); f.flush(); os.fsync(f.fileno()); staged[path] = Path(f.name)
            os.chmod(staged[path], 0o644)
        # data.json is the final local commit marker; the Git commit publishes the batch atomically.
        for path in sorted(changes, key=lambda x: (x.name == 'data.json', str(x))):
            os.replace(staged[path], path); replaced.append(path)
    except Exception:
        for path in reversed(replaced):
            before = changes[path][0]
            if before is None:
                path.unlink(missing_ok=True)
            else:
                with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.radar-restore-', delete=False) as f:
                    f.write(before); temp = Path(f.name)
                os.chmod(temp, 0o644); os.replace(temp, path)
        raise
    finally:
        for temp in staged.values():
            temp.unlink(missing_ok=True)
    return len(changes)


@contextlib.contextmanager
def radar_lock(root):
    identity = hashlib.sha256(str(root.resolve()).encode()).hexdigest()[:24]
    path = Path(tempfile.gettempdir()) / ('robot-radar-' + identity + '.lock')
    with open(path, 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def apply(batch, root=ROOT):
    batch = validate_batch(batch)
    with radar_lock(root):
        current = validate_data(read_json(root / 'data.json')) if (root / 'data.json').exists() else None
        history = load_history(root)
        data, history, outputs = merge(current, batch, history)
        template = (root / 'template.html').read_text(encoding='utf-8')
        outputs['index.html'] = render_html(data, history, template)
        outputs['history/index.json'] = encode(history)
        outputs['data.json'] = encode(data)
        return write_transaction(root, outputs), data


def render(root=ROOT):
    with radar_lock(root):
        data = validate_data(read_json(root / 'data.json'))
        history = load_history(root)
        page = render_html(data, history, (root / 'template.html').read_text(encoding='utf-8'))
        return write_transaction(root, {'index.html': page}), data


def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root.parent.parent), *args], text=True).strip()


def allowed_output(name):
    return name in {'robot/radar/data.json', 'robot/radar/index.html'} or bool(re.fullmatch(r'robot/radar/history/(?:index\.json|(?:entries|landscape)/[a-z0-9-]+/[a-f0-9]{20}\.json)', name))


def publication_files(root):
    repository = root.parent.parent
    names = set(git(root, 'diff', '--name-only', 'HEAD', '--', *SCOPES).splitlines())
    names.update(git(root, 'ls-files', '--others', '--exclude-standard', '--', *SCOPES).splitlines())
    output = []
    for name in sorted(names):
        path = repository / name
        if (not name.startswith('robot/radar/') or path.is_symlink() or not path.is_file()
                or path.suffix not in {'.json', '.html'}):
            raise ValueError(f'Unsupported radar output change: {name}')
        if not allowed_output(name):
            raise ValueError(f'Unexpected file in publication scope: {name}')
        output.append({'path': name, 'mode': '100644', 'type': 'blob', 'content': path.read_text(encoding='utf-8')})
    return output


def bundle(path, checked_at, root=ROOT):
    path = Path(path).resolve()
    if path.is_relative_to(root.parent.parent.resolve()):
        raise ValueError('Keep the connector publication bundle outside the public repository.')
    entries = publication_files(root)
    value = {'repository': REPOSITORY, 'branch': 'main', 'parent': git(root, 'rev-parse', 'HEAD'),
             'base_tree': git(root, 'rev-parse', 'HEAD^{tree}'),
             'message': 'Update robotics radar ' + checked_at, 'tree_elements': entries}
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(encode(value).encode()); temp = Path(f.name)
    os.replace(temp, path)
    return len(entries)


def push(checked_at, root=ROOT):
    repository = root.parent.parent
    if git(root, 'branch', '--show-current') != 'main':
        raise ValueError('Publish from current main, or export a connector bundle.')
    if git(root, 'diff', '--cached', '--name-only'):
        raise ValueError('The index already contains staged changes. Preserve them and publish from a clean index.')
    head = git(root, 'rev-parse', 'HEAD')
    remote = git(root, 'ls-remote', 'origin', 'refs/heads/main').split()
    if not remote:
        raise ValueError('Remote main could not be identified. Use an authenticated connector bundle; no push was attempted.')
    if remote[0] != head:
        # A failed transport may leave exactly one prepared radar commit locally.
        # Retry only that known scoped child, never arbitrary unpushed work.
        parents = git(root, 'rev-list', '--parents', '-n', '1', 'HEAD').split()
        changed_names = git(root, 'diff', '--name-only', remote[0], 'HEAD').splitlines()
        pending = (len(parents) == 2 and parents[1] == remote[0]
                   and git(root, 'log', '-1', '--format=%s') == 'Update robotics radar ' + checked_at
                   and changed_names and all(allowed_output(name) for name in changed_names)
                   and not publication_files(root))
        if pending:
            subprocess.run(['git', '-C', str(repository), 'push', 'origin', 'HEAD:main'], check=True)
            return len(changed_names)
        raise ValueError('Remote main differs from this checkout. Refresh main and reapply the saved batch before publishing; no push was attempted.')
    changed = publication_files(root)
    if not changed:
        return 0
    subprocess.run(['git', '-C', str(repository), 'add', '--', *[x['path'] for x in changed]], check=True)
    subprocess.run(['git', '-C', str(repository), 'commit', '-m', 'Update robotics radar ' + checked_at, '--', *[x['path'] for x in changed]], check=True)
    # No force: a concurrent main update fails the ordinary fast-forward push.
    subprocess.run(['git', '-C', str(repository), 'push', 'origin', 'HEAD:main'], check=True)
    return len(changed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='operation', required=True)
    update = sub.add_parser('apply', help='Validate and merge one completed public check, then render.')
    update.add_argument('batch', type=Path)
    modes = update.add_mutually_exclusive_group()
    modes.add_argument('--push', action='store_true')
    modes.add_argument('--bundle', type=Path)
    sub.add_parser('render', help='Render existing public data without Git or network access.')
    args = parser.parse_args()
    if args.operation == 'render':
        changed, data = render()
    else:
        changed, data = apply(read_json(args.batch))
        if args.bundle:
            count = bundle(args.bundle, data['checked_at'])
            print(f'Prepared {count} scoped public files for authenticated connector publication.')
        elif args.push:
            print(f'Published {push(data["checked_at"])} scoped public files. Verify the live radar before reporting success.')
    print(f'Radar checked {data["checked_at"]}: {len(data["entries"])} retained entries; {changed} local files changed.')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as exc:
        raise SystemExit('Radar update stopped: ' + str(exc))
