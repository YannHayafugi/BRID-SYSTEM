-- =====================================================================
-- gp_processos: colunas que o código usa e que nenhum arquivo criava.
--
-- Existiam só no banco de origem, criadas à mão. Num banco montado a partir
-- deste diretório elas faltavam, e toda tela que lista processos (órgãos,
-- dashboard, follow-up) falhava na leitura.
--
--   proposta_aprovada   a proposta foi aprovada; libera a geração do ofício
--   historico_etapas    linha do tempo das fases: uma entrada por mudança
--                       de etapa, com data de autenticação e quem alterou
--
-- Reaplicável.
-- =====================================================================
alter table public.gp_processos
  add column if not exists proposta_aprovada boolean not null default false;

alter table public.gp_processos
  add column if not exists historico_etapas jsonb not null default '[]'::jsonb;

-- A API guarda o desenho das tabelas em memória: sem isto, a coluna nova só
-- aparece para ela no próximo reinício.
notify pgrst, 'reload schema';
