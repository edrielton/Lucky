import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import type { Tool, PluginInstance, PluginContext, PluginCommand, PluginHook } from "../../src/plugins/types.ts";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });

/** Contexto de conexão móvel. */
interface MobileConnection {
  type: "termux" | "adb";
  host: string;
  port: number;
  user?: string;
  keyPath?: string;
  timeoutMs: number;
}

/** Executa comando via SSH (Termux). */
async function sshExec(conn: MobileConnection, command: string, timeoutMs = 30_000): Promise<{ ok: boolean; output: string; code: number }> {
  if (conn.type !== "termux") return { ok: false, output: "Não é conexão Termux", code: -1 };
  if (!conn.user || !conn.host) return { ok: false, output: "Configuração SSH incompleta", code: -1 };

  const args = [
    "-o", "StrictHostKeyChecking=no",
    "-o", "UserKnownHostsFile=/dev/null",
    "-o", `ConnectTimeout=${Math.ceil(conn.timeoutMs / 1000)}`,
    "-p", String(conn.port),
    `${conn.user}@${conn.host}`,
    command,
  ];
  if (conn.keyPath) args.unshift("-i", conn.keyPath);

  return new Promise((resolve) => {
    const child = execFile("ssh", args, { timeout: timeoutMs });
    let output = "";
    child.stdout?.on("data", (d) => (output += d.toString()));
    child.stderr?.on("data", (d) => (output += d.toString()));
    child.on("close", (code) => resolve({ ok: code === 0, output: output.trim(), code: code ?? -1 }));
    child.on("error", (err) => resolve({ ok: false, output: err.message, code: -1 }));
  });
}

/** Executa comando ADB. */
async function adbExec(conn: MobileConnection, command: string, timeoutMs = 30_000): Promise<{ ok: boolean; output: string; code: number }> {
  if (conn.type !== "adb") return { ok: false, output: "Não é conexão ADB", code: -1 };

  const args = ["-s", `${conn.host}:${conn.port}`, ...command.split(" ")];

  return new Promise((resolve) => {
    const child = execFile("adb", args, { timeout: timeoutMs });
    let output = "";
    child.stdout?.on("data", (d) => (output += d.toString()));
    child.stderr?.on("data", (d) => (output += d.toString()));
    child.on("close", (code) => resolve({ ok: code === 0, output: output.trim(), code: code ?? -1 }));
    child.on("error", (err) => resolve({ ok: false, output: err.message, code: -1 }));
  });
}

/** Cria conexão a partir da configuração do plugin. */
function createConnection(ctx: PluginContext): MobileConnection {
  const cfg = ctx.config as Record<string, unknown>;
  const type = (cfg.connectionType ?? "termux") as "termux" | "adb";

  if (type === "termux") {
    return {
      type: "termux",
      host: String(cfg.termuxHost ?? "192.168.1.100"),
      port: Number(cfg.termuxPort ?? 8022),
      user: String(cfg.termuxUser ?? "u0_a123"),
      keyPath: cfg.termuxKeyPath ? String(cfg.termuxKeyPath) : undefined,
      timeoutMs: Number(cfg.connectionTimeoutMs ?? 10_000),
    };
  }

  return {
    type: "adb",
    host: String(cfg.adbHost ?? "192.168.1.100"),
    port: Number(cfg.adbPort ?? 5555),
    timeoutMs: Number(cfg.connectionTimeoutMs ?? 10_000),
  };
}

/** Ferramentas do plugin mobile-bridge. */
export const tools: Tool[] = [
  // ============================================================
  // TERMUX / SSH
  // ============================================================
  {
    name: "termux_exec",
    description: "Executa comando no Termux via SSH. Requer servidor SSH rodando no Android (Termux: pkg install openssh).",
    parameters: obj({
      command: { type: "string", description: "Comando a executar" },
      timeoutMs: { type: "number", default: 30_000 },
    }, ["command"]),
    risk: "write_reversible",
    permissions: ["mobile.termux"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "termux") return { ok: false, output: "Configurado para ADB, não Termux", code: -1 };
      const r = await sshExec(conn, String(args.command), Number(args.timeoutMs));
      return { ok: r.ok, output: r.output, code: r.code };
    },
  },

  {
    name: "termux_screenshot",
    description: "Captura screenshot via Termux (termux-api: termux-screenshot).",
    parameters: obj({
      path: { type: "string", description: "Caminho do arquivo PNG no dispositivo" },
      quality: { type: "number", default: 90 },
    }, ["path"]),
    risk: "read",
    permissions: ["mobile.termux"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "termux") return { ok: false, output: "Configurado para ADB" };
      const devicePath = String(args.path);
      const quality = Number(args.quality ?? 90);
      const cmd = `termux-screenshot -p ${devicePath} -q ${quality}`;
      const r = await sshExec(conn, cmd);
      return { ok: r.ok, output: r.ok ? `Screenshot salvo em ${devicePath}` : r.output, code: r.code };
    },
  },

  {
    name: "termux_file_pull",
    description: "Baixa arquivo do dispositivo via SCP (requer Termux SSH).",
    parameters: obj({
      remotePath: { type: "string", description: "Caminho no dispositivo" },
      localPath: { type: "string", description: "Caminho local para salvar" },
    }, ["remotePath", "localPath"]),
    risk: "read",
    permissions: ["mobile.file"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "termux") return { ok: false, output: "Configurado para ADB" };
      const remote = String(args.remotePath);
      const local = path.resolve(ctx.workspace, String(args.localPath));
      fs.mkdirSync(path.dirname(local), { recursive: true });

      return new Promise((resolve) => {
        const argsScp = [
          "-o", "StrictHostKeyChecking=no",
          "-o", "UserKnownHostsFile=/dev/null",
          "-P", String(conn.port),
        ];
        if (conn.keyPath) argsScp.push("-i", conn.keyPath);
        argsScp.push(`${conn.user}@${conn.host}:${remote}`, local);

        const child = execFile("scp", argsScp, { timeout: 60_000 });
        let output = "";
        child.stdout?.on("data", (d) => (output += d.toString()));
        child.stderr?.on("data", (d) => (output += d.toString()));
        child.on("close", (code) => resolve({ ok: code === 0, output: code === 0 ? `Arquivo baixado para ${local}` : output, code: code ?? -1 }));
        child.on("error", (err) => resolve({ ok: false, output: err.message, code: -1 }));
      });
    },
  },

  {
    name: "termux_file_push",
    description: "Envia arquivo para dispositivo via SCP.",
    parameters: obj({
      localPath: { type: "string", description: "Caminho local do arquivo" },
      remotePath: { type: "string", description: "Caminho de destino no dispositivo" },
    }, ["localPath", "remotePath"]),
    risk: "write_reversible",
    permissions: ["mobile.file"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "termux") return { ok: false, output: "Configurado para ADB" };
      const local = path.resolve(ctx.workspace, String(args.localPath));
      if (!fs.existsSync(local)) return { ok: false, output: "Arquivo local não existe", code: -1 };
      const remote = String(args.remotePath);

      return new Promise((resolve) => {
        const argsScp = [
          "-o", "StrictHostKeyChecking=no",
          "-o", "UserKnownHostsFile=/dev/null",
          "-P", String(conn.port),
        ];
        if (conn.keyPath) argsScp.push("-i", conn.keyPath);
        argsScp.push(local, `${conn.user}@${conn.host}:${remote}`);

        const child = execFile("scp", argsScp, { timeout: 60_000 });
        let output = "";
        child.stdout?.on("data", (d) => (output += d.toString()));
        child.stderr?.on("data", (d) => (output += d.toString()));
        child.on("close", (code) => resolve({ ok: code === 0, output: code === 0 ? `Arquivo enviado para ${remote}` : output, code: code ?? -1 }));
        child.on("error", (err) => resolve({ ok: false, output: err.message, code: -1 }));
      });
    },
  },

  // ============================================================
  // ADB
  // ============================================================
  {
    name: "adb_shell",
    description: "Executa comando shell via ADB (adb shell).",
    parameters: obj({
      command: { type: "string", description: "Comando shell" },
      timeoutMs: { type: "number", default: 30_000 },
    }, ["command"]),
    risk: "write_reversible",
    permissions: ["mobile.adb"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Configurado para Termux" };
      const r = await adbExec(conn, `shell ${String(args.command)}`, Number(args.timeoutMs));
      return { ok: r.ok, output: r.output, code: r.code };
    },
  },

  {
    name: "adb_screencap",
    description: "Captura screenshot via ADB (adb exec-out screencap -p).",
    parameters: obj({
      localPath: { type: "string", description: "Caminho local para salvar PNG" },
    }, ["localPath"]),
    risk: "read",
    permissions: ["mobile.adb"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Configurado para Termux" };
      const local = path.resolve(ctx.workspace, String(args.localPath));
      fs.mkdirSync(path.dirname(local), { recursive: true });

      return new Promise((resolve) => {
        const child = execFile("adb", ["-s", `${conn.host}:${conn.port}`, "exec-out", "screencap", "-p"], { timeout: 30_000 });
        const chunks: Buffer[] = [];
        child.stdout?.on("data", (d) => chunks.push(d));
        child.stderr?.on("data", (d) => console.error(d.toString()));
        child.on("close", (code) => {
          if (code === 0 && chunks.length > 0) {
            fs.writeFileSync(local, Buffer.concat(chunks));
            resolve({ ok: true, output: `Screenshot salvo em ${local}`, code: 0 });
          } else {
            resolve({ ok: false, output: `Falha screencap (code ${code})`, code: code ?? -1 });
          }
        });
        child.on("error", (err) => resolve({ ok: false, output: err.message, code: -1 }));
      });
    },
  },

  {
    name: "adb_input_tap",
    description: "Simula toque na tela via ADB (adb shell input tap x y).",
    parameters: obj({
      x: { type: "number" },
      y: { type: "number" },
    }, ["x", "y"]),
    risk: "write_reversible",
    permissions: ["mobile.adb"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Configurado para Termux" };
      const x = Number(args.x);
      const y = Number(args.y);
      const r = await adbExec(conn, `shell input tap ${x} ${y}`);
      return { ok: r.ok, output: r.ok ? `Tap em ${x},${y}` : r.output, code: r.code };
    },
  },

  {
    name: "adb_input_swipe",
    description: "Simula swipe via ADB (adb shell input swipe x1 y1 x2 y2 [duration]).",
    parameters: obj({
      x1: { type: "number" },
      y1: { type: "number" },
      x2: { type: "number" },
      y2: { type: "number" },
      durationMs: { type: "number", default: 300 },
    }, ["x1", "y1", "x2", "y2"]),
    risk: "write_reversible",
    permissions: ["mobile.adb"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Configurado para Termux" };
      const x1 = Number(args.x1);
      const y1 = Number(args.y1);
      const x2 = Number(args.x2);
      const y2 = Number(args.y2);
      const duration = Number(args.durationMs);
      const r = await adbExec(conn, `shell input swipe ${x1} ${y1} ${x2} ${y2} ${duration}`);
      return { ok: r.ok, output: r.ok ? `Swipe ${x1},${y1} -> ${x2},${y2}` : r.output, code: r.code };
    },
  },

  {
    name: "adb_input_text",
    description: "Digita texto via ADB (adb shell input text).",
    parameters: obj({
      text: { type: "string" },
    }, ["text"]),
    risk: "write_reversible",
    permissions: ["mobile.adb"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Configurado para Termux" };
      // Escape para shell ADB: espaços -> %s, aspas -> \"
      const escaped = String(args.text).replace(/ /g, "%s").replace(/"/g, '\\"');
      const r = await adbExec(conn, `shell input text "${escaped}"`);
      return { ok: r.ok, output: r.ok ? "Texto digitado" : r.output, code: r.code };
    },
  },

  {
    name: "adb_file_pull",
    description: "Baixa arquivo do dispositivo via ADB (adb pull).",
    parameters: obj({
      remotePath: { type: "string" },
      localPath: { type: "string" },
    }, ["remotePath", "localPath"]),
    risk: "read",
    permissions: ["mobile.file"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Configurado para Termux" };
      const remote = String(args.remotePath);
      const local = path.resolve(ctx.workspace, String(args.localPath));
      fs.mkdirSync(path.dirname(local), { recursive: true });

      return new Promise((resolve) => {
        const child = execFile("adb", ["-s", `${conn.host}:${conn.port}`, "pull", remote, local], { timeout: 60_000 });
        let output = "";
        child.stdout?.on("data", (d) => (output += d.toString()));
        child.stderr?.on("data", (d) => (output += d.toString()));
        child.on("close", (code) => resolve({ ok: code === 0, output: code === 0 ? `Arquivo baixado para ${local}` : output, code: code ?? -1 }));
        child.on("error", (err) => resolve({ ok: false, output: err.message, code: -1 }));
      });
    },
  },

  {
    name: "adb_file_push",
    description: "Envia arquivo para dispositivo via ADB (adb push).",
    parameters: obj({
      localPath: { type: "string" },
      remotePath: { type: "string" },
    }, ["localPath", "remotePath"]),
    risk: "write_reversible",
    permissions: ["mobile.file"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Configurado para Termux" };
      const local = path.resolve(ctx.workspace, String(args.localPath));
      if (!fs.existsSync(local)) return { ok: false, output: "Arquivo local não existe" };
      const remote = String(args.remotePath);

      return new Promise((resolve) => {
        const child = execFile("adb", ["-s", `${conn.host}:${conn.port}`, "push", local, remote], { timeout: 60_000 });
        let output = "";
        child.stdout?.on("data", (d) => (output += d.toString()));
        child.stderr?.on("data", (d) => (output += d.toString()));
        child.on("close", (code) => resolve({ ok: code === 0, output: code === 0 ? `Arquivo enviado para ${remote}` : output, code: code ?? -1 }));
        child.on("error", (err) => resolve({ ok: false, output: err.message, code: -1 }));
      });
    },
  },

  // ============================================================
  // DEVICE INFO
  // ============================================================
  {
    name: "device_info",
    description: "Obtém informações do dispositivo (bateria, CPU, memória, armazenamento, rede).",
    parameters: obj({}, []),
    risk: "read",
    permissions: ["mobile.device"],
    async run(_args, ctx) {
      const conn = createConnection(ctx);
      const info: Record<string, unknown> = { type: conn.type };

      if (conn.type === "termux") {
        const r = await sshExec(conn, `cat /proc/meminfo && cat /proc/cpuinfo && cat /sys/class/power_supply/battery/capacity 2>/dev/null && termux-battery-status 2>/dev/null && termux-wifi-connectioninfo 2>/dev/null`, 20_000);
        info.raw = r.output;
        info.ok = r.ok;
      } else {
        const r1 = await adbExec(conn, "shell cat /proc/meminfo");
        const r2 = await adbExec(conn, "shell cat /proc/cpuinfo");
        const r3 = await adbExec(conn, "shell dumpsys battery");
        const r4 = await adbExec(conn, "shell dumpsys wifi");
        info.meminfo = r1.ok ? r1.output : "failed";
        info.cpuinfo = r2.ok ? r2.output : "failed";
        info.battery = r3.ok ? r3.output : "failed";
        info.wifi = r4.ok ? r4.output : "failed";
        info.ok = r1.ok && r2.ok && r3.ok;
      }
      return { ok: true, output: JSON.stringify(info, null, 2) };
    },
  },

  {
    name: "device_apps_list",
    description: "Lista pacotes instalados (adb shell pm list packages).",
    parameters: obj({
      filter: { type: "string", description: "Filtro opcional" },
      system: { type: "boolean", default: false },
    }, []),
    risk: "read",
    permissions: ["mobile.device"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Requer ADB" };
      const filter = String(args.filter ?? "");
      const system = args.system ? "-s" : "-3";
      const cmd = `shell pm list packages ${system} ${filter ? `| grep ${filter}` : ""}`;
      const r = await adbExec(conn, cmd);
      return { ok: r.ok, output: r.output, code: r.code };
    },
  },

  {
    name: "adb_logcat",
    description: "Captura logcat (últimas N linhas).",
    parameters: obj({
      lines: { type: "number", default: 100 },
      filter: { type: "string", description: "Filtro de tag (ex: '*:E' para errors)" },
    }, []),
    risk: "read",
    permissions: ["mobile.adb"],
    async run(args, ctx) {
      const conn = createConnection(ctx);
      if (conn.type !== "adb") return { ok: false, output: "Requer ADB" };
      const lines = Number(args.lines ?? 100);
      const filter = String(args.filter ?? "");
      const cmd = `logcat -d -t ${lines} ${filter}`;
      const r = await adbExec(conn, `shell ${cmd}`);
      return { ok: r.ok, output: r.output, code: r.code };
    },
  },
];

/** Inicialização. */
export const initialize = async (context: PluginContext): Promise<void> => {
  context.logger.info("mobile-bridge plugin inicializado", {
    tools: tools.length,
    config: context.config,
  });

  // Verifica dependências
  const checkCmd = async (cmd: string) => {
    try {
      await import("node:child_process").then(({ execFile }) =>
        new Promise<void>((resolve) => {
          require("node:child_process").execFile(cmd, ["--version"], { timeout: 5000 }, () => resolve());
        })
      );
    } catch {
      context.logger.warn(`Dependência ausente: ${cmd}`);
    }
  };

  await checkCmd("adb");
  await checkCmd("ssh");
  await checkCmd("scp");
};

/** Finalização. */
export const shutdown = async (context: PluginContext): Promise<void> => {
  context.logger.info("mobile-bridge plugin finalizado");
};

/** Exportações. */
export const exports = { tools };