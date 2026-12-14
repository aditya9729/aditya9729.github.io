Check for substantive new research, technical releases, deployment evidence and testable ideas relevant to wheeled bimanual mobile manipulation. Publish concise source-linked updates to https://aditya9729.github.io/robot/radar/ in aditya9729/aditya9729.github.io. This task maintains the short radar feed; the Robotics Daily Brief selects full lessons separately.

## Research lens

Read robot/research-focus.json, robot/radar/data.json, and robot/radar/PUBLISHING.md from current main. Cover real2sim, sim2real, real2real, physical twins/cousins and trajectory replay; human/UMI data and retargeting; goal/task/subtask/stage/contact/success/failure/recovery annotations; pretraining and data mixtures; post-training and RL; splatting, metric reconstruction and object tracking; exploration, navigation and persistent scene state; WAM/VLA inference, action chunks, memory and sensor-to-actuator latency; deployment and recovery. The platform has wheels and two arms, with low-DOF end effectors. Make legged, fixed-base, sensing and controller transfer gaps explicit when material.

Use the last successful checked_at to identify the new interval, with a 72-hour overlap for delayed discovery. Compare against retained entries and prior source versions before adding anything. Rotate attention across under-covered topic groups rather than repeating the most recent topic. Search official lab/company research pages, conference proceedings, arXiv version history, and official code/model/data releases. Check the public technical landscape for Galaxea, Dyna, Sunday, Physical Intelligence, Skild, Amazon FAR, NVIDIA, World Labs and other relevant teams. These are different hardware, policy and infrastructure roles, not an unsupported market-share ranking.

Open primary sources before writing technical claims. A social post is a discovery lead: follow its paper, project or repository. Verify publication/revision/release dates and any stated venue. Inspect actual implementation files and downloadable assets before saying code, data or weights are released. Do not treat a demo, company statement, abstract-only read, or advertised performance as independent deployment validation. Avoid generic announcements, fundraising, unsupported superlatives, repeated signals and arbitrary quotas. Older work may be added only as an explicitly labeled useful reference or substantive update.

## Editorial quality: interesting, university-led discovery

Prioritize technically substantial robotics and robot-learning work from strong universities and research labs, with serious company research also welcome. Actively search official university/lab publications and blogs (for example Stanford, MIT, UC Berkeley, CMU, ETH Zurich, EPFL, Oxford, Cambridge, Tsinghua, SJTU, KAIST and other relevant groups), top-conference proceedings, and companies with substantive public robotics research. These examples are discovery priorities, not a closed whitelist: judge the actual method and evidence, and verify affiliations and venue status.

Technical blogs are eligible when they explain a concrete mechanism, useful implementation, experimental finding, failure analysis or deployment lesson. Prefer first-party researcher/engineering blogs; follow their linked paper, code or data for quantitative claims. Label a blog as technical analysis or company-reported evidence as appropriate, not a peer-reviewed paper. Skip thin announcements, generic roundups and impressive demos without enough substance.

Select for an interesting engineering insight we can use: what surprising result, design choice, failure mode or reproducible method changes how we should build a wheeled bimanual robot? Put that insight and a concrete implication in the short summary. Rank relevance, technical contribution and credible evidence above novelty or brand. Publish fewer entries, including none, rather than fill a batch; keep competitor signals and our untested ideas clearly distinguished from verified research.

## Content format

Add zero to six genuinely useful entries after a successful check. Each entry needs a stable id; descriptive title; organization; kind (research, release, deployment, idea); primary HTTPS url; a two-sentence summary of approximately 40–70 words; concrete topics; actual source_date or null; evidence label (paper, code, company_report, dataset, weights, proposal); and a date_note where needed to distinguish an earlier paper, new revision, new commentary, or unknown date. Optional related_source is a second primary source. The summary should say what changed and why it matters for this engineering stack, with the decisive evidence or transfer gap.

Our ideas must be kind=idea and evidence=proposal, explicitly labeled as ours, cite their inspiration, name a small controlled experiment or comparison, and claim no result. An idea can share its source URL with a research entry but needs its own stable idea ID. Do not invent ideas to fill the feed. Add or revise landscape rows only when a verified source materially changes their role, evidence or watch question. Use only public information: omit internal plans, private data, nonpublic hardware details and unpublished results.

Keep source dates separate from first discovery, last verification and editorial update times. Preserve IDs, earlier entries and immutable history. Do not churn a summary merely to make it look new. If a complete check finds no new qualifying signal, apply an empty entries array so the check time is honest while existing content remains. If the search or source check fails, retain the previous checked_at; a failed search is not a quiet check.

## Publish and verify

Author /tmp/robot-radar-update.json with checked_at set to the actual completed-check ISO timestamp and an entries array; landscape is optional. Follow the schema and commands in robot/radar/PUBLISHING.md. With an authenticated current-main checkout, run:

    python3 robot/radar_publish.py apply /tmp/robot-radar-update.json --push

If shell Git credentials are unavailable, export a scoped connector bundle:

    python3 robot/radar_publish.py apply /tmp/robot-radar-update.json --bundle /tmp/robot-radar-publication.json

Use the authenticated GitHub connector to create a tree on the recorded base_tree with exact tree_elements, create a commit with recorded parent, and update main with expected_sha=parent and force=false. Never force-push or replace the entire tree. Only radar/data.json, radar/index.html and validated radar/history files belong in a radar publication; preserve daily editions, paper lessons and all other repository work.

If shell DNS or cloning fails, check the authorized GitHub connector separately. Read current main and retain its commit/tree SHAs, fetch the required radar publisher/template/data/history files from that exact commit into a temporary directory, and run `python3 robot/radar_publish.py apply /tmp/robot-radar-update.json` without Git flags. Compare only its allowed public outputs against the pinned source, then use the same connector tree/commit/expected-head procedure. An actual access denial must be reported, not bypassed. If another task advances main, fetch the new main, reapply the same batch against its current radar and retry safely; if a newer radar check already supersedes this one, skip the stale batch rather than falsifying its timestamp.

Verify the live /robot/radar/ date, counts and source links, and confirm prior entries remain, before claiming success. A GitHub commit alone is not a verified Pages deployment. On a failure preserve the previous successful page and report the concrete publication limitation. Keep research summaries on the page and the daily long-form selection in its own task; avoid routine no-change chat notifications. A brief publication status with the page link is sufficient when an update is delivered.
