-- =====================================================================
-- Planilhas enviadas: retirar de uso, voltar a usar e remover repetidas.
--
-- Até aqui uma importação só saía de cena quando outra a substituía. Não
-- havia como tirar do ar uma planilha enviada por engano, nem como limpar
-- as linhas repetidas de um arquivo.
--
-- Situações de uma importação (derivadas, não gravadas):
--   em uso          vigente
--   retirada        não vigente, com retirada_em    -> alguém tirou
--   substituída     não vigente, publicada, sem retirada_em -> outra entrou
--   não concluída   nunca publicada (carga em curso ou abandonada)
--
-- Retirar NÃO apaga: as linhas ficam e a planilha pode voltar. Apagar de
-- vez é outra operação, só sobre o que já não está em uso.
--
-- Reaplicável.
-- =====================================================================

alter table public.sada_importacoes
  add column if not exists publicado_em          timestamptz,
  add column if not exists retirada_em           timestamptz,
  add column if not exists retirada_por          uuid references public.gp_profiles (id) on delete set null,
  add column if not exists duplicadas_removidas  bigint not null default 0;

-- O que já foi publicado alguma vez: está em uso, ou tem contagem e anos
-- gravados (só a publicação grava). A data exata não existe; a de criação é
-- a melhor aproximação.
update public.sada_importacoes
   set publicado_em = created_at
 where publicado_em is null
   and (vigente or linhas_importadas > 0 or ano_inicio is not null);

alter table public.sada_importacao_arquivo
  add column if not exists sem_repetidas boolean not null default false;

-- A publicação acontece em dois lugares do app (navegador e servidor). A
-- marca é posta aqui para valer nos dois: entrou em uso -> tem data de
-- publicação e deixa de estar "retirada".
create or replace function public.sada_importacao_marcar_publicacao()
returns trigger
language plpgsql
as $$
begin
  if new.vigente then
    new.publicado_em := coalesce(new.publicado_em, now());
    new.retirada_em  := null;
    new.retirada_por := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sada_importacao_publicacao on public.sada_importacoes;
create trigger trg_sada_importacao_publicacao
  before insert or update of vigente on public.sada_importacoes
  for each row execute function public.sada_importacao_marcar_publicacao();

-- ---------------------------------------------------------------------
-- Volta a usar uma planilha (retirada ou substituída).
--
-- As que estão em uso e cobrem os mesmos anos saem, pela mesma regra da
-- publicação: duas planilhas do mesmo ente, tipo e ano somariam em dobro.
-- Elas ficam "substituídas", não "retiradas" — ninguém as tirou.
-- ---------------------------------------------------------------------
create or replace function public.sada_planilha_restaurar(p_id bigint)
returns jsonb
language plpgsql
as $$
declare
  l public.sada_importacoes%rowtype;
  v_saem bigint[];
begin
  select * into l from public.sada_importacoes where id = p_id for update;
  if not found then raise exception 'Planilha não encontrada.'; end if;
  if l.vigente then raise exception 'Esta planilha já está em uso.'; end if;
  if l.publicado_em is null then
    raise exception 'Esta importação não foi concluída e não pode entrar em uso.';
  end if;

  with saem as (
    update public.sada_importacoes o
       set vigente = false
     where o.cnpj_orgao = l.cnpj_orgao and o.tipo = l.tipo and o.vigente and o.id <> l.id
       and (l.ano_inicio is null or l.ano_fim is null
            or o.ano_inicio is null or o.ano_fim is null
            or (o.ano_inicio <= l.ano_fim and o.ano_fim >= l.ano_inicio))
    returning o.id)
  select coalesce(array_agg(id), '{}') into v_saem from saem;

  update public.sada_importacoes set vigente = true where id = l.id;
  return jsonb_build_object('id', l.id, 'substituidas', to_jsonb(v_saem));
end;
$$;

-- ---------------------------------------------------------------------
-- Retira de uso. Opcionalmente põe de volta uma planilha anterior, na
-- mesma transação: o ente não fica um instante sequer com o dado dobrado
-- nem, se a volta falhar, sem dado nenhum.
-- ---------------------------------------------------------------------
create or replace function public.sada_planilha_retirar(
  p_id bigint, p_por uuid, p_voltar bigint default null)
returns jsonb
language plpgsql
as $$
declare
  l public.sada_importacoes%rowtype;
  a public.sada_importacoes%rowtype;
  v_volta jsonb := null;
begin
  select * into l from public.sada_importacoes where id = p_id for update;
  if not found then raise exception 'Planilha não encontrada.'; end if;
  if not l.vigente then raise exception 'Esta planilha já não está em uso.'; end if;

  if p_voltar is not null then
    select * into a from public.sada_importacoes where id = p_voltar;
    if not found or a.cnpj_orgao <> l.cnpj_orgao or a.tipo <> l.tipo then
      raise exception 'A planilha anterior escolhida não é do mesmo ente e tipo.';
    end if;
  end if;

  update public.sada_importacoes
     set vigente = false, retirada_em = now(), retirada_por = p_por
   where id = l.id;

  if p_voltar is not null then
    v_volta := public.sada_planilha_restaurar(p_voltar);
  end if;
  return jsonb_build_object('id', l.id, 'voltou', v_volta);
end;
$$;

-- ---------------------------------------------------------------------
-- Linhas repetidas de uma planilha: iguais a outra em TODAS as colunas de
-- dado. Fica sempre uma cópia (a primeira gravada).
--
-- A lista de colunas vem do catálogo, e não escrita aqui: coluna nova na
-- tabela entra na comparação sozinha. Esquecê-la faria duas linhas
-- diferentes só nela parecerem repetidas — e uma seria apagada.
-- Ficam de fora só `id` e `created_at`, que não vêm do arquivo.
--
-- p_remover = false só conta. Devolve quantas e quanto somam.
-- ---------------------------------------------------------------------
create or replace function public.sada_planilha_duplicadas(p_id bigint, p_remover boolean default false)
returns jsonb
language plpgsql
as $$
declare
  v_tipo   text;
  v_tabela text;
  v_valor  text;
  v_cols   text;
  v_linhas bigint;
  v_soma   numeric;
begin
  select tipo into v_tipo from public.sada_importacoes where id = p_id for update;
  if v_tipo is null then raise exception 'Planilha não encontrada.'; end if;

  v_tabela := 'sada_' || v_tipo;
  v_valor  := case when v_tipo in ('recebimentos', 'recebimentos_da') then 'totaldam' else 'valor' end;

  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = v_tabela
     and column_name not in ('id', 'created_at')
     and is_generated = 'NEVER';
  if v_cols is null then raise exception 'Tabela % não encontrada.', v_tabela; end if;

  if p_remover then
    execute format($q$
      with repetidas as (
        select id, %1$I as v,
               row_number() over (partition by %2$s order by id) as n
          from public.%3$I
         where importacao_id = $1),
      apagadas as (
        delete from public.%3$I t using repetidas r
         where t.id = r.id and r.n > 1
        returning r.v)
      select count(*), coalesce(sum(v), 0) from apagadas
    $q$, v_valor, v_cols, v_tabela) into v_linhas, v_soma using p_id;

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
               row_number() over (partition by %2$s order by id) as n
          from public.%3$I
         where importacao_id = $1) r
       where n > 1
    $q$, v_valor, v_cols, v_tabela) into v_linhas, v_soma using p_id;
  end if;

  return jsonb_build_object('linhas', v_linhas, 'valor', v_soma);
end;
$$;

-- Só o servidor chama: as rotas conferem quem é o usuário antes.
revoke execute on function public.sada_planilha_restaurar(bigint)              from public, anon, authenticated;
revoke execute on function public.sada_planilha_retirar(bigint, uuid, bigint)  from public, anon, authenticated;
revoke execute on function public.sada_planilha_duplicadas(bigint, boolean)    from public, anon, authenticated;
grant  execute on function public.sada_planilha_restaurar(bigint)              to service_role;
grant  execute on function public.sada_planilha_retirar(bigint, uuid, bigint)  to service_role;
grant  execute on function public.sada_planilha_duplicadas(bigint, boolean)    to service_role;
