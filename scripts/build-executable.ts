import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";

const platform = process.platform;
const arch = process.arch;
const nodeVersion = process.versions.node;

// SEA requer que o host seja igual ao target; não faz cross-compile.
// Avisa se não for Linux ARM64 (plataforma principal suportada), mas não bloqueia.
const isPrimaryTarget = platform === "linux" && arch === "arm64";
const isSupportedNode = /^22\.18\.\d+$/.test(nodeVersion);

if (!isPrimaryTarget) {
  console.warn(`⚠ Build SEA rodando em ${platform}/${arch}. O binário resultante só funcionará nesta plataforma.`);
  console.warn(`  Para Linux ARM64, execute o build em host Linux ARM64 nativo.`);
}
if (!isSupportedNode) {
  console.warn(`⚠ Node.js ${nodeVersion} detectado. SEA testado com Node 22.18.x.`);
  console.warn(`  Continue por sua conta e risco; comportamentos inesperados podem ocorrer.`);
}

const root = process.cwd();
const dist = path.join(root, "dist");
const releaseRoot = path.join(dist, "release", "Lucky");
const executable = path.join(releaseRoot, "dist", "lucky");
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.dirname(executable), { recursive: true });

await build({
  entryPoints: [path.join(root, "src", "sea.ts")],
  outfile: path.join(dist, "lucky-sea.cjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  define: { "import.meta.url": JSON.stringify("file:///lucky-sea-entry.cjs") },
  logLevel: "info",
});

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { cwd: root, stdio: "pipe", shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const stderr = result.stderr?.toString().trim() || "(vazio)";
    const stdout = result.stdout?.toString().trim() || "(vazio)";
    throw new Error(`${command} ${args.join(" ")} falhou com código ${result.status}.\nstdout:\n${stdout}\nstderr:\n${stderr}`);
  }
}

run(process.execPath, ["--experimental-sea-config", path.join(root, "sea-config.json")]);
fs.copyFileSync(process.execPath, executable);
fs.chmodSync(executable, 0o755);
run(process.execPath, [
  path.join(root, "node_modules", "postject", "dist", "cli.js"),
  executable,
  "NODE_SEA_BLOB",
  path.join(dist, "sea-prep.blob"),
  "--sentinel-fuse",
  "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
]);
const runtime = path.join(releaseRoot, "dist", "node");
fs.copyFileSync(process.execPath, runtime);
fs.chmodSync(runtime, 0o755);

/* 
  SEA já inclui o runtime e dependências bundladas.
  Não copiamos node_modules para reduzir tamanho do release (~150MB economizados).
  Se precisar de TypeScript no runtime, use a instalação confiável do host via trustedDependenciesRoot.
*/

for (const file of ["package.json", "package-lock.json", "tsconfig.json", "README.md"]) {
  fs.copyFileSync(path.join(root, file), path.join(releaseRoot, file));
}
for (const directory of ["src", "test", "pc-extension", "bin"]) {
  fs.cpSync(path.join(root, directory), path.join(releaseRoot, directory), {
    recursive: true,
    filter: (entry) => !entry.includes(`${path.sep}node_modules${path.sep}`) && !entry.includes(`${path.sep}.superpowers${path.sep}`),
  });
}

// Nome do arquivo inclui plataforma/arch para rastreabilidade
const platformTag = `${platform}-${arch}`;
const archive = path.join(dist, `lucky-0.3.0-${platformTag}.tar.gz`);
run("tar", ["--sort=name", "--mtime=@0", "-czf", archive, "-C", path.join(dist, "release"), "Lucky"]);
const hash = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
fs.writeFileSync(`${archive}.sha256`, `${hash}  ${path.basename(archive)}\n`);
console.log(`Pacote: ${archive}\nSHA-256: ${hash}`);
if (!isPrimaryTarget) {
  console.log(`\n⚠ Este pacote é para ${platform}/${arch}. Para distribuir para Linux ARM64, faça o build nesse alvo.`);
}