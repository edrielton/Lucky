#!/usr/bin/env bash
# =====================================================================
# Lucky VPS Bootstrap - Deploy completo para evolução contínua 24/7
# =====================================================================
# Uso: curl -fsSL https://raw.githubusercontent.com/edrielton/Lucky/main/scripts/bootstrap-vps.sh | bash
# Ou:  wget -qO- https://raw.githubusercontent.com/edrielton/Lucky/main/scripts/bootstrap-vps.sh | bash
#
# Requisitos:
# - Ubuntu 22.04/24.04 ou Debian 12 (ARM64 ou x86_64)
# - Acesso root/sudo
# - 4GB+ RAM, 20GB+ disco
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

# Configurações (podem ser sobrescritas via env)
REPO_URL="${REPO_URL:-https://github.com/edrielton/Lucky.git}"
BRANCH="${BRANCH:-main}"
INSTALL_DIR="${INSTALL_DIR:-/opt/lucky}"
SERVICE_USER="${SERVICE_USER:-lucky}"
DATA_DIR="${DATA_DIR:-/var/lib/lucky}"
LOG_DIR="${LOG_DIR:-/var/log/lucky}"
EVOLUTION_CYCLES="${EVOLUTION_CYCLES:-0}"  # 0 = infinito
EVOLUTION_DELAY_MS="${EVOLUTION_DELAY_MS:-30000}"
TZ="${TZ:-UTC}"

# Detecta arquitetura
ARCH=$(uname -m)
case $ARCH in
  aarch64|arm64) DOCKER_ARCH="linux/arm64" ;;
  x86_64|amd64) DOCKER_ARCH="linux/amd64" ;;
  *) error "Arquitetura não suportada: $ARCH"; exit 1 ;;
esac

log "=== Lucky VPS Bootstrap ==="
info "Arquitetura: $ARCH ($DOCKER_ARCH)"
info "Diretório: $INSTALL_DIR"
info "Usuário: $SERVICE_USER"
info "Repo: $REPO_URL @ $BRANCH"

# Verifica root
if [[ $EUID -ne 0 ]]; then
  error "Execute como root (sudo)"
  exit 1
fi

# =====================================================================
# 1. Atualiza sistema e instala dependências base
# =====================================================================
log "Atualizando sistema..."
apt-get update -qq
apt-get install -y -qq \
  ca-certificates \
  curl \
  gnupg \
  lsb-release \
  git \
  htop \
  jq \
  unzip \
  > /dev/null

# =====================================================================
# 2. Instala Docker Engine
# =====================================================================
if ! command -v docker &> /dev/null; then
  log "Instalando Docker Engine..."
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin > /dev/null
  systemctl enable --now docker
else
  log "Docker já instalado: $(docker --version)"
fi

# =====================================================================
# 3. Cria usuário de serviço
# =====================================================================
log "Configurando usuário de serviço: $SERVICE_USER"
if ! id "$SERVICE_USER" &>/dev/null; then
  useradd --system --shell /bin/bash --home-dir "$DATA_DIR" --create-home "$SERVICE_USER"
fi
usermod -aG docker "$SERVICE_USER"
mkdir -p "$DATA_DIR"/{workspace,home,logs,evolution}
mkdir -p "$LOG_DIR"
chown -R "$SERVICE_USER:$SERVICE_USER" "$DATA_DIR" "$LOG_DIR"

# =====================================================================
# 4. Clone/Atualiza repositório
# =====================================================================
log "Clonando repositório..."
if [[ -d "$INSTALL_DIR/.git" ]]; then
  log "Repositório existe, atualizando..."
  cd "$INSTALL_DIR"
  sudo -u "$SERVICE_USER" git fetch origin
  sudo -u "$SERVICE_USER" git checkout "$BRANCH"
  sudo -u "$SERVICE_USER" git pull origin "$BRANCH"
else
  sudo -u "$SERVICE_USER" git clone --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"

# =====================================================================
# 5. Configura docker-compose.override.yml
# =====================================================================
log "Gerando docker-compose.override.yml..."
cat > "$INSTALL_DIR/docker-compose.override.yml" <<EOF
# Auto-gerado pelo bootstrap-vps.sh - NÃO EDITE MANUALMENTE
# Edite variáveis no /etc/default/lucky-evolution ou reexecute bootstrap

version: "3.8"

services:
  lucky:
    environment:
      - LUCKY_PROVIDER=\${LUCKY_PROVIDER:-ollama}
      - LUCKY_MODEL=\${LUCKY_MODEL:-qwen2.5:7b}
      - LUCKY_BASE_URL=\${LUCKY_BASE_URL:-http://ollama:11434}
      - LUCKY_WORKSPACE=/workspace
      - LUCKY_HOME=/home/lucky/.lucky
      - LUCKY_MODE=\${LUCKY_MODE:-ask}
      - LUCKY_AUTO_EVOLVE=\${LUCKY_AUTO_EVOLVE:-true}
      - TZ=\${TZ:-$TZ}
      - DOCKER_HOST=tcp://socket-proxy:2375
    volumes:
      - $DATA_DIR/workspace:/workspace
      - $DATA_DIR/home:/home/lucky/.lucky
      - $INSTALL_DIR/evolution-objectives.json:/app/evolution-objectives.json:ro
      - $DATA_DIR/logs:/app/logs
    deploy:
      resources:
        limits:
          cpus: "\${LUCKY_CPUS_LIMIT:-2}"
          memory: \${LUCKY_MEMORY_LIMIT:-3G}
        reservations:
          cpus: "\${LUCKY_CPUS_RESERVE:-0.5}"
          memory: \${LUCKY_MEMORY_RESERVE:-1G}
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "5"

  ollama:
    deploy:
      resources:
        limits:
          cpus: "\${OLLAMA_CPUS_LIMIT:-4}"
          memory: \${OLLAMA_MEMORY_LIMIT:-8G}
        reservations:
          cpus: "\${OLLAMA_CPUS_RESERVE:-1}"
          memory: \${OLLAMA_MEMORY_RESERVE:-4G}
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

  socket-proxy:
    logging:
      driver: "json-file"
      options:
        max-size: "5m"
        max-file: "2"
EOF

chown "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR/docker-compose.override.yml"

# =====================================================================
# 6. Cria arquivo de environment para systemd
# =====================================================================
log "Criando /etc/default/lucky-evolution..."
cat > /etc/default/lucky-evolution <<EOF
# Configuração da evolução contínua - Edite conforme necessário
LUCKY_PROVIDER=ollama
LUCKY_MODEL=qwen2.5:7b
LUCKY_BASE_URL=http://ollama:11434
LUCKY_MODE=ask
LUCKY_AUTO_EVOLVE=true
TZ=$TZ

# Recursos (ajuste conforme seu VPS)
LUCKY_CPUS_LIMIT=2
LUCKY_MEMORY_LIMIT=3G
LUCKY_CPUS_RESERVE=0.5
LUCKY_MEMORY_RESERVE=1G

OLLAMA_CPUS_LIMIT=4
OLLAMA_MEMORY_LIMIT=8G
OLLAMA_CPUS_RESERVE=1
OLLAMA_MEMORY_RESERVE=4G

# Evolução
EVOLUTION_CYCLES=$EVOLUTION_CYCLES
EVOLUTION_DELAY_MS=$EVOLUTION_DELAY_MS
EVOLUTION_OBJECTIVES=$INSTALL_DIR/evolution-objectives.json
EVOLUTION_LOG_DIR=$DATA_DIR/evolution
EOF

# =====================================================================
# 7. Cria systemd service para a stack Docker
# =====================================================================
log "Criando systemd service: lucky-stack.service..."
cat > /etc/systemd/system/lucky-stack.service <<'EOF'
[Unit]
Description=Lucky Stack (Ollama + Lucky + Socket Proxy)
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/lucky
EnvironmentFile=/etc/default/lucky-evolution
ExecStartPre=/bin/bash -c 'until docker compose -f docker-compose.yml -f docker-compose.override.yml exec -T ollama ollama list 2>/dev/null | grep -q "qwen2.5:7b"; do echo "Aguardando modelo qwen2.5:7b..."; sleep 10; done'
ExecStart=/usr/bin/docker compose -f docker-compose.yml -f docker-compose.override.yml up --build --remove-orphans
ExecStop=/usr/bin/docker compose -f docker-compose.yml -f docker-compose.override.yml down
TimeoutStartSec=300
TimeoutStopSec=60
User=lucky
Group=lucky

# Restart policy
Restart=on-failure
RestartSec=30

# Security
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/lucky /var/lib/lucky /var/log/lucky

[Install]
WantedBy=multi-user.target
EOF

# =====================================================================
# 8. Cria systemd service para evolução contínua
# =====================================================================
log "Criando systemd service: lucky-evolution.service..."
cat > /etc/systemd/system/lucky-evolution.service <<'EOF'
[Unit]
Description=Lucky Evolução Contínua Supervisionada
Requires=lucky-stack.service
After=lucky-stack.service
# Aguarda ollama ficar healthy
ConditionPathExists=/var/lib/lucky/workspace

[Service]
Type=simple
WorkingDirectory=/opt/lucky
EnvironmentFile=/etc/default/lucky-evolution
ExecStartPre=/bin/bash -c 'timeout 300 bash -c "until docker compose -f docker-compose.yml -f docker-compose.override.yml exec -T ollama ollama list 2>/dev/null | grep -q qwen2.5:7b; do echo \"Aguardando modelo qwen2.5:7b...\"; sleep 10; done"'
ExecStart=/usr/bin/docker compose -f docker-compose.yml -f docker-compose.override.yml exec -T lucky node --experimental-strip-types --no-warnings scripts/evolve-continuous.ts \
  --objectives ${EVOLUTION_OBJECTIVES} \
  --log-dir ${EVOLUTION_LOG_DIR} \
  --max-cycles ${EVOLUTION_CYCLES} \
  --delay-ms ${EVOLUTION_DELAY_MS}
Restart=always
RestartSec=60
TimeoutStopSec=300
User=lucky
Group=lucky

# Logging
StandardOutput=journal
StandardError=journal
SyslogIdentifier=lucky-evolution

# Security
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/lucky /var/lib/lucky /var/log/lucky

[Install]
WantedBy=multi-user.target
EOF

# =====================================================================
# 9. Cria timer para limpeza de logs antigos
# =====================================================================
log "Criando systemd timer para limpeza..."
cat > /etc/systemd/system/lucky-cleanup.service <<'EOF'
[Unit]
Description=Lucky Cleanup - Remove logs e containers antigos

[Service]
Type=oneshot
WorkingDirectory=/opt/lucky
EnvironmentFile=/etc/default/lucky-evolution
ExecStart=/bin/bash -c '
  # Limpa logs Docker antigos (>7 dias)
  docker image prune -a -f --filter "until=168h" 2>/dev/null || true
  # Limpa logs de evolução (>30 dias)
  find /var/lib/lucky/evolution -name "*.json" -mtime +30 -delete 2>/dev/null || true
  find /var/lib/lucky/evolution -name "*.log" -mtime +30 -delete 2>/dev/null || true
  # Limpa journal antigo
  journalctl --vacuum-time=7d --unit=lucky-evolution 2>/dev/null || true
'
User=root
EOF

cat > /etc/systemd/system/lucky-cleanup.timer <<'EOF'
[Unit]
Description=Daily Lucky Cleanup

[Timer]
OnCalendar=daily
Persistent=true
RandomizedDelaySec=1h

[Install]
WantedBy=timers.target
EOF

# =====================================================================
# 10. Configura logrotate para logs da aplicação
# =====================================================================
log "Configurando logrotate..."
cat > /etc/logrotate.d/lucky <<'EOF'
/var/log/lucky/*.log {
    daily
    rotate 14
    compress
    delaycompress
    missingok
    notifempty
    create 0640 lucky lucky
    sharedscripts
    postrotate
        systemctl reload lucky-evolution > /dev/null 2>&1 || true
    endscript
}

/var/lib/lucky/evolution/*.log {
    daily
    rotate 30
    compress
    delaycompress
    missingok
    notifempty
    create 0640 lucky lucky
}
EOF

# =====================================================================
# 11. Habilita e inicia serviços
# =====================================================================
log "Recarregando systemd..."
systemctl daemon-reload

log "Habilitando serviços..."
systemctl enable lucky-stack.service
systemctl enable lucky-evolution.service
systemctl enable lucky-cleanup.timer

log "Iniciando stack Docker..."
systemctl start lucky-stack.service

# Aguarda containers subirem
log "Aguardando containers ficarem saudáveis..."
sleep 10
for i in {1..30}; do
  if docker compose -f "$INSTALL_DIR/docker-compose.yml" -f "$INSTALL_DIR/docker-compose.override.yml" ps --format json 2>/dev/null | jq -e '.Health == "healthy" or .State == "running"' >/dev/null 2>&1; then
    break
  fi
  sleep 5
done

# =====================================================================
# 12. Baixa modelo Ollama
# =====================================================================
log "Baixando modelo Ollama (qwen2.5:7b)..."
docker compose -f "$INSTALL_DIR/docker-compose.yml" -f "$INSTALL_DIR/docker-compose.override.yml" exec -T ollama ollama pull qwen2.5:7b || {
  warn "Pull do modelo falhou, tentará novamente quando evolução iniciar"
}

# =====================================================================
# 13. Inicia evolução contínua
# =====================================================================
log "Iniciando evolução contínua..."
systemctl start lucky-evolution.service
systemctl start lucky-cleanup.timer

# =====================================================================
# 14. Status final
# =====================================================================
log "=== Bootstrap Concluído ==="
echo
info "Serviços:"
systemctl status lucky-stack.service --no-pager -l
systemctl status lucky-evolution.service --no-pager -l
systemctl status lucky-cleanup.timer --no-pager -l
echo
info "Comandos úteis:"
echo "  Ver logs da evolução:    journalctl -u lucky-evolution -f"
echo "  Ver logs da stack:       journalctl -u lucky-stack -f"
echo "  Status containers:       docker compose -f $INSTALL_DIR/docker-compose.yml -f $INSTALL_DIR/docker-compose.override.yml ps"
echo "  Parar evolução:          systemctl stop lucky-evolution"
echo "  Reiniciar evolução:      systemctl restart lucky-evolution"
echo "  Parar tudo:              systemctl stop lucky-stack lucky-evolution"
echo "  Ver evolução no container: docker compose -f $INSTALL_DIR/docker-compose.yml -f $INSTALL_DIR/docker-compose.override.yml exec -it lucky node --experimental-strip-types --no-warnings scripts/evolve-continuous.ts --help"
echo
info "Diretorios:"
echo "  Código:        $INSTALL_DIR"
echo "  Dados:         $DATA_DIR"
echo "  Logs:          $LOG_DIR / $DATA_DIR/evolution"
echo "  Config:        /etc/default/lucky-evolution"
echo
warn "IMPORTANTE: A evolução PAUSA em 'PUBLICAR' aguardando sua aprovação."
warn "Acompanhe com: journalctl -u lucky-evolution -f"
warn "Quando vir 'PUBLICAR <hash>', acesse o container e aprove:"
warn "  docker compose exec -it lucky lucky"
warn "  > (digite PUBLICAR <hash> quando solicitado)"