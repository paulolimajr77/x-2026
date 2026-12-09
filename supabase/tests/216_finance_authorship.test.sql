-- Financeiro › autoria do lançamento (tarefa 1.21b): quem criou, quem recebeu ou pagou e de onde
-- veio (public.finance_entries.created_origin, paid_by, paid_origin) e public.member_names.
-- Cobre: a sessão do app não forja autoria, receber/voltar para pendente, origem assistente e
-- agente de IA (papel de confiança), nome de membro inativo, isolamento A x B e origem inventada.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(24);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2160000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-216-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2160000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-216-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-216-%';

insert into auth.users (id, email)
select ('21600000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste216.local'
  from unnest(array['01','02','03','04']) as n;

insert into public.user_profiles (user_id, full_name) values
  ('21600000-0000-4000-8000-000000000001', 'Ana Costa'),
  ('21600000-0000-4000-8000-000000000002', 'Bruno Inativo'),
  ('21600000-0000-4000-8000-000000000003', 'Carla de B')
on conflict (user_id) do update set full_name = excluded.full_name;

-- 01 admin de A; 02 inativo em A; 03 admin de B; 04 profissional de A (sem financeiro).
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('21600000-0000-4000-8000-0000000000' || v.n)::uuid,
       case when v.role_name = 'Profissional' then 'health_professional' else 'administrative' end,
       v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2160000-0000-4000-8000-00000000000a'::uuid, '01', 'active', 'Administrador(a)'),
    ('a2160000-0000-4000-8000-00000000000a'::uuid, '02', 'inactive', 'Profissional'),
    ('b2160000-0000-4000-8000-00000000000b'::uuid, '03', 'active', 'Administrador(a)'),
    ('a2160000-0000-4000-8000-00000000000a'::uuid, '04', 'active', 'Profissional')
  ) as v(org, n, status, role_name);

create function pg_temp.user_(n text) returns uuid language sql immutable as
$$ select ('21600000-0000-4000-8000-0000000000' || n)::uuid $$;

create function pg_temp.category(p_org uuid) returns uuid language sql as
$$ select id from public.finance_categories where organization_id = p_org and default_key = 'sales' $$;

create function pg_temp.login(n text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.user_(n), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

grant execute on all functions in schema pg_temp to authenticated;

-- ---------------------------------------------------------------------------
-- Sessão do app: não forja autoria
-- ---------------------------------------------------------------------------
select pg_temp.login('01');

insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
    category_id, created_by, created_origin, paid_by, paid_origin)
values ('f2160000-0000-4000-8000-000000000001', 'a2160000-0000-4000-8000-00000000000a', 'income',
    'Receita 1', 1000, '2027-01-10', pg_temp.category('a2160000-0000-4000-8000-00000000000a'),
    pg_temp.user_('03'), 'ai_agent', pg_temp.user_('03'), 'ai_agent');

select results_eq(
  $$ select created_by, created_origin, paid_by, paid_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000001' $$,
  $$ values (pg_temp.user_('01'), 'ui', null::uuid, null::text) $$,
  'INSERT pela sessão grava quem está logado e origem ui, ignorando o que veio');

update public.finance_entries
   set created_origin = 'ai_agent', paid_by = pg_temp.user_('03'), paid_origin = 'system'
 where id = 'f2160000-0000-4000-8000-000000000001';

select results_eq(
  $$ select created_origin, paid_by, paid_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000001' $$,
  $$ values ('ui', null::uuid, null::text) $$,
  'UPDATE pela sessão não grava autoria');

select lives_ok(
  $$ select public.mark_entry_paid('a2160000-0000-4000-8000-00000000000a',
       'f2160000-0000-4000-8000-000000000001', '2027-01-10T12:00:00Z', 'cash') $$,
  'marca como recebido');

select results_eq(
  $$ select paid_by, paid_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000001' $$,
  $$ values (pg_temp.user_('01'), 'ui') $$,
  'receber grava quem confirmou e origem ui');

update public.finance_entries set description = 'Receita 1 editada', paid_by = pg_temp.user_('04')
 where id = 'f2160000-0000-4000-8000-000000000001';

select results_eq(
  $$ select paid_by, paid_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000001' $$,
  $$ values (pg_temp.user_('01'), 'ui') $$,
  'editar a descrição de um recebido não muda quem recebeu');

select lives_ok(
  $$ select public.reopen_entry('a2160000-0000-4000-8000-00000000000a',
       'f2160000-0000-4000-8000-000000000001',
       (select updated_at from public.finance_entries
         where id = 'f2160000-0000-4000-8000-000000000001'), 'Motivo de teste') $$,
  'volta para pendente');

select results_eq(
  $$ select paid_by, paid_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000001' $$,
  $$ values (null::uuid, null::text) $$,
  'voltar para pendente limpa quem recebeu');

-- Nasce já pago (venda à vista): também fica registrado.
insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
    category_id, status, paid_at, paid_method)
values ('f2160000-0000-4000-8000-000000000002', 'a2160000-0000-4000-8000-00000000000a', 'income',
    'Receita paga', 1000, '2027-01-10', pg_temp.category('a2160000-0000-4000-8000-00000000000a'),
    'paid', '2027-01-10T12:00:00Z', 'cash');

select results_eq(
  $$ select paid_by, paid_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000002' $$,
  $$ values (pg_temp.user_('01'), 'ui') $$,
  'lançamento que nasce pago grava quem o lançou como recebedor');

-- member_names ---------------------------------------------------------------
select results_eq(
  $$ select user_id, name, active from public.member_names('a2160000-0000-4000-8000-00000000000a',
       array[pg_temp.user_('01'), pg_temp.user_('02'), pg_temp.user_('03')]) order by user_id $$,
  $$ values (pg_temp.user_('01'), 'Ana Costa', true), (pg_temp.user_('02'), 'Bruno Inativo', false) $$,
  'devolve membro inativo de A e não quem só é de B');

select is_empty(
  $$ select * from public.member_names('b2160000-0000-4000-8000-00000000000b',
       array[pg_temp.user_('03')]) $$,
  'quem não é membro de B recebe vazio');

select pg_temp.logout();
select pg_temp.login('02');

select is_empty(
  $$ select * from public.member_names('a2160000-0000-4000-8000-00000000000a',
       array[pg_temp.user_('01')]) $$,
  'membro inativo não consulta nomes');

select pg_temp.logout();
select pg_temp.login('03');

select is_empty(
  $$ select * from public.member_names('a2160000-0000-4000-8000-00000000000a',
       array[pg_temp.user_('01'), pg_temp.user_('02')]) $$,
  'administrador de B não lê nomes de A');

select is_empty(
  $$ select created_by from public.finance_entries
      where organization_id = 'a2160000-0000-4000-8000-00000000000a' $$,
  'administrador de B não lê a autoria dos lançamentos de A');

select pg_temp.logout();

-- ---------------------------------------------------------------------------
-- Papel de confiança com contexto: assistente e agente de IA
-- ---------------------------------------------------------------------------
select app.set_audit_context('assistant', null, null, pg_temp.user_('04'), pg_temp.user_('01'));

insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
    category_id)
values ('f2160000-0000-4000-8000-000000000003', 'a2160000-0000-4000-8000-00000000000a', 'income',
    'Do assistente', 1000, '2027-01-10', pg_temp.category('a2160000-0000-4000-8000-00000000000a'));

select results_eq(
  $$ select created_by, created_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000003' $$,
  $$ values (pg_temp.user_('01'), 'assistant') $$,
  'assistente: criado por quem confirmou');

update public.finance_entries set status = 'paid', paid_at = '2027-01-11T12:00:00Z', paid_method = 'cash'
 where id = 'f2160000-0000-4000-8000-000000000003';

select results_eq(
  $$ select paid_by, paid_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000003' $$,
  $$ values (pg_temp.user_('01'), 'assistant') $$,
  'assistente: recebido por quem confirmou');

select app.set_audit_context('ai_agent', null, null, null, null);

insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
    category_id)
values ('f2160000-0000-4000-8000-000000000004', 'a2160000-0000-4000-8000-00000000000a', 'income',
    'Do agente', 1000, '2027-01-10', pg_temp.category('a2160000-0000-4000-8000-00000000000a'));

select results_eq(
  $$ select created_by, created_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000004' $$,
  $$ values (null::uuid, 'ai_agent') $$,
  'agente de IA: sem pessoa, origem ai_agent');

update public.finance_entries set status = 'paid', paid_at = '2027-01-11T12:00:00Z', paid_method = 'cash'
 where id = 'f2160000-0000-4000-8000-000000000004';

select results_eq(
  $$ select paid_by, paid_origin from public.finance_entries
      where id = 'f2160000-0000-4000-8000-000000000004' $$,
  $$ values (null::uuid, 'ai_agent') $$,
  'agente de IA: recebimento sem pessoa');

select throws_ok(
  $$ update public.finance_entries set created_origin = 'inventada'
      where id = 'f2160000-0000-4000-8000-000000000004' $$,
  '23514', null, 'origem inventada é recusada');

select throws_ok(
  $$ update public.finance_entries set paid_origin = 'inventada'
      where id = 'f2160000-0000-4000-8000-000000000004' $$,
  '23514', null, 'origem de recebimento inventada é recusada');

select has_column('public', 'finance_entries', 'created_origin', 'coluna created_origin');
select has_column('public', 'finance_entries', 'paid_by', 'coluna paid_by');
select has_column('public', 'finance_entries', 'paid_origin', 'coluna paid_origin');

select function_privs_are('public', 'member_names', array['uuid', 'uuid[]'], 'anon', array[]::text[],
  'anon não executa member_names');
select function_privs_are('public', 'member_names', array['uuid', 'uuid[]'], 'authenticated',
  array['EXECUTE'], 'authenticated executa member_names');

select * from finish();
rollback;
