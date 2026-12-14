# Publishing Context

Context is a free, public news publication at `https://aditya9729.github.io/news/`.
GitHub Pages serves the HTML committed on `main`. The complete edition is readable
without JavaScript; the reading controls and optional comprehension exercises run
in the browser. The repository's ordinary Pages publication remains the deployment
mechanism. This document does not create or modify a schedule.

## Daily workflow

1. Start from the current `main` head in `aditya9729/aditya9729.github.io`. Keep the
   existing daily World / U.S. / India news briefing's America/New_York schedule.
   The morning run starts at 7 a.m.; reporting, validation and Pages deployment
   finish afterwards. Display actual publication and reporting-cutoff timestamps.
2. Research and verify the news using public reporting and original documents.
   Read the underlying sources, verify event dates separately from publication
   dates, distinguish facts from inference, and respect source quotation and
   summary limits. A credible source URL alone does not validate an assertion.
3. Prepare a UTF-8 JSON draft outside the checkout, following `news/SCHEMA.md`.
   Aim for 9–12 substantial stories across World, U.S. and India. Use a candid
   `coverage_note` for a smaller edition or incomplete regional coverage. Do not
   invent stories, current developments, sources or an all-clear finding when
   verification fails. Keep private source-audit notes and credentials outside
   the repository. Every article must include exactly ten `key_points` objects
   with `title`, descriptive `text`, and nonempty supporting `source_ids` from
   that story. Write ten distinct, sourced explanations; do not add unsupported
   claims or repeat points to fill the count. See the text bounds and duplicate
   rules in `SCHEMA.md`.
4. Write 4–6 optional questions across the edition. Ask about explained mechanisms,
   evidence and conditional consequences. Each question needs one defensible
   answer, explanations for all options, a real supporting section and source,
   and the same version as its story. Political preferences are not quiz answers.
   Only concepts explicitly marked durable are offered for later review.
5. Validate, build, inspect the generated output, and export a publication bundle.
   Publish through the authorized GitHub connector or the optional ordinary Git
   transport below. Verify the public result before reporting success.

The pipeline does not fetch news or call a model itself. The scheduled editorial
agent supplies the researched JSON. A standalone Actions generation runner would
need its own explicitly configured news/model access; there are no browser API
keys in this design.

## Commands

### Establish a verified checkout first

Check repository access before spending the run's time on reporting. Read this
document and `news/SCHEMA.md` from current `main` with the GitHub connector, then
create a clean checkout of that same branch. Some managed environments supply
their trusted certificate bundle through `SSL_CERT_FILE` or
`REQUESTS_CA_BUNDLE`; Git needs it in `GIT_SSL_CAINFO`. A failed ordinary clone is
not sufficient evidence that repository access is unavailable. Use the supplied
trust store, with certificate verification enabled:

```bash
python3 - /tmp/context-site <<'PY'
import os
from pathlib import Path
import subprocess
import sys

env = os.environ.copy()
env.pop("GIT_SSL_NO_VERIFY", None)
for name in ("GIT_SSL_CAINFO", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE"):
    bundle = env.get(name)
    if bundle and Path(bundle).is_file():
        env["GIT_SSL_CAINFO"] = bundle
        break
subprocess.run([
    "git", "-c", "http.sslVerify=true", "clone", "--depth=1", "--branch", "main",
    "https://github.com/aditya9729/aditya9729.github.io.git", sys.argv[1],
], env=env, check=True)
PY
```

Use a new, empty destination; never overwrite an existing checkout. For an
existing checkout, first inspect its origin, branch and working tree. Pass the
same verified environment to `git fetch origin main`, then reconcile current
`main` without discarding local work. Keep this environment for later Git network
operations. Never use `sslVerify=false`, `GIT_SSL_NO_VERIFY=1`, or an unverified
certificate workaround. A public checkout does not need an access token; writes
can use the authorized GitHub connector after validation.

The trusted-bundle path was verified with a fresh public clone on December 14,
2026 after an ordinary fetch failed certificate validation. This establishes a
tested checkout route; it does not by itself establish successful publication.

### Validate and build

From the repository root, with Python 3.10 or newer and system IANA timezone data:

```bash
python3 news/publish.py validate /tmp/context-edition.json
python3 news/publish.py build --edition /tmp/context-edition.json
python3 -m unittest discover -s news/tests -p 'test_publish.py' -v
python3 news/publish.py build --bundle /tmp/context-publication.json
```

`validate` checks one draft and makes no writes. It requires exactly ten sourced
key points on every story. `build --edition` applies the same requirement to the
submitted draft, including revisions to older editions. Previously published
editions and immutable snapshots without `key_points` remain readable during a
rebuild without a new draft; a present field must always meet the full contract.
This compatibility keeps the original record intact and does not waive the
requirement for new submissions. `schema_version` remains 1.

`build` checks every existing
edition, historical snapshot and Git-tracked baseline before rendering. It renders
all outputs before writing any, stages complete text in temporary files, and
replaces each file atomically. The latest index is replaced last. Publication of
the complete output is a single Git commit, rather than a series of live edits.
An unchanged rebuild is a no-op and does not refresh publication timestamps.

Generated outputs are:

- `news/editions/YYYY-MM-DD/edition.json` and `index.html` for each edition.
- `news/index.html` for the greatest verified edition date.
- `news/archive/index.html` and `news/archive.json` for the archive.
- `news/feed.xml` for the RSS feed, with dated edition links and actual publication times.
- Immutable prior JSON snapshots under
  `news/editions/YYYY-MM-DD/history/<content-fingerprint>/edition.json` when a
  correction changes a published date.

The archive contains `story_versions` for every dated edition. Browser review
cards can therefore retire a corrected story's prior questions even when that
edition is no longer the newest one. Dated article links use
`/news/editions/YYYY-MM-DD/#story-<id>`; section links add `--<section-id>`.

Validation covers ID uniqueness, reference integrity, source URL form, timestamp
timezones, future dates, answer indexes, option counts, version agreement, text
bounds, exactly ten sourced key points per submitted story, distinct normalized
point titles and bodies, regional coverage notes and correction history. It does not prove the
truth, authority, balance or copyright status of the reporting. Those remain
editorial verification tasks. The renderer escapes plain text and constrains URLs.

## Corrections and archival integrity

Never silently replace a published story. To correct an existing edition:

1. Keep its date, timezone, original story IDs and all existing correction records.
2. Increment the version of each changed story and update all its questions to the
   same version. Change or retire questions that no longer match the reporting.
3. Append a correction with the affected `story_id`, its new `version`, a concrete
   `note`, and a timezone-aware `at` timestamp. Update `published_at` to the actual
   revision publication time. Old correction records are never edited or removed.
4. Run `build --edition` against the corrected draft. The previous full JSON is
   retained under its content fingerprint, and the archive version map changes.

An edition-level wording correction also needs an appended note referencing the
relevant story. Adding a story to a published edition needs a correction record
for that added story. Published stories are retained: explain a retraction in a
new story version rather than deleting the record. Merely changing `published_at`
is rejected, because it would make unchanged reporting appear fresh.

Adding the ten key points to a legacy article, or changing existing key points,
also requires a higher story version, matching question versions, an explicit
change note and the actual revision publication time. The previous version is
preserved without retrofitting its historical JSON. If the points summarize
already verified reporting, keep the existing reporting cutoff; do not present
the summary addition as a fresh news-verification pass.

Tracked dated editions and historical snapshots cannot be deleted. Historical
snapshots cannot be rewritten. The publisher also compares in-place editorial
changes with `HEAD`, so editing the existing JSON directly does not bypass the
correction requirement. Do not commit an unvalidated edit first; the authoritative
baseline must remain the last verified published commit.

## GitHub connector publication

Build against the current `main` head, then use:

```bash
python3 news/publish.py build --edition /tmp/context-edition.json --bundle /tmp/context-publication.json
```

The bundle must be outside the checkout. It contains the target repository and
branch, `parent`, `expected_sha`, `base_tree`, commit `message`, `force: false`, and
the changed `tree_elements`. Each element is a regular UTF-8 public file under an
explicitly supported `news/` path. The exporter rejects deletions, symlinks,
unsupported paths, binary files and recognizable credential material. Review the
bundle: source evidence packets, uploaded originals, credentials and private notes
never belong in public output.

Untracked Python caches, `node_modules`, test reports and temporary files are
excluded. Tracked changes are never silently ignored. The one supported binary
exception, `news/assets/social.png`, is reported in `binary_files` with its size
and SHA-256 instead of being encoded as text. Upload that image with the connector's
binary blob tool, verify the local fingerprint, and add its returned blob SHA as
another entry in the same tree. Do not claim a complete publication while a
reported binary upload is still outstanding.

Use the authorized GitHub tools in this order:

1. Read `main` and confirm its current SHA equals the bundle's `parent`.
2. Create a tree using **the recorded `base_tree`** plus the exact `tree_elements`.
   Never create a replacement tree that omits existing repository content.
3. Create a commit with the bundle's `parent`, new tree and message.
4. Update `main` with `sha` set to the new commit, `expected_sha` set to the
   recorded parent, and `force=false`.

If the remote head moved, fetch/reconcile the new main head, rebuild and regenerate
the bundle. Never force-push or drop unrelated commits. A public clone may not have
shell Git credentials even though the connector has authorized access; use the
connector without putting a token in a shell command, source file or browser.
An empty bundle means no new publication change, not a verified live deployment.

## Optional ordinary Git transport

An authenticated shell checkout can use:

```bash
python3 news/publish.py build --edition /tmp/context-edition.json --push
```

This is explicit opt-in. It requires branch `main`, no preexisting staged changes,
the expected GitHub origin, and a local HEAD equal to remote main. It stages only
validated publication paths and uses an ordinary fast-forward push. If another
writer advances main, the push is rejected; reconcile and rebuild. The command
never force-pushes. A failed push may leave the local scoped publication commit
ready to reconcile; do not recreate it blindly or reset unrelated work.

## Verification and failure behavior

After GitHub confirms the commit, wait for the corresponding Pages deployment and
run the live verification command against the exact draft that was published:

```bash
python3 news/publish.py verify-live /tmp/context-edition.json
```

This read-only check uses verified HTTPS with the environment's trusted CA bundle.
It requires the latest page and the permanent dated page to contain the expected
edition data, and checks the archive's date, publication time, story count and
story-version map. Stale pages, mismatched versions and failed requests produce a
failure instead of a success message. A Pages workflow's successful completion
is still checked separately; the live command confirms what readers can fetch.

Open `/news/`, the permanent edition URL, and `/news/archive.json`. Check that the
expected date, actual publication timestamp, story titles, source links and story
version map are present. Exercise the affected reading or quiz controls after a
code change; daily text updates need editorial/source validation and a focused
publication check rather than an unrelated full-site test campaign.

A search service's inability to fetch Pages is not a conclusive live-site check.
For this authorized publication task, use the available browser to inspect the
actual deployed pages, or an HTTPS fetch with the environment's trusted CA bundle.
Keep TLS verification enabled. A successful chat run and a successful commit are
separate from a successful Pages deployment. State the website's publication
status near the start of the delivered briefing: verified live with its dated
link, deployed but verification unavailable, or not published with the specific
failed stage. Never turn a tooling failure into a claim that today's news is live.

If research, validation, rendering, publication or live verification fails, retain
the last verified edition. Deliver the ordinary chat briefing with verified facts
and state the specific site-publication failure. Do not label the previous edition
as today's news. A delayed generation run is also not evidence of a quiet news day.

No advertising, paid plan, required account or contribution gate belongs in the
reader flow. The optional support action links to the repository's GitHub star
button. Local reading and review progress stays on that browser unless the reader
explicitly exports it.
