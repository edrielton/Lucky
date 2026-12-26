/**
 * Lucky Agent — Ferramentas de Sistema e Processo
 *
 * Ferramentas para o agente gerenciar o próprio ambiente de execução:
 * - Informações do sistema (CPU, memória, disco, plataforma, uptime)
 * - Gerenciamento de processos (listar, iniciar, parar)
 * - Execução de comandos com controle de recursos
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { Tool, ToolResult, ToolContext } from "../types.ts";
import { resolveInside } from "../kernel/policy.ts";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });

/** Registro de processos iniciados pelo agente. */
const agentProcesses = new Map<string, { pid: number; command: string; started: string }>();

function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(2)} ${units[i]}`;
}

/** Envolve uma execução assíncrona capturando erros sem try/catch inline. */
async function safeRun(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  return fn().catch((e: unknown) => ({ ok: false, output: String(e) }));
}

/**
 * Informações do sistema (somente leitura).
 */
export const system_info: Tool = {
  name: "system_info",
  description: "Retorna informações do sistema onde o Lucky está rodando (CPU, memória, disco, plataforma, uptime).",
  parameters: obj({}, []),
  risk: "read",
  permissions: ["system.read"],
  async run() {
    const cpus = os.cpus();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const load = os.loadavg()[0];
    const cpuPercent = ((load / cpus.length) * 100);

    return {
      ok: true,
      output: `Sistema: ${os.platform()} ${os.arch()} (${os.type()} ${os.release()})\n` +
        `Node: ${process.version}\n` +
        `PID: ${process.pid}\n` +
        `Uptime: ${Math.floor(process.uptime())}s\n` +
        `CPU: ${cpus.length} core(s), ${cpuPercent.toFixed(1)}% carga média (1min)\n` +
        `Memória: ${formatBytes(usedMem)} usada / ${formatBytes(totalMem)} total (${((usedMem / totalMem) * 100).toFixed(1)}%)\n` +
        `Hostname: ${os.hostname()}`,
    };
  },
};

/**
 * Lista processos iniciados pelo agente (não processos do sistema).
 */
export const agent_processes: Tool = {
  name: "agent_processes",
  description: "Lista processos iniciados pelo agente Lucky (não do sistema operacional).",
  parameters: obj({}, []),
  risk: "read",
  permissions: ["system.read"],
  async run() {
    if (agentProcesses.size === 0) {
      return { ok: true, output: "Nenhum processo gerenciado pelo agente." };
    }
    const linhas = [...agentProcesses.entries()].map(([id, p]) =>
      `[${id}] PID ${p.pid} — ${p.command} (iniciado em ${p.started})`
    );
    return { ok: true, output: `Processos do agente:\n${linhas.join("\n")}` };
  },
};

/**
 * Inicia um processo em background (não bloqueia). Requer aprovação.
 */
export const start_process: Tool = {
  name: "start_process",
  description: "Inicia um processo em background no workspace. O agente acompanha o PID.",
  parameters: obj(
    { command: { type: "string", description: "Comando para iniciar" } },
    ["command"]
  ),
  risk: "irreversible",
  permissions: ["process.exec:workspace"],
  async run(args, ctx) {
    return safeRun(async () => {
      const command = String(args.command ?? "").trim();
      if (!command) return { ok: false, output: "Comando vazio." };
      const SHELL_META = /[;&|<>`$\n\r]/;
      if (SHELL_META.test(command)) {
        return { ok: false, output: "Metacaracteres de shell não são permitidos." };
      }
      const [cmd, ...cmdArgs] = command.split(/\s+/).filter(Boolean);
      const child = spawn(cmd, cmdArgs, {
        cwd: ctx.workspace,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.unref();
      const id = `proc-${Date.now().toString(36)}`;
      agentProcesses.set(id, { pid: child.pid ?? 0, command, started: new Date().toISOString() });
      return { ok: true, output: `Processo iniciado: ID=${id}, PID=${child.pid}, comando=${command}` };
    });
  },
};

/**
 * Para um processo iniciado pelo agente.
 */
export const stop_process: Tool = {
  name: "stop_process",
  description: "Para um processo previamente iniciado pelo agente.",
  parameters: obj(
    { id: { type: "string", description: "ID do processo (ex: proc-abc123)" } },
    ["id"]
  ),
  risk: "irreversible",
  permissions: ["process.exec:workspace"],
  async run(args) {
    return safeRun(async () => {
      const id = String(args.id ?? "").trim();
      const proc = agentProcesses.get(id);
      if (!proc) return { ok: false, output: `Processo ${id} não encontrado.` };
      process.kill(proc.pid);
      agentProcesses.delete(id);
      return { ok: true, output: `Processo ${id} (PID ${proc.pid}) finalizado.` };
    });
  },
};

/**
 * Espaço em disco do workspace e home.
 */
export const disk_usage: Tool = {
  name: "disk_usage",
  description: "Retorna uso de disco do workspace e home do Lucky.",
  parameters: obj({}, []),
  risk: "read",
  permissions: ["fs.read:workspace", "fs.read:home"],
  async run(args, ctx) {
    return safeRun(async () => {
      const wsUsed = getDirSize(ctx.workspace);
      const homeUsed = getDirSize(ctx.home);
      return {
        ok: true,
        output: `Workspace (${ctx.workspace}): ${formatBytes(wsUsed)}\nHome (${ctx.home}): ${formatBytes(homeUsed)}`,
      };
    });
  },
};

function getDirSize(dirPath: string): number {
  let size = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        size += getDirSize(fullPath);
      } else if (entry.isFile()) {
        try { size += fs.statSync(fullPath).size; } catch { /* ignore */ }
      }
    }
  } catch { /* ignore */ }
  return size;
}

export const systemTools: Tool[] = [system_info, agent_processes, start_process, stop_process, disk_usage];
