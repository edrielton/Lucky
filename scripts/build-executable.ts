import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";

if (process.platform !== "linux" || process.arch !== "arm64") {
  throw new Error("Este build produz somente lucky-linux-arm64; use um host Linux ARM64.");
}
if (!/^22\.18\.\d+$/.test(process.versions.node)) {
  throw new Error(`O build SEA exige Node.js 22.18.x; recebido ${process.version}.`);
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
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: false });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} falhou com código ${result.status}.`);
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

for (const dependency of ["typescript", "@types", "undici-types"]) {
  fs.cpSync(path.join(root, "node_modules", dependency), path.join(releaseRoot, "node_modules", dependency), { recursive: true });
}

for (const file of ["package.json", "package-lock.json", "tsconfig.json", "README.md"]) {
  fs.copyFileSync(path.join(root, file), path.join(releaseRoot, file));
}
for (const directory of ["src", "test", "pc-extension", "bin"]) {
  fs.cpSync(path.join(root, directory), path.join(releaseRoot, directory), {
    recursive: true,
    filter: (entry) => !entry.includes(`${path.sep}node_modules${path.sep}`) && !entry.includes(`${path.sep}.superpowers${path.sep}`),
  });
}

const archive = path.join(dist, "lucky-0.3.0-linux-arm64.tar.gz");
run("tar", ["--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner", "-czf", archive, "-C", path.join(dist, "release"), "Lucky"]);
const hash = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
fs.writeFileSync(`${archive}.sha256`, `${hash}  ${path.basename(archive)}\n`);
console.log(`Pacote: ${archive}\nSHA-256: ${hash}`);
