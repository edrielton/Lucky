import fs from "node:fs";
import path from "node:path";

/** Usa o runtime normal ao lado do SEA; fora do pacote, conserva o Node atual. */
export function nodeRuntimePath(): string {
  const runtimeName = process.platform === "win32" ? "node.exe" : "node";
  const packaged = path.join(path.dirname(process.execPath), runtimeName);
  return fs.existsSync(packaged) ? packaged : process.execPath;
}
