# SEA Build — Detalhes Técnicos

## Visão Geral

O Lucky usa **Node.js Single Executable Application (SEA)** para criar um binário autônomo que não requer Node.js instalado no sistema alvo.

## Requisitos

| Requisito | Versão |
|-----------|--------|
| **Node.js** | **22.18.x** (exato) |
| **Plataforma** | Linux ARM64 (produção), Linux x64, macOS ARM64 |
| **postject** | 1.0.0-alpha.6 |
| **esbuild** | 0.25.0 |

## Sentinel Fuse

O **sentinel fuse** é uma string única que o `postject` usa para localizar onde injetar o blob SEA no binário do Node.js.

### Valor Atual (Node 22.18.x)
```
NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
```

### Como Obter o Sentinel para Nova Versão do Node

```bash
# 1. Instale a versão alvo do Node
nvm install 22.18.0  # ou versão desejada

# 2. Gere o sentinel usando postject
npx postject --help | grep sentinel
# OU
node -e "
const fs = require('fs');
const nodeBin = process.execPath;
const content = fs.readFileSync(nodeBin);
const sentinel = 'NODE_SEA_FUSE_';
const idx = content.indexOf(sentinel);
if (idx >= 0) {
  const end = content.indexOf(0, idx);
  console.log(content.subarray(idx, end).toString());
}
"
```

### Por Que Não É Dinâmico No Build

O `postject` 1.0.0-alpha.6 **encontra o sentinel automaticamente** no Node 22.18+, então não precisamos mais passá-lo manualmente via `--sentinel-fuse`. O build script foi atualizado para confiar na detecção automática.

## Processo de Build

```bash
# 1. Bundle com esbuild
esbuild src/sea.ts --bundle --platform=node --target=node22 --format=cjs --outfile=dist/lucky-sea.cjs

# 2. Prepara blob SEA
node --experimental-sea-config sea-config.json
# Gera: dist/sea-prep.blob

# 3. Injeta blob no binário Node
cp $(which node) dist/release/Lucky/dist/lucky
postject dist/release/Lucky/dist/lucky NODE_SEA_BLOB dist/sea-prep.blob
# (sentinel detectado automaticamente no Node 22.18+)

# 4. Copia runtime Node (necessário para --experimental-strip-types)
cp $(which node) dist/release/Lucky/dist/node

# 5. Empacota
tar -czf lucky-<platform>-<arch>.tar.gz -C dist/release Lucky
```

## sea-config.json

```json
{
  "main": "dist/lucky-sea.cjs",
  "output": "dist/sea-prep.blob",
  "disableExperimentalSEAWarning": true,
  "useCodeCache": true
}
```

- `useCodeCache: true` — habilita cache de bytecode V8 para startup mais rápido (experimental)
- `disableExperimentalSEAWarning` — suprime warning de feature experimental

## Cross-Compilação

**SEA NÃO suporta cross-compilação.** O binário resultante só roda na plataforma onde foi buildado.

| Target | Build Host Necessário |
|--------|----------------------|
| Linux ARM64 | Linux ARM64 nativo (ou GitHub Actions `ubuntu-24.04-arm`) |
| Linux x64 | Linux x64 |
| macOS ARM64 | macOS ARM64 (Apple Silicon) |

## CI/CD (GitHub Actions)

```yaml
jobs:
  build-sea:
    strategy:
      matrix:
        include:
          - runner: ubuntu-24.04-arm
            arch: arm64
          - runner: ubuntu-latest
            arch: x64
    runs-on: ${{ matrix.runner }}
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: '22.18'
      - run: npm ci
      - run: npm run build:executable
```

## Troubleshooting

| Erro | Causa | Solução |
|------|-------|---------|
| `SEA config not found` | `sea-config.json` não copiado no Docker build | Verificar `COPY sea-config.json .` no Dockerfile |
| `postject: sentinel not found` | Node version mismatch | Usar Node 22.18.x exato |
| `Executable fails to start` | Missing runtime dependencies | Verificar se `dist/node` foi copiado |
| `ExperimentalWarning` | `disableExperimentalSEAWarning: false` | Manter `true` no sea-config.json |
| `useCodeCache` crash | Bug no V8 cache | Tentar `useCodeCache: false` |

## Verificação Pós-Build

```bash
# Healthcheck rápido
./dist/release/Lucky/dist/lucky --healthcheck
# Deve imprimir: "Lucky X.Y.Z — healthcheck OK"

# Teste completo
./dist/release/Lucky/dist/lucky --version
./dist/release/Lucky/dist/lucky autoteste
```

## Referências

- [Node.js SEA Documentation](https://nodejs.org/docs/latest/api/single-executable-applications.html)
- [postject GitHub](https://github.com/nodejs/postject)
- [esbuild Documentation](https://esbuild.github.io/)