import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { publishApprovedState } from "../src/development/publication.ts";
import { buildStateChanges, hashStateChanges, snapshotProject } from "../src/development/state.ts";

function fixture() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-publication-"));
  const originalRoot = path.join(parent, "original");
  const baselineRoot = path.join(parent, "baseline");
  const candidateRoot = path.join(parent, "candidate");
  for (const root of [originalRoot, baselineRoot, candidateRoot]) {
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "lucky" }));
    fs.writeFileSync(path.join(root, "value.txt"), "old\n");
  }
  fs.writeFileSync(path.join(candidateRoot, "value.txt"), "new\n");
  return { parent, originalRoot, baselineRoot, candidateRoot, backupRoot: path.join(parent, "backup") };
}

function approvedHash(baselineRoot: string, candidateRoot: string): string {
  return hashStateChanges(buildStateChanges(snapshotProject(baselineRoot), snapshotProject(candidateRoot)));
}

test("promoção aplica somente o manifesto exato aprovado", async () => {
  const roots = fixture();
  const expectedHash = approvedHash(roots.baselineRoot, roots.candidateRoot);
  const result = await publishApprovedState({ ...roots, expectedHash });

  assert.equal(result.finalHash, expectedHash);
  assert.deepEqual(result.files, ["value.txt"]);
  assert.equal(fs.readFileSync(path.join(roots.originalRoot, "value.txt"), "utf8"), "new\n");
  assert.equal(fs.readFileSync(path.join(roots.backupRoot, "value.txt"), "utf8"), "old\n");
});

test("promoção rejeita hash divergente sem alterar o original", async () => {
  const roots = fixture();
  await assert.rejects(() => publishApprovedState({ ...roots, expectedHash: "0".repeat(64) }), /hash.*divergente/i);
  assert.equal(fs.readFileSync(path.join(roots.originalRoot, "value.txt"), "utf8"), "old\n");
});

test("promoção bloqueia mudança concorrente no original", async () => {
  const roots = fixture();
  fs.writeFileSync(path.join(roots.originalRoot, "value.txt"), "concurrent\n");
  await assert.rejects(() => publishApprovedState({ ...roots, expectedHash: approvedHash(roots.baselineRoot, roots.candidateRoot) }), /original.*baseline|concorrente/i);
  assert.equal(fs.readFileSync(path.join(roots.originalRoot, "value.txt"), "utf8"), "concurrent\n");
});

test("promoção bloqueia destino com symlink", async (t) => {
  const roots = fixture();
  const external = path.join(roots.parent, "external.txt");
  fs.writeFileSync(external, "external\n");
  fs.rmSync(path.join(roots.originalRoot, "value.txt"));
  fs.symlinkSync(external, path.join(roots.originalRoot, "value.txt"));
  t.after(() => fs.rmSync(external, { force: true }));

  await assert.rejects(() => publishApprovedState({ ...roots, expectedHash: approvedHash(roots.baselineRoot, roots.candidateRoot) }));
  assert.equal(fs.readFileSync(external, "utf8"), "external\n");
  assert.equal(fs.lstatSync(path.join(roots.originalRoot, "value.txt")).isSymbolicLink(), true);
});

test("falha na segunda renomeação restaura todos os arquivos", async () => {
  const roots = fixture();
  fs.writeFileSync(path.join(roots.originalRoot, "other.txt"), "other-old\n");
  fs.writeFileSync(path.join(roots.baselineRoot, "other.txt"), "other-old\n");
  fs.writeFileSync(path.join(roots.candidateRoot, "other.txt"), "other-new\n");
  const originalRename = fs.renameSync;
  let promoted = 0;
  let failed = false;
  fs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    if (!failed && path.dirname(String(newPath)) === roots.originalRoot) {
      promoted++;
      if (promoted === 2) {
        failed = true;
        throw new Error("falha forçada na segunda renomeação");
      }
    }
    originalRename(oldPath, newPath);
  }) as typeof fs.renameSync;
  try {
    await assert.rejects(
      () => publishApprovedState({ ...roots, expectedHash: approvedHash(roots.baselineRoot, roots.candidateRoot) }),
      /falha forçada|restaur/i,
    );
  } finally {
    fs.renameSync = originalRename;
  }

  assert.equal(fs.readFileSync(path.join(roots.originalRoot, "other.txt"), "utf8"), "other-old\n");
  assert.equal(fs.readFileSync(path.join(roots.originalRoot, "value.txt"), "utf8"), "old\n");
  assert.equal(fs.readdirSync(roots.originalRoot).some((name) => name.includes(".lucky-")), false);
});

test("promoção recusa criação ou remoção fora do formato modify", async () => {
  const roots = fixture();
  fs.writeFileSync(path.join(roots.candidateRoot, "created.txt"), "não aprovado\n");
  await assert.rejects(
    () => publishApprovedState({ ...roots, expectedHash: approvedHash(roots.baselineRoot, roots.candidateRoot) }),
    /somente modificações|modify|criação|remoção/i,
  );
  assert.equal(fs.existsSync(path.join(roots.originalRoot, "created.txt")), false);
});

test("promoção preserva edição do original feita imediatamente antes da renomeação", async () => {
  const roots = fixture();
  const originalPath = path.join(roots.originalRoot, "value.txt");
  const originalRename = fs.renameSync;
  let injected = false;
  fs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    if (!injected && (String(oldPath) === originalPath || String(newPath) === originalPath)) {
      injected = true;
      fs.writeFileSync(originalPath, "concurrent\n");
    }
    originalRename(oldPath, newPath);
  }) as typeof fs.renameSync;
  try {
    await assert.rejects(
      () => publishApprovedState({ ...roots, expectedHash: approvedHash(roots.baselineRoot, roots.candidateRoot) }),
      /concorrente|diverg/i,
    );
  } finally {
    fs.renameSync = originalRename;
  }

  assert.equal(injected, true);
  assert.equal(fs.readFileSync(originalPath, "utf8"), "concurrent\n");
});

test("promoção rejeita candidato alterado depois do hash e antes da transação", async () => {
  const roots = fixture();
  const expectedHash = approvedHash(roots.baselineRoot, roots.candidateRoot);
  const candidatePath = path.join(roots.candidateRoot, "value.txt");
  const originalCopy = fs.copyFileSync;
  let injected = false;
  fs.copyFileSync = ((source: fs.PathLike, destination: fs.PathLike, mode?: number) => {
    if (!injected && String(destination) === path.join(roots.backupRoot, "value.txt")) {
      injected = true;
      fs.writeFileSync(candidatePath, "tampered\n");
    }
    originalCopy(source, destination, mode);
  }) as typeof fs.copyFileSync;
  try {
    await assert.rejects(
      () => publishApprovedState({ ...roots, expectedHash }),
      /candidato|diverg/i,
    );
  } finally {
    fs.copyFileSync = originalCopy;
  }

  assert.equal(injected, true);
  assert.equal(fs.readFileSync(path.join(roots.originalRoot, "value.txt"), "utf8"), "old\n");
});

test("promoção preserva escrita por descriptor aberto depois da primeira revalidação", async () => {
  const roots = fixture();
  const originalPath = path.join(roots.originalRoot, "value.txt");
  const descriptor = fs.openSync(originalPath, "r+");
  const originalLink = fs.linkSync;
  let injected = false;
  fs.linkSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    if (!injected && String(newPath) === originalPath) {
      injected = true;
      fs.writeSync(descriptor, "concurrent\n", 0, "utf8");
    }
    originalLink(oldPath, newPath);
  }) as typeof fs.linkSync;
  try {
    await assert.rejects(
      () => publishApprovedState({ ...roots, expectedHash: approvedHash(roots.baselineRoot, roots.candidateRoot) }),
      /concorrente|diverg/i,
    );
  } finally {
    fs.linkSync = originalLink;
    fs.closeSync(descriptor);
  }

  assert.equal(injected, true);
  assert.equal(fs.readFileSync(originalPath, "utf8"), "concurrent\n");
});
