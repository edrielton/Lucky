import { describe, it } from "node:test";
import assert from "node:assert";

describe("notifications/cli", () => {
  it("deve existir e ser importável", async () => {
    const mod = await import("../src/notifications/cli.ts");
    assert.ok(mod);
  });
});
