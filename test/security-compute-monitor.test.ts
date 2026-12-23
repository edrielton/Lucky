import { describe, it } from "node:test";
import assert from "node:assert";

describe("security/compute-monitor", () => {
  it("deve existir e ser importável", async () => {
    const mod = await import("../src/security/compute-monitor.ts");
    assert.ok(mod);
  });
});
