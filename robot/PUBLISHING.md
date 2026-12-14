# Robot Notebook

GitHub Pages serves the committed HTML on main. Every lesson and edition has its own directory and index.html. The reader needs no account, model service or build runtime.

## Research focus and cadence

`robot/research-focus.json` records the editorial lens: wheeled bimanual mobile manipulation. Cover real2sim, sim2real, real2real, pretraining, post-training, Gaussian splatting and metric 3D reconstruction, goal/task/subtask annotations, exploration and navigation, WAM/VLA inference, RL, and deployment. Human/UMI retargeting, deformable/tool-use simulation, contact, tracking and persistent scene state remain part of that system.

The daily edition selects up to five strong papers and connects them to complete lessons. The library accumulates papers across days; a daily run does not rewrite every existing lesson. Preserve original publication and revision dates, version history, and manual library additions. Use the previous seven editions to detect gaps in topic coverage, without filling a quota with weak work.

`/robot/radar/` is a separate source-linked feed checked every eight hours (7 a.m., 3 p.m. and 11 p.m. America/New_York) and competitor/adjacent research landscape. Its publishing workflow is documented in `robot/radar/PUBLISHING.md`. Radar signals may be candidates for the daily brief, but primary evidence must be rechecked before a signal becomes a full lesson. Both publishers use current-main expected-head checks so concurrent updates cannot silently overwrite each other.

## Publish a daily edition

Work from an up-to-date checkout of main in aditya9729/aditya9729.github.io. Use the existing Robotics Daily Brief in America/New_York for the paper selection. Continue delivering its concise chat response. Reuse a previously verified lesson for the same version. For each new selection, read the full paper and inspect its figures, then produce the lesson, source anchors, working interaction and record. The manual owner console uses the same record layout. Public entries may contain only public research information.

Each record in robot/records/<slug>.json identifies a page at robot/papers/<slug>/index.html. See far.json for an example. Record original publication, substantive revision and editorial dates separately. Store superseded complete pages with their relative assets at papers/<slug>/versions/<version>/. A material revision needs a concrete change note. Manual library additions may remain outside every edition.

Use a JSON edition file containing date, reason, items and method. Optional label and note explain an archival excerpt or commissioning edition. Each ordered item contains slug, problem, result, limitation and open. An optional change field describes what is new when an item repeats. If no paper qualifies after verification, use an empty items array, quiet set to true, and an explicit note. An incomplete lesson or failed search does not qualify as a verified quiet day. Use earlier editions as examples, omitting the generated paper snapshot inside each item.

From the repository root:

    python3 robot/publish.py edition /tmp/robot-edition.json --push

For a library addition alone:

    python3 robot/publish.py library PAPER-SLUG --push

The owner must already have Git push access to the repository. These commands commit only the notebook publication and its selected paper records and assets. A retry of identical editorial content is idempotent. A conflicting rewrite of a published date is rejected. Future runs keep old edition files and select the latest date for the home page. If a push races another commit, fetch and rebase in the local checkout, rerun the command, then verify the public edition and all selected lessons. Do not force-push.

### Connected GitHub publication

A ChatGPT run may have the authorized GitHub connector and a public clone, without a shell Git credential. Build against the current main head and export the same changed files:

    python3 robot/publish.py edition /tmp/robot-edition.json --bundle /tmp/robot-publication.json

Use the authenticated GitHub connector to create a tree on the recorded base_tree with the exact tree_elements, create a commit with the recorded parent and message, then update main with expected_sha set to that parent and force=false. Never replace the whole tree. An empty bundle is a successful no-op after the permanent URLs are verified. If the head moved, refresh main, rebuild and retry. Open the public Pages URLs and verify the expected date and lesson titles before saying publication succeeded. If publication fails, deliver the ordinary chat brief and state the specific publication failure.

If shell networking prevents a checkout, check the authorized connector separately. Read current main and its tree, then fetch the required `robot/` source files pinned to that commit into a temporary directory. `python3 robot/publish.py edition /tmp/robot-edition.json` renders without Git metadata. Compare its output against the pinned source and construct only the changed public files in `scoped_paths` as tree elements, using the pinned commit/tree as parent/base. Apply the same expected-head check and live verification. Do not reinterpret an access denial as a network problem; if connector access is unavailable, report that specific limitation and retain the previous edition.

## Owner imports

Open /robot/add/ and follow its owner-console instructions. Direct originals, extracted full text, figure sheets, owner login and draft-generation credentials belong outside the checkout. Only public lesson HTML, source links, metadata and original interactive illustrations belong in Git. The private upload may be processed locally; model-assisted generation requires the owner to explicitly select it. A ready-to-review draft can also be imported from the private evidence packet.
