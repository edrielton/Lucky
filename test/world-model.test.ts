import { describe, it } from "node:test";
import assert from "node:assert";

describe("world-model module", () => {
  it("deve existir e ser importável", async () => {
    const mod = await import("../src/world-model/index.ts");
    assert.ok(mod);
  });

  it("deve exportar tipos válidos", async () => {
    const mod = await import("../src/world-model/types.ts");
    assert.ok(mod);
  });
});
