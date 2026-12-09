import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SecurityPolicy } from "./policy.ts";

const COLLECTIONS = new Set(["searches", "artifacts", "experiments", "evaluations", "reports"]);
const MAX_JSON_BYTES = 1024 * 1024;

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sorted(value));
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) result[key] = sorted((value as Record<string, unknown>)[key]);
    return result;
  }
  return value;
}

export class ResearchStore {
  readonly root: string;
  private home: string;
  private policy = new SecurityPolicy();

  constructor(home: string) {
    this.home = path.resolve(home);
    if (!path.isAbsolute(this.home)) throw new Error("LUCKY_HOME deve ser absoluto.");
    fs.mkdirSync(this.home, { recursive: true, mode: 0o700 });
    this.assertDirectory(this.home);
    this.root = path.join(this.home, "research");
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    this.assertDirectory(this.root);
    if (process.platform !== "win32") fs.chmodSync(this.root, 0o700);
  }

  createRecord(collection: string, id: string = randomUUID()): { id: string; path: string } {
    this.policy.validateId(id);
    const parent = this.collectionPath(collection);
    const recordPath = path.join(parent, id);
    fs.mkdirSync(recordPath, { mode: 0o700 });
    this.assertDirectory(recordPath);
    return { id, path: recordPath };
  }

  recordPath(collection: string, id: string): string {
    this.policy.validateId(id);
    const record = path.join(this.collectionPath(collection), id);
    try { this.assertDirectory(record); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Registro de pesquisa não encontrado.");
      throw error;
    }
    return record;
  }

  resolveFile(collection: string, id: string, relativeFile: string): string {
    const root = this.recordPath(collection, id);
    const valid = this.policy.validateRelativeFile(relativeFile);
    const target = path.join(root, ...valid.split("/"));
    let cursor = root;
    for (const part of valid.split("/").slice(0, -1)) {
      cursor = path.join(cursor, part);
      if (fs.existsSync(cursor)) this.assertDirectory(cursor);
    }
    if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error("Link simbólico bloqueado no armazenamento de pesquisa.");
    return target;
  }

  locate(id: string): string {
    this.policy.validateId(id);
    const found: string[] = [];
    for (const collection of COLLECTIONS) {
      const parent = path.join(this.root, collection);
      if (fs.existsSync(parent)) this.assertDirectory(parent);
      const record = path.join(parent, id);
      if (fs.existsSync(record)) {
        this.recordPath(collection, id);
        found.push(collection);
      }
    }
    if (found.length === 0) throw new Error("Registro de pesquisa não encontrado.");
    if (found.length !== 1) throw new Error("Identificador de pesquisa ambíguo.");
    return found[0];
  }

  writeJson(collection: string, id: string, relativeFile: string, value: unknown): void {
    const file = this.resolveFile(collection, id, relativeFile);
    const parent = path.dirname(file);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    const data = canonicalJson(value) + "\n";
    if (Buffer.byteLength(data, "utf8") > MAX_JSON_BYTES) throw new Error("Registro JSON de pesquisa excede o limite.");
    fs.writeFileSync(file, data, { encoding: "utf8", mode: 0o600, flag: "wx" });
  }

  readJson<T>(collection: string, id: string, relativeFile: string): T {
    const file = this.resolveFile(collection, id, relativeFile);
    let stat: fs.Stats;
    try { stat = fs.lstatSync(file); } catch { throw new Error("Registro de pesquisa não encontrado."); }
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Registro de pesquisa não é um arquivo regular.");
    if (stat.size > MAX_JSON_BYTES) throw new Error("Registro JSON de pesquisa excede o limite.");
    try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch { throw new Error("JSON de pesquisa corrompido."); }
  }

  private collectionPath(collection: string): string {
    if (!COLLECTIONS.has(collection)) throw new Error("Coleção de pesquisa inválida.");
    const target = path.join(this.root, collection);
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
    this.assertDirectory(target);
    return target;
  }

  private assertDirectory(target: string): void {
    const stat = fs.lstatSync(target);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Diretório de pesquisa inválido ou link simbólico bloqueado.");
  }
}
