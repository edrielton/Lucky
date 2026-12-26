import { describe, it } from "node:test";
import assert from "node:assert";
import http from "node:http";
import { openDb } from "../../src/db.ts";
import { Store } from "../../src/store.ts";
import { Audit } from "../../src/kernel/audit.ts";
import { createReportsHandler, type ApiResponse } from "../../src/web/api/reports.ts";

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
  const res: ApiResponse = {
    writeHead: (s: number, h?: Record<string, string>) => { status = s; },
    end: (b: string) => { body = b; },
  };
  return { res, get status() { return status; }, get body() { return body; } };
}

describe("web api reports (read-only)", () => {
  const home = "/tmp/lucky-reports-test";
  const db = openDb(home);
  const store = new Store(db); // cria as tabelas
  const audit = new Audit(db);
  const { handleReports } = createReportsHandler(db, audit);

  it("GET /api/v1/reports/evolution retorna lista de ciclos", async () => {
    const req = makeReq("GET", "/api/v1/reports/evolution");
    const res = makeRes();
    await handleReports(req, res.res);
    assert.strictEqual(res.status, 200, `esperado 200, obteve ${res.status}: ${res.body}`);
    const data = JSON.parse(res.body);
    assert.ok(Array.isArray(data.data), "esperado array em data");
    assert.ok(typeof data.meta?.total === "number");
  });

  it("GET /api/v1/reports/audit retorna entradas de auditoria", async () => {
    const req = makeReq("GET", "/api/v1/reports/audit");
    const res = makeRes();
    await handleReports(req, res.res);
    assert.strictEqual(res.status, 200, `esperado 200, obteve ${res.status}: ${res.body}`);
    const data = JSON.parse(res.body);
    assert.ok(Array.isArray(data.data));
    assert.ok(typeof data.meta?.total === "number");
  });

  it("GET /api/v1/reports/missions retorna missões", async () => {
    const req = makeReq("GET", "/api/v1/reports/missions");
    const res = makeRes();
    await handleReports(req, res.res);
    assert.strictEqual(res.status, 200, `esperado 200, obteve ${res.status}: ${res.body}`);
    const data = JSON.parse(res.body);
    assert.ok(Array.isArray(data.data));
  });

  it("GET /api/v1/reports/learning retorna insights de aprendizado", async () => {
    const req = makeReq("GET", "/api/v1/reports/learning");
    const res = makeRes();
    await handleReports(req, res.res);
    assert.strictEqual(res.status, 200, `esperado 200, obteve ${res.status}: ${res.body}`);
    const data = JSON.parse(res.body);
    assert.ok(Array.isArray(data.data));
  });

  it("GET /api/v1/reports/system retorna status do sistema", async () => {
    const req = makeReq("GET", "/api/v1/reports/system");
    const res = makeRes();
    await handleReports(req, res.res);
    assert.strictEqual(res.status, 200, `esperado 200, obteve ${res.status}: ${res.body}`);
    const data = JSON.parse(res.body);
    assert.ok(data.data);
    assert.ok(typeof data.data.version === "string");
    assert.ok(typeof data.data.mode === "string");
  });

  it("GET /api/v1/reports/security retorna integridade e sandbox", async () => {
    const req = makeReq("GET", "/api/v1/reports/security");
    const res = makeRes();
    await handleReports(req, res.res);
    assert.strictEqual(res.status, 200, `esperado 200, obteve ${res.status}: ${res.body}`);
    const data = JSON.parse(res.body);
    assert.ok(data.data);
    assert.ok(typeof data.data.integrity === "object");
    assert.ok(typeof data.data.sandbox === "object");
  });

  it("POST/PUT/DELETE em relatórios retorna 405 (somente leitura)", async () => {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const req = makeReq(method, "/api/v1/reports/evolution");
      const res = makeRes();
      await handleReports(req, res.res);
      assert.strictEqual(res.status, 405, `esperado 405 para ${method}, obteve ${res.status}`);
    }
  });
});
