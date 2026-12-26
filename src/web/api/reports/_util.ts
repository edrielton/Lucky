/**
 * Lucky Command Center — Utilitários da API de Relatórios
 */

import http from "node:http";

export type ApiRequest = http.IncomingMessage;
export type ApiResponse = {
  writeHead: (status: number, headers?: Record<string, string>) => void;
  end: (body: string) => void;
};

export function sendJson(res: ApiResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

export function sendError(res: ApiResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { error: { code, message } });
}
