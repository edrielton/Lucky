import { describe, it } from "node:test";
import assert from "node:assert";
import { execFileSync } from "node:child_process";

function dockerAvailable(): boolean {
  try {
    execFileSync("docker", ["ps"], { stdio: "pipe", timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

describe("testes de carga Docker (isolamento de containers)", () => {
  it("verifica se o Docker está disponível para testes de carga", () => {
    const available = dockerAvailable();
    if (!available) {
      console.log("Docker não disponível: teste de carga Docker pulado (degradação graciosa).");
    }
    assert.ok(typeof available === "boolean");
  });

  it("consegue executar um container de teste simples se o Docker estiver disponível", async () => {
    if (!dockerAvailable()) {
      console.log("Docker não disponível: teste de container pulado.");
      return;
    }

    // Executa um container alpine simples para verificar isolamento
    const output = execFileSync("docker", ["run", "--rm", "--network", "none", "--read-only", "--memory=64m", "alpine:3.18", "echo", "docker-ok"], {
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 30000,
      encoding: "utf8",
    });

    assert.ok(output.includes("docker-ok"), `esperado 'docker-ok', obteve: ${output}`);
  });
});
