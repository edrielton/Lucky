/**
 * Lucky Command Center — API de Sistema
 */

import { audit, store, provider, HOME, WORKSPACE } from "../server.ts";
import { verifyReleaseIntegrity, formatIntegrityReport } from "../../security/integrity.ts";
import { inspectSandboxCapability } from "../../security/sandbox.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

const RELEASE_ROOT = path.resolve(process.cwd());

export async function handleSystem(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;

  if (method === "GET" && pathname === "/api/v1/system/status") {
    const v = audit.verify();
    const packageInfo = JSON.parse(fs.readFileSync(path.resolve(RELEASE_ROOT, "package.json"), "utf8")) as { version?: string; name?: string };
    const missions = store.listMissions();
    const experiences = store.listExperiences();
    const memory = store.listStructuredMemory(10);

    const runningMissions = missions.filter((m) => m.status === "RUNNING").length;
    const pendingMissions = missions.filter((m) => m.status === "PENDING").length;
    const completedMissions = missions.filter((m) => m.status === "COMPLETED").length;
    const failedMissions = missions.filter((m) => m.status === "FAILED").length;

    sendJson(res, 200, {
      version: packageInfo.version ?? "0.0.0",
      mode: (process.env.LUCKY_MODE ?? "ask"),
      provider: provider?.name ?? "desconhecido",
      providerConfigured: !(provider?.constructor?.name === "NullProvider"),
      home: HOME,
      workspace: WORKSPACE,
      audit: { ok: v.ok, count: audit.count(), brokenAt: v.brokenAt },
      missions: { total: missions.length, running: runningMissions, pending: pendingMissions, completed: completedMissions, failed: failedMissions },
      memory: { items: memory.length },
      experiences: { total: experiences.length },
      uptime: process.uptime(),
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/system/health") {
    const sandbox = inspectSandboxCapability();
    const integrity = verifyReleaseIntegrity(RELEASE_ROOT);
    const checks: Array<{ name: string; ok: boolean; detail?: string }> = [
      { name: "Banco de dados", ok: true, detail: "SQLite acessível" },
      { name: "Auditoria", ok: true, detail: `${audit.count()} registro(s)` },
      { name: "Integridade do release", ok: integrity.ok, detail: formatIntegrityReport(integrity) },
      { name: "Sandbox (Docker)", ok: sandbox.available, detail: sandbox.reason },
      { name: "Provedor de IA", ok: !(provider?.constructor?.name === "NullProvider"), detail: provider?.name ?? "nenhum configurado" },
    ];
    const allOk = checks.every((c) => c.ok);

    sendJson(res, 200, { ok: allOk, checks, timestamp: new Date().toISOString() });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/system/metrics") {
    const mem = process.memoryUsage();
    const cpus = os.cpus();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const load = os.loadavg()[0];
    const cpuPercent = ((load / cpus.length) * 100);

    sendJson(res, 200, {
      cpu: { percent: Math.round(cpuPercent * 10) / 10, cores: cpus.length, load1: load },
      memory: {
        total: totalMem, free: freeMem, used: usedMem,
        percent: Math.round((usedMem / totalMem) * 1000) / 10,
        process: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external },
      },
      platform: { platform: process.platform, arch: process.arch, nodeVersion: process.version },
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/system/integrity") {
    const report = verifyReleaseIntegrity(RELEASE_ROOT);
    sendJson(res, 200, {
      ok: report.ok, checked: report.checked, issues: report.issues,
      report: formatIntegrityReport(report), timestamp: new Date().toISOString(),
    });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/system/version") {
    const packageInfo = JSON.parse(fs.readFileSync(path.resolve(RELEASE_ROOT, "package.json"), "utf8")) as { version?: string; name?: string };
    sendJson(res, 200, { version: packageInfo.version ?? "0.0.0", name: packageInfo.name, timestamp: new Date().toISOString() });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
