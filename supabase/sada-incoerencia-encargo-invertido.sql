-- =====================================================================
-- SADA · incoerência: dívida mais velha com menos encargo que a mais nova
--
-- O roadmap pede `Valor(t1) > Valor(t2) onde t1 > t2`: um crédito que venceu
-- ANTES teve mais tempo acumulando correção, juros e multa, então tem de
-- carregar MAIS encargo que um crédito do mesmo tributo que venceu depois.
-- Quando o contrário aparece, algo está errado — e não no crédito, no dado.
--
-- O QUE ISTO PEGA, na prática:
--   · coluna de correção trocada no DE/PARA (o caso real desta base: 96,8%
--     das linhas com `atualizacao` = 2,44, o mesmo valor em 2010 e em 2022);
--   · safra atribuída à aba errada da planilha;
--   · `total` que na verdade é o principal, ou veio de outra data-base;
--   · parcelamento ou anistia aplicados em parte da carteira sem registro.
--
-- COMO MEDE: a razão `total / principal`, somada por ente, tributo e ano de
-- vencimento. Comparar linha a linha seria ruído — dois títulos do mesmo ano
-- divergem por desconto, parcelamento e data de pagamento. No agregado por
-- safra essas diferenças se diluem e sobra a tendência, que é o que a regra
-- afirma.
--
-- DOIS FREIOS CONTRA FALSO POSITIVO:
--   · mínimo de 30 títulos no ano, senão um único título estranho acusa;
--   · folga de 5%, porque a razão oscila de safra para safra sem que haja
--     defeito nenhum.
--
-- A comparação é com o PRÓXIMO ANO QUE TEM DADO, não com ano+1: tributo que
-- só aparece em 2018 e 2020 seria ignorado por uma comparação rígida.
--
-- Esta view NÃO é materializada, e por isso o arquivo não mexe em nada
-- congelado: é só `create or replace`. Em compensação, a contagem do resumo
-- de Qualidade (que vem da MV `sada_vw_qualidade`) não inclui estas linhas —
-- elas aparecem na aba Incoerências. Levar ao resumo exigiria recriar a MV.
--
-- Idempotente.
-- =====================================================================

begin;

create or replace view public.sada_vw_incoerencias as
with da as (
  select d.* from public.sada_divida_ativa d
  join public.sada_importacoes i on i.id = d.importacao_id and i.vigente
), rd as (
  select r.* from public.sada_recebimentos_da r
  join public.sada_importacoes i on i.id = r.importacao_id and i.vigente
),
-- ---------------------------------------------------------------------
-- Razão encargo/principal por ente, tributo e ano de vencimento.
-- ---------------------------------------------------------------------
razoes as (
  select d.cnpj_orgao,
         d.sigla,
         d.ano_venc                       as ano,
         count(*)                         as titulos,
         sum(d.valor)                     as principal,
         sum(d.total) / sum(d.valor)      as razao
    from da d
   where d.sigla is not null
     and d.ano_venc between 1980 and 2100
     and coalesce(d.valor, 0) > 0
     and coalesce(d.total, 0) > 0
   group by d.cnpj_orgao, d.sigla, d.ano_venc
  having count(*) >= 30          -- freio 1: amostra pequena demais não acusa
     and sum(d.valor) > 0
),
vizinhos as (
  select r.*,
         lead(r.ano)   over w as ano_novo,
         lead(r.razao) over w as razao_novo
    from razoes r
  window w as (partition by r.cnpj_orgao, r.sigla order by r.ano)
)
select r.cnpj_orgao,
       'recebimento_sem_titulo'::text as codigo,
       'recebimentos_da'::text        as tabela,
       r.ano, r.sequencia, r.sigla, r.cnpj_cpf, r.totaldam as valor,
       'sequência não existe na dívida ativa deste ente'::text as detalhe
  from rd r
 where r.sequencia is not null
   and not exists (
     select 1 from da d
      where d.cnpj_orgao = r.cnpj_orgao and d.sequencia = r.sequencia
   )
union all
select p.cnpj_orgao,
       'pago_maior_que_titulo', 'recebimentos_da',
       null::int, p.sequencia, null::text, null::text, p.pago,
       'pago ' || p.pago::text || ' contra título de ' || t.titulo::text
  from (
    select cnpj_orgao, sequencia, sum(totaldam) as pago
      from rd
     where sequencia is not null
     group by cnpj_orgao, sequencia
  ) p
  join (
    select cnpj_orgao, sequencia, max(coalesce(total, valor)) as titulo
      from da
     where sequencia is not null
     group by cnpj_orgao, sequencia
  ) t on t.cnpj_orgao = p.cnpj_orgao and t.sequencia = p.sequencia
 where t.titulo is not null and p.pago > t.titulo
union all
select v.cnpj_orgao,
       'encargo_invertido', 'divida_ativa',
       v.ano, null::bigint, v.sigla, null::text, v.principal,
       'vencimento ' || v.ano || ' acumulou ' || round(v.razao, 2)
         || 'x o principal, contra ' || round(v.razao_novo, 2)
         || 'x em ' || v.ano_novo || ', que é mais novo'
  from vizinhos v
 where v.razao_novo is not null
   and v.razao_novo > v.razao * 1.05;   -- freio 2: 5% de folga

commit;

-- Conferência rápida (troque o CNPJ):
-- select ano, sigla, valor, detalhe
--   from public.sada_vw_incoerencias
--  where cnpj_orgao = '45358249000101' and codigo = 'encargo_invertido'
--  order by valor desc;
--
-- A razão por safra, para olhar a série inteira e julgar se a inversão é
-- defeito de dado ou mudança real de política de cobrança:
-- select sigla, ano_venc, count(*) titulos,
--        round(sum(total) / nullif(sum(valor), 0), 2) as razao
--   from public.sada_divida_ativa d
--   join public.sada_importacoes i on i.id = d.importacao_id and i.vigente
--  where d.cnpj_orgao = '45358249000101' and coalesce(d.valor,0) > 0
--  group by sigla, ano_venc having count(*) >= 30 order by sigla, ano_venc;
