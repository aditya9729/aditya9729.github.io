# Owner desk

The public reader runs on GitHub Pages. Importing runs on the owner’s computer, using a local browser session plus their authenticated Git checkout. A phone can read every published lesson; the private desk and the submitting browser must run on the same computer.

## Start an import

From the root of an up-to-date checkout of `aditya9729/aditya9729.github.io` on `main`, run:

    python3 -m venv ~/.local/share/robot-notebook/venv
    ~/.local/share/robot-notebook/venv/bin/pip install -r robot/owner/requirements.txt
    ~/.local/share/robot-notebook/venv/bin/python robot/owner/console.py

Use the printed private sign-in link in your browser. Open the [Add paper page](https://aditya9729.github.io/robot/add/) in that same browser, paste a source or drop a PDF, and continue to the owner desk. You can submit directly at the local desk if your browser blocks the public-to-local tab handoff. Keep the desk running during an import. Originals and working packets are stored outside Git in `~/.local/share/robot-notebook/imports/`, or in a private directory specified by `ROBOT_IMPORT_DIR`. The posted PDF is limited to 60 MiB and 250 pages.

The desk accepts modern and legacy arXiv identifiers, versioned abs/HTML/PDF links, public project/lab pages with paper links, GitHub repositories, X posts and local PDFs. For a paper list, choose a cited source. Confirm the title, authors, version and source before processing. PDFs with incomplete metadata allow corrections to title and authors. Published and revised dates stay empty when unverified. Exact identifiers and file hashes reuse a lesson. A possible title-and-author match across unidentified uploads requires an explicit owner decision.

For X, the public embed resolves an individual post and exposes its linked sources. For conversation search, start the owner process with an `X_BEARER_TOKEN` already configured in its environment. The account must have full-archive search access. Without thread access, the desk explains its coverage and accepts additional post URLs. An accessible post with no paper link can become an owner-written, explicitly labeled research note. An inaccessible post requires a primary link or PDF. Post text is never treated as experimental evidence.

## Generate and review

The private evidence packet includes numbered full text, rendered page sheets including vector figures, the original PDF, figure captions when extractable, available release-file checks and the editorial assignment. A source without adequate full text stops here.

* **Signed-in Codex CLI** — Install the CLI and sign in using `codex login`. Select **Generate with my signed-in Codex** after reading the data destination disclosure. The command runs a read-only review of the packet and returns structured lesson JSON.
* **Authenticated editor** — Download the private evidence packet, give it to your chosen research editor, and ask them to inspect the PDF and figures and follow `assignment.txt`. Paste their reviewed JSON into the desk. This path also works with a signed-in ChatGPT session. Sharing a packet with an external editor sends it to that provider.
* **Review** — Open the private lesson preview. Check the figures, trials, metrics, physical assumptions, interactions and every cited page. For a revision, explain which result or artifact changed. The desk preserves previous reviewed pages and makes the change visible. Confirm public release only after reviewing the destination.

The renderer treats every generated field as data. It links PDF citations to specific pages and supports paper-specific comparisons of measured or illustrative conditions with units. It stores previous reviewed versions under the existing lesson permalink. Figure sheets, original PDFs, model responses and private text stay outside the public repository.

## Publish

**Publish reviewed lesson** runs `python3 robot/publish.py library SLUG --push`. Git uses your existing credentials on the owner machine; the browser receives none. If a concurrent update rejects the push, synchronize the checkout, inspect the change, and retry. A successful push still needs a GitHub Pages build. Select **Check live publication** to verify the reviewed HTML at its permanent URL.

An owner using an authenticated GitHub connector can launch the desk with `--connector-outbox /absolute/private/path`. After review it calls `python3 robot/publish.py library SLUG --bundle /absolute/private/path/JOB.json`. The bundle specifies the expected main commit, base tree and explicitly scoped public files. The connector creates the tree and commit and updates main with a non-forced fast-forward after checking that the parent is still current. Select **Check live publication** after Pages deploys; the console checks the live HTML against the reviewed page. Keep private working files, the login token and the outbox out of Git.

A stopped desk can resume a saved job from its browser tab after a fresh sign-in. Unsupported files, a restricted X thread, generation errors or an inaccessible source leave the public notebook untouched.
