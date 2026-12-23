-- =====================================================================
-- DE/PARA: o mapa PRINCIPAL de cada ente e tipo de arquivo.
--
-- Um ente pode ter mais de um mapa do mesmo tipo (trocou de sistema no meio
-- do histórico). Até aqui, sem escolha explícita valia "o salvo por último":
-- abrir um mapa antigo só para conferir e salvar mudava, sem aviso, qual
-- deles a importação usava. Passa a existir uma marca explícita.
--
-- Regras, garantidas aqui e não na aplicação:
--   * no máximo um principal por (ente, tipo)            -> índice único
--   * havendo mapa, sempre existe um principal           -> gatilho
--   * trocar o principal é uma operação só               -> função
--
-- Reaplicável.
-- =====================================================================

alter table public.sada_depara
  add column if not exists principal boolean not null default false;

-- Quem já tem mapa: o mais recente de cada (ente, tipo) vira o principal —
-- é exatamente o que a importação escolhia até agora.
update public.sada_depara d
   set principal = true
 where not exists (
         select 1 from public.sada_depara x
          where x.cnpj_orgao = d.cnpj_orgao and x.tipo = d.tipo and x.principal)
   and d.id = (
         select y.id from public.sada_depara y
          where y.cnpj_orgao = d.cnpj_orgao and y.tipo = d.tipo
          order by y.updated_at desc, y.id desc
          limit 1);

create unique index if not exists idx_sada_depara_principal
  on public.sada_depara (cnpj_orgao, tipo) where principal;

-- Primeiro mapa de um (ente, tipo) nasce principal; apagado o principal, o
-- mais recente dos que sobraram assume. Renomear é gravar o novo e apagar o
-- antigo, então a marca acompanha o mapa sem código próprio.
create or replace function public.sada_depara_garantir_principal()
returns trigger
language plpgsql
as $$
declare
  v_cnpj text := coalesce(new.cnpj_orgao, old.cnpj_orgao);
  v_tipo text := coalesce(new.tipo, old.tipo);
begin
  if not exists (
       select 1 from public.sada_depara
        where cnpj_orgao = v_cnpj and tipo = v_tipo and principal) then
    update public.sada_depara
       set principal = true
     where id = (
             select id from public.sada_depara
              where cnpj_orgao = v_cnpj and tipo = v_tipo
              order by updated_at desc, id desc
              limit 1);
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sada_depara_principal on public.sada_depara;
create trigger trg_sada_depara_principal
  after insert or delete on public.sada_depara
  for each row execute function public.sada_depara_garantir_principal();

-- Troca o principal numa transação: desmarca o atual e marca o escolhido.
-- Devolve false quando o mapa pedido não existe (e então nada muda).
create or replace function public.sada_depara_definir_principal(
  p_cnpj text, p_tipo text, p_nome text)
returns boolean
language plpgsql
as $$
begin
  if not exists (
       select 1 from public.sada_depara
        where cnpj_orgao = p_cnpj and tipo = p_tipo and nome = p_nome) then
    return false;
  end if;
  update public.sada_depara set principal = false
   where cnpj_orgao = p_cnpj and tipo = p_tipo and principal and nome <> p_nome;
  update public.sada_depara set principal = true
   where cnpj_orgao = p_cnpj and tipo = p_tipo and nome = p_nome and not principal;
  return true;
end;
$$;

revoke execute on function public.sada_depara_definir_principal(text, text, text) from public, anon, authenticated;
grant  execute on function public.sada_depara_definir_principal(text, text, text) to service_role;
