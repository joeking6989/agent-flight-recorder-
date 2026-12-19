# Changelog

All notable changes to this project are recorded here.

## Unreleased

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
