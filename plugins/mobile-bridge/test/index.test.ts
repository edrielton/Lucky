import { test } from "node:test";
import assert from "node:assert/strict";
import { tools } from "../index.ts";

test("tools exporta todas as ferramentas esperadas", () => {
  const expectedTools = [
    "termux_exec", "termux_screenshot", "termux_file_pull", "termux_file_push",
    "adb_shell", "adb_screencap", "adb_input_tap", "adb_input_swipe", "adb_input_text",
    "adb_file_pull", "adb_file_push", "device_info", "device_apps_list", "adb_logcat",
  ];
  for (const name of expectedTools) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool, `Ferramenta ${name} deve existir`);
    assert.ok(tool.parameters, `${name} deve ter parameters`);
    assert.ok(tool.risk, `${name} deve ter risk`);
    assert.ok(tool.permissions, `${name} deve ter permissions`);
  }
  assert.equal(tools.length, 14);
});

test("termux exec/screenshot tem mobile.termux", () => {
  for (const name of ["termux_exec", "termux_screenshot"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.ok(tool.permissions.includes("mobile.termux"));
  }
});

test("termux file tools tem mobile.file", () => {
  for (const name of ["termux_file_pull", "termux_file_push"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.ok(tool.permissions.includes("mobile.file"));
  }
});

test("adb shell/screencap/input/logcat tem mobile.adb", () => {
  for (const name of ["adb_shell", "adb_screencap", "adb_input_tap", "adb_input_swipe", "adb_input_text", "adb_logcat"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.ok(tool.permissions.includes("mobile.adb"));
  }
});

test("adb file tools tem mobile.file", () => {
  for (const name of ["adb_file_pull", "adb_file_push"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.ok(tool.permissions.includes("mobile.file"));
  }
});

test("device tools", () => {
  const names = ["device_info", "device_apps_list", "adb_logcat"];
  for (const name of names) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    if (name.startsWith("device_")) assert.ok(tool.permissions.includes("mobile.device"));
    if (name.startsWith("adb_")) assert.ok(tool.permissions.includes("mobile.adb"));
  }
});

test("file tools tem mobile.file", () => {
  for (const name of ["termux_file_pull", "termux_file_push", "adb_file_pull", "adb_file_push"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.ok(tool.permissions.includes("mobile.file"));
  }
});

test("input tools risk write_reversible", () => {
  for (const name of ["adb_input_tap", "adb_input_swipe", "adb_input_text"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.equal(tool.risk, "write_reversible");
    assert.ok(tool.permissions.includes("mobile.adb"));
  }
});

test("termux_exec estrutura", () => {
  const tool = tools.find((t) => t.name === "termux_exec");
  assert.ok(tool);
  assert.equal(tool.risk, "write_reversible");
  assert.ok(tool.permissions.includes("mobile.termux"));
  assert.ok(tool.parameters.properties.command);
  assert.ok(tool.parameters.properties.timeoutMs);
});

test("adb_input_swipe params", () => {
  const tool = tools.find((t) => t.name === "adb_input_swipe");
  assert.ok(tool);
  for (const p of ["x1", "y1", "x2", "y2", "durationMs"]) {
    assert.ok(tool.parameters.properties[p]);
  }
});