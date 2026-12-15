# Fieldnotes edition schema

`publish.py` accepts one complete UTF-8 JSON edition. All fields below are required unless marked optional. Text is plain text; the renderer owns HTML escaping and presentation. No HTML or Markdown is required. Numeric results belong in attributed metric strings with units and conditions. Unsupported fields, duplicate JSON keys, path-like ids, and invalid dates are rejected.

## Edition

| Field | Meaning |
| --- | --- |
| `schema_version` | Integer `1` |
| `date` | Edition date, `YYYY-MM-DD`, America/New_York |
| `checked_at` | Actual completed source-review time, ISO timestamp with timezone |
| `title` | Brief headline, up to 240 characters |
| `summary` | Opening summary, up to 2,400 characters |
| `coverage_note` | Search window, new-versus-baseline context, and evidence limitations, up to 1,800 characters |
| `takeaways` | 1–5 objects `{title, text}`; may be empty for an explicit quiet edition |
| `entries` | Ranked list of 1–20 source-linked entries; normally 5–10, with fewer when evidence is sparse. May be empty for an explicit quiet edition |
| `inference_focus` | `{title, summary, points: [{title, text, source_urls: [HTTPS URL]}]}`; each point has 1–8 sources |
| `experiment` | `{title, hypothesis, steps: [text], success, limitation}`; a clearly labeled editorial proposal, with 1–12 steps |
| `editorial` | Optional 1–5 sourced paragraphs `{title, text, source_urls}` connecting the cases. Each source must appear in an entry’s source list |
| `figures` | Optional 0–5 source-backed `bars` or `pipeline` figures; see below |
| `quiet` | Optional boolean, default `false`. A successful review found no material new development. Entries, if retained, must be baselines |
| `change_note` | Optional precise correction explanation, required for material same-day replacements |

The edition date cannot be later than the New York calendar date of its review. Source/event dates cannot be later than the review's UTC date. Future review times are rejected, allowing only five minutes of clock skew. A failed search is not a completed quiet review.

## Entry

```json
{
  "id": "stable-lowercase-id",
  "company": "Organization name",
  "robot": "Robot or model name",
  "title": "One concrete development",
  "environments": ["hotels"],
  "stage": "pilot",
  "evidence": "vendor",
  "evidence_note": "Who supplied the claim and what corroboration is available.",
  "event_date": "2026-12-10",
  "freshness": "new",
  "summary": "A concise source-supported account of the development.",
  "tasks": ["The task actually reported or demonstrated."],
  "constraints": ["A supported operating boundary or a clearly identified disclosure gap."],
  "inference": {
    "location": "Not disclosed",
    "hardware": "Not disclosed",
    "model": "Not disclosed",
    "latency": "Not disclosed",
    "control": "Not disclosed",
    "optimization": "Not disclosed",
    "unknowns": ["End-to-end delay and recovery conditions"]
  },
  "metrics": [],
  "implication": "A clearly labeled engineering interpretation or experiment to consider.",
  "sources": [
    {
      "title": "Original source title",
      "url": "https://example.org/original-report",
      "publisher": "Source organization",
      "date": "2026-12-10"
    }
  ]
}
```

This is a schema example, not a factual deployment record.

- `id`: Stable lowercase letters/digits separated by single hyphens, at most 96 characters. Unique within the edition.
- `environments`: One or more of `homes`, `hotels`, `grocery`, `manufacturing`, `logistics`, `packaging`, `general`, without duplicates. The first environment is the primary sector used by filters, sunburst and evidence counts; additional tags provide context. Every entry is counted once.
- `stage`: `deployed`, `pilot`, `announced`, `demo`, `completed`, or `research`. Use `completed` for a finished/retired trial; do not imply it is still operating. A paper does not become a deployment because its robot performed an experiment.
- `evidence`: `vendor`, `customer`, `independent`, or `paper`. Status and evidence are separate axes. Customer confirmation of installation does not independently establish every performance claim.
- `event_date`: Actual event/publication date or `null` when it cannot be established. Use the summary/evidence note to explain date ambiguity.
- `freshness`: `new` for material developments in the current coverage window; `baseline` for clearly labeled older context. A recent review is not a new event.
- `tasks` and `constraints`: 1–10 plain-text items each. Constraints may explicitly say which essential information is missing; do not fabricate physical limitations.
- `inference`: All six text fields and `unknowns` are required. Use **Not disclosed** when evidence is unavailable. Keep deployed hardware distinct from training/development systems, and model latency distinct from whole-pipeline latency.
- `metrics`: 0–10 objects `{label, value, detail}`. `detail` gives source attribution, units, denominator, evaluation setting, and any relevant uncertainty. Keep this empty when a useful number is not disclosed.
- `sources`: 1–12 objects `{title, url, publisher, date}`. `date` is `YYYY-MM-DD` or `null`; source URLs must be unique within the entry. Prefer primary documents. Text fields must remain within the limits in `publish.py`.

Source URLs must use HTTPS, a public named hostname or global IP address, no embedded credentials, and no custom port. Local/private hostnames, loopback/reserved IPs, ambiguous numeric hosts, credential/signed query parameters, control characters, and backslashes are rejected. Common tracking parameters are removed; useful public query parameters and section anchors are retained. The publisher does not fetch sources or perform DNS validation.

## Optional depth fields

Entries remain backward compatible with schema version 1. For each major case, include:

- `form_factor`: up to 240 characters describing the actually supported embodiment. Distinguish wheeled bimanual, bipedal, single-arm mobile and fixed cells.
- `workflow`: 2–6 objects `{title, text}` with title up to 160 and text up to 1,000 characters. Describe the real task sequence. Proposed extensions must be explicit.
- `workflow_note`: required when `workflow` is supplied, up to 1,200 characters. State whether the diagram is an editorial decomposition, a demonstrated sequence, or a proposed roadmap; retain the source’s limits.
- `deep_dive`: 1–6 objects `{title, text, source_urls}`. Titles are at most 240 characters and paragraphs at most 2,400. Every URL must match the entry’s normalized source list. Explain the operating mechanism, bottleneck, failure/recovery conditions and engineering implications in connected prose. Label deductions and proposed tests.

Editorial paragraphs use the same paragraph structure and length limits; their URLs must occur anywhere in the edition’s entry source catalogue. Editorial prose should connect cases and answer a practical engineering question.

## Source-backed figures

Each figure requires `id` (safe unique slug), `kind`, `title`, `caption`, `note`, and 1–8 `source_urls`. Source URLs must appear in the edition’s entries. Captions describe hardware, task and measurement boundary. Notes explain uncertainty and how comparisons should be interpreted.

For `kind: "bars"`, supply `unit`, 2–8 `series` objects `{label, value, detail}`, and optional `maximum`. Values must be finite nonnegative numbers, never Boolean values. The maximum must be positive and include every value. The chart starts at zero. An all-zero series receives a finite scale. `detail` preserves denominators and conditions next to each bar. Never turn incomparable vendor figures into a leaderboard or a speedup claim; unknown measurements must stay text, not zero-valued bars.

For `kind: "pipeline"`, supply 2–5 `steps` objects `{title, text}`. Do not add chart values or units. Describe a source-backed architecture; do not attach a product’s general compute disclosure to a customer pilot without evidence. When the diagram is a conceptual proposal, say so clearly and cite the evidence motivating it.

The comparison table and case files share the same sector/search/maturity/evidence filters. The evidence matrix counts entries within the current sector/search before maturity/source selection. The technical figure section explicitly uses edition-wide context. Neither the matrix nor the sunburst estimates market share, installed robot count or confidence.

## Generated records

`latest.json` is the complete latest edition. `archive.json` is a descending list of `{date, title, url, checked_at, summary}`. Each permanent `editions/<date>/` directory contains the full `edition.json` and rendered `index.html`. A material correction preserves the previous complete JSON/HTML in an immutable history directory and appends `{id, checked_at, superseded_at, change_note, url}` to that date's `history.json`.

`render.py` exports `render_edition(edition, archive) -> str` and `render_archive(archive) -> str`. Assets use absolute `/robot/deployments/` URLs so dated pages and historical snapshots remain functional.
