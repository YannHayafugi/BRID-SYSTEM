-- =====================================================================
-- SADA · os quatro arquivos que todo ente precisa mandar
--
--   lançamentos · recebimentos · estoque de dívida ativa · recebimentos de
--   dívida ativa
--
-- Nenhum deles é opcional. Sem lançamentos e recebimentos não há taxa de
-- inadimplência; sem o estoque não há carteira; sem os recebimentos de dívida
-- ativa não há histórico de recuperação nem curva por safra — e é dela que
-- sai a projeção do documento de emissão.
--
-- A view devolve SEMPRE quatro linhas por ente, tenha ele mandado o arquivo
-- ou não. É o que permite à tela dizer "falta este", em vez de simplesmente
-- não mostrar nada — ausência de linha não chama a atenção de ninguém.
--
-- Entram os entes que já importaram alguma coisa E os CNPJs vinculados a um
-- cliente que ainda não mandaram nada: cliente recém-cadastrado aparece com
-- os quatro em falta, que é a verdade.
--
-- View comum, não materializada: lê só sada_importacoes, que tem uma linha
-- por lote, não por título.
--
-- Idempotente.
-- =====================================================================

create or replace view public.sada_vw_arquivos_ente as
with tipos (tipo, ordem) as (
  values ('lancamentos', 1), ('recebimentos', 2), ('divida_ativa', 3), ('recebimentos_da', 4)
), entes as (
  select cnpj_orgao from public.sada_importacoes where vigente
  union
  select cnpj_orgao from public.sada_ente_cnpj
), vigentes as (
  select cnpj_orgao,
         tipo,
         count(*)               as lotes,
         sum(linhas_importadas) as linhas,
         min(ano_inicio)        as ano_inicio,
         max(ano_fim)           as ano_fim,
         max(created_at)        as ultima_importacao
    from public.sada_importacoes
   where vigente
   group by cnpj_orgao, tipo
)
select e.cnpj_orgao,
       t.tipo,
       t.ordem,
       -- Lote vigente com zero linha não conta: é importação que não trouxe nada.
       coalesce(v.linhas, 0) > 0 as importado,
       coalesce(v.linhas, 0)     as linhas,
       v.ano_inicio,
       v.ano_fim,
       v.ultima_importacao
  from entes e
 cross join tipos t
  left join vigentes v on v.cnpj_orgao = e.cnpj_orgao and v.tipo = t.tipo;

comment on view public.sada_vw_arquivos_ente is
  'Quatro linhas por ente — uma por arquivo obrigatório — dizendo se há lote '
  'vigente, com quantas linhas e de que anos.';
