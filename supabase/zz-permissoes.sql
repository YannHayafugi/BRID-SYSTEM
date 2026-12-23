-- =====================================================================
-- Permissões das tabelas, views e funções — SEMPRE O ÚLTIMO ARQUIVO
--
-- POR QUE EXISTE. Os outros SQL deste diretório criam tabela sem `grant`,
-- contando com o padrão do Supabase Cloud antigo, em que tudo o que nascia
-- em `public` já vinha liberado para os papéis da API. O Supabase
-- auto-hospedado atual faz o contrário: revoga esses privilégios padrão.
-- Num banco novo, sem este arquivo, o servidor receberia "permission denied"
-- em toda tabela e o sistema pararia, com cara de bug de aplicação.
--
-- A REGRA É MENOR PRIVILÉGIO, dita uma vez e num lugar só:
--
--   service_role   tudo. É a chave do servidor; as rotas de API conferem o
--                  perfil de quem pediu antes de usá-la.
--
--   authenticated  só as tabelas gp_* COM RLS LIGADA — o que é consultado com
--                  a sessão do usuário, e onde quem decide a linha é a
--                  política. Tabela gp_* sem RLS fica FECHADA e vira aviso:
--                  parar de funcionar à vista é melhor que o contrário.
--
--   anon           nada. O sistema não tem leitura anônima; o login passa
--                  pela API de autenticação, não por tabela.
--
-- Todo acesso ao SADA é feito pelo servidor, então nada de sada_* é concedido
-- aos papéis da API pública — inclusive views e materialized views, que não
-- têm RLS para protegê-las. As funções de refresh ficam só com o servidor.
--
-- Idempotente. Rode de novo sempre que criar tabela nova.
-- =====================================================================

begin;

grant usage on schema public to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 1. Fecha tudo para os papéis da API pública, e reabre só o necessário
-- ---------------------------------------------------------------------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. service_role: tudo o que existe e tudo o que vier a existir
-- ---------------------------------------------------------------------
grant all     on all tables    in schema public to service_role;
grant all     on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

alter default privileges for role postgres in schema public
  grant all on tables to service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to service_role;
alter default privileges for role postgres in schema public
  grant execute on functions to service_role;

-- ---------------------------------------------------------------------
-- 3. authenticated: só gp_* protegida por RLS
-- ---------------------------------------------------------------------
do $$
declare
  t        record;
  abertas  text[] := '{}';
begin
  for t in
    select c.relname, c.relrowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and c.relname like 'gp\_%'
  loop
    if t.relname = 'gp_profiles' then
      -- Caso à parte, e é o que impede escalada de privilégio: a política
      -- deixa o usuário alterar a PRÓPRIA linha, então o que ele pode mudar
      -- nela tem de ser limitado por coluna. Com update na tabela inteira,
      -- qualquer conta se marcaria admin, ativa e superadmin pela API.
      -- Sem insert nem delete: a linha nasce pelo gatilho do cadastro.
      if t.relrowsecurity then
        execute 'grant select on public.gp_profiles to authenticated';
        execute 'grant update (nome_completo, updated_at) on public.gp_profiles to authenticated';
      else
        abertas := abertas || t.relname;
      end if;
    elsif t.relrowsecurity then
      execute format(
        'grant select, insert, update, delete on public.%I to authenticated', t.relname);
    else
      abertas := abertas || t.relname;
    end if;
  end loop;

  if array_length(abertas, 1) > 0 then
    raise warning
      'Tabelas gp_* SEM RLS ficaram FECHADAS para usuários logados: %. '
      'Ligue a RLS e crie a política, depois rode este arquivo de novo.',
      array_to_string(abertas, ', ');
  end if;
end $$;

-- Sequência só entrega contador, não dado. Necessária para insert em
-- coluna serial feito com a sessão do usuário.
grant usage, select on all sequences in schema public to authenticated;

-- ---------------------------------------------------------------------
-- 4. Refresh das materialized views: só o servidor dispara
-- ---------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array['sada_refresh_mvs', 'sada_refresh_validacao'] loop
    if exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = f
    ) then
      execute format('revoke execute on function public.%I() from public, anon, authenticated', f);
      execute format('grant  execute on function public.%I() to service_role', f);
    end if;
  end loop;
end $$;

commit;

-- Conferência — o que cada papel da API enxerga em `public`:
-- select grantee, count(*) filter (where table_name like 'sada%') as sada,
--        count(*) filter (where table_name like 'gp%')   as gp
--   from information_schema.role_table_grants
--  where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role')
--  group by grantee;
--
-- O esperado: anon sem linha nenhuma; authenticated com sada = 0.
