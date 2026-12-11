import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import type { Tool, PluginInstance, PluginContext, PluginCommand, PluginHook } from "../../src/plugins/types.ts";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });

/** Executa comando com timeout. */
async function exec(cmd: string, timeoutMs = 30_000): Promise<{ ok: boolean; output: string; code: number }> {
  return new Promise((resolve) => {
    const child = execFile("bash", ["-c", cmd], { timeout });
    let output = "";
    child.stdout?.on("data", (d) => (output += d.toString()));
    child.stderr?.on("data", (d) => (output += d.toString()));
    child.on("close", (code) => resolve({ ok: code === 0, output: output.trim(), code: code ?? -1 }));
    child.on("error", (err) => resolve({ ok: false, output: err.message, code: -1 }));
  });
}

/** Gera unit file systemd para lucky-evolution. */
function generateEvolutionUnit(config: Record<string, unknown>): string {
  const workDir = String(config.workDir ?? "/opt/lucky");
  const user = String(config.user ?? "lucky");
  const envFile = String(config.envFile ?? "/opt/lucky/.env");
  const composeFile = String(config.composeFile ?? "/opt/lucky/docker-compose.yml");
  const restart = String(config.restart ?? "unless-stopped");

  return `[Unit]
Description=Lucky Evolução Contínua 24h
After=docker.service network-online.target
Requires=docker.service
Wants=network-online.target

[Service]
Type=simple
User=${user}
WorkingDirectory=${workDir}
EnvironmentFile=-${envFile}
ExecStart=/usr/bin/docker compose -f ${composeFile} up --abort-on-container-exit
ExecStop=/usr/bin/docker compose -f ${composeFile} down
Restart=${restart}
RestartSec=10
TimeoutStartSec=300
TimeoutStopSec=60

# Logs
StandardOutput=journal
StandardError=journal
SyslogIdentifier=lucky-evolution

[Install]
WantedBy=multi-user.target
`;
}

/** Gera unit file systemd para lucky-bridge (HTTP API). */
function generateBridgeUnit(config: Record<string, unknown>): string {
  const workDir = String(config.workDir ?? "/opt/lucky");
  const user = String(config.user ?? "lucky");
  const envFile = String(config.envFile ?? "/opt/lucky/.env");
  const port = Number(config.bridgePort ?? 3000);

  return `[Unit]
Description=Lucky Bridge HTTP API
After=lucky-evolution.service
Requires=lucky-evolution.service

[Service]
Type=simple
User=${user}
WorkingDirectory=${workDir}
EnvironmentFile=-${envFile}
ExecStart=/usr/bin/docker compose -f ${workDir}/docker-compose.yml run --rm lucky bridge
Environment=PORT=${port}
Restart=unless-stopped
RestartSec=5

StandardOutput=journal
StandardError=journal
SyslogIdentifier=lucky-bridge

[Install]
WantedBy=multi-user.target
`;
}

/** Ferramentas do plugin orchestration. */
export const tools: Tool[] = [
  // ============================================================
  // SYSTEMD MANAGEMENT
  // ============================================================
  {
    name: "systemd_install",
    description: "Instala unit files systemd para lucky-evolution e lucky-bridge.",
    parameters: obj({
      workDir: { type: "string", default: "/opt/lucky" },
      user: { type: "string", default: "lucky" },
      envFile: { type: "string", default: "/opt/lucky/.env" },
      composeFile: { type: "string", default: "/opt/lucky/docker-compose.yml" },
      installBridge: { type: "boolean", default: true },
      enable: { type: "boolean", default: true },
      start: { type: "boolean", default: false },
    }, []),
    risk: "write_reversible",
    permissions: ["orchestration.systemd"],
    async run(args, ctx) {
      const workDir = String(args.workDir);
      const user = String(args.user);
      const envFile = String(args.envFile);
      const composeFile = String(args.composeFile);
      const installBridge = Boolean(args.installBridge);
      const enable = Boolean(args.enable);
      const start = Boolean(args.start);

      // Gera unit files
      const config = { workDir, user, envFile, composeFile, bridgePort: 3000 };
      const evolutionUnit = generateEvolutionUnit(config);
      const bridgeUnit = generateBridgeUnit(config);

      const systemdDir = "/etc/systemd/system";
      fs.mkdirSync(systemdDir, { recursive: true });

      fs.writeFileSync(path.join(systemdDir, "lucky-evolution.service"), evolutionUnit);
      let output = "Instalado: lucky-evolution.service";

      if (Boolean(args.installBridge)) {
        fs.writeFileSync(path.join(systemdDir, "lucky-bridge.service"), bridgeUnit);
        output += "\nInstalado: lucky-bridge.service";
      }

      // Recarrega systemd
      const r1 = await exec("systemctl daemon-reload");
      if (!r1.ok) return { ok: false, output: `daemon-reload falhou: ${r1.output}` };

      if (enable) {
        const r2 = await exec("systemctl enable lucky-evolution.service");
        if (!r2.ok) return { ok: false, output: `enable evolution falhou: ${r2.output}` };
        if (Boolean(args.installBridge)) {
          const r3 = await exec("systemctl enable lucky-bridge.service");
          if (!r3.ok) return { ok: false, output: `enable bridge falhou: ${r3.output}` };
        }
        output += "\nServiços habilitados";
      }

      if (start) {
        const r4 = await exec("systemctl start lucky-evolution.service");
        if (!r4.ok) return { ok: false, output: `start evolution falhou: ${r4.output}` };
        if (Boolean(args.installBridge)) {
          const r5 = await exec("systemctl start lucky-bridge.service");
          if (!r5.ok) return { ok: false, output: `start bridge falhou: ${r5.output}` };
        }
        output += "\nServiços iniciados";
      }

      return { ok: true, output };
    },
  },

  {
    name: "systemd_status",
    description: "Verifica status dos serviços systemd do Lucky.",
    parameters: obj({}, []),
    risk: "read",
    permissions: ["orchestration.systemd"],
    async run(_args, _ctx) {
      const r1 = await exec("systemctl is-active lucky-evolution.service");
      const r2 = await exec("systemctl is-enabled lucky-evolution.service");
      const r3 = await exec("systemctl is-active lucky-bridge.service");
      const r4 = await exec("systemctl is-enabled lucky-bridge.service");
      const r5 = await exec("systemctl status lucky-evolution.service --no-pager -l");
      const r6 = await exec("systemctl status lucky-bridge.service --no-pager -l");

      return {
        ok: true,
        output: JSON.stringify({
          evolution: { active: r1.output.trim(), enabled: r2.output.trim() },
          bridge: { active: r3.output.trim(), enabled: r4.output.trim() },
          details: { evolution: r5.output, bridge: r6.output },
        }, null, 2),
      };
    },
  },

  {
    name: "systemd_logs",
    description: "Obtém logs do journalctl para serviços Lucky.",
    parameters: obj({
      service: { type: "string", enum: ["evolution", "bridge", "both"], default: "both" },
      lines: { type: "number", default: 100 },
      since: { type: "string", description: "Ex: '1 hour ago', '2024-01-01'" },
    }, []),
    risk: "read",
    permissions: ["orchestration.systemd"],
    async run(args, _ctx) {
      const service = String(args.service);
      const lines = Number(args.lines ?? 100);
      const since = args.since ? `--since "${args.since}"` : "";

      const services = service === "both" ? ["lucky-evolution", "lucky-bridge"] : [service === "evolution" ? "lucky-evolution" : "lucky-bridge"];
      let output = "";

      for (const svc of services) {
        const cmd = `journalctl -u ${svc} -n ${lines} ${since} --no-pager`;
        const r = await exec(cmd);
        output += `=== ${svc} ===\n${r.output}\n\n`;
      }

      return { ok: true, output };
    },
  },

  {
    name: "systemd_restart",
    description: "Reinicia serviços Lucky.",
    parameters: obj({
      service: { type: "string", enum: ["evolution", "bridge", "both"], default: "both" },
    }, []),
    risk: "write_reversible",
    permissions: ["orchestration.systemd"],
    async run(args, _ctx) {
      const service = String(args.service);
      const services = service === "both" ? ["lucky-evolution", "lucky-bridge"] : [service === "evolution" ? "lucky-evolution" : "lucky-bridge"];
      let output = "";

      for (const svc of services) {
        const r = await exec(`systemctl restart ${svc}`);
        output += `${svc}: ${r.ok ? "reiniciado" : `falhou - ${r.output}`}\n`;
      }

      return { ok: true, output };
    },
  },

  // ============================================================
  // HEALTH CHECKS
  // ============================================================
  {
    name: "health_check",
    description: "Executa health check dos containers e serviços.",
    parameters: obj({
      checkDocker: { type: "boolean", default: true },
      checkEvolution: { type: "boolean", default: true },
      checkBridge: { type: "boolean", default: true },
      checkDisk: { type: "boolean", default: true },
      checkMemory: { type: "boolean", default: true },
    }, []),
    risk: "read",
    permissions: ["orchestration.metrics"],
    async run(args, _ctx) {
      const results: Record<string, unknown> = {};

      if (Boolean(args.checkDocker)) {
        const r = await exec("docker ps --format 'json'");
        results.docker = r.ok ? JSON.parse("[" + r.output.trim().split("\n").join(",") + "]") : { error: r.output };
      }

      if (Boolean(args.checkEvolution)) {
        const r = await exec("systemctl is-active lucky-evolution.service");
        results.evolution = { active: r.output.trim() === "active" };
      }

      if (Boolean(args.checkBridge)) {
        const r = await exec("systemctl is-active lucky-bridge.service");
        results.bridge = { active: r.output.trim() === "active" };
      }

      if (Boolean(args.checkDisk)) {
        const r = await exec("df -h /opt/lucky");
        results.disk = r.output;
      }

      if (Boolean(args.checkMemory)) {
        const r = await exec("free -h");
        results.memory = r.output;
      }

      const healthy = Object.values(results).every((v) => {
        if (typeof v === "object" && v !== null && "active" in v) return v.active === true;
        if (typeof v === "object" && v !== null && "error" in v) return false;
        return true;
      });

      return { ok: true, output: JSON.stringify({ healthy, checks: results }, null, 2) };
    },
  },

  // ============================================================
  // METRICS / PROMETHEUS
  // ============================================================
  {
    name: "metrics_export",
    description: "Exporta métricas no formato Prometheus.",
    parameters: obj({
      includeSystem: { type: "boolean", default: true },
      includeLucky: { type: "boolean", default: true },
    }, []),
    risk: "read",
    permissions: ["orchestration.metrics"],
    async run(args, _ctx) {
      const lines: string[] = [];

      if (Boolean(args.includeSystem)) {
        const cpu = await exec("cat /proc/stat | head -1");
        const mem = await exec("free -b");
        const disk = await exec("df -B1 /opt/lucky");

        if (cpu.ok) {
          const parts = cpu.output.split(/\s+/);
          const total = parts.slice(1).reduce((a: number, b: string) => a + Number(b), 0);
          const idle = Number(parts[4]);
          lines.push(`lucky_system_cpu_usage_percent ${(((total - idle) / total) * 100).toFixed(2)}`);
        }
        if (mem.ok) {
          const lines_mem = mem.output.trim().split("\n")[1].split(/\s+/);
          const total = Number(lines_mem[1]);
          const used = Number(lines_mem[2]);
          lines.push(`lucky_system_memory_usage_percent ${((used / total) * 100).toFixed(2)}`);
        }
        if (disk.ok) {
          const parts = disk.output.trim().split("\n")[1].split(/\s+/);
          const used = Number(parts[2]);
          const total = Number(parts[1]);
          lines.push(`lucky_system_disk_usage_percent ${((used / total) * 100).toFixed(2)}`);
        }
      }

      if (Boolean(args.includeLucky)) {
        // Métricas do Lucky (ex: ciclos, taxa de sucesso)
        const r = await exec("sqlite3 /opt/lucky/.lucky/lucky.db \"SELECT COUNT(*) FROM development_cycle_transitions;\" 2>/dev/null || echo 0");
        const cycles = Number(r.output.trim()) || 0;
        lines.push(`lucky_evolution_total_cycles ${cycles}`);

        const r2 = await exec("sqlite3 /opt/lucky/.lucky/lucky.db \"SELECT COUNT(*) FROM audit WHERE kind='supervised_evolution_event' AND summary LIKE '%PUBLICADO%';\" 2>/dev/null || echo 0");
        const published = Number(r2.output.trim()) || 0;
        lines.push(`lucky_evolution_published_total ${published}`);
      }

      return { ok: true, output: lines.join("\n") };
    },
  },

  // ============================================================
  // LOG ROTATION
  // ============================================================
  {
    name: "logs_rotate",
    description: "Rotaciona e comprime logs antigos.",
    parameters: obj({
      logDir: { type: "string", default: "/opt/lucky/logs" },
      maxAgeDays: { type: "number", default: 30 },
      maxSizeMb: { type: "number", default: 100 },
      compress: { type: "boolean", default: true },
    }, []),
    risk: "write_reversible",
    permissions: ["orchestration.logs"],
    async run(args, _ctx) {
      const logDir = String(args.logDir);
      const maxAgeDays = Number(args.maxAgeDays);
      const maxSizeMb = Number(args.maxSizeMb);
      const compress = Boolean(args.compress);

      if (!fs.existsSync(logDir)) return { ok: false, output: `Diretório não existe: ${logDir}` };

      let rotated = 0;
      let compressed = 0;
      let removed = 0;

      const now = Date.now();
      const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
      const maxSizeBytes = maxSizeMb * 1024 * 1024;

      for (const entry of fs.readdirSync(logDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const fullPath = path.join(logDir, entry.name);
        const stat = fs.statSync(fullPath);

        // Remove por idade
        if (now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
          removed++;
          continue;
        }

        // Comprime se grande
        if (stat.size > maxSizeBytes && compress && !entry.name.endsWith(".gz")) {
          const gzPath = fullPath + ".gz";
          const content = fs.readFileSync(fullPath);
          const zlib = await import("node:zlib");
          const gzipped = zlib.gzipSync(content);
          fs.writeFileSync(gzPath, gzipped);
          fs.unlinkSync(fullPath);
          compressed++;
        }

        // Rotaciona logs numerados (ex: evolution-1.log -> evolution-2.log)
        const match = entry.name.match(/^(.+)-(\d+)\.log$/);
        if (match) {
          const base = match[1];
          const num = Number(match[2]);
          if (num >= 5) {
            fs.unlinkSync(fullPath);
            rotated++;
          } else {
            const newName = `${base}-${num + 1}.log`;
            fs.renameSync(fullPath, path.join(logDir, newName));
            rotated++;
          }
        }
      }

      return { ok: true, output: `Rotacionados: ${rotated}, Comprimidos: ${compressed}, Removidos: ${removed}` };
    },
  },

  // ============================================================
  // AUTO-UPDATE (WATCHTOWER)
  // ============================================================
  {
    name: "watchtower_configure",
    description: "Configura Watchtower para auto-update de imagens Docker.",
    parameters: obj({
      enable: { type: "boolean", default: true },
      interval: { type: "number", default: 3600 },
      cleanup: { type: "boolean", default: true },
      includeLabels: { type: "boolean", default: false },
    }, []),
    risk: "write_reversible",
    permissions: ["orchestration.update"],
    async run(args, ctx) {
      const enable = Boolean(args.enable);
      const interval = Number(args.interval);
      const cleanup = Boolean(args.cleanup);
      const includeLabels = Boolean(args.includeLabels);

      const workDir = String(ctx.config.workDir ?? "/opt/lucky");
      const composeFile = path.join(workDir, "docker-compose.yml");

      if (!fs.existsSync(composeFile)) {
        return { ok: false, output: `docker-compose.yml não encontrado em ${composeFile}` };
      }

      // Lê compose atual
      let compose = fs.readFileSync(composeFile, "utf8");

      if (enable) {
        // Adiciona/atualiza serviço watchtower
        const watchtowerService = `
  watchtower:
    image: containrrr/watchtower:latest
    container_name: lucky-watchtower
    restart: unless-stopped
    environment:
      - WATCHTOWER_CLEANUP=${cleanup}
      - WATCHTOWER_POLL_INTERVAL=${interval}
      ${includeLabels ? '      - WATCHTOWER_LABEL_ENABLE=true' : ''}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    networks:
      - lucky-net
    profiles:
      - auto-update
`;
        // Remove watchtower existente se houver
        compose = compose.replace(/watchtower:[\s\S]*?(?=\n\w+:|\n$)/, "");
        // Adiciona no final
        compose = compose.trimEnd() + "\n" + watchtowerService;
      } else {
        // Remove watchtower
        compose = compose.replace(/watchtower:[\s\S]*?(?=\n\w+:|\n$)/, "");
      }

      fs.writeFileSync(composeFile, compose);
      return { ok: true, output: `Watchtower ${enable ? "configurado" : "removido"} em ${composeFile}` };
    },
  },

  {
    name: "watchtower_status",
    description: "Verifica status do Watchtower.",
    parameters: obj({}, []),
    risk: "read",
    permissions: ["orchestration.update"],
    async run(_args, _ctx) {
      const r = await exec("docker ps --filter name=lucky-watchtower --format 'json'");
      if (!r.ok) return { ok: false, output: r.output };
      if (!r.output.trim()) return { ok: true, output: JSON.stringify({ running: false }) };

      const lines = r.output.trim().split("\n");
      const containers = lines.map((l) => JSON.parse(l));
      return { ok: true, output: JSON.stringify({ running: true, containers }, null, 2) };
    },
  },

  // ============================================================
  // BACKUP / RESTORE
  // ============================================================
  {
    name: "backup_create",
    description: "Cria backup completo (SQLite, configs, logs).",
    parameters: obj({
      destDir: { type: "string", default: "/opt/lucky/backups" },
      includeLogs: { type: "boolean", default: false },
    }, []),
    risk: "write_reversible",
    permissions: ["orchestration.logs", "orchestration.systemd"],
    async run(args, _ctx) {
      const destDir = String(args.destDir);
      const includeLogs = Boolean(args.includeLogs);
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupDir = path.join(destDir, `lucky-backup-${timestamp}`);

      fs.mkdirSync(backupDir, { recursive: true });

      // SQLite
      fs.copyFileSync("/opt/lucky/.lucky/lucky.db", path.join(backupDir, "lucky.db"));

      // Configs
      fs.mkdirSync(path.join(backupDir, "config"), { recursive: true });
      if (fs.existsSync("/opt/lucky/.env")) fs.copyFileSync("/opt/lucky/.env", path.join(backupDir, "config", ".env"));
      if (fs.existsSync("/opt/lucky/docker-compose.yml")) fs.copyFileSync("/opt/lucky/docker-compose.yml", path.join(backupDir, "config", "docker-compose.yml"));

      // Logs (opcional)
      if (includeLogs && fs.existsSync("/opt/lucky/logs")) {
        fs.cpSync("/opt/lucky/logs", path.join(backupDir, "logs"), { recursive: true });
      }

      // Manifest
      const manifest = {
        createdAt: new Date().toISOString(),
        version: "1.0.0",
        components: ["sqlite", "config", includeLogs ? "logs" : "none"],
      };
      fs.writeFileSync(path.join(backupDir, "manifest.json"), JSON.stringify(manifest, null, 2));

      return { ok: true, output: `Backup criado em ${backupDir}` };
    },
  },

  {
    name: "backup_list",
    description: "Lista backups disponíveis.",
    parameters: obj({
      backupDir: { type: "string", default: "/opt/lucky/backups" },
    }, []),
    risk: "read",
    permissions: ["orchestration.logs"],
    async run(args, _ctx) {
      const backupDir = String(args.backupDir);
      if (!fs.existsSync(backupDir)) return { ok: true, output: "[]" };

      const backups = fs.readdirSync(backupDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith("lucky-backup-"))
        .map((d) => {
          const manifestPath = path.join(backupDir, d.name, "manifest.json");
          let manifest = null;
          if (fs.existsSync(manifestPath)) {
            try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); } catch { }
          }
          return { name: d.name, path: path.join(backupDir, d.name), manifest };
        })
        .sort((a, b) => b.name.localeCompare(a.name));

      return { ok: true, output: JSON.stringify(backups, null, 2) };
    },
  },
];

/** Inicialização. */
export const initialize = async (context: PluginContext): Promise<void> => {
  context.logger.info("orchestration plugin inicializado", { tools: tools.length });
};

/** Finalização. */
export const shutdown = async (context: PluginContext): Promise<void> => {
  context.logger.info("orchestration plugin finalizado");
};

/** Exportações. */
export const exports = { tools };