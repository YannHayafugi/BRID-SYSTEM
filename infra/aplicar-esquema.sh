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
# CADA ARQUIVO RODA UMA VEZ. O que já entrou fica anotado em
# public.brid_migracao e é pulado depois. Os marcados com "sempre:" em
# supabase/ORDEM.txt rodam em toda execução. O motivo está no próprio
# ORDEM.txt: a sequência inteira não pode ser reaplicada.
# =====================================================================
set -euo pipefail

SUPABASE_DIR="${SUPABASE_DIR:-/var/local/apps/supabase}"
AQUI="$(cd "$(dirname "$0")/.." && pwd)"
ORDEM="$AQUI/supabase/ORDEM.txt"

[ -f "$ORDEM" ] || { echo "Não achei $ORDEM"; exit 1; }
[ -f "$SUPABASE_DIR/docker-compose.yml" ] || {
  echo "Não achei o compose do Supabase em $SUPABASE_DIR (ajuste SUPABASE_DIR)."; exit 1; }

# `</dev/null` em toda chamada sem arquivo: sem isso o docker exec engole a
# entrada padrão de quem chamou este script.
sql() {
  (cd "$SUPABASE_DIR" && docker compose exec -T db \
     psql -v ON_ERROR_STOP=1 -q -At -U postgres -d postgres -c "$1" </dev/null)
}

# `tr -d '\r'`: o arquivo pode ter chegado com fim de linha do Windows.
mapfile -t LINHAS < <(tr -d '\r' < "$ORDEM" | sed 's/[[:space:]]*$//' | grep -vE '^(#|$)')

APLICAR=0; [ "${1:-}" = "--sim" ] && APLICAR=1

# A simulação não toca no banco, nem para criar a tabela de registro: se ela
# ainda não existe, é porque nada foi aplicado.
if [ "$APLICAR" = 1 ]; then
  sql "create table if not exists public.brid_migracao (
         arquivo     text primary key,
         aplicado_em timestamptz not null default now()
       );
       comment on table public.brid_migracao is
         'Arquivos de supabase/ já aplicados. Lida por infra/aplicar-esquema.sh e scripts/sada-migrar.ts.';" >/dev/null
fi

APLICADOS="$(sql "select arquivo from public.brid_migracao" 2>/dev/null || true)"
ja_aplicado() { grep -qxF "$1" <<<"$APLICADOS"; }

echo "Banco : container db de $SUPABASE_DIR"
echo "Passos: ${#LINHAS[@]}"
echo

n=0; feitos=0; pulados=0

for linha in "${LINHAS[@]}"; do
  n=$((n + 1))
  sempre=0; f="$linha"
  case "$linha" in sempre:*) sempre=1; f="$(sed 's/^sempre:[[:space:]]*//' <<<"$linha")";; esac
  [ -f "$AQUI/supabase/$f" ] || { echo "  FALTA o arquivo supabase/$f"; exit 1; }

  rotulo=$(printf "%2d/%d %-42s" "$n" "${#LINHAS[@]}" "$f")

  if [ "$sempre" = 0 ] && ja_aplicado "$f"; then
    echo "  $rotulo já aplicado"
    pulados=$((pulados + 1)); continue
  fi
  if [ "$APLICAR" = 0 ]; then
    echo "  $rotulo $([ "$sempre" = 1 ] && echo "rodaria (sempre)" || echo "rodaria")"
    continue
  fi

  printf "  %s " "$rotulo"
  # ON_ERROR_STOP: sem ele o psql segue adiante depois de um erro e devolve
  # zero — a migração "passaria" com metade aplicada.
  if saida=$(cd "$SUPABASE_DIR" && docker compose exec -T db \
        psql -v ON_ERROR_STOP=1 -q -U postgres -d postgres \
        < "$AQUI/supabase/$f" 2>&1); then
    echo "ok"
    # WARNING importa: é por ele que zz-permissoes.sql diz que deixou alguma
    # tabela gp_* fechada.
    grep -iE "^WARNING" <<<"$saida" | sed 's/^/        /' || true
    sql "insert into public.brid_migracao (arquivo) values ('$f')
         on conflict (arquivo) do update set aplicado_em = now()" >/dev/null
    feitos=$((feitos + 1))
  else
    echo "FALHOU"
    grep -vE "^NOTICE" <<<"$saida" | tail -12 | sed 's/^/    /'
    echo
    echo "Parei em $f. O que entrou antes está anotado e não roda de novo:"
    echo "corrija a causa e execute outra vez."
    exit 1
  fi
done

echo
if [ "$APLICAR" = 0 ]; then
  echo "Nada foi executado. Rode com --sim para aplicar."
else
  echo "Aplicados agora: $feitos  |  já estavam: $pulados"
fi
