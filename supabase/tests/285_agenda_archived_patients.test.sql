-- 1.11-fix: a agenda não mostra atendimento desmarcado de paciente excluído (arquivado).
begin;
select plan(6);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2850000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-285-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10),
  ('b2850000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-285-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10);
select app.seed_default_roles('a2850000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b2850000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('28500000-0000-4000-8000-000000000001', 'admin.a@teste285.local'),
  ('28500000-0000-4000-8000-000000000002', 'admin.b@teste285.local'),
  ('28500000-0000-4000-8000-000000000003', 'prof.a@teste285.local');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, 'administrative', 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = 'Administrador(a)')
  from (values
    ('a2850000-0000-4000-8000-00000000000a'::uuid, '28500000-0000-4000-8000-000000000001'::uuid),
    ('b2850000-0000-4000-8000-00000000000b'::uuid, '28500000-0000-4000-8000-000000000002'::uuid)
  ) as v(org, usr);

insert into public.patients (id, organization_id, full_name, archived_at) values
  ('f2850000-0000-4000-8000-0000000000a1', 'a2850000-0000-4000-8000-00000000000a', 'Ativa', null),
  ('f2850000-0000-4000-8000-0000000000a2', 'a2850000-0000-4000-8000-00000000000a', 'Excluída', now()),
  ('f2850000-0000-4000-8000-0000000000b1', 'b2850000-0000-4000-8000-00000000000b', 'Excluída B', now());

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a2850000-0000-4000-8000-00000000000a'::uuid, '28500000-0000-4000-8000-000000000003'::uuid, 'health_professional', 'active',
       (select r.id from public.roles r where r.organization_id = 'a2850000-0000-4000-8000-00000000000a' and r.name = 'Profissional');

insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e2850000-0000-4000-8000-0000000000a1', 'a2850000-0000-4000-8000-00000000000a', 'Fisioterapia', 30, true, 4000);
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id, starts_at, duration_min, status, charge_kind)
values ('a2850000-0000-4000-8000-00000000000a', 'f2850000-0000-4000-8000-0000000000a2', 'e2850000-0000-4000-8000-0000000000a1',
        '28500000-0000-4000-8000-000000000003', timestamptz '2027-03-01 09:00+00', 30, 'cancelled', 'courtesy');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '28500000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

set local role authenticated;
select pg_temp.act_as('1');

select is(
  (select array_agg(id order by id) from public.archived_patient_ids(
     'a2850000-0000-4000-8000-00000000000a',
     array['f2850000-0000-4000-8000-0000000000a1', 'f2850000-0000-4000-8000-0000000000a2']::uuid[]) as id),
  array['f2850000-0000-4000-8000-0000000000a2']::uuid[],
  'devolve só o paciente arquivado');
select is(
  (select count(*)::int from public.archived_patient_ids(
     'a2850000-0000-4000-8000-00000000000a', array['f2850000-0000-4000-8000-0000000000a1']::uuid[])),
  0, 'paciente ativo não aparece');
select is(
  (select count(*)::int from public.archived_patient_ids(
     'a2850000-0000-4000-8000-00000000000a', array[]::uuid[])),
  0, 'lista vazia devolve vazio');
select throws_ok(
  $$ select * from public.archived_patient_ids('b2850000-0000-4000-8000-00000000000b',
       array['f2850000-0000-4000-8000-0000000000b1']::uuid[]) $$,
  '42501', 'forbidden', 'de outra clínica: recusado');
select is(
  (select count(*)::int from public.archived_patient_ids(
     'a2850000-0000-4000-8000-00000000000a', array['f2850000-0000-4000-8000-0000000000b1']::uuid[])),
  0, 'id de paciente de outra clínica não vaza');

set local role anon;
select throws_ok(
  $$ select * from public.archived_patient_ids('a2850000-0000-4000-8000-00000000000a',
       array['f2850000-0000-4000-8000-0000000000a2']::uuid[]) $$,
  '42501', null, 'anon não executa');

select * from finish();
rollback;
