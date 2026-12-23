-- =====================================================================
-- Planilhas enviadas: retirar de uso e voltar a usar.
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
-- As linhas repetidas ficam em sada-planilhas-repetidas.sql.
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

-- Só o servidor chama: as rotas conferem quem é o usuário antes.
revoke execute on function public.sada_planilha_restaurar(bigint)              from public, anon, authenticated;
revoke execute on function public.sada_planilha_retirar(bigint, uuid, bigint)  from public, anon, authenticated;
grant  execute on function public.sada_planilha_restaurar(bigint)              to service_role;
grant  execute on function public.sada_planilha_retirar(bigint, uuid, bigint)  to service_role;
