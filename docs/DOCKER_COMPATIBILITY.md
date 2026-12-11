# Compatibilidade Docker — Lucky

## Ambientes Suportados

| Ambiente | Status | Observações |
|----------|--------|-------------|
| **Linux nativo (x86_64/ARM64)** | ✅ Total | Requer Docker Engine + `node:22.18-alpine` + `ollama/ollama` |
| **WSL2 (Windows)** | ⚠️ Parcial | Docker Desktop/WSL2 backend OK; performance I/O menor |
| **macOS (Docker Desktop)** | ⚠️ Parcial | VM Linux interna; SEA build requer runner ARM64 nativo |
| **CI/CD (GitHub Actions ARM64)** | ✅ Total | Usar `runs-on: ubuntu-latest` com `arm64` runner |

## Ambientes **NÃO Suportados**

| Ambiente | Motivo |
|----------|--------|
| **PRoot / proot-distro (Termux)** | ❌ Não suporta `--cap-drop`, `--security-opt`, `--pids-limit`, cgroups v2, namespaces completos necessários para sandbox Docker |
| **Termux nativo (Android)** | ❌ Sem Docker daemon; kernel Android não expõe cgroups necessários; userspace incompatível |
| **Containers rootless sem socket proxy** | ⚠️ Requer configuração adicional (ver abaixo) |

## Requisitos de Sandbox

O sistema de sandbox do Lucky usa `docker run` com as seguintes flags que **exigem kernel Linux com cgroups v2 e namespaces completos**:

```bash
docker run \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --pids-limit 64 \
  --cpus 1 \
  --memory 512m \
  --memory-swap 512m \
  --read-only \
  --network none \
  --user 1000:1000 \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m,mode=1777
```

**PRoot/Termux não fornecem esses recursos.** O Lucky detecta automaticamente a indisponibilidade e recusa executar código experimental ("fail closed").

## Configuração Rootless Docker / Podman

Para usar Lucky com Docker rootless ou Podman:

1. **Configure o socket proxy** (já incluído no `docker-compose.yml`):
   ```yaml
   socket-proxy:
     image: tecnativa/docker-socket-proxy:latest
     environment:
       CONTAINERS: 1
       IMAGES: 1
       POST: 1
       DELETE: 1
     volumes:
       - /var/run/docker.sock:/var/run/docker.sock:ro  # ou $XDG_RUNTIME_DIR/docker.sock
   ```

2. **Defina `DOCKER_HOST`** no container Lucky:
   ```yaml
   lucky:
     environment:
       - DOCKER_HOST=tcp://socket-proxy:2375
   ```

3. **Para Podman**, use o socket rootless:
   ```bash
   # Host
   export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock
   
   # No docker-compose.yml do socket-proxy:
   volumes:
     - $XDG_RUNTIME_DIR/podman/podman.sock:/var/run/docker.sock:ro
   ```

## Build SEA Multi-Plataforma

O build SEA (**Single Executable Application**) do Node.js **não suporta cross-compilation**. O binário resultante só funciona na plataforma onde foi construído.

### Para distribuir para múltiplas arquiteturas:

```bash
# Linux ARM64 (produção principal)
# Execute em host ARM64 nativo ou GitHub Actions ARM64 runner
npm run build:executable
# Gera: dist/lucky-0.3.0-linux-arm64.tar.gz

# Linux x86_64
# Execute em host x86_64 nativo
npm run build:executable
# Gera: dist/lucky-0.3.0-linux-x64.tar.gz

# macOS ARM64 (Apple Silicon)
# Execute em macOS ARM64
npm run build:executable
# Gera: dist/lucky-0.3.0-darwin-arm64.tar.gz
```

### CI/CD Recomendado (GitHub Actions):

```yaml
jobs:
  build-sea:
    strategy:
      matrix:
        include:
          - os: ubuntu-latest
            arch: arm64
            runner: ubuntu-24.04-arm
          - os: ubuntu-latest
            arch: x64
            runner: ubuntu-latest
    runs-on: ${{ matrix.runner }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22.18'
      - run: npm ci
      - run: npm run build:executable
      - uses: actions/upload-artifact@v4
        with:
          name: lucky-${{ matrix.arch }}
          path: dist/lucky-0.3.0-linux-${{ matrix.arch }}.tar.gz*
```

## Requisitos de Recursos — Ollama

| Modelo | Quantização | RAM Mínima | CPU Recomendada | Disco |
|--------|-------------|------------|-----------------|-------|
| `qwen2.5:7b` | Q4_K_M (padrão) | **4.5 GB** | 2-4 cores | ~4.2 GB |
| `qwen2.5:7b` | Q8_0 | 7.5 GB | 4-8 cores | ~7 GB |
| `llama3.1:8b` | Q4_K_M | 5 GB | 4+ cores | ~4.7 GB |

### Configuração no `docker-compose.yml`:

```yaml
ollama:
  deploy:
    resources:
      limits:
        cpus: "4"
        memory: 8G      # Suficiente para Q4_K_M + overhead
      reservations:
        cpus: "1"
        memory: 4G      # Reserva realista para evitar OOM

lucky:
  deploy:
    resources:
      limits:
        cpus: "2"
        memory: 3G      # +1GB para spawn de sandbox
      reservations:
        cpus: "0.5"
        memory: 1G
```

## Segurança — Socket Proxy

**NUNCA monte `/var/run/docker.sock` diretamente no container Lucky.** Isso concede controle total do Docker daemon (equivalente a root no host).

### Configuração Segura (já no `docker-compose.yml`):

```yaml
services:
  lucky:
    # SEM: - /var/run/docker.sock:/var/run/docker.sock
    environment:
      - DOCKER_HOST=tcp://socket-proxy:2375
    depends_on:
      socket-proxy:
        condition: service_started

  socket-proxy:
    image: tecnativa/docker-socket-proxy:latest
    environment:
      # Apenas operações necessárias para sandbox
      CONTAINERS: 1
      IMAGES: 1
      NETWORKS: 0
      VOLUMES: 0
      BUILD: 0
      EXEC: 0
      POST: 1
      DELETE: 1
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    user: "1000:1000"
```

O `tecnativa/docker-socket-proxy` expõe apenas as operações Docker necessárias (`containers create/start`, `images inspect`, `post`/`delete` para containers), bloqueando operações perigosas (`exec`, `build`, `volumes`, `networks`).

## Healthcheck Leve

O Dockerfile inclui healthcheck otimizado:

```dockerfile
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD /app/lucky --healthcheck || exit 1
```

O flag `--healthcheck`:
- Verifica apenas integridade do release (hashes dos 34 arquivos críticos)
- **Não** inicializa DB, providers, audit, store, etc.
- Resposta em <100ms
- Exit code 0 = saudável, 1 = não saudável

## Logs e Observabilidade

Todos os serviços usam `json-file` driver com rotação:

```yaml
logging:
  driver: "json-file"
  options:
    max-size: "10m"
    max-file: "3"
```

Para produção, considere usar `loki`, `fluentd` ou `syslog` driver.

## Troubleshooting

### Sandbox indisponível
```
Backend: none
Disponível: não
Detalhe: A imagem node:22.18-alpine não está disponível localmente.
```
**Solução:** `docker pull node:22.18-alpine` e garantir Docker daemon rodando.

### OOM Kill no Ollama
```
Ollama container killed (OOM)
```
**Solução:** Aumentar `memory` limit para 8G+ e `reservation` para 4G+.

### Healthcheck falha
```
Healthcheck failed: exit code 1
```
**Verificar:** `docker exec lucky-core lucky --healthcheck` — deve imprimir "Lucky X.Y.Z — healthcheck OK".

### Permissão negada no socket proxy
```
Error: connect EACCES /var/run/docker.sock
```
**Solução:** Verificar se `socket-proxy` roda com mesmo UID/GID que o socket host, ou ajustar permissões do socket.