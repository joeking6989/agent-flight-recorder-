import { defineConfig } from "vitest/config";

/** Minimum coverage for core packages (Master Blueprint NFR-7). */
const CORE_COVERAGE_PERCENT = 90;

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts"],
      exclude: ["**/*.test.ts"],
      reporter: ["text", "json-summary"],
      thresholds: {
        lines: CORE_COVERAGE_PERCENT,
        functions: CORE_COVERAGE_PERCENT,
        branches: CORE_COVERAGE_PERCENT,
        statements: CORE_COVERAGE_PERCENT,
      },
    },
  },
});
