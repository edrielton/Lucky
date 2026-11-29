import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { buildStateChanges, hashStateChanges, snapshotProject } from "./state.ts";

export interface PublicationOptions {
  originalRoot: string;
  baselineRoot: string;
  candidateRoot: string;
  expectedHash: string;
  backupRoot: string;
}

export interface PublicationResult {
  finalHash: string;
  files: string[];
}

interface PublicationEntry {
  path: string;
  original: string;
  candidate: string;
  backup: string;
  temporary: string;
  previous: string;
}

function directoryRoot(rootPath: string): string {
  const root = fs.realpathSync(path.resolve(rootPath));
  if (!fs.lstatSync(root).isDirectory()) throw new Error("As raízes da publicação precisam ser diretórios reais.");
  return root;
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function hashContent(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function regularTarget(root: string, relativePath: string): string {
  if (!relativePath || relativePath.includes("\\") || path.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) throw new Error(`Caminho de publicação inválido: ${relativePath}`);
  const parts = relativePath.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git" || part.toLowerCase() === "node_modules" || part.toLowerCase().startsWith(".env"))) {
    throw new Error(`Caminho de publicação bloqueado: ${relativePath}`);
  }
  let cursor = root;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    const stat = fs.lstatSync(cursor);
    if (stat.isSymbolicLink()) throw new Error(`Link simbólico bloqueado na publicação: ${relativePath}`);
    if (cursor !== path.join(root, ...parts) && !stat.isDirectory()) throw new Error(`Componente intermediário não é diretório: ${relativePath}`);
  }
  const target = path.join(root, ...parts);
  if (!isInside(root, target) || !fs.lstatSync(target).isFile()) throw new Error(`Destino não é um arquivo regular: ${relativePath}`);
  return target;
}

/** Promotes exactly the reviewed modify-only state, restoring originals on failure. */
export async function publishApprovedState(options: PublicationOptions): Promise<PublicationResult> {
  const originalRoot = directoryRoot(options.originalRoot);
  const baselineRoot = directoryRoot(options.baselineRoot);
  const candidateRoot = directoryRoot(options.candidateRoot);
  const changes = buildStateChanges(snapshotProject(baselineRoot), snapshotProject(candidateRoot));
  const finalHash = hashStateChanges(changes);
  if (finalHash !== options.expectedHash) throw new Error("Hash final divergente do estado candidato; publicação bloqueada.");
  if (changes.some((change) => change.beforeHash === null || change.afterHash === null)) {
    throw new Error("A publicação aceita somente modificações (modify); criação ou remoção é bloqueada.");
  }
  if (buildStateChanges(snapshotProject(baselineRoot), snapshotProject(originalRoot)).length !== 0) {
    throw new Error("O original mudou em relação à baseline; mudança concorrente bloqueada.");
  }

  const backupRoot = path.resolve(options.backupRoot);
  if ([originalRoot, baselineRoot, candidateRoot].some((root) => isInside(root, backupRoot))) {
    throw new Error("O backup precisa ficar fora do original, da baseline e do candidato.");
  }
  if (fs.existsSync(backupRoot)) throw new Error("O diretório de backup já existe; escolha um destino novo.");

  const entries: PublicationEntry[] = changes.map((change) => {
    const original = regularTarget(originalRoot, change.path);
    regularTarget(baselineRoot, change.path);
    const candidate = regularTarget(candidateRoot, change.path);
    return {
      path: change.path,
      original,
      candidate,
      backup: path.join(backupRoot, ...change.path.split("/")),
      temporary: path.join(path.dirname(original), `.lucky-${randomUUID()}.tmp`),
      previous: path.join(path.dirname(original), `.lucky-previous-${randomUUID()}.tmp`),
    };
  });

  fs.mkdirSync(backupRoot, { recursive: false });
  for (const [index, entry] of entries.entries()) {
    fs.mkdirSync(path.dirname(entry.backup), { recursive: true });
    fs.copyFileSync(entry.original, entry.backup, fs.constants.COPYFILE_EXCL);
    const mode = fs.lstatSync(entry.original).mode;
    regularTarget(candidateRoot, entry.path);
    regularTarget(originalRoot, entry.path);
    if (hashContent(fs.readFileSync(entry.original)) !== changes[index].beforeHash) {
      throw new Error(`O original mudou antes da transação; mudança concorrente bloqueada: ${entry.path}`);
    }
    const candidateContent = fs.readFileSync(entry.candidate);
    if (hashContent(candidateContent) !== changes[index].afterHash) {
      throw new Error(`O candidato divergiu do estado aprovado antes da transação: ${entry.path}`);
    }
    fs.writeFileSync(entry.temporary, candidateContent, { flag: "wx", mode });
  }

  let moved = 0;
  let completed = false;
  const restored = new Set<string>();
  try {
    for (const [index, entry] of entries.entries()) {
      regularTarget(originalRoot, entry.path);
      if (hashContent(fs.readFileSync(entry.original)) !== changes[index].beforeHash) {
        throw new Error(`O original mudou antes da promoção; mudança concorrente bloqueada: ${entry.path}`);
      }
      // Move the current file aside instead of overwriting a path that may have changed.
      fs.renameSync(entry.original, entry.previous);
      moved++;
      if (hashContent(fs.readFileSync(entry.previous)) !== changes[index].beforeHash) {
        throw new Error(`Edição concorrente detectada durante a promoção; restaurando sem sobrescrevê-la: ${entry.path}`);
      }
      regularTarget(candidateRoot, entry.path);
      if (hashContent(fs.readFileSync(entry.candidate)) !== changes[index].afterHash) {
        throw new Error(`O candidato divergiu do estado aprovado durante a transação: ${entry.path}`);
      }
      // Hard-link installation fails if a concurrent writer recreated the destination.
      fs.linkSync(entry.temporary, entry.original);
    }
    for (const [index, entry] of entries.entries()) {
      if (hashContent(fs.readFileSync(entry.previous)) !== changes[index].beforeHash) {
        throw new Error(`Edição concorrente detectada após a promoção; restaurando sem apagar o conteúdo divergente: ${entry.path}`);
      }
    }
    const publishedState: Record<string, string> = { ...snapshotProject(originalRoot) };
    for (const entry of entries) {
      for (const artifact of [entry.temporary, entry.previous]) {
        delete publishedState[path.relative(originalRoot, artifact).split(path.sep).join("/")];
      }
    }
    if (buildStateChanges(publishedState, snapshotProject(candidateRoot)).length !== 0) {
      throw new Error("A verificação pós-publicação divergiu do candidato; restaurando o original.");
    }
    completed = true;
    return { finalHash, files: changes.map((change) => change.path) };
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    for (let index = moved - 1; index >= 0; index--) {
      const entry = entries[index];
      try {
        if (fs.existsSync(entry.original)) {
          regularTarget(originalRoot, entry.path);
          if (hashContent(fs.readFileSync(entry.original)) !== changes[index].afterHash) {
            throw new Error(`Edição concorrente preservada em ${entry.path}; estado anterior mantido em ${entry.previous}`);
          }
          fs.rmSync(entry.original);
        }
        // Never overwrite a path recreated by a concurrent writer during rollback.
        fs.linkSync(entry.previous, entry.original);
        fs.rmSync(entry.previous);
        restored.add(entry.path);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length > 0) throw new AggregateError([error, ...rollbackErrors], "Falha na publicação e ao restaurar o original.");
    throw error;
  } finally {
    for (const temporary of entries.map((entry) => entry.temporary)) {
      try { fs.rmSync(temporary, { force: true }); } catch { /* backup remains for manual recovery */ }
    }
    for (const entry of entries) {
      if (!completed && !restored.has(entry.path)) continue;
      try { fs.rmSync(entry.previous, { force: true }); } catch { /* previous file remains for manual recovery */ }
    }
  }
}
