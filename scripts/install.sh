#!/usr/bin/env bash
# =====================================================================
# Lucky Installer - One-liner para VPS
# =====================================================================
# curl -fsSL https://raw.githubusercontent.com/edrielton/Lucky/main/scripts/install.sh | bash
# wget -qO- https://raw.githubusercontent.com/edrielton/Lucky/main/scripts/install.sh | bash
# =====================================================================

set -euo pipefail

REPO="edrielton/Lucky"
BRANCH="main"
SCRIPT_URL="https://raw.githubusercontent.com/$REPO/$BRANCH/scripts/bootstrap-vps.sh"

echo "=== Lucky VPS Installer ==="
echo "Baixando bootstrap script de $SCRIPT_URL"
echo

# Verifica se é root
if [[ $EUID -ne 0 ]]; then
  echo "ERRO: Execute como root (sudo)"
  echo "  sudo curl -fsSL $SCRIPT_URL | bash"
  exit 1
fi

# Baixa e executa
curl -fsSL "$SCRIPT_URL" | bash -s -- "$@"

echo
echo "=== Instalação concluída ==="
echo "Acompanhe a evolução: journalctl -u lucky-evolution -f"