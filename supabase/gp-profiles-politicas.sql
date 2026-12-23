-- =====================================================================
-- Políticas de gp_profiles
--
-- POR QUE EXISTE. O rls-gp-politicas.sql cobre nove tabelas e cita uma
-- política "gp_profiles_le_proprio" como se existisse — ela existia só no
-- banco antigo, criada por uma migração que nunca foi versionada. Num banco
-- novo, gp_profiles ficava com RLS ligada e ZERO políticas: ninguém leria o
-- próprio perfil, o middleware trataria todo mundo como inativo e o login
-- não passaria da primeira tela.
--
-- TRÊS REGRAS, inferidas de como o código usa a tabela com a sessão do
-- usuário (o servidor usa a chave de serviço e não passa por aqui):
--
--   ler      cada um lê o próprio perfil; admin lê todos (a tela de
--            notificações mostra o nome de quem mandou o feedback).
--   alterar  cada um altera o PRÓPRIO, e só nome e data de atualização —
--            a restrição de coluna está no zz-permissoes.sql. Uma política
--            de "altere a sua linha" sem isso deixaria qualquer conta se
--            marcar como admin, ativa e superadmin com uma chamada à API.
--   criar e apagar  não. A linha nasce pelo gatilho do cadastro, e quem
--            administra usuário é o servidor.
--
-- A função existe para a política não consultar a própria tabela que
-- protege: uma política de gp_profiles com subconsulta em gp_profiles entra
-- em recursão infinita. SECURITY DEFINER lê por fora da RLS, e só responde
-- sim ou não sobre QUEM PERGUNTA.
--
-- Idempotente.
-- =====================================================================

begin;

create or replace function public.gp_sou_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.gp_profiles
     where id = auth.uid() and perfil = 'admin' and ativo
  );
$$;

comment on function public.gp_sou_admin() is
  'Quem pergunta é admin ativo? Usada pelas políticas de gp_profiles para '
  'não consultar a própria tabela protegida (recursão infinita).';

drop policy if exists gp_profiles_le_proprio on public.gp_profiles;
create policy gp_profiles_le_proprio on public.gp_profiles
  for select to authenticated
  using (id = auth.uid() or public.gp_sou_admin());

drop policy if exists gp_profiles_altera_proprio on public.gp_profiles;
create policy gp_profiles_altera_proprio on public.gp_profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

commit;
