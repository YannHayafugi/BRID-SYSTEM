-- =====================================================================
-- Planilhas enviadas: linhas repetidas.
--
-- Depende de sada-planilhas-enviadas.sql (colunas de sada_importacoes).
-- Reaplicável.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Linhas repetidas de uma planilha.
--
-- Repetida é a linha igual a outra em TODAS as colunas DO ARQUIVO, no mesmo
-- ano. Não dá para saber isso pelas colunas gravadas: o banco guarda menos
-- do que o arquivo traz, e doze parcelas do mesmo lançamento — diferentes
-- só no vencimento, que não é gravado — ficam iguais depois de importadas.
-- Comparar pelo que está gravado apagaria lançamento legítimo.
--
-- Por isso a importação grava em `linha_hash` a identidade da linha
-- original (todas as células, mapeadas ou não), e é só ela que se compara.
-- Planilha importada antes desta coluna existir não tem como ser avaliada:
-- a função devolve `sem_identidade` e NÃO remove nada.
--
-- Fica sempre uma cópia (a primeira gravada). p_remover = false só conta.
-- ---------------------------------------------------------------------
alter table public.sada_divida_ativa    add column if not exists linha_hash text;
alter table public.sada_lancamentos     add column if not exists linha_hash text;
alter table public.sada_recebimentos    add column if not exists linha_hash text;
alter table public.sada_recebimentos_da add column if not exists linha_hash text;

create or replace function public.sada_planilha_duplicadas(p_id bigint, p_remover boolean default false)
returns jsonb
language plpgsql
as $$
declare
  v_tipo   text;
  v_tabela text;
  v_valor  text;
  v_sem    boolean;
  v_linhas bigint;
  v_soma   numeric;
begin
  select tipo into v_tipo from public.sada_importacoes where id = p_id for update;
  if v_tipo is null then raise exception 'Planilha não encontrada.'; end if;

  v_tabela := 'sada_' || v_tipo;
  v_valor  := case when v_tipo in ('recebimentos', 'recebimentos_da') then 'totaldam' else 'valor' end;

  -- Uma linha sem identidade basta: sem ela não se sabe se é cópia de outra.
  execute format('select exists (select 1 from public.%I where importacao_id = $1 and linha_hash is null)', v_tabela)
     into v_sem using p_id;
  if v_sem then
    return jsonb_build_object('linhas', null, 'valor', null, 'sem_identidade', true);
  end if;

  if p_remover then
    execute format($q$
      with repetidas as (
        select id, %1$I as v,
               row_number() over (partition by ano, linha_hash order by id) as n
          from public.%2$I
         where importacao_id = $1),
      apagadas as (
        delete from public.%2$I t using repetidas r
         where t.id = r.id and r.n > 1
        returning r.v)
      select count(*), coalesce(sum(v), 0) from apagadas
    $q$, v_valor, v_tabela) into v_linhas, v_soma using p_id;

    if v_linhas > 0 then
      update public.sada_importacoes
         set linhas_importadas    = greatest(0, linhas_importadas - v_linhas),
             duplicadas_removidas = duplicadas_removidas + v_linhas
       where id = p_id;
    end if;
  else
    execute format($q$
      select count(*), coalesce(sum(v), 0) from (
        select %1$I as v,
               row_number() over (partition by ano, linha_hash order by id) as n
          from public.%2$I
         where importacao_id = $1) r
       where n > 1
    $q$, v_valor, v_tabela) into v_linhas, v_soma using p_id;
  end if;

  return jsonb_build_object('linhas', v_linhas, 'valor', v_soma, 'sem_identidade', false);
end;
$$;

revoke execute on function public.sada_planilha_duplicadas(bigint, boolean) from public, anon, authenticated;
grant  execute on function public.sada_planilha_duplicadas(bigint, boolean) to service_role;
