-- =====================================================================
-- Qualidade → Duplicidades: linha repetida pela identidade da linha.
--
-- Depende de sada-planilhas-repetidas.sql (coluna linha_hash).
-- Reaplicável.
-- =====================================================================

-- ---------------------------------------------------------------------
-- A view comparava só parte das colunas gravadas (sequência, sigla,
-- inscrição, contribuinte, valor e, nos recebimentos, mês/ano de
-- arrecadação). Duas linhas diferentes no arquivo que coincidem nessas
-- colunas saíam como duplicadas — o caso típico é o de repasses sem
-- sequência nem inscrição, do mesmo contribuinte, no mesmo mês e de mesmo
-- valor, que só se distinguem pela descrição.
--
-- Repetida é a linha igual a outra em TODAS as colunas DO ARQUIVO, no mesmo
-- ano: o mesmo critério da função sada_planilha_duplicadas, que a tela de
-- planilhas enviadas usa. A identidade está em `linha_hash`.
--
-- Linha sem identidade (planilha importada antes de a coluna existir) não
-- tem como ser avaliada e fica de fora, em vez de ser acusada por palpite.
--
-- `sequencia_duplicada` não muda: é outra regra — o mesmo título em mais de
-- uma linha da dívida ativa do ano, sejam as linhas iguais ou não.
--
-- Mesmas colunas e tipos de antes: `create or replace` preserva permissões.
-- ---------------------------------------------------------------------
create or replace view public.sada_vw_duplicidades as
with da as (
  select d.* from public.sada_divida_ativa d
  join public.sada_importacoes i on i.id = d.importacao_id and i.vigente
), lc as (
  select l.* from public.sada_lancamentos l
  join public.sada_importacoes i on i.id = l.importacao_id and i.vigente
), rc as (
  select r.* from public.sada_recebimentos r
  join public.sada_importacoes i on i.id = r.importacao_id and i.vigente
), rd as (
  select r.* from public.sada_recebimentos_da r
  join public.sada_importacoes i on i.id = r.importacao_id and i.vigente
)
select cnpj_orgao, tipo, tabela, ano, sequencia, sigla, cnpj_cpf, valor, ocorrencias, detalhe from (
  -- min(): dentro do grupo as linhas são a mesma linha do arquivo, então os
  -- valores coincidem; a agregação só existe para sair do group by.
  select cnpj_orgao, 'linha_duplicada'::text as tipo, 'divida_ativa'::text as tabela,
         ano, min(sequencia) as sequencia, min(sigla) as sigla, min(cnpj_cpf) as cnpj_cpf,
         min(valor) as valor, count(*) as ocorrencias, null::text as detalhe
    from da
   where linha_hash is not null
   group by cnpj_orgao, ano, linha_hash
  having count(*) > 1
  union all
  select cnpj_orgao, 'sequencia_duplicada', 'divida_ativa', ano, sequencia,
         null::text, null::text, null::numeric, count(*),
         'mesmo título em ' || count(*) || ' linhas do ano'
    from da
   where sequencia is not null
   group by cnpj_orgao, ano, sequencia
  having count(*) > 1
  union all
  select cnpj_orgao, 'linha_duplicada', 'lancamentos', ano, min(sequencia), min(sigla),
         min(cnpj_cpf), min(valor), count(*), null::text
    from lc
   where linha_hash is not null
   group by cnpj_orgao, ano, linha_hash
  having count(*) > 1
  union all
  select cnpj_orgao, 'linha_duplicada', 'recebimentos', ano, min(sequencia), min(sigla),
         min(cnpj_cpf), min(totaldam), count(*),
         'arrecadação ' || coalesce(min(mes_arrec)::text, '?') || '/' || coalesce(min(ano_arrec)::text, '?')
    from rc
   where linha_hash is not null
   group by cnpj_orgao, ano, linha_hash
  having count(*) > 1
  union all
  select cnpj_orgao, 'linha_duplicada', 'recebimentos_da', ano, min(sequencia), min(sigla),
         min(cnpj_cpf), min(totaldam), count(*),
         'arrecadação ' || coalesce(min(mes_arrec)::text, '?') || '/' || coalesce(min(ano_arrec)::text, '?')
    from rd
   where linha_hash is not null
   group by cnpj_orgao, ano, linha_hash
  having count(*) > 1
) t;
