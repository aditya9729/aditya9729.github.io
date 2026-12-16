# Bounded, resumable connector publication

Use this route when the scheduled researcher can render an edition but cannot push through an authenticated shell. It fixes the handoff from local files to the connected GitHub tools. The helper only accepts the generated **content** paths allowed by the publisher; it intentionally refuses JavaScript, CSS, renderer, workflow, and documentation changes.

The helper does not authenticate, upload, schedule, or deploy anything itself. A receipt records completed transfer steps, not proof that GitHub Pages serves the new edition.

## Prepare the transfer

Start from actual current main, finish source review, and use the normal validator/publisher:

~~~bash
python3 robot/deployments/publish.py apply /tmp/fieldnotes-edition.json --bundle /tmp/fieldnotes-publication.json
python3 robot/deployments/connector_transfer.py prepare /tmp/fieldnotes-publication.json --output /tmp/fieldnotes-transfer
~~~

The output directory must be new and outside the public repository. It contains:

- manifest.json: real parent/base-tree SHAs from the bundle, small tree entries, unique blob hashes, byte counts, and part checksums.
- JSON parts of **at most 32 KiB each**, measured after JSON encoding. Splits preserve Unicode characters. Quote escaping and multibyte characters count toward the limit.
- receipt.json after checkpointing: uploaded blobs and any returned tree/commit SHA, tied to the exact manifest checksum.

Identical contents are uploaded once. For example, the homepage and its permanent dated HTML normally share one blob; latest.json and the dated edition JSON share another.

~~~bash
python3 robot/deployments/connector_transfer.py verify /tmp/fieldnotes-transfer/manifest.json
~~~

Verify checks all part bytes, reassembled SHA-256 and Git blob SHA, scope, modes, paths, and any saved receipt. Its JSON output contains metadata, **not the HTML contents**. It refuses corrupted, reordered, missing, or symlinked parts and refuses artifacts within the public repository.

## Connected-tool recipe

Run the following in functions.exec after reading the available GitHub tool schemas. Replace the helper and manifest paths with their actual absolute paths. This is orchestration code for functions.exec, not a Node script. It reads chunks internally through exec_command and never prints the HTML.

The existing user authorization to publish the brief covers this content publication. Respect actual tool denials. Do not install credentials, change permissions, or bypass denied access.

~~~javascript
// @exec: {"yield_time_ms": 10000, "max_output_tokens": 2000}
const helper = "/absolute/checkout/robot/deployments/connector_transfer.py";
const manifestPath = "/tmp/fieldnotes-transfer/manifest.json";
const directory = manifestPath.slice(0, manifestPath.lastIndexOf("/"));
const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
const utf8Bytes = s => encodeURIComponent(s).replace(/%[a-f0-9]{2}/gi, "x").length;
const isSha = s => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);

async function command(args, maxTokens = 40000) {
  const result = await tools.exec_command({
    cmd: args.map(quote).join(" "),
    max_output_tokens: maxTokens
  });
  if (result.exit_code !== 0) throw new Error("Local transfer command failed: " + result.output);
  // A truncated output fails JSON parsing; never repair or guess its content.
  return JSON.parse(result.output);
}
function data(result) {
  if (result.isError) throw new Error("GitHub connector rejected the operation.");
  if (!result.structuredContent) throw new Error("Missing GitHub structured response.");
  return result.structuredContent;
}
const checked = await command(["python3", helper, "verify", manifestPath]);
const manifest = checked.manifest;
let receipt = checked.receipt;
const repository = manifest.repository;
const api = "https://api.github.com/repos/" + repository;

async function fetchJson(path) {
  const response = data(await tools.mcp__codex_apps__github_fetch({url: api + path}));
  return JSON.parse(response.content);
}
async function remoteHead() {
  const result = await fetchJson("/git/ref/heads/main");
  if (!isSha(result.object?.sha)) throw new Error("No verified remote main SHA.");
  return result.object.sha;
}
async function checkpoint(...args) {
  receipt = await command(["python3", helper, "receipt", manifestPath, ...args]);
}
async function verifyRecordedCommit() {
  const commit = await fetchJson("/git/commits/" + receipt.commit_sha);
  if (commit.tree?.sha !== receipt.tree_sha ||
      commit.parents?.length !== 1 || commit.parents[0].sha !== manifest.parent)
    throw new Error("Recorded commit does not match the prepared tree and parent.");
}

// Read remote state before starting any writes or trusting a resume receipt.
let head = await remoteHead();
if (receipt.commit_sha && head === receipt.commit_sha) {
  await verifyRecordedCommit();
  await checkpoint("--ref-updated");
  text({commit: head, resumed: true, next: "Verify the Pages build and live edition."});
  exit();
}
if (head !== manifest.parent)
  throw new Error("Main moved. Fetch current main, preserve concurrent work, reapply the saved edition, and prepare a new bundle. Do not change manifest SHAs by hand.");
if (receipt.ref_updated)
  throw new Error("The recorded publication is no longer the branch head. Inspect current main before continuing.");
if (manifest.noop) {
  text({noop: true, next: "No Git writes are needed; verify the current live edition."});
  exit();
}

for (const blob of manifest.blobs) {
  if (receipt.uploaded_blobs.includes(blob.sha)) continue;
  const pieces = [];
  // Bound parallel reads; each command result is at most 32 KiB of JSON.
  for (let offset = 0; offset < blob.parts.length; offset += 8) {
    const batch = blob.parts.slice(offset, offset + 8);
    const results = await Promise.allSettled(batch.map(part =>
      command(["cat", directory + "/" + part.file])
    ));
    for (let i = 0; i < results.length; i++) {
      const result = results[i], part = batch[i];
      if (result.status !== "fulfilled") throw result.reason;
      const packet = result.value;
      if (packet.schema_version !== 1 || packet.blob_sha !== blob.sha ||
          packet.index !== part.index || packet.byte_length !== part.byte_length ||
          typeof packet.content !== "string" || utf8Bytes(packet.content) !== part.byte_length)
        throw new Error("Transferred chunk metadata/byte count mismatch.");
      pieces.push(packet.content);
    }
  }
  const content = pieces.join("");
  if (utf8Bytes(content) !== blob.byte_length) throw new Error("Transferred blob byte count mismatch.");
  const created = data(await tools.mcp__codex_apps__github_create_blob({
    repository_full_name: repository, encoding: "utf-8", content
  }));
  // The server's Git hash verifies the exact bytes received, not just their size.
  if (created.sha !== blob.sha) throw new Error("GitHub received unexpected blob contents; no branch update was attempted.");
  await checkpoint("--blob-sha", created.sha);
  notify({uploaded_blobs: receipt.uploaded_blobs.length, total_blobs: manifest.blobs.length});
}

if (!receipt.tree_sha) {
  const tree = data(await tools.mcp__codex_apps__github_create_tree({
    repository_full_name: repository,
    base_tree_sha: manifest.base_tree,
    tree_elements: manifest.tree_elements
  }));
  if (!isSha(tree.sha)) throw new Error("No created tree SHA.");
  await checkpoint("--tree-sha", tree.sha);
}
if (!receipt.commit_sha) {
  const commit = data(await tools.mcp__codex_apps__github_create_commit({
    repository_full_name: repository,
    parent_sha: manifest.parent,
    tree_sha: receipt.tree_sha,
    message: manifest.message
  }));
  if (!isSha(commit.sha)) throw new Error("No created commit SHA.");
  await checkpoint("--commit-sha", commit.sha);
}
await verifyRecordedCommit();
head = await remoteHead();
if (head !== receipt.commit_sha) {
  if (head !== manifest.parent)
    throw new Error("Main changed during transfer. Preserve current main and rebuild; do not force-push.");
  const updated = data(await tools.mcp__codex_apps__github_update_ref({
    repository_full_name: repository,
    branch_name: "main",
    expected_sha: manifest.parent,
    force: false,
    sha: receipt.commit_sha
  }));
  if (updated.success !== true) throw new Error("Main update was not confirmed.");
}
if (await remoteHead() !== receipt.commit_sha)
  throw new Error("Main advanced after the write. Inspect the remote state before claiming success.");
await checkpoint("--ref-updated");
text({commit: receipt.commit_sha, next: "Check the Pages build, latest.json, homepage, and permanent edition. The commit receipt alone does not establish a live update."});
~~~

If functions.exec yields a running cell ID, resume it with functions.wait. Do not launch another copy while the first is still running.

## Retry and publication verification

Re-run the recipe with the same manifest to resume. The helper verifies local bytes again, skips already recorded blobs, and reuses a recorded tree/commit. If a response was lost before its receipt was saved, retrying creation of a Git blob is content-addressed; it returns the same expected blob SHA. Unreferenced Git objects do not change the website.

If a ref-update response was lost, the recipe detects that main already equals its recorded commit, validates that commit's tree and parent, and checkpoints the result. If main points elsewhere, inspect it and rebuild from current main rather than forcing or rewriting receipt metadata.

An empty bundle produces a no-op manifest and never creates a tree, commit, or ref update. The helper refuses to overwrite an existing transfer directory; use verify/receipt to resume or prepare a fresh directory for a different bundle.

After a confirmed main update:

1. Confirm the GitHub Pages build/deployment for the intended commit completed successfully.
2. Read live /robot/deployments/latest.json and check its edition date, actual checked_at, and expected titles.
3. Check both the homepage and the permanent dated page show the intended content and usable assets.
4. Only then report that the website has updated. If verification fails, state the observed limitation and retain the actual transfer receipt for recovery.

The helper does not perform factual source verification. It transfers the validated publisher's bytes faithfully and limits what can be published through this path.
