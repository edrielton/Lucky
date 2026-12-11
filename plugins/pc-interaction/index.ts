import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { runCommand } from "../../src/exec.ts";
import { resolveInside } from "../../src/kernel/policy.ts";
import type { Tool, PluginInstance, PluginContext, PluginCommand, PluginHook } from "../../src/plugins/types.ts";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });

/** Detecta sessão gráfica (Wayland vs X11). */
export function detectDisplayServer(): "wayland" | "x11" | "unknown" {
  if (process.env.WAYLAND_DISPLAY) return "wayland";
  if (process.env.DISPLAY) return "x11";
  return "unknown";
}

/** Verifica se comando existe no PATH (verifica PATH manualmente). */
export async function commandExists(cmd: string): Promise<boolean> {
  const pathEnv = process.env.PATH ?? "";
  const dirs = pathEnv.split(":");
  for (const dir of dirs) {
    const fullPath = path.join(dir, cmd);
    try {
      await fs.promises.access(fullPath, fs.constants.X_OK);
      return true;
    } catch {
      // continue
    }
  }
  return false;
}

/** Executa comando com timeout, retorna { ok, output, code }. */
async function exec(cmd: string, timeoutMs = 10_000): Promise<{ ok: boolean; output: string; code: number }> {
  try {
    const r = await runCommand(cmd, "/tmp", timeoutMs, true);
    return { ok: r.code === 0, output: r.output, code: r.code };
  } catch (e) {
    return { ok: false, output: String(e), code: -1 };
  }
}

/** Ferramentas do plugin pc-interaction. */
export const tools: Tool[] = [
  // ============================================================
  // SCREENSHOT
  // ============================================================
  {
    name: "screenshot",
    description: "Captura screenshot da tela ou região. Wayland: grim/slurp. X11: scrot/import.",
    parameters: obj({
      path: { type: "string", description: "Caminho do arquivo de saída (PNG)" },
      region: { type: "boolean", description: "Se true, permite selecionar região interativamente" },
      monitor: { type: "number", description: "Índice do monitor (multi-monitor), padrão 0" },
    }, ["path"]),
    risk: "read",
    permissions: ["desktop.screenshot"],
    async run(args, ctx) {
      const outPath = resolveInside(ctx.workspace, String(args.path));
      const display = detectDisplayServer();
      const region = Boolean(args.region);
      const monitor = Number(args.monitor ?? 0);

      fs.mkdirSync(path.dirname(outPath), { recursive: true });

      if (display === "wayland") {
        if (!commandExists("grim")) return { ok: false, output: "grim não instalado (sudo apt install grim)" };
        const cmd = region
          ? `grim -g "$(slurp)" ${outPath}`
          : `grim -o "$(wlr-randr --json | jq -r '.[] | select(.focused==true).name // .[${monitor}].name')" ${outPath}`;
        const r = await exec(cmd);
        return r.ok
          ? { ok: true, output: `Screenshot salvo em ${outPath}` }
          : { ok: false, output: `Falha grim: ${r.output}` };
      }

      if (display === "x11") {
        if (!commandExists("scrot") && !commandExists("import")) {
          return { ok: false, output: "scrot ou import (ImageMagick) não instalado" };
        }
        const cmd = commandExists("scrot")
          ? `scrot ${region ? "-s" : ""} ${outPath}`
          : `import ${region ? "" : "-window root"} ${outPath}`;
        const r = await exec(cmd);
        return r.ok
          ? { ok: true, output: `Screenshot salvo em ${outPath}` }
          : { ok: false, output: `Falha screenshot X11: ${r.output}` };
      }

      return { ok: false, output: "Servidor de display não detectado (Wayland/X11)" };
    },
  },

  // ============================================================
  // WINDOW CONTROL
  // ============================================================
  {
    name: "window_list",
    description: "Lista janelas abertas com título, classe e ID.",
    parameters: obj({ filter: { type: "string", description: "Filtro opcional por título/classe" } }, []),
    risk: "read",
    permissions: ["desktop.window.control"],
    async run(args, _ctx) {
      const display = detectDisplayServer();
      const filter = String(args.filter ?? "").toLowerCase();

      if (display === "wayland") {
        if (!commandExists("hyprctl")) return { ok: false, output: "hyprctl não disponível (Hyprland)" };
        const r = await exec("hyprctl clients -j");
        if (!r.ok) return { ok: false, output: r.output };
        try {
          const windows = JSON.parse(r.output);
          const filtered = windows
            .filter((w: any) => !filter || w.title?.toLowerCase().includes(filter) || w.class?.toLowerCase().includes(filter))
            .map((w: any) => ({
              address: w.address,
              title: w.title,
              class: w.class,
              workspace: w.workspace?.name,
              focused: w.focusHistoryID === 0,
            }));
          return { ok: true, output: JSON.stringify(filtered, null, 2) };
        } catch {
          return { ok: false, output: "Falha ao parsear JSON do hyprctl" };
        }
      }

      if (display === "x11") {
        if (!commandExists("wmctrl")) return { ok: false, output: "wmctrl não instalado (sudo apt install wmctrl)" };
        const r = await exec("wmctrl -l -x");
        if (!r.ok) return { ok: false, output: r.output };
        const lines = r.output.trim().split("\n").filter(Boolean);
        const windows = lines
          .map((line) => {
            const parts = line.split(/\s+/);
            return { id: parts[0], desktop: parts[1], class: parts[2], title: parts.slice(3).join(" ") };
          })
          .filter((w) => !filter || w.title.toLowerCase().includes(filter) || w.class.toLowerCase().includes(filter));
        return { ok: true, output: JSON.stringify(windows, null, 2) };
      }

      return { ok: false, output: "Display server não suportado" };
    },
  },

  {
    name: "window_focus",
    description: "Foca janela por ID (Wayland: address, X11: window ID).",
    parameters: obj({ id: { type: "string", description: "ID/address da janela" } }, ["id"]),
    risk: "write_reversible",
    permissions: ["desktop.window.control"],
    async run(args, _ctx) {
      const display = detectDisplayServer();
      const id = String(args.id);

      if (display === "wayland") {
        if (!commandExists("hyprctl")) return { ok: false, output: "hyprctl não disponível" };
        const r = await exec(`hyprctl dispatch focuswindow address:${id}`);
        return r.ok ? { ok: true, output: `Janela ${id} focada` } : { ok: false, output: r.output };
      }

      if (display === "x11") {
        if (!commandExists("wmctrl")) return { ok: false, output: "wmctrl não instalado" };
        const r = await exec(`wmctrl -i -a ${id}`);
        return r.ok ? { ok: true, output: `Janela ${id} focada` } : { ok: false, output: r.output };
      }

      return { ok: false, output: "Display server não suportado" };
    },
  },

  // ============================================================
  // INPUT SIMULATION
  // ============================================================
  {
    name: "keyboard_type",
    description: "Simula digitação de texto (Wayland: ydotool/wtype, X11: xdotool).",
    parameters: obj({ text: { type: "string", description: "Texto a digitar" }, delayMs: { type: "number", description: "Delay entre teclas (ms), padrão 10" } }, ["text"]),
    risk: "write_reversible",
    permissions: ["desktop.input.simulate"],
    async run(args, _ctx) {
      const display = detectDisplayServer();
      const text = String(args.text);
      const delay = Number(args.delayMs ?? 10);

      if (display === "wayland") {
        if (commandExists("wtype")) {
          const r = await exec(`wtype -d ${delay} "${text.replace(/"/g, '\\"')}"`);
          return r.ok ? { ok: true, output: "Texto digitado via wtype" } : { ok: false, output: r.output };
        }
        if (commandExists("ydotool")) {
          const r = await exec(`ydotool type --key-delay=${delay} "${text.replace(/"/g, '\\"')}"`);
          return r.ok ? { ok: true, output: "Texto digitado via ydotool" } : { ok: false, output: r.output };
        }
        return { ok: false, output: "wtype ou ydotool não instalado" };
      }

      if (display === "x11") {
        if (!commandExists("xdotool")) return { ok: false, output: "xdotool não instalado" };
        const r = await exec(`xdotool type --delay ${delay} "${text.replace(/"/g, '\\"')}"`);
        return r.ok ? { ok: true, output: "Texto digitado via xdotool" } : { ok: false, output: r.output };
      }

      return { ok: false, output: "Display server não suportado" };
    },
  },

  {
    name: "mouse_click",
    description: "Simula clique do mouse (left/right/middle).",
    parameters: obj({ button: { type: "string", enum: ["left", "right", "middle"], description: "Botão", default: "left" }, x: { type: "number", description: "Coordenada X (opcional, usa posição atual)" }, y: { type: "number", description: "Coordenada Y (opcional)" } }, ["button"]),
    risk: "write_reversible",
    permissions: ["desktop.input.simulate"],
    async run(args, _ctx) {
      const display = detectDisplayServer();
      const button = String(args.button);
      const x = args.x !== undefined ? Number(args.x) : null;
      const y = args.y !== undefined ? Number(args.y) : null;

      const buttonMapWayland: Record<string, string> = { left: "1", right: "3", middle: "2" };
      const buttonMapX11: Record<string, string> = { left: "1", right: "3", middle: "2" };

      if (display === "wayland") {
        if (commandExists("ydotool")) {
          const coords = x !== null && y !== null ? `mousemove ${x} ${y} ` : "";
          const r = await exec(`ydotool ${coords}mousedown ${buttonMapWayland[button]} && ydotool mouseup ${buttonMapWayland[button]}`);
          return r.ok ? { ok: true, output: `Clique ${button} simulado` } : { ok: false, output: r.output };
        }
        return { ok: false, output: "ydotool não instalado" };
      }

      if (display === "x11") {
        if (!commandExists("xdotool")) return { ok: false, output: "xdotool não instalado" };
        const coords = x !== null && y !== null ? `mousemove ${x} ${y} ` : "";
        const r = await exec(`xdotool ${coords}click ${buttonMapX11[button]}`);
        return r.ok ? { ok: true, output: `Clique ${button} simulado` } : { ok: false, output: r.output };
      }

      return { ok: false, output: "Display server não suportado" };
    },
  },

  {
    name: "mouse_move",
    description: "Move mouse para coordenadas absolutas.",
    parameters: obj({ x: { type: "number" }, y: { type: "number" } }, ["x", "y"]),
    risk: "write_reversible",
    permissions: ["desktop.input.simulate"],
    async run(args, _ctx) {
      const display = detectDisplayServer();
      const x = Number(args.x);
      const y = Number(args.y);

      if (display === "wayland") {
        if (!commandExists("ydotool")) return { ok: false, output: "ydotool não instalado" };
        const r = await exec(`ydotool mousemove ${x} ${y}`);
        return r.ok ? { ok: true, output: `Mouse movido para ${x},${y}` } : { ok: false, output: r.output };
      }

      if (display === "x11") {
        if (!commandExists("xdotool")) return { ok: false, output: "xdotool não instalado" };
        const r = await exec(`xdotool mousemove ${x} ${y}`);
        return r.ok ? { ok: true, output: `Mouse movido para ${x},${y}` } : { ok: false, output: r.output };
      }

      return { ok: false, output: "Display server não suportado" };
    },
  },

  // ============================================================
  // CLIPBOARD
  // ============================================================
  {
    name: "clipboard_read",
    description: "Lê conteúdo do clipboard.",
    parameters: obj({}, []),
    risk: "read",
    permissions: ["desktop.clipboard"],
    async run(_args, _ctx) {
      const display = detectDisplayServer();

      if (display === "wayland") {
        if (commandExists("wl-paste")) {
          const r = await exec("wl-paste");
          return r.ok ? { ok: true, output: r.output } : { ok: false, output: r.output };
        }
        return { ok: false, output: "wl-clipboard não instalado (wl-paste)" };
      }

      if (display === "x11") {
        if (commandExists("xclip")) {
          const r = await exec("xclip -selection clipboard -o");
          return r.ok ? { ok: true, output: r.output } : { ok: false, output: r.output };
        }
        if (commandExists("xsel")) {
          const r = await exec("xsel --clipboard --output");
          return r.ok ? { ok: true, output: r.output } : { ok: false, output: r.output };
        }
        return { ok: false, output: "xclip ou xsel não instalado" };
      }

      return { ok: false, output: "Display server não suportado" };
    },
  },

  {
    name: "clipboard_write",
    description: "Escreve texto no clipboard.",
    parameters: obj({ text: { type: "string" } }, ["text"]),
    risk: "write_reversible",
    permissions: ["desktop.clipboard"],
    async run(args, _ctx) {
      const display = detectDisplayServer();
      const text = String(args.text);

      if (display === "wayland") {
        if (commandExists("wl-copy")) {
          const r = await exec(`wl-copy <<< "${text.replace(/"/g, '\\"')}"`);
          return r.ok ? { ok: true, output: "Texto copiado para clipboard" } : { ok: false, output: r.output };
        }
        return { ok: false, output: "wl-clipboard não instalado (wl-copy)" };
      }

      if (display === "x11") {
        if (commandExists("xclip")) {
          const r = await exec(`echo -n "${text.replace(/"/g, '\\"')}" | xclip -selection clipboard`);
          return r.ok ? { ok: true, output: "Texto copiado para clipboard" } : { ok: false, output: r.output };
        }
        if (commandExists("xsel")) {
          const r = await exec(`echo -n "${text.replace(/"/g, '\\"')}" | xsel --clipboard --input`);
          return r.ok ? { ok: true, output: "Texto copiado para clipboard" } : { ok: false, output: r.output };
        }
        return { ok: false, output: "xclip ou xsel não instalado" };
      }

      return { ok: false, output: "Display server não suportado" };
    },
  },

  // ============================================================
  // BROWSER AUTOMATION (Playwright)
  // ============================================================
  {
    name: "browser_navigate",
    description: "Navega para URL e retorna HTML/texto/screenshot (Playwright headless).",
    parameters: obj({
      url: { type: "string", description: "URL para navegar" },
      waitUntil: { type: "string", enum: ["load", "domcontentloaded", "networkidle"], default: "networkidle" },
      timeoutMs: { type: "number", default: 30_000 },
    }, ["url"]),
    risk: "write_reversible",
    permissions: ["desktop.browser"],
    async run(args, _ctx) {
      try {
        const { chromium } = await import("playwright");
        const browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        await page.goto(args.url, { waitUntil: args.waitUntil, timeout: args.timeoutMs });
        const html = await page.content();
        await browser.close();
        return { ok: true, output: html.slice(0, 50_000) };
      } catch (e) {
        return { ok: false, output: `Playwright error: ${(e as Error).message}` };
      }
    },
  },

  {
    name: "browser_screenshot",
    description: "Tira screenshot de página web (full page ou viewport).",
    parameters: obj({
      url: { type: "string" },
      path: { type: "string", description: "Caminho do arquivo PNG" },
      fullPage: { type: "boolean", default: true },
      timeoutMs: { type: "number", default: 30_000 },
    }, ["url", "path"]),
    risk: "write_reversible",
    permissions: ["desktop.browser"],
    async run(args, ctx) {
      try {
        const outPath = resolveInside(ctx.workspace, String(args.path));
        fs.mkdirSync(path.dirname(outPath), { recursive: true });

        const { chromium } = await import("playwright");
        const browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        await page.goto(args.url, { waitUntil: "networkidle", timeout: args.timeoutMs });
        await page.screenshot({ path: outPath, fullPage: args.fullPage });
        await browser.close();
        return { ok: true, output: `Screenshot salvo em ${outPath}` };
      } catch (e) {
        return { ok: false, output: `Playwright error: ${(e as Error).message}` };
      }
    },
  },

  {
    name: "browser_click",
    description: "Clica em seletor CSS na página.",
    parameters: obj({ url: { type: "string" }, selector: { type: "string" }, timeoutMs: { type: "number", default: 10_000 } }, ["url", "selector"]),
    risk: "write_reversible",
    permissions: ["desktop.browser"],
    async run(args, _ctx) {
      try {
        const { chromium } = await import("playwright");
        const browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        await page.goto(args.url, { waitUntil: "networkidle", timeout: args.timeoutMs });
        await page.click(args.selector, { timeout: args.timeoutMs });
        const html = await page.content();
        await browser.close();
        return { ok: true, output: html.slice(0, 20_000) };
      } catch (e) {
        return { ok: false, output: `Playwright error: ${(e as Error).message}` };
      }
    },
  },

  {
    name: "browser_eval",
    description: "Executa JavaScript no contexto da página.",
    parameters: obj({ url: { type: "string" }, script: { type: "string" }, timeoutMs: { type: "number", default: 10_000 } }, ["url", "script"]),
    risk: "write_reversible",
    permissions: ["desktop.browser"],
    async run(args, _ctx) {
      try {
        const { chromium } = await import("playwright");
        const browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        await page.goto(args.url, { waitUntil: "networkidle", timeout: args.timeoutMs });
        const result = await page.evaluate(args.script);
        await browser.close();
        return { ok: true, output: JSON.stringify(result, null, 2) };
      } catch (e) {
        return { ok: false, output: `Playwright error: ${(e as Error).message}` };
      }
    },
  },

  // ============================================================
  // PROCESS
  // ============================================================
  {
    name: "process_list",
    description: "Lista processos em execução (pid, nome, cpu%, mem%).",
    parameters: obj({ filter: { type: "string", description: "Filtro por nome" } }, []),
    risk: "read",
    permissions: ["desktop.process"],
    async run(args, _ctx) {
      const filter = String(args.filter ?? "").toLowerCase();
      const r = await exec("ps -eo pid,comm,%cpu,%mem --sort=-%cpu | head -50");
      if (!r.ok) return { ok: false, output: r.output };
      const lines = r.output.trim().split("\n").slice(1);
      const procs = lines
        .map((l) => {
          const [pid, comm, cpu, mem] = l.trim().split(/\s+/);
          return { pid: Number(pid), comm, cpu: Number(cpu), mem: Number(mem) };
        })
        .filter((p) => !filter || p.comm.toLowerCase().includes(filter));
      return { ok: true, output: JSON.stringify(procs, null, 2) };
    },
  },

  {
    name: "process_kill",
    description: "Mata processo por PID (signal padrão SIGTERM).",
    parameters: obj({ pid: { type: "number" }, signal: { type: "string", enum: ["SIGTERM", "SIGKILL", "SIGINT"], default: "SIGTERM" } }, ["pid"]),
    risk: "irreversible",
    permissions: ["desktop.process"],
    async run(args, _ctx) {
      const pid = Number(args.pid);
      const signal = String(args.signal);
      const r = await exec(`kill -${signal} ${pid}`);
      return r.ok ? { ok: true, output: `Processo ${pid} finalizado com ${signal}` } : { ok: false, output: r.output };
    },
  },
];

/** Inicialização. */
export const initialize = async (context: PluginContext): Promise<void> => {
  context.logger.info("pc-interaction plugin inicializado", {
    tools: tools.length,
    display: detectDisplayServer(),
  });

  // Verifica dependências opcionais
  const deps = {
    wayland: ["grim", "slurp", "wlr-randr", "jq", "ydotool", "wtype", "wl-clipboard"],
    x11: ["scrot", "import", "wmctrl", "xdotool", "xclip", "xsel"],
    playwright: ["playwright"],
  };

  for (const [category, cmds] of Object.entries(deps)) {
    const missing = cmds.filter((c) => !commandExists(c));
    if (missing.length > 0) {
      context.logger.warn(`Dependências ausentes (${category}): ${missing.join(", ")}`);
    }
  }
};

/** Finalização. */
export const shutdown = async (context: PluginContext): Promise<void> => {
  context.logger.info("pc-interaction plugin finalizado");
};

/** Exportações para testes e outros plugins (já exportados como named exports acima). */
export const exports = { tools, detectDisplayServer, commandExists };