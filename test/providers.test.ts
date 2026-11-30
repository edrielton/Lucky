import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { OpenAICompatProvider } from "../src/model/providers.ts";

async function startServer(handler: RequestListener) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  return {
    base: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    },
  };
}

function replyWithToolArguments(argumentsJson: string): RequestListener {
  return (_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({
      choices: [{
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: "call-1",
            type: "function",
            function: { name: "write_file", arguments: argumentsJson },
          }],
        },
      }],
    }));
  };
}

test("OpenAICompatProvider rejeita JSON malformado nos argumentos da ferramenta", async (t) => {
  const server = await startServer(replyWithToolArguments('{"path":'));
  t.after(server.close);
  const provider = new OpenAICompatProvider(server.base, "modelo-teste");

  await assert.rejects(
    provider.chat([{ role: "user", content: "grave um arquivo" }], []),
    /argumentos.*ferramenta.*JSON/i,
  );
});

test("OpenAICompatProvider rejeita string vazia nos argumentos da ferramenta", async (t) => {
  const server = await startServer(replyWithToolArguments(""));
  t.after(server.close);
  const provider = new OpenAICompatProvider(server.base, "modelo-teste");

  await assert.rejects(
    provider.chat([{ role: "user", content: "grave um arquivo" }], []),
    /argumentos.*ferramenta.*JSON/i,
  );
});

test("OpenAICompatProvider rejeita argumentos de ferramenta que não são objetos", async (t) => {
  for (const argumentsJson of ["null", "[]", '"texto"', "42"]) {
    const server = await startServer(replyWithToolArguments(argumentsJson));
    t.after(server.close);
    const provider = new OpenAICompatProvider(server.base, "modelo-teste");

    await assert.rejects(
      provider.chat([{ role: "user", content: "execute" }], []),
      /argumentos.*ferramenta.*objeto/i,
      `deveria rejeitar ${argumentsJson}`,
    );
  }
});

test("OpenAICompatProvider interrompe uma resposta pendente no timeout configurado", async (t) => {
  const server = await startServer(() => {});
  t.after(server.close);
  const provider = new OpenAICompatProvider(server.base, "modelo-teste", undefined, 25);

  await assert.rejects(
    provider.chat([{ role: "user", content: "responda" }], []),
    /timeout.*25\s*ms/i,
  );
});
