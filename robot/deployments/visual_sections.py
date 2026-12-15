"""Source-grounded comparison and categorical evidence views for Fieldnotes.

The publication schema owns factual content. These views reorganize those
records without inventing rankings, measurements, or confidence scores.
Every comparison remains readable without JavaScript.
"""
from __future__ import annotations

from collections import Counter
from datetime import date
from html import escape
from urllib.parse import urlsplit


def _e(value):
    return escape(str(value), quote=True)


def _url(value):
    parsed = urlsplit(str(value))
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Comparison sources must use HTTPS URLs without credentials")
    return _e(value)


def _date(value):
    if not value:
        return "Date not disclosed"
    return date.fromisoformat(value).strftime("%b %d, %Y").replace(" 0", " ")


def _plural(count, singular, plural=None):
    return singular if count == 1 else (plural or singular + "s")


def _bullets(items, class_name=""):
    if not items:
        return '<p class="vs-missing">Not disclosed in this edition.</p>'
    class_attr = f' class="{_e(class_name)}"' if class_name else ""
    return f'<ul{class_attr}>' + "".join(f"<li>{_e(item)}</li>" for item in items) + "</ul>"


def _sources(entry):
    sources = entry.get("sources", [])
    result = []
    for source in sources:
        when = _date(source.get("date"))
        result.append(
            '<li><a href="' + _url(source["url"]) + '" target="_blank" rel="noopener noreferrer">'
            + _e(source["title"]) + '</a><span class="vs-source-meta">'
            + _e(source["publisher"]) + ' · ' + _e(when) + '</span></li>'
        )
    return (
        '<details class="vs-disclosure vs-sources"><summary>'
        + str(len(sources)) + ' source ' + _plural(len(sources), "document")
        + '</summary><ol>' + ''.join(result) + '</ol></details>'
    )


def _inference_readout(entry):
    inference = entry.get("inference", {})
    primary = ''.join(
        '<div><dt>' + label + '</dt><dd>'
        + _e(inference.get(key) or "Not disclosed.") + '</dd></div>'
        for key, label in (("hardware", "Compute"), ("latency", "Timing"))
    )
    extra = ''.join(
        '<div><dt>' + label + '</dt><dd>'
        + _e(inference.get(key) or "Not disclosed.") + '</dd></div>'
        for key, label in (
            ("location", "Where it runs"),
            ("model", "Model / policy"),
            ("control", "Action and control"),
            ("optimization", "Optimization"),
        )
    )
    unknowns = inference.get("unknowns", [])
    open_label = (
        f'{len(unknowns)} open {_plural(len(unknowns), "question")}'
        if unknowns else "Further configuration details"
    )
    unknown_block = (
        '<div class="vs-open-questions"><h5>Still undisclosed or unverified</h5>'
        + _bullets(unknowns) + '</div>'
        if unknowns else ''
    )
    return (
        '<dl class="vs-inference-readout">' + primary + '</dl>'
        + '<details class="vs-disclosure vs-inference-more"><summary>Full stack · '
        + _e(open_label) + '</summary><dl class="vs-inference-readout">'
        + extra + '</dl>' + unknown_block + '</details>'
    )


def _work_readout(entry):
    tasks = entry.get("tasks", [])
    constraints = entry.get("constraints", [])
    # Keep a boundary visible in the overview. Longer lists remain accessible
    # through native details; no JavaScript is required to read the full row.
    visible_constraints = constraints[:1]
    extra_constraints = constraints[1:]
    more = ''
    if extra_constraints:
        more = (
            '<details class="vs-disclosure vs-more-limits"><summary>'
            + str(len(extra_constraints)) + ' more operating '
            + _plural(len(extra_constraints), "constraint") + '</summary>'
            + _bullets(extra_constraints) + '</details>'
        )
    return (
        '<div class="vs-work-block"><h5>Reported tasks</h5>' + _bullets(tasks[:2]) + ('<details class="vs-disclosure"><summary>More task detail</summary>'+_bullets(tasks[2:])+'</details>' if len(tasks)>2 else '')
        + '</div><div class="vs-boundary-block"><h5>Operating boundary</h5>'
        + _bullets(visible_constraints) + more + '</div>'
    )


def render_comparison(entries, envLabels, stageLabels, evidenceLabels):
    """Render one semantic table; the same rows become labeled phone cards.

    Root interactions can filter each row using data-comparison-entry. A row's
    primary environment follows the same convention as the existing brief.
    """
    rows = []
    for index, entry in enumerate(entries, 1):
        entry_id = _e(entry["id"])
        stage = entry.get("stage", "announced")
        evidence = entry.get("evidence", "vendor")
        sectors = ''.join(
            '<span class="vs-sector">' + _e(envLabels.get(env, env.replace("_", " ").title())) + '</span>'
            for env in entry.get("environments", ["general"])
        )
        freshness = "Earlier baseline" if entry.get("freshness") == "baseline" else "New development"
        reported_date = (
            '<time datetime="' + _e(entry["event_date"]) + '">' + _e(_date(entry["event_date"])) + '</time>'
            if entry.get("event_date") else '<span class="vs-undated">Report undated</span>'
        )
        form_factor = (
            '<span class="vs-form-factor">' + _e(entry["form_factor"]) + '</span>'
            if entry.get("form_factor") else ''
        )
        rows.append(f'''<tr data-comparison-entry="{entry_id}" data-comparison-stage="{_e(stage)}" data-comparison-source="{_e(evidence)}" role="row">
          <th scope="row" class="vs-system-cell" role="rowheader"><span class="vs-row-number" aria-hidden="true">{index:02d}</span><a class="vs-system-name" href="#entry-{entry_id}">{_e(entry['company'])}</a><span class="vs-robot-name">{_e(entry['robot'])}</span>{form_factor}<span class="vs-sectors">{sectors}</span><a class="vs-read-entry" href="#entry-{entry_id}">Read the fieldnote <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></a></th>
          <td class="vs-stage-cell" role="cell"><span class="vs-mobile-label">Commercial stage</span><span class="vs-stage-tag vs-stage-{_e(stage)}">{_e(stageLabels.get(stage, stage))}</span><span class="vs-report-date">{reported_date}</span><span class="vs-freshness">{freshness}</span></td>
          <td class="vs-provenance-cell" role="cell"><span class="vs-mobile-label">Evidence source</span><span class="vs-provenance-tag">{_e(evidenceLabels.get(evidence, evidence))}</span><details class="vs-disclosure vs-evidence-note"><summary>What this establishes</summary><p>{_e(entry.get('evidence_note', 'No additional evidence note supplied.'))}</p></details>{_sources(entry)}</td>
          <td class="vs-work-cell" role="cell"><span class="vs-mobile-label">Tasks and limits</span>{_work_readout(entry)}</td>
          <td class="vs-inference-cell" role="cell"><span class="vs-mobile-label">Inference disclosure</span>{_inference_readout(entry)}</td>
        </tr>''')
    if not rows:
        rows.append('<tr class="vs-quiet-row" role="row"><td colspan="5" role="cell">No entries were included in this edition. Earlier fieldnotes remain in the archive.</td></tr>')
    count = len(entries)
    return f'''<section class="vs-section vs-comparison-section" id="comparison" aria-labelledby="comparison-title">
      <div class="vs-section-heading"><div><p class="eyebrow">The comparison desk</p><h2 id="comparison-title">Same questions.<br><em>Every robot.</em></h2></div><p class="vs-section-deck">Scan the work, the operating limits, and the inference disclosures. Open a row’s notes for the supporting detail.</p></div>
      <div class="vs-comparison-topline"><p id="comparison-result-count" role="status" aria-live="polite" aria-atomic="true">{count} {_plural(count, 'entry', 'entries')} · complete edition</p><p>“Not disclosed” is a reporting gap, not a zero.</p></div>
      <div class="vs-table-shell"><table class="vs-comparison-table" id="comparison-table" role="table"><caption class="vs-sr-only">Deployment comparison. Commercial maturity and evidence source are separate dimensions. Expand native disclosure controls for configuration, uncertainty, and dated sources.</caption><colgroup><col class="vs-col-system"><col class="vs-col-stage"><col class="vs-col-evidence"><col class="vs-col-work"><col class="vs-col-inference"></colgroup><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">System / setting</th><th scope="col" role="columnheader">Commercial stage</th><th scope="col" role="columnheader">Evidence source</th><th scope="col" role="columnheader">Tasks / operating limits</th><th scope="col" role="columnheader">Inference disclosure</th></tr></thead><tbody role="rowgroup">{''.join(rows)}</tbody></table></div>
      <p class="vs-filter-empty" id="comparison-empty" hidden>No entries match the current filters. Clear the filters to compare the complete edition.</p>
      <p class="vs-comparison-footnote">Descriptions retain the source’s scope: a proposed task is still a proposal, a capacity claim is not observed throughput, and a laboratory result is not a commercial rollout. Read the fieldnote for its engineering implications.</p>
    </section>'''


def render_evidence_map(entries, envLabels, stageLabels, evidenceLabels):
    """Count editorial entries by stage and provenance, never deployments.

    Filter controls start disabled because the static view cannot change page
    state. JavaScript can enable nonzero cells and bind data-evidence-stage and
    data-evidence-source. The full-edition scope is explicit beside the chart.
    """
    del envLabels  # Kept in the public signature to make view integration uniform.
    counts = Counter((entry.get("stage"), entry.get("evidence")) for entry in entries)
    source_totals = Counter(entry.get("evidence") for entry in entries)
    short_labels = {
        "vendor": "Vendor",
        "customer": "Customer",
        "independent": "Independent",
        "paper": "Paper authors",
    }
    headers = ''.join(
        '<th scope="col" role="columnheader"><span>' + _e(short_labels.get(key, label))
        + '</span><small><span data-evidence-source-total="' + _e(key) + '">' + str(source_totals[key]) + '</span> '
        + _plural(source_totals[key], "entry", "entries") + '</small></th>'
        for key, label in evidenceLabels.items()
    )
    rows = []
    for stage, stage_label in stageLabels.items():
        stage_count = sum(counts[(stage, evidence)] for evidence in evidenceLabels)
        cells = []
        for evidence, evidence_label in evidenceLabels.items():
            count = counts[(stage, evidence)]
            dots = ''.join('<i></i>' for _ in range(min(count, 12)))
            more = '<span class="vs-dot-plus">+</span>' if count > 12 else ''
            label = f"{stage_label}; {evidence_label}; {count} {_plural(count, 'entry', 'entries')}."
            cells.append(
                '<td role="cell"><button type="button" class="vs-evidence-cell'
                + (' is-empty' if not count else '') + '" data-evidence-stage="' + _e(stage)
                + '" data-evidence-source="' + _e(evidence) + '" data-evidence-total="' + str(count)
                + '" aria-label="' + _e(label + (' Filter these fieldnotes.' if count else ' No entries in this category.'))
                + '" aria-controls="comparison-table entry-list" aria-pressed="false" disabled>'
                + '<span class="vs-cell-kind">' + _e(short_labels.get(evidence, evidence_label)) + '</span>'
                + '<span class="vs-cell-stat"><span class="vs-evidence-number" data-evidence-count>' + str(count)
                + '</span><span class="vs-evidence-dots" aria-hidden="true">' + dots + more
                + '</span></span></button></td>'
            )
        rows.append(
            '<tr class="vs-evidence-stage-row' + (' vs-research-row' if stage == 'research' else '')
            + (' vs-no-entries-row' if not stage_count else '')
            + '" data-evidence-map-row="' + _e(stage) + '" role="row"><th scope="row" role="rowheader">'
            + '<span class="vs-stage-dot vs-stage-' + _e(stage) + '" aria-hidden="true"></span>'
            + '<span>' + _e(stage_label) + '</span><small><span data-evidence-stage-total="' + _e(stage) + '">' + str(stage_count) + '</span> '
            + _plural(stage_count, "entry", "entries") + '</small></th>' + ''.join(cells) + '</tr>'
        )
    count = len(entries)
    return f'''<section class="vs-section vs-evidence-map" id="evidence-map" aria-labelledby="evidence-map-title">
      <div class="vs-section-heading"><div><p class="eyebrow">Read the evidence</p><h2 id="evidence-map-title">What is operating?<br><em>Who reports it?</em></h2></div><p class="vs-section-deck">Rows describe maturity. Columns identify the reporting source. Each dot represents one fieldnote.</p></div>
      <div class="vs-map-topline"><span class="vs-map-scope" id="evidence-map-scope">Full edition · {count} {_plural(count, 'entry', 'entries')}</span><p>Choose a populated cell to filter the brief.</p></div>
      <div class="vs-matrix-shell"><table class="vs-evidence-table" role="table"><caption class="vs-sr-only">Number of editorial entries by commercial maturity and source provenance. These are not robot counts, market shares, or confidence scores.</caption><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Maturity / source</th>{headers}</tr></thead><tbody role="rowgroup">{''.join(rows)}</tbody></table></div>
      <div class="vs-map-key"><p><span class="vs-example-dot" aria-hidden="true"></span> One dot = one entry in this edition.</p><p>Source type does not independently validate a claim. Research is shown separately from commercial activity.</p></div>
      <noscript><p class="vs-no-script">The map remains readable here; filtering requires JavaScript.</p></noscript>
    </section>'''
