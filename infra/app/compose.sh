#!/usr/bin/env bash
# =====================================================================
# `docker compose` do app, com os argumentos que ele sempre precisa.
#
#   bash compose.sh up -d --build
#   bash compose.sh logs -f app
#   bash compose.sh ps
#
# Por que existe, em vez de digitar o comando:
#
#   --env-file do Supabase   as chaves são lidas de lá, sem cópia.
#   -f docker-compose.yml    OBRIGATÓRIO. O .env do Supabase define
#                            COMPOSE_FILE para o compose DELE; sem o -f essa
#                            variável vaza para cá e o Docker procura o
#                            arquivo de ajuste do Supabase nesta pasta.
#                            Foi o primeiro erro do primeiro deploy.
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")"
SUPABASE_DIR="${SUPABASE_DIR:-/var/local/apps/supabase}"
[ -f .env ] || { echo "Falta infra/app/.env (copie de .env.example)."; exit 1; }
exec docker compose -f docker-compose.yml \
  --env-file "$SUPABASE_DIR/.env" --env-file .env "$@"
