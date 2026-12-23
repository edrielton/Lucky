import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";

function readFile(p: string): string {
  return fs.readFileSync(p, "utf8");
}

describe("cross-platform paths — nenhum caminho /tmp hardcoded", () => {
  const filesToCheck = [
    "src/development/rsi/modification.ts",
    "src/plugins/loader.ts",
  ];

  // chaos-engineering.ts gera manifiestos YAML para Kubernetes (containers Linux),
  // então /tmp lá é intencional (caminho dentro do container, não do host).
  it("chaos-engineering.ts não tem /tmp hardcoded fora de manifiestos K8s", () => {
    const content = readFile("src/development/rsi/chaos-engineering.ts");
    // Remove linhas que são manifiestos YAML/Kubernetes (template literals com apiVersion/kind)
    const linhasUteis = content.split("\n").filter((l) => !l.includes("apiVersion:") && !l.includes("kind:") && !l.includes("namespace:") && !l.trim().startsWith("path:")).join("\n");
    const hardcodedTmp = linhasUteis.match(/(^|[^/\w.])"\/tmp"|'\/tmp'|`\/tmp/);
    assert.ok(!hardcodedTmp, "chaos-engineering.ts contém /tmp hardcoded fora de manifiestos K8s");
  });

  for (const file of filesToCheck) {
    it(`${file} deve usar os.tmpdir() em vez de /tmp hardcoded`, () => {
      const content = readFile(file);
      const hardcodedTmp = content.match(/(^|[^/\w.])"\/tmp"|'\/tmp'|`\/tmp/);
      assert.ok(!hardcodedTmp, `${file} contém caminho /tmp hardcoded; use os.tmpdir()`);
    });
  }

  it("os.tmpdir() deve retornar um diretório válido na plataforma atual", () => {
    const tmp = os.tmpdir();
    assert.ok(tmp.length > 0);
    assert.ok(fs.existsSync(tmp), `tmpdir ${tmp} não existe`);
  });

  it("path.sep deve ser correto para a plataforma", async () => {
    const path = await import("node:path");
    const sep = path.sep;
    if (process.platform === "win32") {
      assert.strictEqual(sep, "\\");
    } else {
      assert.strictEqual(sep, "/");
    }
  });
});
