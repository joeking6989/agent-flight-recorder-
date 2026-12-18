# Agent Flight Recorder

A tamper-evident flight recorder for AI agents, by Noct-Tech.

It records every model call, tool call, hand-off and human approval an agent makes, issues a signed job receipt anyone can verify offline, and replays runs step by step.

**Status:** CP01 — draft schemas and hash-chain verification. Recording and signed receipts are planned for CP02 and CP03.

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
