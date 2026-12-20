import { defineConfig } from "vitest/config";

/** Minimum coverage for core packages (Master Blueprint NFR-7). */
const CORE_COVERAGE_PERCENT = 90;

export default defineConfig({
  resolve: {
    alias: {
      "@noct-tech/afr-schema":
        import.meta.dirname + "/packages/schema/src/index.ts",
      "@noct-tech/afr-core":
        import.meta.dirname + "/packages/core/src/index.ts",
    },
  },
  test: {
    include: ["packages/*/src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts"],
      exclude: ["**/*.test.ts", "packages/cli/src/main.ts"],
      reporter: ["text", "json-summary"],
      thresholds: {
        "packages/schema/src/index.ts": { branches: 100, lines: 90 },
        "packages/core/src/chain.ts": { branches: 100, lines: 90 },
        "packages/core/src/**/*.ts": { lines: 90 },
        lines: CORE_COVERAGE_PERCENT,
        functions: CORE_COVERAGE_PERCENT,
        branches: CORE_COVERAGE_PERCENT,
        statements: CORE_COVERAGE_PERCENT,
      },
    },
  },
});
