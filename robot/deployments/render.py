"""Escaped, dependency-free static pages for Fieldnotes.

The publisher validates the public edition schema before calling these functions.
All reporting remains readable without JavaScript; scripts add filtering and the
explicitly illustrative timing exercise, never new factual claims.
"""
from __future__ import annotations

import html
import hashlib
import importlib.util
import json
import math
from collections import Counter
from datetime import datetime
from pathlib import Path
from string import Template
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
BASE = "/robot/deployments/"
ORIGIN = "https://aditya9729.github.io"
ENVIRONMENTS = {"homes": "Homes", "hotels": "Hotels", "grocery": "Grocery", "manufacturing": "Manufacturing", "logistics": "Logistics", "packaging": "Packaging", "general": "Cross-sector"}
ENV_COLORS = {"homes": "#f4ca49", "hotels": "#eb9a7d", "grocery": "#9ab895", "manufacturing": "#8baeb2", "logistics": "#ad9cbb", "packaging": "#d5b68a", "general": "#c3c9c3"}
STAGES = {"deployed": "Operating deployment", "pilot": "Limited pilot", "announced": "Announced", "demo": "Demonstration", "completed": "Completed trial", "research": "Research"}
STAGE_COLORS = {"deployed": "#216a51", "pilot": "#a6bc98", "announced": "#f1cf5e", "demo": "#e9a28b", "completed": "#b8b2a6", "research": "#abbacb"}
EVIDENCE = {"vendor": "Vendor reported", "customer": "Customer source", "independent": "Independent reporting", "paper": "Paper reported"}
INFERENCE_FIELDS = {"location": "Where it runs", "hardware": "Compute", "model": "Model / policy", "latency": "Inference latency", "control": "Action & control timing", "optimization": "Optimization"}


def _component(name):
    spec = importlib.util.spec_from_file_location("fieldnotes_" + name, ROOT / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def e(value):
    return html.escape(str(value), quote=True)


def safe_url(value):
    value = str(value)
    parsed = urlsplit(value)
    if value.startswith("/") and not value.startswith("//") and not parsed.scheme and not parsed.netloc:
        return e(value)
    if parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password:
        return e(value)
    raise ValueError("A rendered source needs an HTTPS URL without credentials")


def js_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def pretty_date(value, compact=False):
    dt = datetime.strptime(value, "%Y-%m-%d")
    return dt.strftime("%b %d, %Y" if compact else "%A, %B %d, %Y").replace(" 0", " ")


def checked_time(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(ZoneInfo("America/New_York"))
    return dt.strftime("%b %d · %-I:%M %p %Z").replace(" 0", " ")


def icon(name, size=20):
    paths = {
        "homes": '<path d="m3 10 9-7 9 7M5 9v11h14V9M9 20v-7h6v7"/>',
        "hotels": '<path d="M3 18h18M5 16a7 7 0 0 1 14 0M12 6V3M10 3h4M2 21h20"/>',
        "grocery": '<path d="M3 3h2l3 12h10l3-9H6M9 20h.01M18 20h.01"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/>',
        "manufacturing": '<path d="M3 21V10l6 3V8l6 4V3h4l2 18H3M6 17h2m3 0h2m3 0h2"/>',
        "logistics": '<path d="M2 6h12v13H2V6m12 5h4l4 4v4h-8M6 19v2m12-2v2M5 3h6"/>',
        "packaging": '<path d="m3 7 9-4 9 4v12l-9 3-9-3V7m0 0 9 4 9-4M12 11v11M7 5l9 4"/>',
        "general": '<path d="M9 3v5l-5 9a3 3 0 0 0 2.6 4h10.8a3 3 0 0 0 2.6-4l-5-9V3M7 3h10M7 14h10"/>',
        "search": '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
        "source": '<path d="M14 3H5v18h14V8l-5-5v5h5M8 12h8M8 16h6"/>',
        "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
        "chip": '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 1v5M15 1v5M9 18v5M15 18v5M1 9h5M1 15h5M18 9h5M18 15h5M10 10h4v4h-4z"/>',
        "arrow": '<path d="M4 12h16m-6-6 6 6-6 6"/>',
        "check": '<path d="m5 12 4 4L19 6"/>',
    }
    return f'<svg class="icon" width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{paths.get(name, paths["source"])}</svg>'


def _polar(radius, angle):
    angle = math.radians(angle - 90)
    return 200 + radius * math.cos(angle), 200 + radius * math.sin(angle)


def _arc(inner, outer, start, end):
    # Keeping the full-circle case below 360 also avoids degenerate SVG arcs.
    if end - start >= 359.99:
        end = start + 359.9
    a, b, c, d = _polar(outer, start), _polar(outer, end), _polar(inner, end), _polar(inner, start)
    large = int(end - start > 180)
    return f"M{a[0]:.3f},{a[1]:.3f} A{outer},{outer} 0 {large} 1 {b[0]:.3f},{b[1]:.3f} L{c[0]:.3f},{c[1]:.3f} A{inner},{inner} 0 {large} 0 {d[0]:.3f},{d[1]:.3f} Z"


def sunburst(entries):
    count = len(entries)
    groups = {env: [x for x in entries if x["environments"][0] == env] for env in ENVIRONMENTS}
    paths, labels = [], []
    angle = -12.0
    if not count:
        paths.append('<circle cx="200" cy="200" r="140" fill="none" stroke="#dedfd3" stroke-width="69"/>')
    for env, rows in groups.items():
        if not rows:
            continue
        start, end = angle, angle + len(rows) / count * 360
        label = f'{ENVIRONMENTS[env]}, {len(rows)} {"entry" if len(rows) == 1 else "entries"}. Filter the brief.'
        paths.append(f'<path class="sunburst-segment sunburst-environment" d="{_arc(79, 132, start + 1, end - 1)}" fill="{ENV_COLORS[env]}" role="button" tabindex="0" data-chart-env="{env}" data-chart-stage="all" aria-controls="entry-list" aria-pressed="false" aria-label="{e(label)}"><title>{e(label)}</title></path>')
        middle = (start + end) / 2
        x, y = _polar(106, middle)
        # Labels sit at a fixed readable orientation, never upside down.
        label_name = {"general": "Other", "manufacturing": "Factory", "packaging": "Packing"}.get(env, ENVIRONMENTS[env])
        labels.append(f'<text class="ring-label" x="{x:.2f}" y="{y:.2f}" text-anchor="middle" dominant-baseline="middle" aria-hidden="true">{label_name}</text>')
        cursor = start
        stage_counts = Counter(row["stage"] for row in rows)
        for stage in STAGES:
            n = stage_counts[stage]
            if not n:
                continue
            segment_end = cursor + n / count * 360
            stage_label = f'{ENVIRONMENTS[env]}, {STAGES[stage].lower()}, {n} {"entry" if n == 1 else "entries"}. Filter the brief.'
            paths.append(f'<path class="sunburst-segment sunburst-stage" d="{_arc(138, 166, cursor + 0.7, segment_end - 0.7)}" fill="{STAGE_COLORS[stage]}" role="button" tabindex="0" data-chart-env="{env}" data-chart-stage="{stage}" aria-controls="entry-list" aria-pressed="false" aria-label="{e(stage_label)}"><title>{e(stage_label)}</title></path>')
            cursor = segment_end
        angle = end
    return f'''<svg id="sunburst" class="sunburst" viewBox="0 0 400 400" role="group" aria-labelledby="sunburst-title sunburst-desc">
      <title id="sunburst-title">Explore this edition</title>
      <desc id="sunburst-desc">Inner ring groups entries by their primary environment. Outer ring shows commercial maturity. Choose a segment or use the environment and maturity filters below. This counts editorial entries, not market share or robots deployed.</desc>
      {''.join(paths)}{''.join(labels)}
      <g class="sunburst-center" role="button" tabindex="0" data-chart-env="all" data-chart-stage="all" aria-label="Show all entries" aria-controls="entry-list"><circle cx="200" cy="200" r="72" fill="#f7f3e9"/><text class="sunburst-number" id="sunburst-number" x="200" y="198" text-anchor="middle">{count:02d}</text><text class="sunburst-caption" id="sunburst-caption" x="200" y="222" text-anchor="middle">field notes</text></g>
      <path class="chart-rays" d="m332 52 5-14m9 22 12-9m-6 23 15-2" fill="none" stroke="#e1ac16" stroke-width="4" stroke-linecap="round" aria-hidden="true"/>
    </svg>'''


def environment_buttons(entries):
    counts = Counter(entry["environments"][0] for entry in entries)
    buttons = ['<button class="environment-chip" type="button" data-env="all" aria-pressed="true" aria-controls="entry-list">All settings <span>'+str(len(entries))+'</span></button>']
    for env, label in ENVIRONMENTS.items():
        if counts[env]:
            buttons.append(f'<button class="environment-chip" type="button" data-env="{env}" aria-pressed="false" aria-controls="entry-list">{icon(env, 17)}{label}<span>{counts[env]}</span></button>')
    return ''.join(buttons)


def source_list(sources):
    result = []
    for i, source in enumerate(sources, 1):
        date = f' · {pretty_date(source["date"], True)}' if source.get("date") else ''
        result.append(f'<li><span class="source-number">{i:02d}</span><div><a href="{safe_url(source["url"])}" target="_blank" rel="noopener noreferrer">{e(source["title"])} <span aria-hidden="true"><svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></span></a><p>{e(source["publisher"])}{e(date)}</p></div></li>')
    return '<ol class="source-list">'+''.join(result)+'</ol>'


def _bullets(values):
    return '<ul>'+''.join(f'<li>{e(x)}</li>' for x in values)+'</ul>'


def _inference_rows(entry):
    return ''.join(f'<div><dt>{label}</dt><dd>{e(entry["inference"].get(key, "Not disclosed"))}</dd></div>' for key, label in INFERENCE_FIELDS.items())


def inline_sources(urls, context="this section"):
    return '<span class="inline-sources">' + ' '.join(f'<a href="{safe_url(url)}" target="_blank" rel="noopener noreferrer" aria-label="Source {i} for {e(context)}">Source {i}</a>' for i, url in enumerate(urls, 1)) + '</span>'


def workflow_diagram(steps, note='', level=4):
    if not steps:
        return ''
    nodes = ''.join(f'<li><span class="workflow-number">{i:02d}</span><div><h{level+1}>{e(step["title"])}</h{level+1}><p>{e(step["text"])}</p></div></li>' for i, step in enumerate(steps, 1))
    return f'<div class="workflow-diagram"><h{level}>Follow the work</h{level}><ol class="workflow-steps">{nodes}</ol><p class="workflow-note">{e(note)}</p></div>'


def deep_read(entry):
    sections = ''.join(f'<section class="deep-paragraph"><h4>{e(item["title"])}</h4><p>{e(item["text"])}</p>{inline_sources(item["source_urls"], entry["company"] + ": " + item["title"])}</section>' for item in entry.get('deep_dive', []))
    return workflow_diagram(entry.get('workflow', []), entry.get('workflow_note', '')) + ('<div class="deep-reading">'+sections+'</div>' if sections else '')


def editorial(edition):
    paragraphs = edition.get('editorial', [])
    if not paragraphs:
        return ''
    content = ''.join(f'<article><span class="editorial-index">{i:02d}</span><h3>{e(p["title"])}</h3><p>{e(p["text"])}</p>{inline_sources(p["source_urls"], p["title"])}</article>' for i,p in enumerate(paragraphs, 1))
    return f'<section class="editorial-section" aria-labelledby="editorial-title"><div class="section-heading"><div><p class="eyebrow">The thread through this edition</p><h2 id="editorial-title">What makes the work work<span class="accent-period">.</span></h2></div><p>Read the workflow.<br>Then read the numbers.</p></div><div class="editorial-grid">{content}</div></section>'


def reported_figures(edition):
    result = []
    for figure in edition.get('figures', []):
        figure_id = e(figure['id'])
        header = f'<div class="reported-figure-heading"><p class="eyebrow">Source-reported / {"measurement" if figure["kind"] == "bars" else "architecture"}</p><h3 id="figure-heading--{figure_id}">{e(figure["title"])}</h3><p>{e(figure["caption"])}</p></div>'
        if figure['kind'] == 'bars':
            rows = []
            for i, item in enumerate(figure['series']):
                amount = f'{item["value"]:g}'
                width = item['value'] / figure['maximum'] * 100
                rows.append(f'<li><div class="bar-row-heading"><span>{e(item["label"])}</span><strong>{amount} <small>{e(figure["unit"])}</small></strong></div><div class="reported-bar-track" aria-hidden="true"><span class="reported-bar bar-{i%4}" style="width:{width:.5f}%"></span></div><p>{e(item["detail"])}</p></li>')
            body = f'<div class="chart-scale" aria-hidden="true"><span>0 {e(figure["unit"])}</span><span>{figure["maximum"]:g} {e(figure["unit"])}</span></div><ol class="reported-bars">{"".join(rows)}</ol>'
        else:
            body = workflow_diagram(figure['steps'], '', level=4)
        result.append(f'<figure class="reported-figure figure-{e(figure["kind"])}" id="figure-{figure_id}" aria-labelledby="figure-heading--{figure_id}">{header}{body}<figcaption><strong>How to read this:</strong> {e(figure["note"])} {inline_sources(figure["source_urls"], figure["title"])}</figcaption></figure>')
    return '<div class="reported-figures">'+''.join(result)+'</div>' if result else ''


def entry_card(entry, position):
    entry_id = e(entry["id"])
    env = entry["environments"][0]
    primary = entry["sources"][0]
    env_labels = ' / '.join(ENVIRONMENTS[x] for x in entry["environments"])
    search = " ".join([entry["company"], entry["robot"], entry["title"], entry["summary"], entry.get('form_factor',''), *entry["tasks"], *entry["constraints"], *[v for v in entry["inference"].values() if isinstance(v, str)], *[x['text'] for x in entry.get('deep_dive',[])]])
    freshness = "Earlier baseline" if entry["freshness"] == "baseline" else "New development"
    event_date = pretty_date(entry["event_date"], True) if entry.get("event_date") else "Source undated"
    metrics = ''.join(f'<div><dt>{e(metric["label"])}</dt><dd>{e(metric["value"])}</dd><p>{e(metric["detail"])}</p></div>' for metric in entry["metrics"])
    metric_block = f'<dl class="entry-metrics">{metrics}</dl>' if metrics else ''
    unknowns = _bullets(entry["inference"]["unknowns"]) if entry["inference"].get("unknowns") else '<p>No additional gaps listed in this edition.</p>'
    return f'''<article class="entry-card env-{env}" id="entry-{entry_id}" data-entry="{entry_id}" data-env="{env}" data-stage="{e(entry['stage'])}" data-evidence="{e(entry['evidence'])}" data-search="{e(search.lower())}">
      <div class="entry-topline"><span class="setting-label">{icon(env, 17)}{e(env_labels)}</span><span class="entry-number" aria-label="Entry {position}">{position:02d}</span></div>
      <div class="entry-badges"><span class="stage-badge stage-{e(entry['stage'])}">{STAGES[entry['stage']]}</span><span class="evidence-badge">{EVIDENCE[entry['evidence']]}</span></div>
      <p class="entry-company">{e(entry['company'])}<span aria-hidden="true"> · </span>{e(entry['robot'])}</p>
      {('<p class="form-factor">'+e(entry['form_factor'])+'</p>') if entry.get('form_factor') else ''}
      <h3><a class="entry-title-link" href="#entry-{entry_id}">{e(entry['title'])}</a></h3>
      <p class="entry-summary">{e(entry['summary'])}</p>
      <p class="entry-date"><time datetime="{e(entry.get('event_date') or '')}">{e(event_date)}</time><span>{freshness}</span></p>
      {metric_block}
      <div class="inference-teaser">{icon('chip', 18)}<div><span class="small-label">Inference watch</span><p>{e(entry['inference'].get('location', 'Not disclosed'))}</p></div></div>
      <details class="entry-detail" id="entry-{entry_id}-detail" open>
        <summary><span>Read the full case / evidence &amp; engineering</span><span class="details-plus" aria-hidden="true">+</span></summary>
        <div class="detail-content">
          {deep_read(entry)}
          <section class="evidence-note"><h4>What the evidence establishes</h4><p>{e(entry['evidence_note'])}</p></section>
          <div class="task-constraints"><section><h4>Task capabilities</h4>{_bullets(entry['tasks'])}</section><section><h4>Operating constraints</h4>{_bullets(entry['constraints'])}</section></div>
          <section class="inference-detail"><h4>Inference, component by component</h4><dl>{_inference_rows(entry)}</dl><details class="unknown-details"><summary>What remains undisclosed or unverified</summary>{unknowns}</details></section>
          <aside class="engineering-note"><span class="small-label">Engineering implication</span><p>{e(entry['implication'])}</p></aside>
          <section id="entry-{entry_id}-sources"><h4>Go to the sources</h4>{source_list(entry['sources'])}</section>
        </div>
      </details>
      <div class="entry-footer"><a href="{safe_url(primary['url'])}" target="_blank" rel="noopener noreferrer">{icon('source', 16)} {e(primary['publisher'])} <span aria-hidden="true"><svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></span></a><button class="text-button js-only" type="button" data-open-sources="{entry_id}" aria-controls="entry-{entry_id}-detail">{len(entry['sources'])} source{'s' if len(entry['sources']) != 1 else ''}</button></div>
    </article>'''


def inference_comparison(entries):
    rows = []
    for entry in entries:
        inf = entry["inference"]
        rows.append(f'''<article class="comparison-item"><div class="comparison-company"><span class="evidence-badge">{EVIDENCE[entry['evidence']]}</span><h4><a href="#entry-{e(entry['id'])}">{e(entry['company'])}<span>{e(entry['robot'])}</span></a></h4></div><dl><div><dt>Execution location</dt><dd>{e(inf.get('location', 'Not disclosed'))}</dd></div><div><dt>Compute</dt><dd>{e(inf.get('hardware', 'Not disclosed'))}</dd></div><div><dt>Timing evidence</dt><dd>{e(inf.get('latency', 'Not disclosed'))}</dd></div></dl><a class="comparison-source" href="{safe_url(entry['sources'][0]['url'])}" target="_blank" rel="noopener noreferrer" aria-label="Source for {e(entry['company'])}">Source <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></a></article>''')
    return ''.join(rows)


def latency_lab():
    return _component("inference_lab").latency_lab()


def archive_options(archive, current_date):
    return ''.join(f'<option value="{safe_url(row["url"])}"'+(' selected' if row['date'] == current_date else '')+f'>{e(pretty_date(row["date"], True))}</option>' for row in sorted(archive, key=lambda x: x['date'], reverse=True))


def render_edition(edition, archive):
    entries = edition["entries"]
    views = _component("visual_sections")
    date = edition["date"]
    archived = bool(archive and date < max(row["date"] for row in archive))
    intro_text = "An archived fieldnote" if archived else "A daily field guide"
    archive_banner = '<aside class="archive-banner">You’re reading an earlier edition. <a href="/robot/deployments/">Open the latest fieldnote <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></a></aside>' if archived else ''
    takeaways = ''.join(f'<li><span class="takeaway-number">{i:02d}</span><div><h3>{e(t["title"])}</h3><p>{e(t["text"])}</p></div></li>' for i, t in enumerate(edition['takeaways'], 1))
    cards = ''.join(entry_card(entry, i) for i, entry in enumerate(entries, 1))
    if not entries:
        cards = '<div class="quiet-edition"><span aria-hidden="true">☼</span><h3>A quieter day in the field.</h3><p>No new entries met this edition’s evidence threshold. The archive keeps the earlier reporting available.</p><a href="/robot/deployments/archive/">Browse earlier editions <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></a></div>'
    status_options = ''.join(f'<option value="{key}">{label}</option>' for key, label in STAGES.items())
    evidence_options = ''.join(f'<option value="{key}">{label}</option>' for key, label in EVIDENCE.items())
    stage_legend = ''.join(f'<span><i style="background:{STAGE_COLORS[key]}" aria-hidden="true"></i>{label}</span>' for key, label in STAGES.items() if any(entry['stage'] == key for entry in entries))
    focus = edition['inference_focus']
    focus_points = []
    for point in focus['points']:
        links = ' '.join(f'<a href="{safe_url(url)}" target="_blank" rel="noopener noreferrer" aria-label="Source {i+1} for {e(point["title"])}">Source {i+1} <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></a>' for i, url in enumerate(point.get('source_urls', [])))
        focus_points.append(f'<article><h3>{e(point["title"])}</h3><p>{e(point["text"])}</p><div class="focus-sources">{links}</div></article>')
    experiment = edition['experiment']
    experiment_steps = ''.join(f'<li><span>{i:02d}</span><p>{e(step)}</p></li>' for i, step in enumerate(experiment['steps'], 1))
    correction = f'<aside class="correction-note"><strong>Edition update.</strong> {e(edition["change_note"])} <a href="{BASE}editions/{e(date)}/history.json">Revision history <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></a></aside>' if edition.get('change_note') else ''
    source_count = sum(len(row['sources']) for row in entries)
    text_words = len(json.dumps(edition, ensure_ascii=False).split())
    read_minutes = max(3, round(text_words / 240))
    content = f'''
      {archive_banner}
      <div class="edition-ribbon"><p><span class="ribbon-dot" aria-hidden="true"></span>{intro_text}<span class="ribbon-separator" aria-hidden="true">/</span>Deployments &amp; inference</p><time datetime="{e(date)}">{e(pretty_date(date, True))}</time></div>
      <section class="hero" aria-labelledby="hero-title">
        <div class="hero-copy"><h1 id="hero-title">Out of the lab.<br>Into the <em>everyday.</em></h1><p>From hotel laundry to factory lines, warehouses, and packaging: the work robots do, the evidence behind it, and the inference that makes it possible.</p><div class="hero-actions"><a class="button button-yellow" href="#brief">Read the fieldnote {icon('arrow', 18)}</a><a class="hero-secondary" href="#inference">Follow the milliseconds <span aria-hidden="true"><svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m6 6 12 12M6 18h12V6"/></svg></span></a></div></div>
        <div class="explorer" id="explore"><div class="explorer-topline"><span class="eyebrow">This edition, at a glance</span><span class="tiny-label">Tap a wedge</span></div><figure class="sunburst-figure">{sunburst(entries)}<figcaption><strong>Inner ring:</strong> setting. <strong>Outer ring:</strong> maturity.<br>Counts are entries in this edition, grouped by primary setting.</figcaption></figure><div class="chart-legend" aria-label="Maturity legend">{stage_legend}</div><img class="hero-mascot" src="/robot/deployments/mascot.webp" alt="" width="190" height="190" aria-hidden="true"><span class="mascot-ground" aria-hidden="true"></span></div>
      </section>
      <nav class="section-nav" aria-label="On this page"><a href="#brief"><span>01</span> Read</a><a href="#comparison"><span>02</span> Compare</a><a href="#field-reports"><span>03</span> Case files</a><a href="#inference"><span>04</span> Inference</a><a href="#latency-lab"><span>05</span> Timing lab</a></nav>
      <section class="edition-intro" id="brief" aria-labelledby="brief-title"><div class="intro-topline"><p class="eyebrow">{e(pretty_date(date, True))} · The fieldnote</p><div class="edition-picker"><label for="edition-select" class="sr-only">Choose an edition</label><select id="edition-select" class="js-only" aria-label="Choose an edition">{archive_options(archive, date)}</select><a href="/robot/deployments/archive/">Past editions <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></a></div></div><h2 id="brief-title">{e(edition['title'])}</h2><p class="edition-summary">{e(edition['summary'])}</p><div class="edition-metadata"><span>{icon('clock', 15)} About {read_minutes} min</span><span>{len(entries)} field notes</span><span>{source_count} source links</span><span>Checked <time datetime="{e(edition['checked_at'])}">{e(checked_time(edition['checked_at']))}</time></span></div><p class="freshness-note" id="freshness-note" hidden></p>{correction}<details class="coverage-details"><summary>Coverage &amp; how to read the labels</summary><p>{e(edition['coverage_note'])}</p><p><strong>Maturity</strong> describes the commercial stage. <strong>Evidence</strong> identifies who supports the claim. An operating installation does not independently validate every performance figure. “Earlier baseline” means context, not a new deployment today.</p></details></section>
      <ol class="takeaways" aria-label="Key takeaways">{takeaways}</ol>
      {editorial(edition)}
      <section class="dispatches" aria-labelledby="dispatches-title"><div class="section-heading"><div><p class="eyebrow">From the field</p><h2 id="dispatches-title">Follow the evidence<span class="accent-period">.</span></h2></div><p>What’s operating, what’s being tested,<br>and what’s still a promise.</p></div>
        <form id="brief-filters" class="brief-filters js-only" role="search" aria-label="Filter field notes"><div class="environment-filters" role="group" aria-label="Primary sector">{environment_buttons(entries)}</div><div class="filter-fields"><label class="search-field"><span class="sr-only">Search field notes</span>{icon('search', 18)}<input id="entry-search" type="search" name="q" placeholder="Company, task, model…" maxlength="200" autocomplete="off" aria-controls="entry-list"></label><label><span class="sr-only">Commercial maturity</span><select name="stage" id="stage-filter" aria-label="Commercial maturity" aria-controls="entry-list"><option value="all">All maturity levels</option>{status_options}</select></label><label><span class="sr-only">Evidence source</span><select name="evidence" id="evidence-filter" aria-label="Evidence source" aria-controls="entry-list"><option value="all">All evidence sources</option>{evidence_options}</select></label></div><div class="filter-bottom"><p id="entry-result-count" role="status" aria-live="polite" aria-atomic="true">{len(entries)} field notes</p><div class="filter-actions"><button type="reset" class="text-button" id="clear-filters">Clear filters</button><div class="view-controls" role="group" aria-label="Reading layout"><button type="button" data-view="cards" aria-pressed="false">Quick scan</button><button type="button" data-view="list" aria-pressed="true">Deep read</button></div></div></div></form>
        <noscript><p class="noscript-note">All field notes and sources are available below. Enable JavaScript to filter or explore the chart.</p></noscript>
        <p class="filter-context js-only" id="filter-context">All sectors / complete edition</p>
        {views.render_evidence_map(entries, ENVIRONMENTS, STAGES, EVIDENCE)}
        {views.render_comparison(entries, ENVIRONMENTS, STAGES, EVIDENCE)}
        <div class="field-reports-heading" id="field-reports"><p class="eyebrow">The case files</p><h2>Read past the headline.</h2><p>Workflow, measured results, failure modes, and what to take back to the lab. Sector and evidence filters apply here too.</p></div>
        <div class="entry-list" id="entry-list" data-view="list">{cards}</div><div class="empty-results" id="empty-results" hidden><span aria-hidden="true">⌕</span><h3>No field notes match yet.</h3><p>Try another setting or clear the filters.</p><button type="button" class="button button-outline" id="empty-reset">Show every field note <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></button></div>
      </section>
      <section class="inference-section" id="inference" aria-labelledby="inference-title"><div class="section-heading"><div><p class="eyebrow">Under the hood</p><h2 id="inference-title">Inference in the wild<span class="accent-period">.</span></h2></div><span class="section-tag">Compute / actions / outcomes</span></div><div class="inference-lead"><span class="inference-symbol" aria-hidden="true">{icon('chip', 45)}</span><div><h3>{e(focus['title'])}</h3><p>{e(focus['summary'])}</p></div></div><div class="inference-points">{''.join(focus_points)}</div><p class="technical-scope">Edition-wide technical focus. These sourced figures keep their own experimental scope; the sector filters above apply to the comparison desk and case files.</p>{reported_figures(edition)}</section>
      {latency_lab()}
      <section class="experiment" id="experiment" aria-labelledby="experiment-title"><div class="experiment-heading"><p class="eyebrow">Close the tab. Try the idea.</p><span class="experiment-label">Proposed experiment</span></div><div class="experiment-grid"><div class="experiment-intro"><h2 id="experiment-title">{e(experiment['title'])}</h2><p>{e(experiment['hypothesis'])}</p><span class="experiment-star" aria-hidden="true">✳</span></div><div><ol class="experiment-steps">{experiment_steps}</ol><div class="success-box"><h3>What to measure</h3><p>{e(experiment['success'])}</p></div><p class="experiment-limit"><strong>Interpret with care.</strong> {e(experiment['limitation'])}</p></div></div></section>
      <div class="edition-end"><p>Every claim has a trail. Every edition has a home.</p><a href="{BASE}editions/{e(date)}/">Permanent edition <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></a><a href="{BASE}archive/">Browse the archive <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></a></div>
    '''
    return _page(content, f"{edition['title']} · Fieldnotes", edition['summary'], ORIGIN+BASE+f"editions/{date}/", edition)


def render_archive(archive):
    rows = sorted(archive, key=lambda row: row['date'], reverse=True)
    items = []
    for i, row in enumerate(rows):
        check = f'<span>Checked {e(checked_time(row["checked_at"]))}</span>' if row.get('checked_at') else ''
        items.append(f'<li class="archive-item"><div class="archive-date"><time datetime="{e(row["date"])}">{e(pretty_date(row["date"], True))}</time>'+('<span class="archive-latest">Latest</span>' if i == 0 else '')+f'</div><div><h2><a href="{safe_url(row["url"])}">{e(row["title"])} <span aria-hidden="true"><svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></span></a></h2><p>{e(row.get("summary", ""))}</p>{check}</div></li>')
    content = f'''<div class="edition-ribbon"><p><span class="ribbon-dot" aria-hidden="true"></span>The reading shelf</p><a href="{BASE}">Latest fieldnote <svg class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 18 18 6M6 6h12v12"/></svg></a></div><header class="archive-heading"><p class="eyebrow">A record of what changed</p><h1>Notes from<br><em>the field.</em></h1><p>Every edition keeps its sources, evidence labels, and the engineering questions that mattered that day.</p><span class="archive-count">{len(rows)} edition{'s' if len(rows) != 1 else ''}</span></header><ol class="archive-list">{''.join(items)}</ol>'''
    return _page(content, "Fieldnotes archive · Deployments & inference", "Dated field notes on commercial robotics deployments and inference, with evidence, sources and experiments.", ORIGIN+BASE+"archive/")


def _page(content, title, description, canonical, data=None):
    template = Template((ROOT / "template.html").read_text(encoding="utf-8"))
    script = '<script type="application/json" id="brief-data">'+js_json(data)+'</script>' if data else ''
    asset_files = ["fieldnotes.css", "fieldnotes.js", "visual-sections.css", "deep-read.css", "inference-lab.css", "inference-lab.js"]
    version = hashlib.sha256(b"".join((ROOT / name).read_bytes() for name in asset_files if (ROOT / name).exists())).hexdigest()[:12]
    return template.substitute(page_title=e(title), meta_description=e(description), canonical=e(canonical), main_content=content, data_script=script, asset_version=version, brief_nav="#brief" if data else BASE+"#brief", inference_nav="#inference" if data else BASE+"#inference")
