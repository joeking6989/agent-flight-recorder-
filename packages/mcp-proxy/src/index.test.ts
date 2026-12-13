import { describe, expect, it } from "vitest";
import { PACKAGE_NAME } from "./index.js";

describe("@noct-tech/afr-mcp-proxy scaffold", () => {
  it("exports its package name", () => {
    expect(PACKAGE_NAME).toBe("@noct-tech/afr-mcp-proxy");
  });
});
