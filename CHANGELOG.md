# Changelog

All notable changes to this project are recorded here.

## Unreleased

### CP04 — Command-line tool

- `afr verify`: offline bundle verification, with plain-language PASS/FAIL that names the first failure, an optional trusted-key list (key IDs or public keys) and `--json`.
- `afr inspect`: summary of a `.afr` bundle or a local `.jsonl` run (events by kind, receipt, unanswered gates), checked against its receipt when the signer's public key is in the folder.
- `afr export`: writes a sealed run as a `.afr` bundle, using the public key named by the run's receipt. It refuses runs that would not verify and never overwrites.
- `afr keys list|create|rotate|show`.
- Documented exit codes: 0 ok, 1 verification failed, 2 usage, 3 file or key error.
- Example script `packages/cli/examples/record-and-seal.js`.

### CP03 — Signing, receipts and verification

- Ed25519 key store: per-installation keys, owner-only key files on POSIX, key rotation signed by the old key, logged and recordable in a run's chain.
- Signed receipts with domain separation, header hash, signing time, key ID and gate status; a failed recording cannot be sealed as completed; receipts are never overwritten.
- Portable `.afr` bundles and fully offline verification that names the first failure in plain language; optional trusted-key list.
- Receipt schema extended (draft): `schemaVersion`, `headerHash`, `signedAtMs`, `clock`, `algorithm`, `keyId`. New `PublicKey` and `Bundle` schemas.

### CP02 — Local recording

- Queued recording, flushed JSONL, rebuildable SQLite index and payload capture controls.
- Process crash recovery test and per-event latency benchmark.

### CP01 — Event schema and integrity primitives

- Draft JSON Schemas, generated TypeScript types and validation.
- RFC 8785 serialisation, SHA-256 links and verification against a trusted endpoint.

### CP00 — Repository foundation

- pnpm workspace with six packages: `schema`, `core`, `cli`, `mcp-proxy`, `otel`, `viewer`
- TypeScript 6.0 in strict mode; ESLint (type-aware, strict) and Prettier
- Vitest with a 90% coverage gate
- GitHub Actions CI on Node 22 and Node 26
- Contributing guide, security policy and pull request template

### Blueprint v0.1

- Master Blueprint and Build Blueprint (CP00–CP12)
