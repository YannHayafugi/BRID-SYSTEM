-- =====================================================================
-- Fórmulas · desconto por pagamento à vista.
--
-- A regra, como foi pedida:
--   1. Pago à vista, o lançamento vale o total com x% de desconto; senão,
--      vale o total.
--   2. Identificação: se uma das parcelas for igual ao valor com desconto,
--      as outras são ignoradas; senão, somam-se as parcelas.
--
-- "Parcela igual ao valor com desconto" é procurada em dois lugares:
--   * nas linhas do próprio lançamento — entes cujo sistema lista a cota
--     única como uma linha a mais, junto das parcelas;
--   * nos pagamentos (Recebimentos) do mesmo lançamento.
--
-- O desconto é cadastrado por ente, tributo e exercício, e pode haver mais
-- de um no mesmo ano. Tributo e ano sem desconto cadastrado ficam de fora:
-- valem o total, como hoje.
--
-- Igualdade é ao centavo, sem tolerância. Aceita-se o desconto arredondado
-- ou truncado no centavo, porque cada sistema de prefeitura faz de um jeito
-- e os dois são o valor exato da conta.
--
-- Esta versão só MOSTRA o resultado ao lado: nenhuma view dos painéis lê
-- daqui.
--
-- Reaplicável.
-- =====================================================================

create table if not exists public.sada_formula_desconto (
  id          bigint generated always as identity primary key,
  cnpj_orgao  text not null,
  sigla       text not null,
  exercicio   int  not null check (exercicio between 1900 and 2200),
  percentual  numeric(6,3) not null check (percentual > 0 and percentual < 100),
  observacao  text,
  criado_por  uuid references public.gp_profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (cnpj_orgao, sigla, exercicio, percentual)
);
alter table public.sada_formula_desconto enable row level security;

-- ---------------------------------------------------------------------
-- Resultado da fórmula para um ente, por exercício e tributo, só onde há
-- desconto cadastrado e só sobre as planilhas em uso.
--
-- Um lançamento = linhas com o mesmo ano, tributo e sequência.
--
--   soma_linhas        o que os painéis somam hoje (todas as linhas)
--   total              soma das parcelas, SEM a linha da cota única: cota e
--                      parcelas são alternativas, e somar as duas conta o
--                      lançamento quase em dobro
--   valor_formula      cota, se ela existe e está paga; o pagamento à vista,
--                      se foi achado nos Recebimentos; senão o total
--
-- A cota em aberto NÃO dá desconto: o item 1 da regra só o concede a quem
-- pagou à vista. Ela apenas sai da soma.
--
-- Pagamento liga a lançamento pela sequência, como no resto do sistema. Se
-- a mesma sequência aparece em mais de um lançamento do ente, não há como
-- saber de qual é o pagamento: esses ficam em `sem_juncao` e não são
-- avaliados pelos Recebimentos.
-- ---------------------------------------------------------------------
create or replace function public.sada_formula_desconto_resumo(p_cnpj text)
returns jsonb
language plpgsql
stable
-- A ordenação de um ente grande não cabe na memória padrão e iria para o disco.
set work_mem = '128MB'
as $$
declare
  v_resultado jsonb;
begin
-- plpgsql, e não SQL puro, de propósito: assim a consulta é planejada sabendo
-- qual é o ente. Como função SQL ela era planejada às cegas e levava cinco
-- vezes mais.
with d as materialized (
  select sigla, exercicio, percentual
    from public.sada_formula_desconto
   where cnpj_orgao = p_cnpj),
dd as materialized (
  select distinct sigla, exercicio from d),
l as materialized (
  -- Uma passada: cada linha já sai com a soma e a contagem do seu lançamento.
  select l.ano, l.sigla, l.sequencia, l.valor, coalesce(l.fase = 'PAGO', false) as paga,
         sum(l.valor) over w as soma, count(*) over w as n
    from public.sada_lancamentos l
    join dd on dd.sigla = l.sigla and dd.exercicio = l.ano
   where l.importacao_id in (select id from public.sada_importacoes
                              where cnpj_orgao = p_cnpj and tipo = 'lancamentos' and vigente)
     and l.sequencia is not null and l.valor is not null
  window w as (partition by l.ano, l.sigla, l.sequencia)),
g as (
  select ano, sigla, sequencia, soma, n,
         count(*) over (partition by sequencia) as grupos_da_sequencia
    from (select distinct ano, sigla, sequencia, soma, n from l) x),
cota as (
  -- Havendo mais de uma candidata, vence a que está paga.
  select distinct on (l.ano, l.sigla, l.sequencia)
         l.ano, l.sigla, l.sequencia, l.valor as cota, l.paga
    from l
    join d on d.sigla = l.sigla and d.exercicio = l.ano
   where l.n >= 2 and l.soma - l.valor > 0
     and l.valor in (round((l.soma - l.valor) * (1 - d.percentual / 100), 2),
                     trunc((l.soma - l.valor) * (1 - d.percentual / 100), 2))
   order by l.ano, l.sigla, l.sequencia, l.paga desc, l.valor),
t as (
  select g.ano, g.sigla, g.sequencia, g.soma, g.grupos_da_sequencia,
         c.cota, coalesce(c.paga, false) as cota_paga,
         g.soma - coalesce(c.cota, 0) as total
    from g
    left join cota c using (ano, sigla, sequencia)),
r as (
  select r.sequencia, r.totaldam
    from public.sada_recebimentos r
    join public.sada_importacoes i on i.id = r.importacao_id and i.vigente
   where r.cnpj_orgao = p_cnpj and r.sequencia is not null and r.totaldam is not null
     and r.sequencia in (select sequencia from g)),
rg as (
  select sequencia, sum(totaldam) as recebido from r group by sequencia),
pv as (
  select distinct on (t.ano, t.sigla, t.sequencia)
         t.ano, t.sigla, t.sequencia, r.totaldam as pago
    from t
    join r on r.sequencia = t.sequencia
    join d on d.sigla = t.sigla and d.exercicio = t.ano
   where t.grupos_da_sequencia = 1 and t.total > 0
     and r.totaldam in (round(t.total * (1 - d.percentual / 100), 2),
                        trunc(t.total * (1 - d.percentual / 100), 2))
   order by t.ano, t.sigla, t.sequencia, r.totaldam),
f as (
  select t.*, pv.pago,
         case when t.grupos_da_sequencia = 1 then rg.recebido end as recebido
    from t
    left join pv using (ano, sigla, sequencia)
    left join rg on rg.sequencia = t.sequencia),
por_grupo as (
  select f.ano, f.sigla,
         (select string_agg(trim_scale(d.percentual)::text, ', ' order by d.percentual)
            from d where d.sigla = f.sigla and d.exercicio = f.ano) as percentuais,
         count(*)                                                         as lancamentos,
         count(*) filter (where cota is not null and cota_paga)           as a_vista_cota,
         count(*) filter (where cota is not null and not cota_paga)       as cota_em_aberto,
         count(*) filter (where pago is not null and not (cota is not null and cota_paga)) as a_vista_pagamento,
         count(*) filter (where grupos_da_sequencia > 1)                  as sem_juncao,
         sum(soma)                                                        as soma_linhas,
         sum(total)                                                       as total,
         sum(case when cota is not null and cota_paga then cota
                  when pago is not null then pago
                  else total end)                                         as valor_formula,
         coalesce(sum(recebido), 0)                                       as recebido,
         coalesce(sum(case when pago is not null then pago else recebido end), 0) as recebido_formula
    from f
   group by f.ano, f.sigla)
select coalesce(jsonb_agg(to_jsonb(p) order by p.ano, p.sigla), '[]'::jsonb)
  into v_resultado
  from por_grupo p;
return v_resultado;
end;
$$;

revoke execute on function public.sada_formula_desconto_resumo(text) from public, anon, authenticated;
grant  execute on function public.sada_formula_desconto_resumo(text) to service_role;
