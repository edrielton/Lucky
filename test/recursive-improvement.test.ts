import { describe, it } from "node:test";
import assert from "node:assert";

describe("recursive-improvement module", () => {
  it("deve existir e ser importável", async () => {
    const mod = await import("../src/recursive-improvement/index.ts");
    assert.ok(mod);
  });

  it("deve exportar tipos válidos", async () => {
    const mod = await import("../src/recursive-improvement/types.ts");
    assert.ok(mod);
  });
});
