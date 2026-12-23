-- =====================================================================
-- Liga a RLS em todas as tabelas gp_*
--
-- POR QUE EXISTE. O rls-gp-politicas.sql cria as políticas, mas não liga a
-- RLS: ele foi escrito para o banco antigo, onde ela já estava ligada pelo
-- painel e o que faltava eram as políticas. Num banco criado do zero a RLS
-- nasce DESLIGADA — as políticas ficam lá, cadastradas, e não valem nada.
--
-- Achado no primeiro boot do banco novo: os dezenove arquivos passaram e as
-- dez tabelas gp_* estavam sem RLS. Quem acusou foi o zz-permissoes.sql, que
-- só libera ao usuário logado tabela protegida por política.
--
-- A regra é "todas as gp_*", e não uma lista: tabela nova com esse prefixo
-- já nasce coberta. Tabela gp_* que não tiver política nenhuma fica fechada
-- para o usuário logado (RLS ligada sem política nega tudo) — o defeito
-- aparece na tela, em vez de virar acesso que ninguém decidiu dar.
--
-- O servidor não é afetado: a chave de serviço ignora RLS.
--
-- Idempotente.
-- =====================================================================

do $$
declare
  t record;
begin
  for t in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and c.relname like 'gp\_%'
       and not c.relrowsecurity
  loop
    execute format('alter table public.%I enable row level security', t.relname);
  end loop;
end $$;

-- Conferência — toda gp_* com RLS ligada, e quantas políticas cada uma tem:
-- select c.relname, c.relrowsecurity as rls, count(p.polname) as politicas
--   from pg_class c
--   join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
--   left join pg_policy p on p.polrelid = c.oid
--  where c.relkind = 'r' and c.relname like 'gp\_%'
--  group by 1, 2 order by 1;
