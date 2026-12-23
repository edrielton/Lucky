import { describe, it } from "node:test";
import assert from "node:assert";

describe("web/server", () => {
  it("deve existir e ser importável", async () => {
    const mod = await import("../src/web/server.ts");
    assert.ok(mod);
  });
});
