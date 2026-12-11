import { test } from "node:test";
import assert from "node:assert/strict";
import { detectDisplayServer, commandExists, tools } from "../index.ts";

test("detectDisplayServer retorna wayland/x11/unknown", () => {
  const result = detectDisplayServer();
  assert.ok(["wayland", "x11", "unknown"].includes(result));
});

test("commandExists detecta comandos existentes", async () => {
  assert.ok(await commandExists("ls"));
  assert.ok(await commandExists("node"));
  assert.ok(!await commandExists("comando_que_nao_existe_xyz_123"));
});

test("tools exporta todas as ferramentas esperadas", () => {
  const expectedTools = [
    "screenshot",
    "window_list",
    "window_focus",
    "keyboard_type",
    "mouse_click",
    "mouse_move",
    "clipboard_read",
    "clipboard_write",
    "browser_navigate",
    "browser_screenshot",
    "browser_click",
    "browser_eval",
    "process_list",
    "process_kill",
  ];

  for (const name of expectedTools) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool, `Ferramenta ${name} deve existir`);
    assert.ok(tool.parameters, `${name} deve ter parameters`);
    assert.ok(tool.risk, `${name} deve ter risk`);
    assert.ok(tool.permissions, `${name} deve ter permissions`);
  }
  assert.equal(tools.length, expectedTools.length);
});

test("screenshot tool tem estrutura correta", () => {
  const tool = tools.find((t) => t.name === "screenshot");
  assert.ok(tool);
  assert.equal(tool.risk, "read");
  assert.deepEqual(tool.permissions, ["desktop.screenshot"]);
  assert.ok(tool.parameters.properties.path);
  assert.ok(tool.parameters.properties.region);
  assert.ok(tool.parameters.properties.monitor);
});

test("browser tools requerem playwright permission", () => {
  const browserTools = tools.filter((t) => t.name.startsWith("browser_"));
  for (const tool of browserTools) {
    assert.ok(tool.permissions.includes("desktop.browser"), `${tool.name} deve ter desktop.browser`);
    assert.equal(tool.risk, "write_reversible");
  }
});

test("input tools têm risk write_reversible", () => {
  const inputTools = ["keyboard_type", "mouse_click", "mouse_move"];
  for (const name of inputTools) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.equal(tool.risk, "write_reversible");
    assert.ok(tool.permissions.includes("desktop.input.simulate"));
  }
});

test("clipboard tools têm permissions corretas", () => {
  const read = tools.find((t) => t.name === "clipboard_read");
  const write = tools.find((t) => t.name === "clipboard_write");
  assert.ok(read);
  assert.ok(write);
  assert.equal(read.risk, "read");
  assert.equal(write.risk, "write_reversible");
  assert.ok(read.permissions.includes("desktop.clipboard"));
  assert.ok(write.permissions.includes("desktop.clipboard"));
});

test("process tools", () => {
  const list = tools.find((t) => t.name === "process_list");
  const kill = tools.find((t) => t.name === "process_kill");
  assert.ok(list);
  assert.ok(kill);
  assert.equal(list.risk, "read");
  assert.equal(kill.risk, "irreversible");
  assert.ok(kill.permissions.includes("desktop.process"));
});