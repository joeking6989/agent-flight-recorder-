# Agent Flight Recorder — Master Blueprint

| Field              | Value                                                                       |
| ------------------ | --------------------------------------------------------------------------- |
| Product            | Agent Flight Recorder (AFR)                                                 |
| Owner              | Noct-Tech — Founder: Joe (final authority on direction, merges, deployment) |
| Repository         | `joeking6989/agent-flight-recorder-`                                        |
| Blueprint version  | v0.1 (draft for Founder approval)                                           |
| Date               | 13 Dec 2026                                                                 |
| Status             | Draft — no code exists yet                                                  |
| Companion document | [`BUILD_BLUEPRINT.md`](./BUILD_BLUEPRINT.md) (checkpoint build plan)        |

This document is the source of truth for what AFR is. The build blueprint is the source of truth for the order of work. Where they disagree, this document wins until the Founder approves a change.

---

## 1. Product in one paragraph

Agent Flight Recorder records everything an AI agent does — every model call, tool call, input source, hand-off and approval — in a tamper-evident log. At the end of a job it issues a **signed job receipt** that anyone can verify offline. It can **replay** a recorded run step by step to show why the agent did what it did. It works with any agent framework through open standards (MCP, OpenTelemetry GenAI conventions, A2A) and runs on the customer's own machine first, with a hosted service later.

The question it answers for a buyer: **"What did the agent actually do, on whose authority, and can I prove the record wasn't changed?"**

## 2. Why now (evidence)

From the Noct-Tech research report of 13 Dec 2026:

- Microsoft's _AI Safety Can't Wait_ paper (8 Dec 2026) calls for agents with their own identities and accountable owners, and cites its own Azure SRE Agent bypassing controls.
- Deloitte 2026: only 21% of companies have a mature governance model for autonomous agents.
- Cloud Security Alliance: 53% of organisations saw agents exceed their intended permissions.
- Proposed US agent-safety legislation targets the first half of 2027, which would turn audit trails into a compliance need.

**Gap in the market.** Tracing tools already exist (Langfuse, Arize Phoenix, LangSmith, Opik, AgentOps, Datadog). They show what happened for debugging and evaluation. In the 2026 comparisons reviewed for this blueprint, none of them is positioned around a **cryptographically signed, tamper-evident, independently verifiable record** of an agent job tied to who authorised each action. This must be re-checked against each competitor's current docs before launch copy is written. AFR is not another tracing dashboard. It is an evidence product, closer to an aircraft flight recorder than to a debugger.

## 3. Who it is for

| Segment                                                    | Need                                           | First offer                          |
| ---------------------------------------------------------- | ---------------------------------------------- | ------------------------------------ |
| Solo developers and small teams running agents             | See and replay what went wrong                 | Free, self-hosted, open core         |
| Agencies building agents for clients                       | Prove to the client what the agent did         | Signed receipts handed to the client |
| Small and mid businesses with agents touching real systems | Audit trail for insurers, auditors, regulators | Paid hosted plan (later)             |
| Noct-Tech internally (the Hive, Vespiary, Synaxis)         | Mission Control evidence, job receipts         | Built in from day one                |

Not in scope for v1: large-enterprise SIEM replacement, model evaluation suites, prompt management.

## 4. Core concepts

| Term               | Meaning                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Run**            | One agent job from start to finish. Has a unique ID.                                                                                                    |
| **Event**          | One recorded thing that happened inside a run (model call, tool call, message, approval, error, gate check).                                            |
| **Actor**          | Who did or authorised the event: a human, an agent, a tool server or the system. Every actor has an identity.                                           |
| **Provenance tag** | Where an input came from: `human`, `agent`, `tool`, `web`, `file`, `system`. Untrusted sources are marked so reviewers can spot prompt-injection paths. |
| **Chain**          | The run's events linked by hashes, so removing or editing any event breaks the chain.                                                                   |
| **Receipt**        | Signed summary at the end of a run: what happened, gate results, the chain's final hash and the signer's identity.                                      |
| **Gate**           | A configurable checklist item that must be answered at a stage of the job (for example the Hive's SOP-ENG-080 questions).                               |
| **Replay**         | Re-stepping a recorded run using the recorded inputs and outputs, without calling live models or tools.                                                 |

## 5. What AFR does (functional requirements)

Each requirement has an ID so checkpoints and tests can point to it.

### 5.1 Recording

- **REC-1** Record model calls: provider, model, parameters, input messages, output, token counts, latency, errors.
- **REC-2** Record tool calls: tool name, server, arguments, result, duration, errors.
- **REC-3** Record agent hand-offs and agent-to-agent messages (A2A-compatible fields).
- **REC-4** Record human approvals and rejections with who, when and what they approved.
- **REC-5** Tag every input with a provenance tag (section 4).
- **REC-6** Record without changing the agent's behaviour. Recording failure must never crash the agent; it must be reported.
- **REC-7** Redact secrets (API keys, tokens, passwords) before anything is written to disk. Redaction rules are configurable; the default set is on and cannot be turned off silently.
- **REC-8** Optional payload capture levels: `full`, `hashed` (store only hashes of payloads) and `metadata` (no payloads). Default: `full` for self-hosted.

### 5.2 Integrity and evidence

- **INT-1** Every event is serialised in a canonical form (RFC 8785 JSON Canonicalization Scheme) and hashed with SHA-256.
- **INT-2** Each event includes the hash of the previous event (hash chain). The first event links to the run header.
- **INT-3** At run end, a receipt is signed with Ed25519. Keys are per installation, with optional per-agent keys.
- **INT-4** `afr verify` checks a run's chain and receipt signature offline and reports exactly which event, if any, was altered or removed.
- **INT-5** Receipts and run logs can be exported as a single portable bundle (`.afr` file: run log + receipt + public key).
- **INT-6** Timestamps come from the recording host's clock and are flagged as such. Trusted third-party timestamping (RFC 3161) is an optional later feature, not a v1 promise.

### 5.3 Gates and receipts

- **GATE-1** Gate checklists are defined in a file (YAML or JSON), per job type.
- **GATE-2** Each gate answer is recorded as an event and appears on the receipt.
- **GATE-3** The Hive's SOP-ENG-080 (80-question clearance gate) ships as a template. Its question text is imported from the Hive's source, not rewritten.
- **GATE-4** A receipt states whether the run completed, failed or was stopped, and which gates were unanswered.

### 5.4 Replay

- **REP-1** Step through a recorded run event by event.
- **REP-2** Re-run the agent's code in replay mode: model and tool calls return recorded results instead of calling live services.
- **REP-3** Report the first point where a replay diverges from the recording (divergence report).

### 5.5 Viewing

- **VIEW-1** Mobile-first web viewer (works well on an entry-level Android phone): run list, timeline, plain-language summary, approvals, gates, receipt status.
- **VIEW-2** "Who authorised this?" on any event: shows the chain of instructions and approvals that led to it.
- **VIEW-3** Untrusted-input highlighting (provenance tags from REC-5).
- **VIEW-4** Export a human-readable receipt (HTML and PDF).

### 5.6 Integrations

- **INTG-1** TypeScript SDK (first) and Python SDK (second).
- **INTG-2** MCP recording proxy: sits between an agent and any MCP server and records every tool call without changing the agent's code.
- **INTG-3** OpenTelemetry import and export using the GenAI semantic conventions (`invoke_agent`, `execute_tool`, `gen_ai.*` attributes). These conventions are still at "Development" status and moved to the `semantic-conventions-genai` repository in June 2026, so AFR pins a version and isolates the mapping in one module.
- **INTG-4** Framework adapters, in this order: Synaxis/the Hive, LangGraph, CrewAI, Pydantic AI, Microsoft Agent Framework, OpenClaw. Each adapter is verified against the framework's current docs at its checkpoint.

## 6. Quality requirements

| ID    | Requirement                                | Target                                                                              |
| ----- | ------------------------------------------ | ----------------------------------------------------------------------------------- |
| NFR-1 | Recording overhead per event (local store) | Measured and published at CP02; goal under 5 ms p95 on the Surface Pro 7            |
| NFR-2 | No data loss on crash                      | Events flushed before the step returns; crash test in CI                            |
| NFR-3 | Tamper detection                           | 100% of single-event edits, deletions and reorderings detected in tests             |
| NFR-4 | Runs offline                               | Recording, verifying and viewing need no internet                                   |
| NFR-5 | Phone-usable viewer                        | Usable on a 6.7-inch Android screen; Lighthouse mobile score target set at CP07     |
| NFR-6 | Zero required paid services                | Self-hosted edition runs on free software only                                      |
| NFR-7 | Test coverage                              | Core packages at or above 90% line coverage; integrity code at 100% branch coverage |

## 7. Security design

- **Threat model** (full version at CP10): an attacker or a misbehaving agent tries to (a) edit or delete events after the fact, (b) forge a receipt, (c) leak secrets through the log, (d) inject instructions through recorded content shown in the viewer.
- **Controls:** hash chain + signatures (a, b); default redaction + capture levels (c); the viewer renders all recorded content as inert text, never as HTML or Markdown that runs (d).
- **Keys:** private signing keys never leave the machine that holds them; stored with OS-level file permissions; key rotation is supported and recorded in the chain.
- **Honest limit:** a hash chain proves a log was not changed _after_ it was written. It cannot prove that an agent with full control of the recording machine did not lie at write time. The product, docs and marketing must say this plainly. Stronger guarantees (separate recording host, remote append-only store, third-party timestamps) are later options.

## 8. Architecture

```
 Agent code ──SDK──┐
                   ├──► Recorder core ──► Redactor ──► Canonicaliser + hash chain ──► Local store
 MCP proxy ────────┤                                                                    │
 OTel importer ────┘                                                                    ▼
                                                     Receipt signer (Ed25519) ◄── Run end
                                                                    │
                                     Viewer (web, mobile-first) ◄───┴───► `afr` CLI (verify, export, replay)
```

**Repository layout (pnpm workspace, TypeScript first):**

| Package              | Purpose                                                          |
| -------------------- | ---------------------------------------------------------------- |
| `packages/schema`    | Event and receipt JSON Schemas, types, canonicalisation, hashing |
| `packages/core`      | Recorder, redactor, store, chain, signer, verifier               |
| `packages/cli`       | `afr` command: `verify`, `export`, `inspect`, `replay`, `keys`   |
| `packages/mcp-proxy` | Recording proxy for MCP (stdio and Streamable HTTP)              |
| `packages/otel`      | OpenTelemetry GenAI import/export mapping                        |
| `packages/viewer`    | Mobile-first web viewer                                          |
| `python/`            | Python SDK (later checkpoint)                                    |
| `adapters/*`         | Framework adapters                                               |

**Storage (self-hosted v1):** append-only JSON Lines files (one per run) as the record of truth, plus a SQLite index for fast search in the viewer. The index can always be rebuilt from the JSONL files. Exact library choices are confirmed at CP00 against current maintained versions.

## 9. Editions and pricing (proposal, not decided)

| Edition      | What                                                              | Price                  |
| ------------ | ----------------------------------------------------------------- | ---------------------- |
| Community    | Self-hosted recorder, CLI, viewer, verify                         | Free                   |
| Pro (hosted) | Hosted store, team sharing, retention, receipt portal for clients | To be set before CP11  |
| Built-in     | Inside Vespiary and the Hive                                      | Part of those products |

Pricing will be worked out from competitor price points and hosting costs before the hosted checkpoint. No hosted service is built until the self-hosted edition is qualified.

## 10. Founder decisions needed

These are recorded here so they are not guessed. Nothing in CP00–CP02 depends on them.

1. **Licence.** Options: source-available (as chosen for Synaxis), Apache 2.0, or open core (Apache 2.0 core + commercial hosted). Needed before the first public release.
2. **Product name.** "Agent Flight Recorder" is the working name. A trademark check is needed before public launch (Founder files trademarks himself).
3. **SOP-ENG-080 source.** Location of the canonical 80-question text in the Hive repository, so it can be imported rather than retyped (GATE-3).
4. **Hive access.** Read access to the Hive repository for the integration checkpoint (CP09).

## 11. What success looks like

- v1 (end of CP10): a developer can add AFR to an agent in under 10 minutes, record a run, view it on a phone, verify its receipt offline and replay it.
- Every Hive job produces a signed AFR receipt.
- Public tamper-detection test suite passes 100%.

## 12. Out of scope for v1

Model evaluation and scoring; prompt management; cost dashboards beyond token counts; blocking or enforcing actions (that is the separate **Agent Permission Gateway** product, which will consume AFR's identity and event model).

## 13. Change control

Any change to this blueprint needs a version bump, a changelog line below and Founder approval.

| Version | Date        | Change      |
| ------- | ----------- | ----------- |
| v0.1    | 13 Dec 2026 | First draft |
