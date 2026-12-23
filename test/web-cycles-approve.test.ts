import { describe, it } from "node:test";
import assert from "node:assert";
import http from "node:http";
import { openDb } from "../src/db.ts";
import { CycleManager } from "../src/development/state-machine.ts";
import { handleCycles } from "../src/web/api/cycles.ts";
import { db as webDb } from "../src/web/server.ts";

const OWNER = "web-user";

function makeReq(method: string, url: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers["authorization"] = `Bearer ${token}`;
  if (body) headers["content-type"] = "application/json";
  let bodyStr = "";
  if (body) bodyStr = JSON.stringify(body);
  const req = {
    method,
    url: `http://localhost${url}`,
    headers,
    on: () => {},
    destroy: () => {},
    setEncoding: () => {},
    [Symbol.for("nodejs.body")]: bodyStr,
  } as unknown as http.IncomingMessage & { session?: { token: string } };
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

function setupCycle(manager: CycleManager, id: string, objective: string): void {
  manager.createCycle({
    id,
    type: "evolution",
    projectRoot: process.cwd(),
    objective,
    maxAttempts: 3,
    timeoutMs: 300_000,
    autoApproveExecutionAndReview: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    state: "IDLE",
  });
  manager.acquireLock(id, OWNER);
}

function advanceTo(manager: CycleManager, id: string, targetState: string, steps: string[]): void {
  for (const state of steps) {
    manager.transition(id, state as any, OWNER);
  }
  const current = manager.getCycle(id)!;
  assert.strictEqual(current.state, targetState, `esperado ${targetState}, obteve ${current.state}`);
}

describe("web api cycles — approve publication HTTP (dashboard)", () => {
  // Usa o mesmo db do servidor web para que o handler veja os ciclos criados no teste
  const manager = new CycleManager({ db: webDb, lockTimeoutMs: 5 * 60 * 1000 });
  let counter = 0;
  function nextId(prefix: string) { return `${prefix}-${++counter}`; }

  it("POST /api/v1/cycles/:id/approve-publication transiciona para PUBLICATING", async () => {
    const id = nextId("cycle-http-1");
    setupCycle(manager, id, "teste HTTP approve publication");
    advanceTo(manager, id, "AWAITING_PUBLICATION_APPROVAL", [
      "ANALYZING", "PROPOSING", "SANDBOXING", "IMPLEMENTING", "TESTING",
      "VERIFYING", "AWAITING_REVIEW_APPROVAL", "AWAITING_PUBLICATION_APPROVAL",
    ]);

    const req = makeReq("POST", `/api/v1/cycles/${id}/approve-publication`, {}, "token-fake");
    const res = makeRes();
    await handleCycles(req as any, res.res as any, "POST", id);

    assert.strictEqual(res.status, 200, `esperado 200, obtido ${res.status}: ${res.body}`);
    const updated = manager.getCycle(id);
    assert.strictEqual(updated!.state, "PUBLICATING");
  });

  it("POST /api/v1/cycles/:id/approve-publication recusa se ciclo não estiver em AWAITING_PUBLICATION_APPROVAL", async () => {
    const id = nextId("cycle-http-2");
    setupCycle(manager, id, "teste recusa");
    advanceTo(manager, id, "ANALYZING", ["ANALYZING"]);

    const req = makeReq("POST", `/api/v1/cycles/${id}/approve-publication`, {}, "token-fake");
    const res = makeRes();
    await handleCycles(req as any, res.res as any, "POST", id);

    assert.strictEqual(res.status, 400, `esperado 400, obtido ${res.status}`);
  });

  it("GET /api/v1/cycles lista ciclos com filtro de estado", async () => {
    const id = nextId("cycle-list-1");
    setupCycle(manager, id, "listar");
    advanceTo(manager, id, "AWAITING_PUBLICATION_APPROVAL", [
      "ANALYZING", "PROPOSING", "SANDBOXING", "IMPLEMENTING", "TESTING",
      "VERIFYING", "AWAITING_REVIEW_APPROVAL", "AWAITING_PUBLICATION_APPROVAL",
    ]);

    const req = makeReq("GET", "/api/v1/cycles?state=AWAITING_PUBLICATION_APPROVAL");
    const res = makeRes();
    await handleCycles(req as any, res.res as any, "GET");

    assert.strictEqual(res.status, 200);
    const data = JSON.parse(res.body);
    assert.ok(data.cycles.some((c: { id: string }) => c.id === id));
  });
});
