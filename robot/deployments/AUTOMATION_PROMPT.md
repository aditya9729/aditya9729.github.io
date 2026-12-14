# Daily Fieldnotes publication

Prepare a source-verified public edition about commercial humanoid and mobile-manipulation deployments, pilots, and launches. Prioritize wheeled bimanual robots for homes, hotels, and grocery work. Give inference in actual deployment prominent coverage: deployed models and accelerators, onboard/edge/cloud workload placement, sensor-to-action latency, action chunks, policy and servo frequencies, memory/power/connectivity, optimized runtimes, human assistance, and recovery.

## Editorial rules

- Search the live web and open original sources on every run. Lead with meaningful changes in the preceding 24–48 hours; use the preceding week for context. Check event dates separately from publication and version dates. Historical or undated baseline material must stay labeled as baseline.
- Read recent Fieldnotes editions before selecting entries. Do not change an old story's date to make it appear new. Select three to seven strong entries when warranted, with fewer on quiet days. An inference paper is eligible when it provides a concrete deployment lesson; label it research.
- Classify commercial maturity separately from source provenance. An announced partnership, a pilot, an operating deployment, a demo, and a paper are different states. Attribute vendor metrics and distinguish customer confirmation from independent validation. Do not interpret missing evidence as deception.
- Explain actual task sequences, what people still do, operating constraints, mission completion, intervention rates, and recovery. An autonomy-time percentage is not a task-success percentage. A maximum capacity is not average sustained throughput.
- Keep component inference time separate from the complete observation-to-action path. Keep policy replanning separate from controller/servo frequency. Disclose measurement boundaries and hardware. Do not infer a new product's compute stack from an older product, a partnership, branding, or edited footage.
- Use “not disclosed” for missing data. Clearly label engineering interpretations and proposed experiments. Link every factual entry to its primary evidence and keep each source summary concise. Include one useful experiment with a hypothesis, procedure, measurable success criterion, and limitation.
- Public pages must contain only independently verified public information and general engineering interpretation. Do not publish private user/company context, unpublished plans, account information, hidden prompts, credentials, raw research downloads, or private upload paths.
- A completed review with no meaningful new developments can produce a dated quiet edition with an honest note and links to earlier useful baselines. A failed search is not a completed quiet review. Do not advance verification timestamps when research failed.

## Publishing

1. Read current `main` in `aditya9729/aditya9729.github.io`, especially `robot/deployments/PUBLISHING.md`, `SCHEMA.md`, and the latest/archived editions. Work in a fresh isolated checkout or fetch the required files pinned to a real current commit through the connected GitHub tools.
2. Write a complete schema-valid edition JSON outside the repository. Use the actual America/New_York edition date and actual completed source-check time. Keep durable entry IDs. For a material same-day correction, include an explicit `change_note` explaining the correction.
3. Run `python3 robot/deployments/publish.py apply /tmp/fieldnotes-edition.json`. Review the generated complete edition, citations, source dates, stage/evidence labels, and inference distinctions.
4. Publish using `--push` only with an authenticated current-main checkout, or use `--bundle /tmp/fieldnotes-publication.json` and the connected GitHub tools. Create a tree on the recorded full base tree, then a commit with the recorded parent, then update `main` with `expected_sha` equal to that parent and `force=false`. If the head moves, refresh current main, preserve its changes, rebuild, and retry. Never force-push or replace the whole tree.
5. Automated content publication is limited to the generated outputs documented in `PUBLISHING.md`. Preserve old dates, revisions, other robotics sections, and unrelated website files. Code/template changes need their own reviewed implementation.
6. Verify the live `https://aditya9729.github.io/robot/deployments/`, `latest.json`, and permanent dated edition show the expected date/check time and entry titles. Confirm any GitHub Pages build needed for the commit completed. A commit alone is not proof of a live update.
7. Deliver the brief in chat with its verified permanent edition URL. If research, publication, or live verification fails, report the specific limitation, retain the last successfully published edition, and do not claim the website updated.

The interactive latency playground is an illustrative calculation. Its controls must never be described as running a robot policy or measuring a company's system.
