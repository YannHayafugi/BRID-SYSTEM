-- =====================================================================
-- SADA · status das quatro planilhas por ente: o que falta em cada linha
--
-- Alimenta /sada/status: para cada cliente, se cada arquivo foi enviado, com
-- que qualidade, e — em planilha — as linhas que vieram com dado obrigatório
-- em branco, para devolver ao ente.
--
-- "Faltante" é o campo OBRIGATÓRIO do arquivo que chegou vazio na linha. Os
-- obrigatórios são os do DE/PARA (lib/sada/depara.ts), e a lista abaixo tem
-- de andar junto com a de lib/sada/status.ts — há teste que compara as duas
-- com o catálogo.
--
--   dívida ativa   CPF/CNPJ, tributo, situação, vencimento, lançamento, valor
--   lançamentos    CPF/CNPJ, tributo, lançamento, valor
--   recebimentos   CPF/CNPJ, tributo, vencimento, valor, total pago
--
-- Valor zerado ou negativo NÃO é "faltante": é dado presente e suspeito, e
-- quem cuida dele é a tela de Qualidade. Aqui só entra o que veio em branco.
--
-- DUAS CAMADAS, de propósito:
--
--   sada_vw_obrigatorios_<arquivo>   view comum. Uma linha por linha vigente,
--       com um booleano por campo. É a ÚNICA definição do que é faltar — o
--       resumo e a exportação leem dela, então não há como os dois contarem
--       coisas diferentes.
--
--   sada_mv_faltantes   materializada. Uma linha por ente e arquivo, com as
--       contagens. Contar na hora seria varrer milhões de linhas a cada
--       abertura da tela.
--
-- Idempotente.
-- =====================================================================

begin;

drop materialized view if exists public.sada_mv_faltantes;

-- ---------------------------------------------------------------------
-- 1. Uma linha por linha vigente, com o que falta nela
-- ---------------------------------------------------------------------
create or replace view public.sada_vw_obrigatorios_divida_ativa as
select d.id, d.cnpj_orgao, d.ano, d.sequencia, d.sigla, d.inscricao, d.cnpj_cpf,
       d.fase, d.dia_venc, d.mes_venc, d.ano_venc,
       d.dia_lancto, d.mes_lancto, d.ano_lancto, d.valor, d.total,
       f.falta_cnpj_cpf, f.falta_sigla, f.falta_situacao, f.falta_vencimento,
       f.falta_lancamento, f.falta_valor,
       (f.falta_cnpj_cpf or f.falta_sigla or f.falta_situacao or f.falta_vencimento
          or f.falta_lancamento or f.falta_valor) as tem_falta
  from public.sada_divida_ativa d
  join public.sada_importacoes i on i.id = d.importacao_id and i.vigente
 cross join lateral (
   select (d.cnpj_cpf is null or btrim(d.cnpj_cpf) = '')  as falta_cnpj_cpf,
          (d.sigla is null or btrim(d.sigla) = '')        as falta_sigla,
          (d.fase is null or btrim(d.fase) = '')          as falta_situacao,
          (d.mes_venc is null or d.ano_venc is null)      as falta_vencimento,
          (d.mes_lancto is null or d.ano_lancto is null)  as falta_lancamento,
          (d.valor is null)                               as falta_valor
 ) f;

create or replace view public.sada_vw_obrigatorios_lancamentos as
select l.id, l.cnpj_orgao, l.ano, l.sequencia, l.sigla, l.inscricao, l.cnpj_cpf,
       l.fase, l.dia_lancto, l.mes_lancto, l.exercicio, l.valor,
       f.falta_cnpj_cpf, f.falta_sigla, f.falta_lancamento, f.falta_valor,
       (f.falta_cnpj_cpf or f.falta_sigla or f.falta_lancamento or f.falta_valor) as tem_falta
  from public.sada_lancamentos l
  join public.sada_importacoes i on i.id = l.importacao_id and i.vigente
 cross join lateral (
   select (l.cnpj_cpf is null or btrim(l.cnpj_cpf) = '')  as falta_cnpj_cpf,
          (l.sigla is null or btrim(l.sigla) = '')        as falta_sigla,
          (l.mes_lancto is null or l.exercicio is null)   as falta_lancamento,
          (l.valor is null)                               as falta_valor
 ) f;

create or replace view public.sada_vw_obrigatorios_recebimentos as
select r.id, r.cnpj_orgao, r.ano, r.sequencia, r.sigla, r.inscricao, r.cnpj_cpf,
       r.fase, r.dia_venc, r.mes_venc, r.ano_venc, r.valor, r.totaldam,
       r.mes_arrec, r.ano_arrec,
       f.falta_cnpj_cpf, f.falta_sigla, f.falta_vencimento, f.falta_valor, f.falta_total_pago,
       (f.falta_cnpj_cpf or f.falta_sigla or f.falta_vencimento or f.falta_valor
          or f.falta_total_pago) as tem_falta
  from public.sada_recebimentos r
  join public.sada_importacoes i on i.id = r.importacao_id and i.vigente
 cross join lateral (
   select (r.cnpj_cpf is null or btrim(r.cnpj_cpf) = '')  as falta_cnpj_cpf,
          (r.sigla is null or btrim(r.sigla) = '')        as falta_sigla,
          (r.mes_venc is null or r.ano_venc is null)      as falta_vencimento,
          (r.valor is null)                               as falta_valor,
          (r.totaldam is null)                            as falta_total_pago
 ) f;

create or replace view public.sada_vw_obrigatorios_recebimentos_da as
select r.id, r.cnpj_orgao, r.ano, r.sequencia, r.sigla, r.inscricao, r.cnpj_cpf,
       r.fase, r.dia_venc, r.mes_venc, r.ano_venc, r.valor, r.totaldam,
       r.mes_arrec, r.ano_arrec,
       f.falta_cnpj_cpf, f.falta_sigla, f.falta_vencimento, f.falta_valor, f.falta_total_pago,
       (f.falta_cnpj_cpf or f.falta_sigla or f.falta_vencimento or f.falta_valor
          or f.falta_total_pago) as tem_falta
  from public.sada_recebimentos_da r
  join public.sada_importacoes i on i.id = r.importacao_id and i.vigente
 cross join lateral (
   select (r.cnpj_cpf is null or btrim(r.cnpj_cpf) = '')  as falta_cnpj_cpf,
          (r.sigla is null or btrim(r.sigla) = '')        as falta_sigla,
          (r.mes_venc is null or r.ano_venc is null)      as falta_vencimento,
          (r.valor is null)                               as falta_valor,
          (r.totaldam is null)                            as falta_total_pago
 ) f;

-- ---------------------------------------------------------------------
-- 2. Contagens por ente e arquivo
--
-- Larga (um jsonb com a contagem de cada campo), e não uma linha por campo:
-- a tela lê todos os entes de uma vez, e a API devolve no máximo mil linhas
-- por consulta. Assim o teto fica em 250 entes, e não em 35.
--
-- `com_falta` conta LINHAS (uma linha sem CPF e sem valor conta uma vez);
-- `campos` conta por campo, então a soma dele pode passar de `com_falta`.
-- ---------------------------------------------------------------------
create materialized view public.sada_mv_faltantes as
select cnpj_orgao, 'divida_ativa'::text as tabela,
       count(*) as base,
       count(*) filter (where tem_falta) as com_falta,
       jsonb_build_object(
         'cnpj_cpf',   count(*) filter (where falta_cnpj_cpf),
         'sigla',      count(*) filter (where falta_sigla),
         'situacao',   count(*) filter (where falta_situacao),
         'vencimento', count(*) filter (where falta_vencimento),
         'lancamento', count(*) filter (where falta_lancamento),
         'valor',      count(*) filter (where falta_valor)) as campos
  from public.sada_vw_obrigatorios_divida_ativa
 group by cnpj_orgao
union all
select cnpj_orgao, 'lancamentos',
       count(*), count(*) filter (where tem_falta),
       jsonb_build_object(
         'cnpj_cpf',   count(*) filter (where falta_cnpj_cpf),
         'sigla',      count(*) filter (where falta_sigla),
         'lancamento', count(*) filter (where falta_lancamento),
         'valor',      count(*) filter (where falta_valor))
  from public.sada_vw_obrigatorios_lancamentos
 group by cnpj_orgao
union all
select cnpj_orgao, 'recebimentos',
       count(*), count(*) filter (where tem_falta),
       jsonb_build_object(
         'cnpj_cpf',   count(*) filter (where falta_cnpj_cpf),
         'sigla',      count(*) filter (where falta_sigla),
         'vencimento', count(*) filter (where falta_vencimento),
         'valor',      count(*) filter (where falta_valor),
         'total_pago', count(*) filter (where falta_total_pago))
  from public.sada_vw_obrigatorios_recebimentos
 group by cnpj_orgao
union all
select cnpj_orgao, 'recebimentos_da',
       count(*), count(*) filter (where tem_falta),
       jsonb_build_object(
         'cnpj_cpf',   count(*) filter (where falta_cnpj_cpf),
         'sigla',      count(*) filter (where falta_sigla),
         'vencimento', count(*) filter (where falta_vencimento),
         'valor',      count(*) filter (where falta_valor),
         'total_pago', count(*) filter (where falta_total_pago))
  from public.sada_vw_obrigatorios_recebimentos_da
 group by cnpj_orgao;

-- Índice único: é o que permite o refresh CONCURRENTLY.
create unique index idx_sada_mv_faltantes_chave
  on public.sada_mv_faltantes (cnpj_orgao, tabela);

comment on materialized view public.sada_mv_faltantes is
  'Por ente e arquivo: linhas vigentes, linhas com algum campo obrigatório em '
  'branco, e a contagem de cada campo. Atualizada por sada_refresh_mvs().';

-- ---------------------------------------------------------------------
-- 3. sada_refresh_mvs passa a incluir a nova
--
-- A função é redefinida INTEIRA a cada materializada nova, e vale a última
-- definição aplicada. Por isso este arquivo vem depois de todos os outros
-- que a definem em supabase/ORDEM.txt — e o próximo que criar materializada
-- tem de copiar esta lista, e não a de um arquivo anterior.
-- ---------------------------------------------------------------------
create or replace function public.sada_refresh_mvs()
returns void
language sql
security definer
set search_path to 'public'
as $$
  refresh materialized view concurrently public.sada_mv_estoque_da;
  refresh materialized view concurrently public.sada_mv_arrec_da;
  refresh materialized view concurrently public.sada_vw_qualidade;
  refresh materialized view concurrently public.sada_vw_top_devedores;
  refresh materialized view concurrently public.sada_vw_recuperacao_da;
  refresh materialized view concurrently public.sada_vw_ranking_tributos;
  refresh materialized view concurrently public.sada_vw_estoque_ano;
  refresh materialized view concurrently public.sada_vw_arrecadacao_ano;
  refresh materialized view concurrently public.sada_vw_validacao_tributaria;
  refresh materialized view concurrently public.sada_mv_sigla_inventario;
  refresh materialized view concurrently public.sada_mv_estoque_designacao;
  refresh materialized view concurrently public.sada_mv_estoque_resumo;
  refresh materialized view concurrently public.sada_mv_coorte_da;
  refresh materialized view concurrently public.sada_mv_adimplencia;
  refresh materialized view concurrently public.sada_mv_faltantes;
$$;

commit;
