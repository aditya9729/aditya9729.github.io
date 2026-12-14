# Publishing Robotics Radar

Radar is a separate public link-and-summary feed at `/robot/radar/`. It does not edit daily editions, the paper library, or complete lessons. The static reader needs no credentials. An authenticated research run prepares a batch of verified public observations and uses this publisher to merge and publish it.

## Cadence and selection

The radar checks sources every eight hours, at 7 a.m., 3 p.m. and 11 p.m. America/New_York. The daily brief keeps its separate morning schedule. A completed check may add no entries; never advance checked_at for an incomplete review. The reader marks a check stale after twelve hours, allowing four hours beyond one planned interval for completion and publication.

Prioritize interesting, technically substantial work from strong universities and research labs, alongside serious company research and first-party technical blogs. Explain the useful mechanism, evidence or failure insight and its implication for wheeled bimanual manipulation. Rank relevance and evidence above novelty or brand; skip filler. Verify primary sources and publication status, preserve source dates, and label our experiment ideas as untested proposals.

## Commands

From the repository root, apply a completed check and render the updated feed:

```bash
python3 robot/radar_publish.py apply /tmp/robot-radar-update.json
```

Publish from a current, authenticated `main` checkout:

```bash
python3 robot/radar_publish.py apply /tmp/robot-radar-update.json --push
```

Or export a bundle outside the repository for the connected GitHub publisher:

```bash
python3 robot/radar_publish.py apply /tmp/robot-radar-update.json --bundle /tmp/robot-radar-publication.json
```

Re-render existing data without fetching sources, requiring Git, or changing check timestamps:

```bash
python3 robot/radar_publish.py render
```

The publisher uses Python's standard library, including `fcntl` for a local advisory lock and `zoneinfo` for America/New_York display time. Run it on Linux or macOS with Python 3.10 or later and system timezone data. The two rendering paths work in a directory populated through the GitHub connector even when shell GitHub networking is unavailable.

## Research responsibility

Open the primary source before writing a signal. Distinguish an author's reported experiment, a company's reported deployment, an actual code/data/weights release, and our untested proposal. A repository placeholder is not released code. Do not promote a demo to a deployment result or a publication date to a release date.

Use `source_date: null` when no source date is established. Use `date_note` to distinguish an original publication from a revision or release. The reader keeps these longer notes in a collapsible source/version section. `checked_at` is the actual time the source review completed, with a timezone. Do not invent future checks or substitute an old source date for discovery time. The program checks structure, chronology, URL safety and identity consistency; it does not independently establish whether a factual claim is true.

An empty verified check is valid and preserves earlier entries. A failed or inaccessible search is not evidence that nothing happened: retain the last successful state and report the narrow failure in the research run. Do not update `checked_at` for a review that was not completed. The page reports the recorded check age; it does not claim that a scheduler is currently running.

Public data must contain public research information only. Do not add private upload paths, raw PDFs, credentials, signed download URLs, personal notes, or unpublished results.

## Batch schema

A batch contains `checked_at`, an `entries` array, and an optional `landscape` array. No deletion operation is supported. Both arrays may be empty. A source-oriented entry looks like this; use the real completed check time and verified content:

```json
{
  "checked_at": "2026-12-14T03:13:43Z",
  "entries": [
    {
      "id": "far-regression-baseline",
      "title": "A Simple World Action Model",
      "organization": "UC San Diego · Adobe Research",
      "kind": "research",
      "url": "https://arxiv.org/abs/2612.07966v1",
      "summary": "A concise, source-grounded account of the method, its evidence and the limitation that matters to an experiment.",
      "topics": ["Policy learning", "Inference latency"],
      "source_date": "2026-12-04",
      "evidence": "paper",
      "date_note": "Original preprint date; a check today does not make it a new paper.",
      "arxiv_id": "2612.07966",
      "related_source": "https://github.com/adobe-research/ASimpleWAM"
    }
  ]
}
```

`id`, `title`, `organization`, `kind`, `url`, `summary`, `topics`, `source_date`, and `evidence` are required. `date_note`, `arxiv_id`, and `related_source` are optional. An `arxiv_id` is inferred from a primary arXiv abs, HTML, or PDF URL. A supporting link does not establish paper identity by itself.

- `kind`: `research`, `release`, `deployment`, or `idea`.
- `evidence`: `paper`, `code`, `company_report`, `proposal`, `dataset`, or `weights`.
- Our ideas must pair `kind: "idea"` with `evidence: "proposal"`. They are labeled **Our idea**, not reported research. Their primary URL can cite the paper motivating the proposal. Use `source_date: null` when there is no independent publication date for our proposal.
- IDs contain lowercase letters, digits and single hyphens, at most 96 characters. Keep them stable; they are feed permalinks.
- Text is plain text, never supplied HTML. Limits are 300 characters for the title, 240 for organization, 1,800 for summary, and 500 for date notes. Prefer a much shorter summary that makes one meaningful claim.
- Topics contain 1–12 distinct labels, up to 80 characters each.
- URLs must use HTTPS without embedded credentials or secret/signed query parameters. The validator rejects explicit local/private hosts and IP addresses, and removes common tracking parameters. It does not perform DNS or download validation.

Do not supply `first_seen_at` or `last_seen_at` in an input batch. The publisher owns those fields. It also owns `updated_at`; a valid optional input value is accepted for interoperability but is not used to invent an earlier update time.

The persisted `data.json` has this outer schema:

```json
{
  "schema_version": 1,
  "checked_at": "2026-12-14T03:13:43Z",
  "entries": [],
  "landscape": []
}
```

Each persisted entry additionally contains `first_seen_at`, `last_seen_at`, and `updated_at`. Their order is `first_seen_at ≤ updated_at ≤ last_seen_at ≤ checked_at`.

## Sourced landscape rows

Landscape rows are a compact map of relevant organizations. The category and focus describe sourced activity. `watch_for` is an editorial research question, not a prediction or an established result. Rows are merged by stable ID, so an omitted or empty landscape array does not erase existing rows.

```json
{
  "id": "example-robotics-team",
  "name": "Example Robotics Team",
  "category": "Robot learning",
  "focus": "A concise description supported by the cited primary page.",
  "source_url": "https://example.org/research",
  "source_title": "Research overview",
  "source_date": null,
  "evidence": "company_report",
  "evidence_note": "State what the source actually establishes and whether its measurements are independently checked.",
  "watch_for": "A comparable task-success and interaction-budget evaluation."
}
```

All fields except `evidence_note` are required. Evidence uses the same enum except `proposal`. Limits: name 180, category 120, source title 300, focus and watch-for text 1,200 each, and optional evidence note 650 characters. This example is a schema illustration, not a factual organization record.

## Deduplication and history

Reported research, releases and deployments share a canonical-source identity. arXiv abs/HTML/PDF URLs and explicit versions map to the base paper ID; an optional verified `arxiv_id` lets an official project URL identify the same paper. Website identities omit fragments, trailing slashes and known tracking parameters while retaining meaningful query parameters. The verified primary URL, including its explicit paper version, remains in the entry.

When a canonical source arrives with a different candidate ID, its existing ID and permalink win. A known arXiv identity cannot silently be reassigned to another paper, including at an unchanged project URL. Conflicting summaries for the same source within one batch are rejected. An explicitly older arXiv version cannot overwrite a newer one.

Ideas use a separate identity namespace keyed by stable idea ID. Two distinct experiment proposals may cite the same paper, and a proposal does not overwrite that paper's research signal. Reusing an existing reported-entry ID for an idea is an error.

The publisher retains `first_seen_at` forever. It advances `last_seen_at` only for an entry actually present in the new batch. An empty check therefore does not pretend that every source was individually revisited. Unchanged observations keep their `updated_at`. Representation-only abs/HTML/PDF retries keep a stable source link and do not create a revision.

When an editorial field or an explicitly versioned source changes, the previous row is retained under `history/entries/<id>/<content-hash>.json`; changed landscape rows use `history/landscape/<id>/`. The snapshot records the actual replacement check time, prior row, and changed fields. `history/index.json` lists retained versions, and revised feed cards link to their earlier summary. A later check alone never creates a material version. Snapshots are immutable and are not pruned by this tool.

Repeating the same batch is an exact no-op. A different material update using an already-applied check timestamp is rejected. A stale batch cannot replace a more recent completed check. Read current main and perform a new review when resolving those conflicts.

## Atomicity and publication boundaries

The complete batch, existing state, history links and rendered page are validated before public files change. The local merge uses an advisory lock, stages complete files, replaces them atomically, and rolls back replaced files on an ordinary write failure. `data.json` is replaced last. Remote readers see the completed batch through one Git commit; a validation or deployment failure leaves the prior committed site available.

Radar publication is limited to:

- `robot/radar/data.json`
- `robot/radar/index.html`
- `robot/radar/history/**`

It does not stage or bundle the template, CSS, JavaScript, publisher, instructions, paper library, daily editions, or unrelated repository changes. Deploy code and asset changes separately after review. The radar workflow should start from the code already committed to current main.

`--push` requires main, a clean Git index, and a matching remote main head before committing. It stages only validated radar outputs and uses an ordinary fast-forward push. An interrupted push can be retried when the only local unpublished commit is the same scoped radar update. A competing main commit fails closed; refresh/rebase the checkout, inspect current state and reapply the saved batch. Never force-push.

### Authenticated connector publication

The bundle follows the existing notebook convention: `repository`, `branch`, `parent`, `base_tree`, `message`, and exact `tree_elements`. It must be saved outside the public repository. No credentials are embedded.

1. Check that current main still equals the bundle's `parent`.
2. Call GitHub `create_tree` with `base_tree_sha` equal to the bundle's full repository `base_tree` and the exact changed `tree_elements`. Preserve the rest of the tree.
3. Call `create_commit` with the returned tree, `parent_sha` equal to `parent`, and the bundle message.
4. Call `update_ref` for main with that commit, `expected_sha=parent`, and `force=false`.
5. Verify the live `/robot/radar/` page and `/robot/radar/data.json` have the expected check timestamp and source entries. A commit or a successful scheduled job alone is not deployment verification.

An empty bundle is a no-op after live verification. If main moved, fetch the new state, rebuild, and retry; do not force the ref. If shell cloning is unavailable, fetch pinned current-main files through the authenticated connector, run `apply` without publication flags, and compare only the same scoped outputs against that pinned tree. Assemble the same bundle fields from the connector's actual parent/tree SHAs. Never invent Git SHAs or replace the entire repository tree.

## Focused regression checks

```bash
python3 -m unittest discover -s tests -p 'test_robot_radar_publish.py' -v
```

Tests use temporary public-shaped fixtures, not private research material. They cover exact retries, canonical aliases, quiet checks, retained revisions, idea/source separation, known-identity conflicts, invalid-batch atomicity, write-failure rollback, safe URL handling, optional supporting evidence and publication scope. They do not contact GitHub or claim to validate research evidence.
