# Agent Flight Recorder — Step-by-Step Build Blueprint

| Field   | Value                                               |
| ------- | --------------------------------------------------- |
| Governs | [`MASTER_BLUEPRINT.md`](./MASTER_BLUEPRINT.md) v0.1 |
| Version | v0.1 (draft for Founder approval)                   |
| Date    | 13 Dec 2026                                         |

## Working rules

1. **One checkpoint at a time.** Each checkpoint is one branch (`cp/NN-short-name`) and one pull request.
2. **Stop for Founder approval** at the end of every checkpoint. Nothing merges without it.
3. **No mocks presented as real.** Tests may use fixtures; product features may not fake results.
4. **Evidence with every PR:** test output, coverage numbers and, for UI checkpoints, phone screenshots.
5. **Verify before using.** Every external library, protocol and framework API is checked against its current official docs at the checkpoint that uses it, and the version is pinned.
6. **Requirement IDs.** Every checkpoint lists the master-blueprint requirement IDs it delivers; tests reference those IDs.
7. **Report real blockers** rather than claiming progress.

## Checkpoint plan

| CP   | Name                                      | Delivers                                | Depends on                     |
| ---- | ----------------------------------------- | --------------------------------------- | ------------------------------ |
| CP00 | Repository foundation                     | Workspace, tooling, CI, governance docs | Blueprint approval             |
| CP01 | Event schema and integrity primitives     | INT-1, INT-2, schemas                   | CP00                           |
| CP02 | Recorder core and local store             | REC-1–REC-8, NFR-1, NFR-2               | CP01                           |
| CP03 | Signing, receipts and verification        | INT-3–INT-6, GATE-4                     | CP02                           |
| CP04 | Command-line tool                         | `afr verify/inspect/export/keys`        | CP03                           |
| CP05 | MCP recording proxy                       | INTG-2                                  | CP02                           |
| CP06 | Gates and SOP-ENG-080 template            | GATE-1–GATE-3                           | CP03, Founder decision 3       |
| CP07 | Mobile-first viewer                       | VIEW-1–VIEW-4, NFR-5                    | CP03                           |
| CP08 | Replay                                    | REP-1–REP-3                             | CP02, CP04                     |
| CP09 | Hive and Synaxis integration              | INTG-4 (first adapter)                  | CP05, CP06, Founder decision 4 |
| CP10 | Security hardening and qualification      | Threat model, NFR-3, NFR-7              | CP01–CP09                      |
| CP11 | OpenTelemetry, Python SDK, more adapters  | INTG-1 (Python), INTG-3, INTG-4         | CP10                           |
| CP12 | Release qualification (Community edition) | Docs, packaging, licence, launch page   | CP11, Founder decisions 1–2    |

Hosted Pro edition is planned separately after CP12.

---

## CP00 — Repository foundation

**Goal:** an empty but production-grade workspace that every later checkpoint builds on.

**Tasks**

1. pnpm workspace with the package folders from master blueprint section 8 (empty packages with build and test scripts).
2. TypeScript in strict mode; ESLint and Prettier; Vitest for tests with coverage.
3. GitHub Actions CI: install, lint, type-check, test, coverage gate. Runs on every PR.
4. Governance files: `CONTRIBUTING.md`, `SECURITY.md` (how to report a vulnerability), `CHANGELOG.md`, PR template with the evidence checklist.
5. Confirm and pin current stable versions of Node LTS, pnpm, TypeScript, Vitest.

**Exit criteria:** CI green on an empty test; `pnpm install && pnpm test` works on a fresh clone; no licence file yet (Founder decision 1).

## CP01 — Event schema and integrity primitives

**Goal:** the data format every other part depends on.

**Tasks**

1. JSON Schemas for run header, event (all event types in master section 4), actor and receipt.
2. Generated TypeScript types from the schemas.
3. RFC 8785 canonical JSON serialisation (use a maintained library if one passes the RFC's test vectors; otherwise implement and test against them).
4. SHA-256 event hashing and hash-chain linking.
5. Chain verifier that names the first broken link.

**Tests:** RFC 8785 test vectors; chain detects every single-event edit, deletion, insertion and reorder in a generated test corpus.

**Exit criteria:** schema version `1.0.0-draft` published in `packages/schema`; 100% branch coverage on hashing and chain code.

## CP02 — Recorder core and local store

**Goal:** record real runs to disk safely.

**Tasks**

1. Recorder API: `startRun`, `record(event)`, `endRun`; async and safe under concurrency.
2. Append-only JSONL store, one file per run; flush before each `record` call returns (NFR-2).
3. SQLite index, rebuildable from the JSONL files.
4. Redactor with the default secret patterns; capture levels `full`, `hashed`, `metadata` (REC-7, REC-8).
5. Failure isolation: recorder errors are reported, never thrown into the agent (REC-6).
6. Benchmark script measuring per-event overhead on the Surface Pro 7 (NFR-1).

**Tests:** crash-in-the-middle test (kill the process, reopen, chain still verifies up to the last flushed event); redaction tests with real-format fake keys.

**Exit criteria:** benchmark results in the PR; all REC requirements covered by tests.

## CP03 — Signing, receipts and verification

**Tasks**

1. Ed25519 key generation, storage with restricted file permissions, rotation recorded in the chain.
2. Receipt builder: run outcome, event counts, gate status, final chain hash, signer identity, signature.
3. Offline verifier for chain + receipt.
4. Portable `.afr` bundle export and import.

**Tests:** forged-signature, swapped-key, truncated-bundle and altered-receipt cases all fail verification with a clear reason.

## CP04 — Command-line tool

**Tasks:** `afr keys`, `afr verify <bundle>`, `afr inspect <run>`, `afr export <run>`, plain-language output plus `--json`.

**Exit criteria:** every command documented with an example; exit codes documented.

## CP05 — MCP recording proxy

**Tasks**

1. Check the current MCP specification revision and pin it.
2. Proxy for stdio and Streamable HTTP transports that forwards traffic unchanged and records tool lists, calls and results.
3. Provenance tagging of tool results (`tool`, `web`, `file`).

**Tests:** run against at least two real open-source MCP servers; byte-for-byte pass-through check.

## CP06 — Gates and SOP-ENG-080 template

**Tasks:** gate file format; gate events; SOP-ENG-080 template imported from the Hive's canonical source (Founder decision 3); unanswered gates shown on the receipt.

## CP07 — Mobile-first viewer

**Tasks:** run list, timeline, plain-language step summaries, "who authorised this?" trail, untrusted-input highlighting, receipt status, HTML/PDF receipt export. All recorded content rendered as inert text.

**Evidence:** screenshots from a Galaxy A17-class Android phone and from Windows; Lighthouse mobile report.

## CP08 — Replay

**Tasks:** step-through mode in viewer and CLI; replay mode in the SDK that serves recorded model and tool results; divergence report naming the first differing event.

## CP09 — Hive and Synaxis integration

**Tasks:** Synaxis adapter; Hive Mission Control events mapped to AFR events; every Hive job ends with a signed receipt; Mission Control links to the AFR viewer.

## CP10 — Security hardening and qualification

**Tasks:** written threat model; fuzz tests on the parser and verifier; dependency audit; secret-scanning in CI; tamper-detection suite published (NFR-3); coverage gates enforced (NFR-7).

## CP11 — OpenTelemetry, Python SDK, more adapters

**Tasks:** pin a GenAI semantic-conventions version; OTel import and export; Python SDK with the same event model; adapters for LangGraph, CrewAI, Pydantic AI, Microsoft Agent Framework and OpenClaw, each checked against current docs.

## CP12 — Release qualification (Community edition)

**Tasks:** licence applied (Founder decision 1); name cleared (Founder decision 2); install guides; npm and PyPI packaging; landing page copy for the Noct-Tech site (no internal details); release checklist signed off by the Founder.

---

## Change log

| Version | Date        | Change      |
| ------- | ----------- | ----------- |
| v0.1    | 13 Dec 2026 | First draft |
