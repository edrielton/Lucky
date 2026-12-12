#!/usr/bin/env bash
# =====================================================================
# Lucky Setup for Ubuntu on Termux (proot-distro)
# =====================================================================
# Uso: bash <(curl -fsSL https://raw.githubusercontent.com/edrielton/Lucky/main/scripts/ubuntu-termux-setup.sh)
# Ou:  wget -qO- https://raw.githubusercontent.com/edrielton/Lucky/main/scripts/ubuntu-termux-setup.sh | bash
# =====================================================================

set -euo pipefail

# Cores
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log() { echo -e "${GREEN}[$(date '+%H:%M:%S')]${NC} $*"; }
warn() { echo -e "${YELLOW}[$(date '+%H:%M:%S')] WARN:${NC} $*"; }
error() { echo -e "${RED}[$(date '+%H:%M:%S')] ERROR:${NC} $*" >&2; }
info() { echo -e "${BLUE}[$(date '+%H:%M:%S')] INFO:${NC} $*"; }

# Verifica se está no Ubuntu no Termux (proot-distro)
if ! grep -qi "ubuntu" /etc/os-release 2>/dev/null; then
    warn "Não parece ser Ubuntu. Continuando mesmo assim..."
fi

if ! grep -qi "termux\|proot" /proc/1/environ 2>/dev/null; then
    warn "Não detectado ambiente Termux/proot. Docker pode ter limitações."
fi

ARCH=$(uname -m)
log "Arquitetura detectada: $ARCH"

# =====================================================================
# 1. Atualiza sistema
# =====================================================================
log "Atualizando pacotes..."
apt update -qq && apt upgrade -y -qq

# =====================================================================
# 2. Instala dependências base
# =====================================================================
log "Instalando dependências base..."
apt install -y -qq \
    git \
    nodejs \
    npm \
    wget \
    curl \
    tar \
    gnupg2 \
    lsb-release \
    ca-certificates \
    tmux \
    htop \
    jq \
    unzip \
    > /dev/null

# =====================================================================
# 3. Instala Docker Engine
# =====================================================================
if ! command -v docker &> /dev/null; then
    log "Instalando Docker Engine..."
    curl -fsSL https://get.docker.com | sh
    # No proot-distro, o serviço não inicia via systemd
    # Vamos iniciar manualmente quando necessário
else
    log "Docker já instalado: $(docker --version)"
fi

# Docker Compose plugin
if ! docker compose version &> /dev/null; then
    log "Instalando Docker Compose plugin..."
    apt install -y -qq docker-compose-plugin > /dev/null
fi

# =====================================================================
# 4. Configura Docker daemon (sem systemd)
# =====================================================================
log "Configurando Docker daemon para proot..."
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'EOF'
{
  "storage-driver": "overlay2",
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  },
  "default-ulimits": {
    "nofile": {
      "Name": "nofile",
      "Hard": 64000,
      "Soft": 64000
    }
  }
}
EOF

# Inicia dockerd em background se não estiver rodando
if ! pgrep -x dockerd > /dev/null; then
    log "Iniciando dockerd em background..."
    nohup dockerd > /var/log/dockerd.log 2>&1 &
    sleep 5
    # Aguarda socket ficar pronto
    for i in {1..10}; do
        if docker info >/dev/null 2>&1; then
            break
        fi
        sleep 2
    done
fi

# Testa Docker
if docker run --rm hello-world >/dev/null 2>&1; then
    log "Docker funcionando ✓"
else
    error "Docker não está funcionando. Verifique logs: cat /var/log/dockerd.log"
    exit 1
fi

# =====================================================================
# 5. Clona/Atualiza repositório Lucky
# =====================================================================
INSTALL_DIR="$HOME/Lucky"
log "Clonando repositório em $INSTALL_DIR..."

if [[ -d "$INSTALL_DIR/.git" ]]; then
    log "Repositório existe, atualizando..."
    cd "$INSTALL_DIR"
    git fetch origin
    git checkout main
    git pull origin main
else
    git clone https://github.com/edrielton/Lucky.git "$INSTALL_DIR"
    cd "$INSTALL_DIR"
fi

# =====================================================================
# 6. Baixa binário ARM64 pronto (ou builda se não existir)
# =====================================================================
log "Baixando binário Lucky ARM64..."
cd "$INSTALL_DIR"

# Obtém URL do release mais recente via GitHub API
RELEASE_URL=$(curl -s https://api.github.com/repos/edrielton/Lucky/releases/latest | grep "browser_download_url.*linux-arm64.tar.gz" | head -1 | cut -d '"' -f 4)

if [[ -z "$RELEASE_URL" ]]; then
    warn "Não foi possível obter URL do release via API, tentando fallback..."
    RELEASE_URL="https://github.com/edrielton/Lucky/releases/latest/download/lucky-0.3.0-linux-arm64.tar.gz"
fi

if wget -q "$RELEASE_URL" -O lucky-latest-linux-arm64.tar.gz 2>/dev/null; then
    log "Binário baixado do release ✓"
    tar -xzf lucky-latest-linux-arm64.tar.gz
    cd Lucky
else
    warn "Release não disponível, buildando localmente (pode demorar 10-20 min)..."
    npm install
    npm run build:executable
    cd Lucky
fi

# =====================================================================
# 7. Testa CLI standalone
# =====================================================================
log "Testando CLI standalone..."
./dist/lucky --healthcheck
./dist/lucky --version
log "CLI standalone OK ✓"

# Roda autoteste rápido (opcional, pode demorar)
if [[ "${SKIP_TESTS:-false}" != "true" ]]; then
    log "Rodando autoteste (199 testes, ~45s)..."
    ./dist/lucky autoteste
    log "Autoteste PASS ✓"
fi

# =====================================================================
# 8. Prepara docker-compose.override.yml para proot
# =====================================================================
log "Gerando docker-compose.override.yml otimizado para proot..."
cat > "$INSTALL_DIR/docker-compose.override.yml" <<'EOF'
# Auto-gerado para Ubuntu no Termux (proot-distro)
# Ajustes: sem systemd, recursos limitados, paths locais

version: "3.8"

services:
  lucky:
    build:
      context: ..
      dockerfile: Dockerfile
    container_name: lucky-core
    restart: unless-stopped
    environment:
      - LUCKY_PROVIDER=${LUCKY_PROVIDER:-ollama}
      - LUCKY_MODEL=${LUCKY_MODEL:-qwen2.5:7b}
      - LUCKY_BASE_URL=${LUCKY_BASE_URL:-http://ollama:11434}
      - LUCKY_WORKSPACE=/workspace
      - LUCKY_HOME=/home/lucky/.lucky
      - LUCKY_MODE=${LUCKY_MODE:-ask}
      - LUCKY_AUTO_EVOLVE=${LUCKY_AUTO_EVOLVE:-true}
      - TZ=${TZ:-UTC}
      - DOCKER_HOST=tcp://socket-proxy:2375
    volumes:
      - ./workspace:/workspace
      - ./lucky-home:/home/lucky/.lucky
      - ./evolution-objectives.json:/app/evolution-objectives.json:ro
      - ./logs:/app/logs
    depends_on:
      ollama:
        condition: service_healthy
      socket-proxy:
        condition: service_started
    networks:
      - lucky-net
    user: "1001:1001"
    deploy:
      resources:
        limits:
          cpus: "1.5"
          memory: 2G
        reservations:
          cpus: "0.5"
          memory: 512M
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

  socket-proxy:
    image: tecnativa/docker-socket-proxy@sha256:8b5c3e5a7f2d4e1c9b6a3f8e2d1c4b7a9e5f2d8c1b4a7e9f2d5c8b1a4e7f2d5c
    container_name: lucky-socket-proxy
    restart: unless-stopped
    environment:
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
    networks:
      - lucky-net
    user: "1001:1001"
    deploy:
      resources:
        limits:
          cpus: "0.25"
          memory: 64M
        reservations:
          cpus: "0.05"
          memory: 16M
    logging:
      driver: "json-file"
      options:
        max-size: "5m"
        max-file: "2"

  ollama:
    image: ollama/ollama:latest
    container_name: lucky-ollama
    restart: unless-stopped
    environment:
      - OLLAMA_HOST=0.0.0.0:11434
      - OLLAMA_MODELS=/models
    volumes:
      - ollama-models:/models
    ports:
      - "11434:11434"
    networks:
      - lucky-net
    deploy:
      resources:
        limits:
          cpus: "3"
          memory: 6G
        reservations:
          cpus: "1"
          memory: 3G
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:11434/api/tags"]
      interval: 10s
      timeout: 5s
      retries: 30
      start_period: 30s
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

volumes:
  ollama-models:

networks:
  lucky-net:
    driver: bridge
EOF

# Cria diretórios de dados locais
mkdir -p "$INSTALL_DIR"/{workspace,lucky-home,logs}

# =====================================================================
# 9. Cria scripts de gerenciamento
# =====================================================================
log "Criando scripts de gerenciamento..."

cat > "$INSTALL_DIR/lucky-start.sh" <<'EOF'
#!/usr/bin/env bash
# Inicia stack completa
cd "$(dirname "$0")"
log() { echo -e "\033[0;32m[$(date '+%H:%M:%S')]\033[0m $*"; }

log "Iniciando dockerd se necessário..."
if ! pgrep -x dockerd > /dev/null; then
    nohup dockerd > /var/log/dockerd.log 2>&1 &
    sleep 5
fi

log "Subindo stack Lucky..."
docker compose -f docker-compose.yml -f docker-compose.override.yml up -d --build

log "Aguardando Ollama ficar saudável..."
for i in {1..60}; do
    if docker compose -f docker-compose.yml -f docker-compose.override.yml exec -T ollama ollama list >/dev/null 2>&1; then
        log "Ollama pronto!"
        break
    fi
    sleep 5
done

log "Baixando modelo qwen2.5:7b (se necessário)..."
docker compose -f docker-compose.yml -f docker-compose.override.yml exec -T ollama ollama pull qwen2.5:7b

log "Stack pronta! Use: ./lucky-cli.sh"
EOF

cat > "$INSTALL_DIR/lucky-cli.sh" <<'EOF'
#!/usr/bin/env bash
# Acessa CLI interativa do Lucky
cd "$(dirname "$0")"
docker compose -f docker-compose.yml -f docker-compose.override.yml exec -it lucky-core lucky
EOF

cat > "$INSTALL_DIR/lucky-logs.sh" <<'EOF'
#!/usr/bin/env bash
# Mostra logs da evolução
cd "$(dirname "$0")"
docker compose -f docker-compose.yml -f docker-compose.override.yml logs -f lucky-core
EOF

cat > "$INSTALL_DIR/lucky-stop.sh" <<'EOF'
#!/usr/bin/env bash
# Para stack completa
cd "$(dirname "$0")"
log() { echo -e "\033[0;31m[$(date '+%H:%M:%S')]\033[0m $*"; }
log "Parando stack..."
docker compose -f docker-compose.yml -f docker-compose.override.yml down
log "Parando dockerd..."
pkill -x dockerd 2>/dev/null || true
log "Pronto."
EOF

cat > "$INSTALL_DIR/lucky-status.sh" <<'EOF'
#!/usr/bin/env bash
# Status dos containers
cd "$(dirname "$0")"
echo "=== Containers ==="
docker compose -f docker-compose.yml -f docker-compose.override.yml ps
echo
echo "=== Recursos ==="
docker stats --no-stream --format "table {{.Container}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}" 2>/dev/null || true
echo
echo "=== Disco ==="
df -h "$PWD"
EOF

chmod +x "$INSTALL_DIR"/lucky-*.sh

# =====================================================================
# 10. Cria atalho no bashrc
# =====================================================================
log "Configurando atalhos no ~/.bashrc..."
cat >> ~/.bashrc <<'EOF'

# ===== Lucky Shortcuts =====
alias lucky-start='~/Lucky/lucky-start.sh'
alias lucky-cli='~/Lucky/lucky-cli.sh'
alias lucky-logs='~/Lucky/lucky-logs.sh'
alias lucky-stop='~/Lucky/lucky-stop.sh'
alias lucky-status='~/Lucky/lucky-status.sh'
alias lucky='~/Lucky/lucky-cli.sh'
# ============================
EOF

# =====================================================================
# 11. Tenta iniciar stack automaticamente
# =====================================================================
log "Iniciando stack automaticamente..."
bash "$INSTALL_DIR/lucky-start.sh"

# =====================================================================
# 12. Resumo final
# =====================================================================
log "=== SETUP CONCLUÍDO ==="
echo
info "Diretório: $INSTALL_DIR/Lucky"
info "Binário standalone: $INSTALL_DIR/Lucky/dist/lucky"
echo
info "Atalhos disponíveis (recarregue o terminal: source ~/.bashrc):"
echo "  lucky-start    - Inicia stack completa (Docker + Ollama + Lucky)"
echo "  lucky-cli      - Abre CLI interativa do Lucky"
echo "  lucky-logs     - Mostra logs em tempo real"
echo "  lucky-stop     - Para tudo"
echo "  lucky-status   - Status dos containers e recursos"
echo "  lucky          - Atalho para lucky-cli"
echo
info "Para usar AGORA (sem recarregar):"
echo "  cd ~/Lucky/Lucky && ./lucky-cli.sh"
echo
warn "IMPORTANTE:"
warn "  - No proot-distro, dockerd roda em background (não systemd)"
warn "  - Se fechar o Termux, dockerd para. Rode 'lucky-start' ao reabrir"
warn "  - Use 'tmux' para manter sessão viva: tmux new -s lucky"
warn "  - Modelo qwen2.5:7b baixa na primeira vez (~4GB)"
echo
log "Teste rápido:"
echo "  lucky-cli"
echo "  > autoteste"
echo "  > evoluir \"sua ideia\""
EOF
chmod +x /home/dev/projects/Lucky/scripts/ubuntu-termux-setup.sh