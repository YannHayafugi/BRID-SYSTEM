-- =====================================================================
-- SADA · dia do vencimento, data de lançamento e situação padronizada
--
-- O DE/PARA passou a exigir, em cada arquivo, o que faz sentido nele:
--
--   dívida ativa   CPF/CNPJ, situação, vencimento, lançamento e valor
--   lançamentos    CPF/CNPJ, data de lançamento e valor
--   recebimentos   CPF/CNPJ, vencimento e valor (pago por definição)
--
-- Três coisas faltavam no banco para isso caber:
--
-- 1. O DIA. As tabelas guardavam mês e ano do vencimento em colunas
--    separadas, e o dia era jogado fora na ingestão. Sem ele a data de
--    inscrição em dívida ativa — vencimento + 1 ano + 1 dia — só sai
--    aproximada. Continua opcional: há sistema de prefeitura que exporta a
--    competência e não a data, e a coluna aceita nulo por isso.
--
-- 2. A DATA DE LANÇAMENTO na dívida ativa, que só existia no arquivo de
--    lançamentos.
--
-- 3. A SITUAÇÃO com valores fixos. A coluna `fase` era texto livre; agora só
--    entra PAGO, EM ABERTO, PARCELADO ou CANCELADO. Quem garante é o
--    importador, que bloqueia valor fora do conjunto — a restrição abaixo é a
--    segunda trava, para o que chegar por outro caminho.
--
-- Idempotente.
-- =====================================================================

begin;

alter table public.sada_divida_ativa
  add column if not exists dia_venc   smallint,
  add column if not exists dia_lancto smallint,
  add column if not exists mes_lancto smallint,
  add column if not exists ano_lancto int;

alter table public.sada_lancamentos
  add column if not exists dia_lancto smallint;

alter table public.sada_recebimentos
  add column if not exists dia_venc smallint;

alter table public.sada_recebimentos_da
  add column if not exists dia_venc smallint;

-- Faixas. NOT VALID não se aplica aqui: o banco nasce vazio, mas o padrão
-- `drop + add` deixa o arquivo reaplicável onde já houver a restrição.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('sada_divida_ativa',    'ck_sada_da_dia_venc',    'dia_venc is null or dia_venc between 1 and 31'),
      ('sada_divida_ativa',    'ck_sada_da_dia_lancto',  'dia_lancto is null or dia_lancto between 1 and 31'),
      ('sada_divida_ativa',    'ck_sada_da_mes_lancto',  'mes_lancto is null or mes_lancto between 1 and 12'),
      ('sada_divida_ativa',    'ck_sada_da_situacao',
         $s$fase is null or fase in ('PAGO', 'EM ABERTO', 'PARCELADO', 'CANCELADO')$s$),
      ('sada_lancamentos',     'ck_sada_lc_dia_lancto',  'dia_lancto is null or dia_lancto between 1 and 31'),
      ('sada_recebimentos',    'ck_sada_rc_dia_venc',    'dia_venc is null or dia_venc between 1 and 31'),
      ('sada_recebimentos_da', 'ck_sada_rd_dia_venc',    'dia_venc is null or dia_venc between 1 and 31')
    ) as t(tabela, nome, condicao)
  loop
    execute format('alter table public.%I drop constraint if exists %I', r.tabela, r.nome);
    execute format('alter table public.%I add constraint %I check (%s)', r.tabela, r.nome, r.condicao);
  end loop;
end $$;

comment on column public.sada_divida_ativa.fase is
  'Situação do título: PAGO, EM ABERTO, PARCELADO ou CANCELADO. O que o ente '
  'escreve de outro jeito é traduzido no DE/PARA de valores antes de gravar.';
comment on column public.sada_divida_ativa.dia_venc is
  'Dia do vencimento. Nulo quando o ente só exporta mês e ano — aí a data de '
  'inscrição derivada sai marcada como aproximada.';

commit;
