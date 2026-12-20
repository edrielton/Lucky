/**
 * Utilitários compartilhados para os módulos de API do Command Center.
 */

import http from "node:http";
import { SESSION_TTL_MS } from "../server.ts";

export { SESSION_TTL_MS };

export type ApiRequest = http.IncomingMessage & { session?: { token: string } };

export type ApiResponse = {
  writeHead: (status: number, headers: Record<string, string>) => void;
  end: (body: string) => void;
};

/**
 * Lê o corpo JSON de uma requisição HTTP.
 */
export function parseJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = "";
    let size = 0;
    req.on("data", (chunk: string) => {
      size += chunk.length;
      if (size > 1_000_000) {
        req.destroy();
        reject(new Error("Corpo da requisição excede o limite"));
        return;
      }
      data += chunk;
    });
    req.on("end", () => {
      try { resolve(JSON.parse(data || "{}")); } catch { resolve({}); }
    });
    req.on("error", reject);
  });
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

export function sendError(res: http.ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { error: { code, message } });
}
