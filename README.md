# Agent Flight Recorder

A tamper-evident flight recorder for AI agents, by Noct-Tech.

It records every model call, tool call, hand-off and human approval an agent makes, issues a signed job receipt anyone can verify offline, and replays runs step by step.

**Status:** CP04 — the `afr` command-line tool. Runs are recorded locally (CP02), sealed with Ed25519-signed receipts (CP03), and exported and verified offline from the command line (CP04).

## Documents

- [Install and use the `afr` tool](docs/INSTALL.md): for buyers and recipients

- [Master Blueprint](docs/MASTER_BLUEPRINT.md): what the product is (source of truth)
- [Build Blueprint](docs/BUILD_BLUEPRINT.md): checkpoint plan, CP00–CP12

## How work happens here

One checkpoint at a time, one pull request per checkpoint, Founder approval before each merge.

## CP01 integrity checks

Run `pnpm check` to build and test. After editing the JSON Schemas run
`pnpm --filter @noct-tech/afr-schema generate` and commit the resulting types.

Use plain JSON data. Start with event count zero and the SHA-256 hash of the run
header. Pass this state to `link`, then increment the count and replace the hash
with the returned event's hash after each append. Keep the final state independently
of the log for `verifyChain`. A matching chain alone cannot authenticate a rewritten
log or detect a missing suffix without that trusted state. The signed receipt (CP03) is that trusted state.

The verifier reports the first inconsistent link (zero-based, -1 for the header).
An edit can first appear at the next link. This does not establish which side of
that link was edited. Event payloads are open JSON objects at this checkpoint.

## CP02 local recorder

Run `pnpm build` before importing the workspace packages.

```js
import { startRun } from "@noct-tech/afr-core";

const actor = { kind: "human", id: "operator" };
const run = await startRun({ directory: "./private-runs", actor });
if (run) {
  const recorded = await run.record({
    actor,
    kind: "approval",
    provenance: "human",
    payload: { action: "read report" },
  });
  const result = await run.endRun();
  console.log(recorded, result);
}
```

Use a private local directory. Supply plain JSON event details, including model
usage under `usage.input` and `usage.output`. The caller supplies the event fields.
Full capture applies default redaction and additional `patterns` (regular expressions).
Pattern matching can miss secrets. Use `mode: "metadata"` to omit payloads or
`mode: "hashed"` for a SHA-256 digest of each original payload. Digests of
predictable data may be guessable.

Start failure returns null. A failed write returns false and stops that run.
Errors go to `onError(stage)` or stderr. An index failure leaves JSONL authoritative.
Record calls queue in invocation order. Each successful write syncs the file.
SQLite updates are synchronous. Keep the endpoint returned by `endRun()` separately.
`checkpoint()` snapshots acknowledged writes. Neither endpoint is signed yet.

Use `readRun(path)` to inspect complete lines and check the incomplete-tail flag.
Use `rebuildIndex(directory)` with writers stopped. The initial rebuild loads
all runs into memory. Run `node packages/core/scripts/benchmark.js` after building
to measure 1,000 sequential 1 KiB messages in the system temporary directory.

## CP04 command-line tool

Build once with `pnpm build`. The command is `packages/cli/dist/main.js`; it is published as `afr`.

### Check a run someone sent you

```sh
afr verify report.afr
```

```text
PASS  report.afr
  Run 60ca6275-cdbb-4269-bd33-b4e68349be63: 3 events, outcome completed
  Signed by key 88e6b7e448b7e2ec8a6f2a3e9dc621b791bf802b27969ef337f4d13b4c856d4b
  No trusted-key list given: this proves the run was not changed after signing, not who signed it.
```

Verification runs completely offline. It needs only the `.afr` file. Change one word in any event and the same command fails, naming the first bad link:

```text
FAIL  edited.afr
  The last event does not match the receipt. (first bad link: event 2)
  Signing key named: 88e6b7e448b7e2ec8a6f2a3e9dc621b791bf802b27969ef337f4d13b4c856d4b
```

A valid signature proves that nothing changed after signing. To check _who_ signed, give the signer's published public key or key ID:

```sh
afr verify report.afr --trusted-keys signer.pub.json
```

The file can hold one public key, one key ID, or a JSON array of either. Any other signer then fails with "signed by a key you have not marked as trusted".

### All commands

| Command                                                            | What it does                                                                                                                                                                            |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `afr verify <file.afr> [--trusted-keys <file>] [--json]`           | Checks a bundle offline: receipt signature, run header, every event link and the final event.                                                                                           |
| `afr inspect <file.afr \| run.jsonl> [--json]`                     | Summarises a run: start, actor, events by kind, receipt, unanswered gates and whether it verifies. A `.jsonl` log is checked against its receipt and the public key in the same folder. |
| `afr export <run-id> [--dir <folder>] [--out <file.afr>] [--json]` | Writes a sealed run as one portable `.afr` file. Refuses a run that would not verify, and never overwrites a file.                                                                      |
| `afr keys [list] [--dir <folder>] [--json]`                        | Lists signing keys; `*` marks the active one.                                                                                                                                           |
| `afr keys create [--dir <folder>] [--json]`                        | Creates the first signing key. Does nothing if one exists.                                                                                                                              |
| `afr keys rotate [--dir <folder>] [--json]`                        | Replaces the active key. The old key signs the hand-over in `keys/rotations.jsonl`.                                                                                                     |
| `afr keys show [<key-id>] [--dir <folder>]`                        | Prints a public key (the active one by default) to publish for `--trusted-keys`. Private keys are never printed.                                                                        |

`--dir` is the recorder's folder and defaults to the current folder. `--json` prints one line of JSON for scripts and CI.

### Exit codes

| Code | Meaning                                                                                                                |
| ---- | ---------------------------------------------------------------------------------------------------------------------- |
| 0    | Done, or the run verified                                                                                              |
| 1    | Verification failed: the run or bundle was changed, cut short, or signed by an untrusted key                           |
| 2    | Wrong usage: unknown command or option, missing argument                                                               |
| 3    | File or key error: a file is missing or unreadable, a receipt or key is malformed, or an export would overwrite a file |

### Try it

```sh
pnpm build
node packages/cli/examples/record-and-seal.js ./afr-demo     # prints the run ID
node packages/cli/dist/main.js export <run-id> --dir ./afr-demo --out report.afr
node packages/cli/dist/main.js verify report.afr
```
