#!/usr/bin/env bash
# =====================================================================
# Aplica os SQL de supabase/ no banco, NA ORDEM, de dentro do servidor.
#
# Usa o psql que já existe no container do banco, pelo socket local, como
# `postgres`. Não precisa de node, de túnel, nem de a senha sair do servidor.
# (De outra máquina, o equivalente é `npm run sada:migrar`.)
#
#   cd /var/local/apps/BRID-SYSTEM
#   bash infra/aplicar-esquema.sh           # mostra o que faria
#   bash infra/aplicar-esquema.sh --sim     # aplica
#
# A ordem vem de supabase/ORDEM.txt. Todos os arquivos são idempotentes:
# falhou no meio, corrija e rode de novo.
# =====================================================================
set -euo pipefail

SUPABASE_DIR="${SUPABASE_DIR:-/var/local/apps/supabase}"
AQUI="$(cd "$(dirname "$0")/.." && pwd)"
ORDEM="$AQUI/supabase/ORDEM.txt"

[ -f "$ORDEM" ] || { echo "Não achei $ORDEM"; exit 1; }
[ -f "$SUPABASE_DIR/docker-compose.yml" ] || {
  echo "Não achei o compose do Supabase em $SUPABASE_DIR (ajuste SUPABASE_DIR)."; exit 1; }

# `tr -d '\r'`: o arquivo pode ter chegado com fim de linha do Windows.
mapfile -t ARQUIVOS < <(tr -d '\r' < "$ORDEM" | sed 's/[[:space:]]*$//' | grep -vE '^(#|$)')

echo "Banco : container db de $SUPABASE_DIR"
echo "Passos: ${#ARQUIVOS[@]}"
echo

if [ "${1:-}" != "--sim" ]; then
  n=0
  for f in "${ARQUIVOS[@]}"; do
    n=$((n + 1))
    [ -f "$AQUI/supabase/$f" ] || { echo "  FALTA  $f"; exit 1; }
    printf "  %2d. %s\n" "$n" "$f"
  done
  echo
  echo "Nada foi executado. Rode com --sim para aplicar."
  exit 0
fi

n=0
for f in "${ARQUIVOS[@]}"; do
  n=$((n + 1))
  printf "  %2d/%d %-44s" "$n" "${#ARQUIVOS[@]}" "$f"
  # ON_ERROR_STOP: sem ele o psql segue adiante depois de um erro e devolve
  # zero — a migração "passaria" com metade aplicada.
  if saida=$(cd "$SUPABASE_DIR" && docker compose exec -T db \
        psql -v ON_ERROR_STOP=1 -q -U postgres -d postgres \
        < "$AQUI/supabase/$f" 2>&1); then
    echo "ok"
    # Avisos (WARNING) importam: é por eles que zz-permissoes.sql diz que
    # deixou alguma tabela gp_* fechada.
    echo "$saida" | grep -iE "warning|aviso" | sed 's/^/        /' || true
  else
    echo "FALHOU"
    echo "$saida" | tail -15 | sed 's/^/    /'
    echo
    echo "Parei em $f. Os anteriores já entraram e são idempotentes:"
    echo "corrija a causa e rode de novo."
    exit 1
  fi
done

echo
echo "Todos aplicados. Confira:"
echo "  cd $SUPABASE_DIR && docker compose exec db psql -U postgres -d postgres \\"
echo "    -c \"select count(*) from pg_matviews where schemaname='public'\" \\"
echo "    -c \"select public.sada_refresh_mvs()\""
