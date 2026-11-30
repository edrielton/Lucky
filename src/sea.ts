import path from "node:path";

// Comandos internos devem usar o Node normal do pacote, não exigir instalação externa.
const runtimeDirectory = path.dirname(process.execPath);
process.env.PATH = `${runtimeDirectory}${path.delimiter}${process.env.PATH ?? ""}`;

const originalEmitWarning = process.emitWarning;
process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
  if (String(warning).startsWith("SQLite is an experimental feature")) return;
  Reflect.apply(originalEmitWarning, process, [warning, ...args]);
}) as typeof process.emitWarning;

// Node 22.18 SEA ainda não aceita execArgv; filtre somente o warning já ocultado pela CLI normal.
async function runSea(): Promise<void> {
  const { main } = await import("./cli.ts");
  await main(process.execPath);
}
runSea().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
