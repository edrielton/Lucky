import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadManifest,
  validateManifest,
  hashPluginDir,
  readLuckyVersion,
} from "../src/plugins/registry.ts";

function readPackageJsonVersion(pkgPath: string): string | undefined {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      version?: string;
    };
    return pkg.version;
  } catch {
    return undefined;
  }
}

describe("plugins/registry — TODO A1: versão do package.json", () => {
  it("deve ler a versão real do package.json do próprio projeto", () => {
    const pkgPath = path.join(process.cwd(), "package.json");
    assert.ok(fs.existsSync(pkgPath), `package.json não encontrado em ${pkgPath}`);

    const versionFromFile = readPackageJsonVersion(pkgPath);
    assert.ok(
      versionFromFile,
      "package.json deve conter um campo version"
    );
    assert.match(
      versionFromFile,
      /^\d+\.\d+\.\d+/,
      `version deve estar no formato semver, obteve: ${versionFromFile}`
    );
  });

  it("readLuckyVersion deve retornar a versão do package.json do projeto", () => {
    const pkgPath = path.join(process.cwd(), "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      version?: string;
    };
    const expected = pkg.version;
    assert.ok(expected, "package.json deve ter version");
    assert.strictEqual(readLuckyVersion(pkgPath), expected);
  });

  it("readLuckyVersion deve retornar '0.0.0' para caminho inexistente", () => {
    assert.strictEqual(readLuckyVersion("/caminho/inexistente/package.json"), "0.0.0");
  });

  it("readLuckyVersion sem argumento deve usar o package.json do cwd", () => {
    const version = readLuckyVersion();
    assert.match(version, /^\d+\.\d+\.\d+/);
  });

  it("loadManifest deve retornar null para diretório sem manifesto", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-plugin-test-"));
    try {
      const result = loadManifest(tmpDir);
      assert.strictEqual(result, null);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validateManifest deve aceitar manifesto válido", () => {
    const valid: unknown = {
      name: "plugin-teste",
      version: "1.0.0",
      description: "Plugin de teste",
      luckyVersion: ">=0.4.0",
      main: "index.ts",
    };
    assert.ok(validateManifest(valid));
  });

  it("validateManifest deve rejeitar manifesto inválido", () => {
    assert.ok(!validateManifest(null));
    assert.ok(!validateManifest({}));
    assert.ok(!validateManifest({ name: "", version: "1.0.0" }));
  });

  it("hashPluginDir deve produzir hash estável para os mesmos arquivos", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-hash-test-"));
    try {
      fs.writeFileSync(path.join(tmpDir, "a.ts"), "export const x = 1;");
      fs.writeFileSync(path.join(tmpDir, "b.ts"), "export const y = 2;");
      const h1 = hashPluginDir(tmpDir);
      const h2 = hashPluginDir(tmpDir);
      assert.strictEqual(h1, h2);
      assert.match(h1, /^[0-9a-f]{64}$/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
