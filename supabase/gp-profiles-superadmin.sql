-- =====================================================================
-- gp_profiles · colunas de superadmin e de acesso ao SADA
--
-- POR QUE ESTE ARQUIVO EXISTE: estas duas colunas foram criadas à mão, no
-- painel do Supabase, e nunca entraram em nenhum SQL do repositório. O
-- código depende delas em 25 arquivos — `getProfileAtual` as lê em TODA
-- requisição autenticada — mas um banco levantado a partir de supabase/
-- nasceria sem elas.
--
-- O estrago seria difícil de diagnosticar: o PostgREST recusa o select com
-- "column does not exist", `getProfileAtual` devolve nulo, e toda rota do
-- SADA responde "Sessão expirada" — como se fosse problema de login, não de
-- esquema. Achado ao conferir o plano de migração para o VPS, antes de levantar
-- o banco novo.
--
-- `ativo` já nasce `false` na definição de gp_profiles: conta nova não entra
-- sozinha. Estas duas seguem a mesma ideia — ninguém vira superadmin nem
-- enxerga o SADA por omissão.
--
-- Idempotente.
-- =====================================================================

alter table public.gp_profiles
  -- Manda em tudo: cadastra regra tributária, vincula CNPJ a cliente,
  -- dispensa campo obrigatório no DE/PARA, exclui mapa salvo.
  add column if not exists is_superadmin boolean not null default false,
  -- Enxerga o módulo SADA. Separado do perfil (admin/editor/visualizador)
  -- porque o pool de autenticação é compartilhado com outro sistema: ser
  -- admin lá não deveria abrir a dívida ativa de prefeitura aqui.
  add column if not exists pode_ver_sada boolean not null default false;

comment on column public.gp_profiles.is_superadmin is
  'Permissões administrativas do SADA. Só outro superadmin consegue conceder.';
comment on column public.gp_profiles.pode_ver_sada is
  'Acesso ao módulo SADA, independente do perfil no sistema de propostas.';

-- Conferência:
-- select column_name, data_type, column_default
--   from information_schema.columns
--  where table_name = 'gp_profiles'
--    and column_name in ('is_superadmin', 'pode_ver_sada');
