import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { analyzeProject } from "../src/development/analysis.ts";
import type { ModelProvider } from "../src/types.ts";

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-analysis-"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "lucky", type: "module" }));
  fs.writeFileSync(path.join(root, "src", "main.ts"), "export const value = 1;\n");
  return root;
}

test("análise sem modelo inventaria o projeto e não altera arquivos", async () => {
  const root = fixture();
  const before = {
    package: fs.readFileSync(path.join(root, "package.json"), "utf8"),
    source: fs.readFileSync(path.join(root, "src", "main.ts"), "utf8"),
  };

  const analysis = await analyzeProject(root);

  assert.equal(analysis.root, fs.realpathSync(root));
  assert.deepEqual(analysis.files, ["package.json", "src/main.ts"]);
  assert.match(analysis.context, /FILE src\/main\.ts/);
  assert.equal(analysis.integrity.ok, false);
  assert.deepEqual(analysis.findings, []);
  assert.equal(fs.readFileSync(path.join(root, "package.json"), "utf8"), before.package);
  assert.equal(fs.readFileSync(path.join(root, "src", "main.ts"), "utf8"), before.source);
});

test("análise rejeita uma raiz inexistente", async () => {
  const root = path.join(os.tmpdir(), `lucky-analysis-missing-${process.pid}-${Date.now()}`);
  await assert.rejects(() => analyzeProject(root), /ENOENT/);
});

test("análise valida caminho e evidência dos achados do modelo", async () => {
  const root = fixture();
  const provider: ModelProvider = {
    name: "mock-local",
    async chat(messages, tools) {
      assert.equal(tools.length, 0);
      assert.match(messages.map((message) => message.content).join("\n"), /FILE src\/main\.ts/);
      return {
        content: JSON.stringify({ findings: [
          { path: "src/main.ts", evidence: "export const value = 1;", summary: "valor fixo", impact: "comportamento limitado" },
          { path: "src/missing.ts", evidence: "ausente", summary: "caminho inválido", impact: "descartado" },
          { path: "src/main.ts", evidence: "evidência inexistente", summary: "evidência inválida", impact: "descartada" },
          { path: "../outside.ts", evidence: "export const value = 1;", summary: "traversal", impact: "descartado" },
        ] }),
        toolCalls: [],
      };
    },
  };

  const analysis = await analyzeProject(root, provider);

  assert.deepEqual(analysis.findings, [{
    path: "src/main.ts",
    evidence: "export const value = 1;",
    summary: "valor fixo",
    impact: "comportamento limitado",
    confirmed: false,
  }]);
});
