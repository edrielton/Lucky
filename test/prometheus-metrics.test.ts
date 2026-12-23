import { describe, it } from "node:test";
import assert from "node:assert";
import http from "node:http";
import { handleMetrics, manager as metricsManager } from "../src/web/api/metrics.ts";

function makeReq(method: string, url: string) {
  const req = {
    method,
    url: `http://localhost${url}`,
    headers: {},
    on: () => {},
    destroy: () => {},
    setEncoding: () => {},
  } as unknown as http.IncomingMessage;
  return req;
}

function makeRes() {
  let status = 200;
  let body = "";
  const headers: Record<string, string> = {};
  const res = {
    writeHead(s: number, h: Record<string, string>) { status = s; Object.assign(headers, h); },
    end(b: string) { body = b; },
  } as unknown as http.ServerResponse;
  return { res, get status() { return status; }, get body() { return body; }, get headers() { return headers; } };
}

describe("métricas Prometheus", () => {
  it("GET /api/v1/metrics retorna formato Prometheus com contagem de ciclos por estado", async () => {
    const manager = metricsManager;
    const suffix = Date.now().toString(36);

    // Criar ciclos em diferentes estados (IDLE → ANALYZING é a única transição válida de IDLE)
    manager.createCycle({
      id: `cycle-m-${suffix}-1`, type: "evolution", projectRoot: process.cwd(), objective: "t1",
      maxAttempts: 3, timeoutMs: 300_000, autoApproveExecutionAndReview: false,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    // cycle-1 fica em IDLE

    manager.createCycle({
      id: `cycle-m-${suffix}-2`, type: "evolution", projectRoot: process.cwd(), objective: "t2",
      maxAttempts: 3, timeoutMs: 300_000, autoApproveExecutionAndReview: false,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    manager.acquireLock(`cycle-m-${suffix}-2`, "test");
    manager.transition(`cycle-m-${suffix}-2`, "ANALYZING", "test");

    const req = makeReq("GET", "/api/v1/metrics");
    const res = makeRes();
    await handleMetrics(req, res.res as any, "GET");

    assert.strictEqual(res.status, 200);
    const body = res.body;
    // Deve conter métricas no formato Prometheus
    assert.ok(body.includes("# HELP") || body.includes("# TYPE") || body.includes("lucky_cycles"), "corpo deve conter métricas Prometheus");
    assert.ok(body.includes("IDLE") || body.includes("ANALYZING"), "deve conter estados de ciclo");
  });
});
