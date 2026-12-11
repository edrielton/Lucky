import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tools } from "../index.ts";

function createTestContext(workspace: string, home: string) {
  return {
    workspace,
    home,
    approved: true,
  };
}

test("read_file lê arquivo existente", async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-home-"));
  const testFile = path.join(workspace, "test.txt");
  fs.writeFileSync(testFile, "hello world");

  const tool = tools.find((t) => t.name === "read_file");
  assert.ok(tool);

  const result = await tool.run({ path: "test.txt" }, createTestContext(workspace, home));
  assert.equal(result.ok, true);
  assert.equal(result.output, "hello world");
});

test("read_file falha para arquivo fora do workspace", async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-home-"));

  const tool = tools.find((t) => t.name === "read_file");
  assert.ok(tool);

  const result = await tool.run({ path: "/etc/passwd" }, createTestContext(workspace, home));
  assert.equal(result.ok, false);
  assert.match(result.output, /fora do workspace/);
});

test("list_dir lista diretório", async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-home-"));
  fs.writeFileSync(path.join(workspace, "a.txt"), "a");
  fs.mkdirSync(path.join(workspace, "subdir"));

  const tool = tools.find((t) => t.name === "list_dir");
  assert.ok(tool);

  const result = await tool.run({ path: "." }, createTestContext(workspace, home));
  assert.equal(result.ok, true);
  assert.match(result.output, /a\.txt/);
  assert.match(result.output, /subdir\//);
});

test("write_file cria arquivo", async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-home-"));

  const tool = tools.find((t) => t.name === "write_file");
  assert.ok(tool);

  const result = await tool.run({ path: "new.txt", content: "conteúdo" }, createTestContext(workspace, home));
  assert.equal(result.ok, true);
  assert.match(result.output, /escrito/);
  assert.equal(fs.readFileSync(path.join(workspace, "new.txt"), "utf8"), "conteúdo");
});

test("write_file faz backup", async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-home-"));
  const file = path.join(workspace, "existing.txt");
  fs.writeFileSync(file, "original");

  const tool = tools.find((t) => t.name === "write_file");
  assert.ok(tool);

  await tool.run({ path: "existing.txt", content: "novo" }, createTestContext(workspace, home));
  assert.equal(fs.readFileSync(file, "utf8"), "novo");

  // Verifica backup
  const backups = fs.readdirSync(path.join(home, "backups"));
  assert.ok(backups.length > 0);
});

test("run_command executa comando seguro", async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-home-"));

  const tool = tools.find((t) => t.name === "run_command");
  assert.ok(tool);

  const result = await tool.run({ command: "node --version" }, createTestContext(workspace, home));
  assert.equal(result.ok, true);
  assert.match(result.output, /exit 0/);
  assert.match(result.output, /v\d+\.\d+\.\d+/);
});

test("run_command bloqueia comando perigoso sem aprovação", async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-home-"));

  const tool = tools.find((t) => t.name === "run_command");
  assert.ok(tool);

  // rm -rf / is not in allow-list, so it gets "ask" and is denied without execution when not approved
  const result = await tool.run({ command: "rm -rf /" }, { workspace, home, approved: false });
  assert.equal(result.ok, false);
  assert.match(result.output, /não está na lista de permitidos/);
});