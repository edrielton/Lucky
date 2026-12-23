import { describe, it } from "node:test";
import assert from "node:assert";

describe("bridge/server", () => {
  it("deve existir e ser importável", async () => {
    const mod = await import("../src/bridge/server.ts");
    assert.ok(mod);
  });
});
