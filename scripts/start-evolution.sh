#!/bin/bash
# =====================================================================
# Lucky - Script de Inicialização para Evolução Contínua 24h
# Uso: ./scripts/start-evolution.sh [opções]
# =====================================================================

set -euo pipefail

# Cores
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $*"; }
log_ok() { echo -e "${GREEN}[OK]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
log_error() { echo -e "${RED}[ERROR]${NC} $*"; }

# Configurações padrão
COMPOSE_FILE="docker-compose.yml"
ENV_FILE=".env"
OBJECTIVES_FILE="evolution-objectives.json"
LOG_DIR="logs/evolution"
MAX_CYCLES=999
DELAY_MS=30000
RESUME=false
PULL_MODEL=true
BUILD_FIRST=false
DETACHED=false
AUTO_UPDATE=false

show_help() {
    cat <<EOF
Lucky Evolução Contínua - Inicializador

Uso: $0 [opções]

Opções:
  -c, --compose <arquivo>     Docker compose file (padrão: docker-compose.yml)
  -e, --env <arquivo>         Arquivo .env (padrão: .env)
  -o, --objectives <arquivo>  JSON de objetivos (padrão: evolution-objectives.json)
  -l, --log-dir <dir>         Diretório de logs (padrão: logs/evolution)
  -m, --max-cycles <n>        Máximo de ciclos (padrão: 999 = ilimitado)
  -d, --delay <ms>            Delay entre ciclos em ms (padrão: 30000)
  -r, --resume                Retomar do último ciclo incompleto
  --no-pull                   Não fazer pull do modelo Ollama
  --build                     Fazer build da imagem Lucky antes de subir
  --detached                  Rodar em background (detached)
  --auto-update               Incluir watchtower para auto-update
  -h, --help                  Mostra esta ajuda

Exemplos:
  $0                                    # Padrão: 24h contínuo com objetivos default
  $0 --max-cycles 5 --delay 60000       # 5 ciclos, 1min entre cada
  $0 --resume                           # Retoma onde parou
  $0 --build --detached                 # Build + background
  $0 --auto-update                      # Com watchtower

Pré-requisitos:
  - Docker + Docker Compose instalados
  - .env configurado (copie .env.example)
  - evolution-objectives.json existente
  - Porta 11434 livre para Ollama

EOF
}

# Parse args
while [[ $# -gt 0 ]]; do
    case $1 in
        -c|--compose) COMPOSE_FILE="$2"; shift 2 ;;
        -e|--env) ENV_FILE="$2"; shift 2 ;;
        -o|--objectives) OBJECTIVES_FILE="$2"; shift 2 ;;
        -l|--log-dir) LOG_DIR="$2"; shift 2 ;;
        -m|--max-cycles) MAX_CYCLES="$2"; shift 2 ;;
        -d|--delay) DELAY_MS="$2"; shift 2 ;;
        -r|--resume) RESUME=true; shift ;;
        --no-pull) PULL_MODEL=false; shift ;;
        --build) BUILD_FIRST=true; shift ;;
        --detached) DETACHED=true; shift ;;
        --auto-update) AUTO_UPDATE=true; shift ;;
        -h|--help) show_help; exit 0 ;;
        *) log_error "Opção desconhecida: $1"; show_help; exit 1 ;;
    esac
done

# Verificações
if [[ ! -f "$COMPOSE_FILE" ]]; then
    log_error "Arquivo compose não encontrado: $COMPOSE_FILE"
    exit 1
fi

if [[ ! -f "$ENV_FILE" ]]; then
    log_error "Arquivo .env não encontrado: $ENV_FILE"
    log_info "Copie .env.example para .env e ajuste:"
    echo "  cp .env.example .env"
    exit 1
fi

if [[ ! -f "$OBJECTIVES_FILE" ]]; then
    log_error "Arquivo de objetivos não encontrado: $OBJECTIVES_FILE"
    exit 1
fi

# Carrega .env
set -a
source "$ENV_FILE"
set +a

log_info "=== Lucky Evolução Contínua ==="
log_info "Compose: $COMPOSE_FILE"
log_info "Env: $ENV_FILE"
log_info "Objetivos: $OBJECTIVES_FILE"
log_info "Logs: $LOG_DIR"
log_info "Max ciclos: $MAX_CYCLES"
log_info "Delay: ${DELAY_MS}ms"
log_info "Resume: $RESUME"
log_info "Provider: ${LUCKY_PROVIDER:-ollama}"
log_info "Model: ${LUCKY_MODEL:-qwen2.5:7b}"

# Build se solicitado
if [[ "$BUILD_FIRST" == true ]]; then
    log_info "Building Lucky image..."
    docker compose -f "$COMPOSE_FILE" build lucky
fi

# Sobe serviços
PROFILES=()
[[ "$AUTO_UPDATE" == true ]] && PROFILES+=(--profile auto-update)

log_info "Subindo containers..."
docker compose -f "$COMPOSE_FILE" "${PROFILES[@]}" up -d

# Aguarda Ollama ficar saudável
log_info "Aguardando Ollama ficar pronto..."
for i in {1..60}; do
    if docker compose -f "$COMPOSE_FILE" exec -T ollama curl -sf http://localhost:11434/api/tags >/dev/null 2>&1; then
        log_ok "Ollama está respondendo"
        break
    fi
    if [[ $i -eq 60 ]]; then
        log_error "Timeout aguardando Ollama"
        exit 1
    fi
    sleep 2
done

# Pull do modelo se necessário
if [[ "$PULL_MODEL" == true ]]; then
    MODEL="${LUCKY_MODEL:-qwen2.5:7b}"
    log_info "Verificando/pullando modelo: $MODEL"
    if docker compose -f "$COMPOSE_FILE" exec -T ollama ollama list | grep -q "^$MODEL "; then
        log_ok "Modelo $MODEL já está disponível"
    else
        log_info "Fazendo pull de $MODEL (pode demorar)..."
        docker compose -f "$COMPOSE_FILE" exec -T ollama ollama pull "$MODEL"
        log_ok "Modelo $MODEL pronto"
    fi
fi

# Verifica se a imagem node:22.18-alpine existe para sandbox
log_info "Verificando imagem de sandbox (node:22.18-alpine)..."
if ! docker image inspect node:22.18-alpine >/dev/null 2>&1; then
    log_warn "Imagem node:22.18-alpine não encontrada localmente. Fazendo pull..."
    docker pull node:22.18-alpine
    log_ok "Imagem de sandbox pronta"
else
    log_ok "Imagem de sandbox já disponível"
fi

# Prepara diretórios
mkdir -p "$LOG_DIR"
mkdir -p workspace

# Executa evolução contínua
log_info "Iniciando evolução contínua..."

ARGS=(
    --objectives "$OBJECTIVES_FILE"
    --log-dir "$LOG_DIR"
    --max-cycles "$MAX_CYCLES"
    --delay-ms "$DELAY_MS"
)
[[ "$RESUME" == true ]] && ARGS+=(--resume)

if [[ "$DETACHED" == true ]]; then
    log_info "Rodando em background (detached)..."
    nohup docker compose -f "$COMPOSE_FILE" exec -T lucky \
        node --experimental-strip-types --no-warnings scripts/evolve-continuous.ts "${ARGS[@]}" \
        > "$LOG_DIR/evolution-$(date +%Y%m%d-%H%M%S).log" 2>&1 &
    PID=$!
    echo $PID > "$LOG_DIR/evolution.pid"
    log_ok "Evolução iniciada em background (PID: $PID)"
    log_info "Logs: tail -f $LOG_DIR/evolution-*.log"
    log_info "Para parar: kill $PID && docker compose -f $COMPOSE_FILE down"
else
    log_info "Rodando em foreground (Ctrl+C para parar)..."
    docker compose -f "$COMPOSE_FILE" exec -T lucky \
        node --experimental-strip-types --no-warnings scripts/evolve-continuous.ts "${ARGS[@]}"
fi