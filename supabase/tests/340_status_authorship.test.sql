-- 1.26b: quem trocou a situação do atendimento, quando e de que origem. Só o banco escreve as três
-- colunas. Inclui o alcance "só a situação", o isolamento entre clínicas e o nome de ex-membro.
begin;
select plan(16);

-- 1.27: este teste não é sobre o motivo. Quem muda para Falta ou Desmarcado sem um recebe "Outro";
-- a regra do motivo é coberta pelo 350.
create function pg_temp.fill_reason() returns trigger
language plpgsql security definer as $fill$
begin
  if new.status in ('cancelled', 'no_show') and new.status_reason_id is null then
    if tg_op = 'INSERT' or new.status is distinct from old.status then
      select r.id into new.status_reason_id from public.appointment_status_reasons r
       where r.organization_id = new.organization_id and r.label = 'Outro';
    end if;
  end if;
  return new;
end
$fill$;
create trigger appointments_q_test_reason before insert or update on public.appointments
  for each row execute function pg_temp.fill_reason();

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3400000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-340-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10),
  ('b3400000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-340-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-340-%';

insert into auth.users (id, email)
select ('34000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste340.local'
  from unnest(array['1','2','3','4']) as n;

insert into public.roles (id, organization_id, name) values
  ('c3400000-0000-4000-8000-000000000003', 'a3400000-0000-4000-8000-00000000000a', 'Só situação');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c3400000-0000-4000-8000-000000000003', 'a3400000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3400000-0000-4000-8000-000000000003', 'a3400000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free');

-- 1 admin A; 2 profissional A; 3 só situação A; 4 admin B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('34000000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3400000-0000-4000-8000-00000000000a'::uuid, '1', 'administrative', 'Administrador(a)'),
    ('a3400000-0000-4000-8000-00000000000a'::uuid, '2', 'health_professional', 'Profissional'),
    ('a3400000-0000-4000-8000-00000000000a'::uuid, '3', 'administrative', 'Só situação'),
    ('b3400000-0000-4000-8000-00000000000b'::uuid, '4', 'administrative', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3400000-0000-4000-8000-0000000000a1', 'a3400000-0000-4000-8000-00000000000a', 'Ana Alves');
insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e3400000-0000-4000-8000-0000000000a1', 'a3400000-0000-4000-8000-00000000000a', 'Fisioterapia', 30, true, 4000);
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id, starts_at, duration_min, charge_kind)
values ('d3400000-0000-4000-8000-0000000000a1', 'a3400000-0000-4000-8000-00000000000a',
        'f3400000-0000-4000-8000-0000000000a1', 'e3400000-0000-4000-8000-0000000000a1',
        '34000000-0000-4000-8000-000000000002', timestamptz '2027-03-01 09:00+00', 30, 'courtesy');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '34000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.change() returns table (by_user uuid, origin text, has_at boolean) language sql as $$
  select status_changed_by, status_changed_origin, status_changed_at is not null
    from public.appointments where id = 'd3400000-0000-4000-8000-0000000000a1'
$$;
grant execute on function pg_temp.change() to authenticated;

select has_column('public', 'appointments', 'status_changed_origin', 'a origem da troca é guardada');
select results_eq($$ select * from pg_temp.change() $$,
  $$ values (null::uuid, null::text, false) $$, 'nasce agendado: sem troca registrada');

set local role authenticated;
select pg_temp.act_as('1');
select lives_ok(
  $$ select public.set_appointment_status('a3400000-0000-4000-8000-00000000000a', 'd3400000-0000-4000-8000-0000000000a1', 'done', null, null) $$,
  'admin marca Realizado');
select results_eq($$ select * from pg_temp.change() $$,
  $$ values ('34000000-0000-4000-8000-000000000001'::uuid, 'ui'::text, true) $$,
  'guarda quem, a origem e quando');

-- Quem só muda a situação (sem editar) continua conseguindo: a coluna nova acompanha a situação.
select pg_temp.act_as('3');
select lives_ok(
  $$ select public.set_appointment_status('a3400000-0000-4000-8000-00000000000a', 'd3400000-0000-4000-8000-0000000000a1', 'scheduled', null, null) $$,
  'perfil "só situação" volta para Agendado');
select results_eq($$ select * from pg_temp.change() $$,
  $$ values ('34000000-0000-4000-8000-000000000003'::uuid, 'ui'::text, true) $$,
  'a volta para Agendado também registra quem');

-- Forjar: a sessão manda as três colunas; o banco ignora.
select pg_temp.act_as('1');
update public.appointments
   set status_changed_by = '34000000-0000-4000-8000-000000000004',
       status_changed_origin = 'assistant', status_changed_at = timestamptz '2000-01-01'
 where id = 'd3400000-0000-4000-8000-0000000000a1';
select results_eq($$ select * from pg_temp.change() $$,
  $$ values ('34000000-0000-4000-8000-000000000003'::uuid, 'ui'::text, true) $$,
  'sem trocar a situação, quem e origem não mudam');
update public.appointments
   set status = 'no_show', status_changed_by = '34000000-0000-4000-8000-000000000004',
       status_changed_origin = 'assistant', status_changed_at = timestamptz '2000-01-01'
 where id = 'd3400000-0000-4000-8000-0000000000a1';
select results_eq($$ select * from pg_temp.change() $$,
  $$ values ('34000000-0000-4000-8000-000000000001'::uuid, 'ui'::text, true) $$,
  'trocando a situação, o banco sobrescreve o que a sessão mandou');
select ok(
  (select status_changed_at > timestamptz '2020-01-01' from public.appointments
    where id = 'd3400000-0000-4000-8000-0000000000a1'),
  'o instante é o do banco');

-- Outra clínica não lê nem muda.
select pg_temp.act_as('4');
select is((select count(*)::int from public.appointments where id = 'd3400000-0000-4000-8000-0000000000a1'),
  0, 'clínica B não lê o atendimento da A');
select throws_ok(
  $$ select public.set_appointment_status('a3400000-0000-4000-8000-00000000000a', 'd3400000-0000-4000-8000-0000000000a1', 'done', null, null) $$,
  '22023', 'appointment_not_found', 'clínica B não muda a situação nem descobre o atendimento');
select is(
  (select count(*)::int from public.member_names('a3400000-0000-4000-8000-00000000000a',
     array['34000000-0000-4000-8000-000000000001']::uuid[])),
  0, 'clínica B não lê nomes da equipe da A');

-- Quem executou e saiu da equipe continua aparecendo pelo nome.
reset role;
update public.memberships set status = 'inactive'
 where organization_id = 'a3400000-0000-4000-8000-00000000000a' and user_id = '34000000-0000-4000-8000-000000000003';
set local role authenticated;
select pg_temp.act_as('1');
select is(
  (select count(*)::int from public.member_names('a3400000-0000-4000-8000-00000000000a',
     array['34000000-0000-4000-8000-000000000003']::uuid[])),
  1, 'ex-membro continua com nome');

reset role;
select is((select status::text from public.appointments where id = 'd3400000-0000-4000-8000-0000000000a1'),
  'no_show', 'a situação final é a do admin');

-- Sem pessoa logada: o agente grava sem autor; o assistente, em nome de quem confirmou.
select set_config('request.jwt.claims', '', true);
select app.set_audit_context('ai_agent', null, null);
update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic' where id = 'd3400000-0000-4000-8000-0000000000a1';
select results_eq($$ select * from pg_temp.change() $$,
  $$ values (null::uuid, 'ai_agent'::text, true) $$, 'agente: sem autor, com a origem');
select app.set_audit_context('assistant', null, null,
  '34000000-0000-4000-8000-000000000001', '34000000-0000-4000-8000-000000000001');
update public.appointments set status = 'no_show' where id = 'd3400000-0000-4000-8000-0000000000a1';
select results_eq($$ select * from pg_temp.change() $$,
  $$ values ('34000000-0000-4000-8000-000000000001'::uuid, 'assistant'::text, true) $$,
  'assistente: o autor é quem confirmou');

select * from finish();
rollback;
