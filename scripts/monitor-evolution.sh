#!/usr/bin/env bash
# =====================================================================
# Lucky Evolution Monitor - Dashboard simples no terminal
# =====================================================================
# Uso: watch -n 10 /opt/lucky/scripts/monitor-evolution.sh
# Ou:  /opt/lucky/scripts/monitor-evolution.sh --once
# =====================================================================

set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/lucky}"
DATA_DIR="${DATA_DIR:-/var/lib/lucky}"
LOG_DIR="${LOG_DIR:-/var/log/lucky}"
EVOLUTION_LOG_DIR="${EVOLUTION_LOG_DIR:-$DATA_DIR/evolution}"

ONCE=false
if [[ "${1:-}" == "--once" ]]; then
  ONCE=true
fi

clear_screen() { [[ "$ONCE" == "false" ]] && clear || true; }

print_header() {
  echo "╔═══════════════════════════════════════════════════════════════════╗"
  echo "║  LUCKY EVOLUTION MONITOR  $(date '+%Y-%m-%d %H:%M:%S')                    ║"
  echo "╚═══════════════════════════════════════════════════════════════════╝"
}

print_section() { echo -e "\n\033[1;34m▶ $1\033[0m"; }

# 1. Systemd Status
print_section "SERVIÇOS SYSTEMD"
systemctl is-active lucky-stack.service lucky-evolution.service lucky-cleanup.timer 2>/dev/null | paste -d' ' - - - | awk '{printf "  lucky-stack:      %s\n  lucky-evolution:  %s\n  lucky-cleanup:    %s\n", $1, $2, $3}'

# 2. Docker Containers
print_section "CONTAINERS DOCKER"
cd "$INSTALL_DIR" 2>/dev/null || true
docker compose -f docker-compose.yml -f docker-compose.override.yml ps --format "table {{.Name}}\t{{.Status}}\t{{.Health}}" 2>/dev/null || echo "  (stack não iniciada)"

# 3. Recursos
print_section "RECURSOS"
echo "  CPU:  $(nproc) cores | Load: $(uptime | awk -F'load average:' '{print $2}')"
echo "  RAM:  $(free -h | awk '/Mem:/ {print $3 " / " $2}')"
echo "  Disk: $(df -h /var/lib/lucky 2>/dev/null | awk 'NR==2 {print $3 " / " $2 " (" $5 ")"}')"

# 4. Evolução - Último ciclo
print_section "ÚLTIMO CICLO DE EVOLUÇÃO"
if [[ -d "$EVOLUTION_LOG_DIR" ]]; then
  LAST_LOG=$(ls -t "$EVOLUTION_LOG_DIR"/cycle-*.json 2>/dev/null | head -1)
  if [[ -n "$LAST_LOG" ]]; then
    jq -r '
      "  Ciclo:       \(.cycle)\n  Objetivo:    \(.objectiveId)\n  Status:      \(.status)\n  Início:      \(.startedAt)\n  Fim:         \(.endedAt // "em andamento")\n  Tentativas:  \(.attempts)\n  Testes:      \(.testsOk // "N/A")\n  Quality:     \(.qualityOk // "N/A")\n  Hash:        \(.finalHash // "N/A" | .[0:12])" ' "$LAST_LOG" 2>/dev/null || cat "$LAST_LOG"
  else
    echo "  Nenhum ciclo executado ainda"
  fi
else
  echo "  Diretório de logs não encontrado"
fi

# 5. Últimas linhas do journal
print_section "ÚLTIMOS LOGS (lucky-evolution)"
journalctl -u lucky-evolution -n 10 --no-pager -q 2>/dev/null | tail -10 | sed 's/^/  /' || echo "  (sem logs)"

# 6. Próxima ação necessária
print_section "AÇÃO NECESSÁRIA"
if [[ -d "$EVOLUTION_LOG_DIR" ]]; then
  LAST_LOG=$(ls -t "$EVOLUTION_LOG_DIR"/cycle-*.json 2>/dev/null | head -1)
  if [[ -n "$LAST_LOG" ]]; then
    STATUS=$(jq -r '.status' "$LAST_LOG" 2>/dev/null)
    if [[ "$STATUS" == "awaiting_publicar" ]]; then
      HASH=$(jq -r '.finalHash' "$LAST_LOG" 2>/dev/null | cut -c1-12)
      echo -e "  \033[1;33m⚠ PUBLICAÇÃO PENDENTE\033[0m"
      echo "  Execute: docker compose exec -it lucky lucky"
      echo "  Digite:  PUBLICAR $HASH"
    elif [[ "$STATUS" == "running" || "$STATUS" == "auto_executar" || "$STATUS" == "auto_aprovar" ]]; then
      echo "  Evolução em andamento..."
    elif [[ "$STATUS" == "failed" ]]; then
      ERROR=$(jq -r '.error' "$LAST_LOG" 2>/dev/null)
      echo -e "  \033[1;31m✗ FALHOU:\033[0m $ERROR"
    else
      echo "  Status: $STATUS"
    fi
  fi
fi

if [[ "$ONCE" == "false" ]]; then
  echo
  echo "Pressione Ctrl+C para sair | Atualizando a cada 10s..."
  sleep 10
  exec "$0"
fi