# Contributing

Agent Flight Recorder is built by Noct-Tech under the rules in [`docs/BUILD_BLUEPRINT.md`](docs/BUILD_BLUEPRINT.md).

## Rules

1. **One checkpoint per branch and pull request.** Branch name: `cp/NN-short-name`.
2. **Founder approval before every merge.**
3. **No mocks presented as real.** Tests may use fixtures; product features may not fake results.
4. **Verify before using.** Check every library, protocol and framework API against its current official docs, and pin the version.
5. **Name the requirements.** Each PR lists the Master Blueprint requirement IDs it delivers, and tests reference them.

## Local setup

Needs Node.js 22.13 or newer. pnpm is provided through Corepack at the version pinned in `package.json`.

```sh
corepack enable
pnpm install
pnpm check   # lint, format check, type-check, tests with coverage gate
```

## Commands

| Command              | What it does                                  |
| -------------------- | --------------------------------------------- |
| `pnpm lint`          | ESLint (strict, type-aware)                   |
| `pnpm format`        | Format all files with Prettier                |
| `pnpm format:check`  | Fail if any file is not formatted             |
| `pnpm typecheck`     | TypeScript strict type-check of every package |
| `pnpm test`          | Run tests                                     |
| `pnpm test:coverage` | Run tests and enforce the 90% coverage gate   |
| `pnpm build`         | Build every package to `dist/`                |
| `pnpm check`         | Everything CI runs                            |
