# Publishing Fieldnotes

Fieldnotes is the public robot deployments and inference brief at `/robot/deployments/`. GitHub Pages serves committed HTML and assets from `main` in `aditya9729/aditya9729.github.io`. The reader needs no model service, account, or build runtime. Scheduled research happens through the saved **Robot Deployments & Inference** task, whose cadence is daily. The page reports the actual source-review time; it does not claim the scheduler is currently running.

`AUTOMATION_PROMPT.md` records the public editorial and publication instructions used by that scheduled task. The task owns the schedule; the file alone does not create or activate an automation.

## Prepare an edition

Start from current `main`. Read the current `latest.json`, recent dated editions, and `SCHEMA.md`. Search current public sources, open the originals, and prepare a complete edition outside the repository. Publish only public information. Do not copy private company plans, correspondence, connected-account data, credentials, raw uploads, or signed download links into the website.

Cover manufacturing, warehousing/logistics and packaging as well as homes, hotels and grocery. Keep wheeled bimanual relevance prominent; label the embodiment and transfer limits of bipedal robots, single-arm systems and fixed workcells. Give major cases a source-backed workflow and connected engineering analysis, using the optional depth fields in SCHEMA.md. Keep commercial status separate from evidence strength. Attribute reported numbers, identify teleoperation or supervision where known, and mark missing specifications **Not disclosed**. Distinguish model-only latency, end-to-end delay, policy replanning, action-chunk execution, and servo frequency. An inference paper is a research item, not a commercial deployment.

`checked_at` is the actual completed source-review time with an explicit timezone. `date` is the edition date in America/New_York. Event/source dates remain their original dates. A review today does not make older news new. Use `freshness: "baseline"` for retained context. Never advance the check timestamp after a failed or incomplete search. A completed quiet review may use `quiet: true`, no new entries, and an explicit coverage note; earlier editions remain available.

Validate, then render the completed public edition:

```bash
python3 robot/deployments/publish.py validate /tmp/deployment-edition.json
python3 robot/deployments/publish.py apply /tmp/deployment-edition.json
```

The renderer writes the homepage, `latest.json`, archive index, and permanent dated edition. It preserves older dates. Identical retries change nothing. A stale review or older edition cannot replace a newer publication. For a material change to the current date, provide a later `checked_at` and a precise `change_note`. The previous complete JSON and HTML are retained immutably under `editions/<date>/history/<content-hash>/`; `editions/<date>/history.json` records the correction. A check-time-only refresh does not manufacture a content revision.

Re-render existing saved data after a reviewed UI change without changing its review times:

```bash
python3 robot/deployments/publish.py render
```

## Publish with the connected GitHub tools

Export the generated publication from a checkout pinned to the current `main` head:

```bash
python3 robot/deployments/publish.py apply /tmp/deployment-edition.json --bundle /tmp/deployment-publication.json
```

The bundle contains `repository`, `branch`, `parent`, `base_tree`, `message`, and exact `tree_elements`. Keep it outside the public repository. The daily publisher includes only these generated outputs:

- `robot/deployments/index.html`
- `robot/deployments/latest.json`
- `robot/deployments/archive.json`
- `robot/deployments/archive/index.html`
- `robot/deployments/editions/<date>/edition.json` and `index.html`
- Correction manifests and immutable snapshots within those edition directories

It never bundles the renderer, template, JavaScript, CSS, instructions, paper library, research radar, or unrelated site files. Publish reviewed code/design changes separately.

Prepare a bounded transfer before making connector writes:

```bash
python3 robot/deployments/connector_transfer.py prepare /tmp/deployment-publication.json --output /tmp/fieldnotes-transfer
```

Follow the complete tested recipe in `CONNECTOR_PUBLISHING.md`. It reads the generated chunks inside the tool runtime, uploads each unique blob once, verifies its Git hash, creates a small tree referencing those blobs, and records resumable transfer receipts. Identical homepage/dated HTML and latest/dated JSON share uploaded blobs. Never copy a truncated terminal dump or reconstruct rendered HTML in the model's response.

1. Read the actual current `main` ref. Confirm it still equals the transfer's recorded parent.
2. Upload the verified unique blobs, then use GitHub `create_tree` on the recorded base tree with exact path/mode/blob-SHA entries. Preserve the existing repository tree.
3. Use `create_commit` with the returned tree, recorded parent, and message.
4. Recheck the remote head and use `update_ref` with `expected_sha` equal to the recorded parent and `force=false`. Reconcile a timed-out write against the remote ref before retrying.
5. Wait for the relevant Pages build and check the live homepage, `latest.json`, and dated edition. Verify the date, source-review timestamp and expected titles. A commit, a local preview, passing renderer tests, or a scheduler's completed status is not proof of live publication.

If the head moved, fetch current `main`, inspect the new state, reapply the saved input, and rebuild the bundle. Never force-push or reuse a stale base tree. An empty bundle is a no-op after the live edition is verified. If the current edition is already newer, retain it and report that the stale update was skipped.

If shell networking is unavailable, use the authorized GitHub connector to read current `main`, its tree, and the required files pinned to that commit. Prepare a temporary folder with `publish.py`, `connector_transfer.py`, `render.py`, `visual_sections.py`, `inference_lab.py`, `template.html`, all current CSS/JavaScript assets (used to compute version hashes), `latest.json`, and all retained edition JSON/HTML/history files. Run `apply` without Git flags, compare the generated outputs with the pinned originals, and construct the same scoped tree bundle using the actual commit and base-tree SHAs. Use the bounded connector-transfer route for that bundle. Never invent hashes. A network fallback does not grant access when the connector denies it.

## Authenticated shell publishing

An existing authenticated checkout may use:

```bash
python3 robot/deployments/publish.py apply /tmp/deployment-edition.json --push
```

This requires branch `main`, a clean Git index, the configured website origin, and an exact match between local and remote `main` before committing. Only generated outputs are staged. An ordinary fast-forward push prevents overwriting concurrent work. If transport fails after a local commit, inspect the remote and reconcile the saved commit; do not blindly create another commit or force the ref. The connector route above is preferred when the shell has no GitHub credential.

## Failure and freshness behavior

Validation and rendering finish before public files are replaced. A local advisory lock serializes this publisher. Ordinary write errors roll back replaced files; `latest.json` is replaced last. The remote site changes through one Git commit. Source/network/render/publication failure must retain the last successful public edition. Deliver the chat brief if available and report the specific publication limitation instead of claiming the website was refreshed.

The validator checks structure, dates, source URL shape, and publication scope. It cannot independently establish factual truth, site accessibility, DNS destinations, or whether a reported metric was independently measured. Source review remains the researcher's responsibility.

At the start of a scheduled run, check whether today's dated edition is already live. Verify a matching successful publication and finish without generating a duplicate briefing. Otherwise establish the local-file-to-connector bridge before lengthy research. Retain the validated edition input, transfer manifest and receipts until live verification succeeds. Retry a recoverable interrupted transfer from its receipts within the same run; do not restart research or silently substitute a downloadable preview. If publication remains blocked, lead the final result with **Publication failed**, the last live edition date, and the precise failed step.

Permanent dated pages preserve their reporting. Their shared script checks the live manifest and links to a newer edition when available. After 10 a.m. Eastern, the latest page explicitly states when today's edition has not been published; source-review timestamps are never advanced by this check.

## Focused checks

```bash
python3 -m unittest discover -s robot/deployments/tests -v
```

Tests use fictional local fixtures. They cover exact retries, retained editions and corrections, stale writes, source/URL validation, future dates, quiet checks, rollback, and scoped bundles. They do not make GitHub writes or validate real research claims.

UI assets are versioned from their content to prevent stale scripts and styles after interface updates. The daily content publisher preserves the UI, including evidence comparison, workflows, source-backed figures and the illustrative timing lab. Rendering existing content does not invent a new source-review timestamp.
