import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export type ProjectSnapshot = Readonly<Record<string, string>>;

export interface StateChange {
  path: string;
  beforeHash: string | null;
  afterHash: string | null;
}

const EXCLUDED_DIRECTORIES = new Set([".git", "node_modules"]);
const EXCLUDED_FILES = new Set([".lucky-safety-baseline.json"]);
const portablePath = (filePath: string) => filePath.replaceAll("\\", "/");
const comparePaths = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const isSecretEnvFile = (name: string) => name.toLowerCase().startsWith(".env");
const isExcludedFile = (name: string) => EXCLUDED_FILES.has(name);
const hashFile = (filePath: string) => createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");

/** Captures hashes for the same eligible, regular-file universe copied to the sandbox. */
export function snapshotProject(root: string): ProjectSnapshot {
  const snapshot: Record<string, string> = {};
  const visit = (directory: string, relativeDirectory = "") => {
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => comparePaths(left.name, right.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      if (relativePath.includes("\\")) throw new Error(`Caminho não portátil no snapshot: ${relativePath}`);
      const absolutePath = path.join(directory, entry.name);
      const stat = fs.lstatSync(absolutePath);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (!EXCLUDED_DIRECTORIES.has(entry.name.toLowerCase()) && !isSecretEnvFile(entry.name)) {
          visit(absolutePath, relativePath);
        }
      } else if (stat.isFile() && !isSecretEnvFile(entry.name) && !isExcludedFile(entry.name)) {
        snapshot[relativePath] = hashFile(absolutePath);
      }
    }
  };
  visit(root);
  return snapshot;
}

function normalizeSnapshot(snapshot: ProjectSnapshot): Map<string, string> {
  const normalized = new Map<string, string>();
  for (const [filePath, hash] of Object.entries(snapshot)) {
    const portable = portablePath(filePath);
    if (normalized.has(portable)) throw new Error(`Caminhos POSIX ambíguos no snapshot: ${portable}`);
    normalized.set(portable, hash);
  }
  return normalized;
}

export function buildStateChanges(baseline: ProjectSnapshot, candidate: ProjectSnapshot): StateChange[] {
  const byPath = normalizeSnapshot(baseline);
  const candidateByPath = normalizeSnapshot(candidate);
  const changes = new Map<string, StateChange>();
  for (const [filePath, beforeHash] of byPath) {
    changes.set(filePath, { path: filePath, beforeHash, afterHash: null });
  }
  for (const [filePath, afterHash] of candidateByPath) {
    const beforeHash = byPath.get(filePath) ?? null;
    if (beforeHash === afterHash) {
      changes.delete(filePath);
    } else {
      changes.set(filePath, { path: filePath, beforeHash, afterHash });
    }
  }
  return [...changes.values()].sort((left, right) => comparePaths(left.path, right.path));
}

/** SHA-256 over canonical JSON: POSIX paths in lexical order and fixed field order. */
export function hashStateChanges(changes: StateChange[]): string {
  const canonical = changes
    .map(({ path: filePath, beforeHash, afterHash }) => ({ path: portablePath(filePath), beforeHash, afterHash }))
    .sort((left, right) => comparePaths(left.path, right.path));
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

/**
 * Hash de conteúdo arbitrário (string ou bytes)
 */
export function hashContent(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}
