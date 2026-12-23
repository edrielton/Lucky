import { describe, it } from "node:test";
import assert from "node:assert";

describe("alignment module", () => {
  it("deve existir e ser importável", async () => {
    const mod = await import("../src/alignment/index.ts");
    assert.ok(mod);
  });

  it("deve exportar tipos válidos", async () => {
    const mod = await import("../src/alignment/types.ts");
    assert.ok(mod);
  });
});
