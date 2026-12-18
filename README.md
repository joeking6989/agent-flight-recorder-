# Agent Flight Recorder

A tamper-evident flight recorder for AI agents, by Noct-Tech.

It records every model call, tool call, hand-off and human approval an agent makes, issues a signed job receipt anyone can verify offline, and replays runs step by step.

**Status:** CP02 — local recording and hash-chain verification. Signed receipts are planned for CP03.

## Documents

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
log or detect a missing suffix without that trusted state. Receipt signing comes in CP03.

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
