import { describe, it } from "node:test";
import assert from "node:assert";

describe("testing/cli", () => {
  it("deve existir e ser importável", async () => {
    const mod = await import("../src/testing/cli.ts");
    assert.ok(mod);
  });
});
