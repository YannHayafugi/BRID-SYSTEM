#!/usr/bin/env bash
# =====================================================================
# Cria uma conta e a libera como administradora do sistema.
#
# Existe porque o cadastro é FECHADO (DISABLE_SIGNUP=true): não há tela de
# "criar conta", e a primeira precisa nascer por fora. Depois dela, os demais
# usuários são criados pela tela de administração do próprio sistema.
#
# Rode com terminal interativo — a senha é digitada aqui, não aparece na
# tela, não vai para o histórico do shell nem passa por mais ninguém:
#
#   ssh -t hostinger-01-deployer "bash /var/local/apps/BRID-SYSTEM/infra/criar-usuario.sh"
# =====================================================================
set -euo pipefail

SUPABASE_DIR="${SUPABASE_DIR:-/var/local/apps/supabase}"
API="${API_LOCAL:-http://127.0.0.1:8000}"

[ -t 0 ] || { echo "Precisa de terminal interativo (use ssh -t)."; exit 1; }

read -rp  "E-mail: " EMAIL
read -rsp "Senha (mínimo 10 caracteres): " SENHA; echo
read -rsp "Repita a senha: " SENHA2; echo

[ -n "$EMAIL" ] || { echo "E-mail vazio."; exit 1; }
[ "$SENHA" = "$SENHA2" ] || { echo "As senhas não conferem."; exit 1; }
[ "${#SENHA}" -ge 10 ] || { echo "Senha curta demais."; exit 1; }

CHAVE="$(grep '^SUPABASE_SECRET_KEY=' "$SUPABASE_DIR/.env" | cut -d= -f2-)"
[ -n "$CHAVE" ] || { echo "Não achei SUPABASE_SECRET_KEY em $SUPABASE_DIR/.env"; exit 1; }

# O JSON é montado pelo Python a partir de variáveis de ambiente: senha com
# aspas, barra ou cifrão quebraria um JSON montado por concatenação — ou
# pior, mudaria o sentido dele.
CORPO="$(EMAIL="$EMAIL" SENHA="$SENHA" python3 -c '
import json, os
print(json.dumps({"email": os.environ["EMAIL"], "password": os.environ["SENHA"], "email_confirm": True}))')"
unset SENHA SENHA2

RESPOSTA="$(curl -s -w '\n%{http_code}' -X POST "$API/auth/v1/admin/users" \
  -H "apikey: $CHAVE" -H "Authorization: Bearer $CHAVE" \
  -H 'Content-Type: application/json' --data-binary @- <<<"$CORPO")"
unset CORPO CHAVE
STATUS="$(tail -1 <<<"$RESPOSTA")"

if [ "$STATUS" != "200" ] && [ "$STATUS" != "201" ]; then
  echo "A API de autenticação recusou (HTTP $STATUS):"
  sed '$d' <<<"$RESPOSTA" | head -c 300; echo
  exit 1
fi
echo "Conta criada."

# gp_profiles nasce pelo gatilho do cadastro, com ativo = false. O e-mail
# entra como variável do psql (:'email'), nunca colado dentro do SQL.
cd "$SUPABASE_DIR"
LINHAS="$(docker compose exec -T db psql -v ON_ERROR_STOP=1 -At -U postgres -d postgres -v email="$EMAIL" <<'SQL'
update public.gp_profiles
   set ativo = true, perfil = 'admin',
       is_superadmin = true, pode_ver_sada = true,
       pode_editar_analises = true, pode_excluir_analises = true,
       updated_at = now()
 where lower(email) = lower(:'email')
returning 1;
SQL
)"

if [ -z "$LINHAS" ]; then
  echo "A conta existe, mas não achei o perfil em gp_profiles para liberar."
  echo "Confira se o gatilho on_auth_user_created_gp está criado."
  exit 1
fi
echo "Perfil liberado: admin, superadmin e acesso ao SADA."
