-- Pacientes com alcance "só os meus" (tarefa 1.10b). "Meu paciente" = tem atendimento comigo
-- (qualquer situação) ou fui eu que cadastrei. Cobre: leitura e escrita pela RLS, as funções
-- security definer que devolvem nome ou telefone, marcar paciente que não se vê, migração dos
-- perfis que já existiam e isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(49);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a1950000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-195-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b1950000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-195-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20);

select app.seed_default_roles('a1950000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1950000-0000-4000-8000-00000000000b');

insert into auth.users (id, email)
select ('19500000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste195.local'
  from unnest(array['1','2','3','4','5','6','7','8']) as n;

insert into public.roles (id, organization_id, name) values
  ('c1950000-0000-4000-8000-000000000005', 'a1950000-0000-4000-8000-00000000000a', 'Só agenda'),
  ('c1950000-0000-4000-8000-000000000006', 'a1950000-0000-4000-8000-00000000000a', 'Equipe toda'),
  ('c1950000-0000-4000-8000-000000000007', 'a1950000-0000-4000-8000-00000000000a', 'Agenda de todos, pacientes meus');

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c1950000-0000-4000-8000-00000000000' || v.n)::uuid, 'a1950000-0000-4000-8000-00000000000a',
       v.key, v.scope, v.level
  from (values
    ('5', 'agenda.view', 'team', null),
    ('5', 'agenda.create', 'team', null),
    ('5', 'agenda.courtesy', null, null),
    ('6', 'patients.view', 'team', null),
    ('6', 'patients.edit', null, null),
    ('7', 'agenda.view', 'team', null),
    ('7', 'agenda.create', 'team', null),
    ('7', 'agenda.courtesy', null, null),
    ('7', 'agenda.edit', 'team', null),
    ('7', 'patients.view', 'own', null)
  ) as v(n, key, scope, level);

-- 1 admin A · 2 profissional A ("A") · 3 profissional A ("B") · 4 admin de B · 5 só agenda ·
-- 6 equipe toda · 7 agenda de todos com pacientes "só os meus" · 8 profissional inativo de A
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('19500000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1950000-0000-4000-8000-00000000000a'::uuid, '1', 'administrative', 'active', 'Administrador(a)'),
    ('a1950000-0000-4000-8000-00000000000a'::uuid, '2', 'health_professional', 'active', 'Profissional'),
    ('a1950000-0000-4000-8000-00000000000a'::uuid, '3', 'health_professional', 'active', 'Profissional'),
    ('b1950000-0000-4000-8000-00000000000b'::uuid, '4', 'health_professional', 'active', 'Administrador(a)'),
    ('a1950000-0000-4000-8000-00000000000a'::uuid, '5', 'administrative', 'active', 'Só agenda'),
    ('a1950000-0000-4000-8000-00000000000a'::uuid, '6', 'administrative', 'active', 'Equipe toda'),
    ('a1950000-0000-4000-8000-00000000000a'::uuid, '7', 'health_professional', 'active', 'Agenda de todos, pacientes meus'),
    ('a1950000-0000-4000-8000-00000000000a'::uuid, '8', 'health_professional', 'inactive', 'Profissional')
  ) as v(org, n, kind, status, role_name);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '19500000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f1950000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a1950000-0000-4000-8000-00000000000a'::uuid
$$;
-- Os nomes (ordenados) que a pessoa da vez lê em patients.
create function pg_temp.seen() returns text language sql as $$
  select coalesce(string_agg(full_name, ',' order by full_name), '') from public.patients
$$;
-- Linhas que um update alcança.
create function pg_temp.touched(p_sql text) returns int language plpgsql as $$
declare v int;
begin
  execute p_sql;
  get diagnostics v = row_count;
  return v;
end;
$$;
-- Monta o INSERT de um atendimento (cortesia) da clínica A.
create function pg_temp.book(p_patient text, p_prof text, p_start text)
returns text language sql as $$
  select format(
    'insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, charge_kind)
     values (%L, %L, %L, %L, %L, 30, ''courtesy'')',
    pg_temp.a(), pg_temp.pid(p_patient), 'e1950000-0000-4000-8000-0000000000a1',
    '19500000-0000-4000-8000-00000000000' || p_prof, p_start)
$$;
grant execute on function pg_temp.act_as(text), pg_temp.pid(text), pg_temp.a(), pg_temp.seen(),
  pg_temp.touched(text), pg_temp.book(text, text, text) to authenticated;

insert into public.patients (id, organization_id, full_name, phone_e164) values
  (pg_temp.pid('a1'), pg_temp.a(), 'P1 so de A', '+351912195001'),
  (pg_temp.pid('a2'), pg_temp.a(), 'P2 cancelado de A', '+351912195002'),
  (pg_temp.pid('a4'), pg_temp.a(), 'P4 so de B', '+351912195004'),
  (pg_temp.pid('a5'), pg_temp.a(), 'P5 dos dois', '+351912195005'),
  (pg_temp.pid('a6'), pg_temp.a(), 'P6 de ninguem', '+351912195006'),
  (pg_temp.pid('b1'), 'b1950000-0000-4000-8000-00000000000b', 'PB da outra clinica', '+351912195009');

insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e1950000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Fisioterapia', 30, true, 4000),
  ('e1950000-0000-4000-8000-0000000000b1', 'b1950000-0000-4000-8000-00000000000b', 'Serviço de B', 30, true, 4000);

-- Sem a conferência de profissional ativo: há um atendimento antigo de quem está inativo e, na
-- clínica B, um em nome do profissional "A" (que não é membro dela).
alter table public.appointments disable trigger appointments_professional;

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
select pg_temp.a(), pg_temp.pid(v.p), 'e1950000-0000-4000-8000-0000000000a1',
       ('19500000-0000-4000-8000-00000000000' || v.prof)::uuid, v.at::timestamptz, 30, 'courtesy', v.status
  from (values
    ('a1', '2', '2027-03-01 09:00+00', 'scheduled'),
    ('a2', '2', '2027-03-01 10:00+00', 'cancelled'),
    ('a4', '3', '2027-03-01 11:00+00', 'scheduled'),
    ('a5', '2', '2027-03-01 12:00+00', 'no_show'),
    ('a5', '3', '2027-03-01 13:00+00', 'scheduled'),
    ('a6', '8', '2027-03-01 14:00+00', 'scheduled')
  ) as v(p, prof, at, status);

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind)
values ('b1950000-0000-4000-8000-00000000000b', pg_temp.pid('b1'), 'e1950000-0000-4000-8000-0000000000b1',
    '19500000-0000-4000-8000-000000000002', '2027-03-01 09:00+00', 30, 'courtesy');
alter table public.appointments enable trigger appointments_professional;

-- ===========================================================================
-- Catálogo, semeadura e privilégios
-- ===========================================================================
select ok((select has_scope from public.permission_catalog where key = 'patients.view'),
  'patients.view tem alcance');
select is(
  (select rp.scope from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.organization_id = pg_temp.a() and r.name = 'Profissional' and rp.permission_key = 'patients.view'),
  'own', 'o "Profissional" semeado nasce "só os meus"');
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     select id, organization_id, 'patients.view' from public.roles
      where organization_id = pg_temp.a() and name = 'Só agenda' $$,
  '22023', 'invalid_scope', 'patients.view sem alcance é recusado');
select has_index('public', 'appointments', 'appointments_org_professional_patient_idx',
  array['organization_id', 'professional_user_id', 'patient_id'], 'índice de "meu paciente"');
select ok(
  not has_function_privilege('anon', 'app.is_my_patient(uuid, uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'app.is_my_patient(uuid, uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'app.is_my_patient(uuid, uuid)', 'EXECUTE'),
  'is_my_patient: só authenticated (a política precisa)');
select is(
  (select count(*)::int
     from unnest(array['app.backfill_patients_view_scope(uuid)', 'app.check_appointment_patient_visible()',
                       'app.seed_default_roles(uuid)']) f,
          unnest(array['anon', 'authenticated']) r
    where has_function_privilege(r, f, 'EXECUTE')),
  0, 'funções internas: nem anon nem authenticated');
select ok(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p
    where p.oid in ('app.is_my_patient(uuid, uuid)'::regprocedure,
                    'app.check_appointment_patient_visible()'::regprocedure)),
  'as funções novas são security definer com search_path vazio');

-- ===========================================================================
-- Profissional A ("só os meus")
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('2');
select is(pg_temp.seen(), 'P1 so de A,P2 cancelado de A,P5 dos dois',
  'A vê os pacientes com atendimento dele (também cancelado e falta) e não os dos outros');
select lives_ok(
  $$ insert into public.patients (id, organization_id, full_name, phone_e164)
     values (pg_temp.pid('a3'), pg_temp.a(), 'P3 cadastrado por A', '+351912195003') returning id, full_name $$,
  'A cadastra e recebe a linha de volta (insert ... returning)');
select is(pg_temp.seen(), 'P1 so de A,P2 cancelado de A,P3 cadastrado por A,P5 dos dois',
  'e continua a ver quem cadastrou, ainda sem atendimento');
select is(pg_temp.touched($$ update public.patients set occupation = 'x' where id = pg_temp.pid('a1') $$),
  1, 'A edita o paciente dele');
select is(pg_temp.touched($$ update public.patients set occupation = 'x' where id = pg_temp.pid('a4') $$),
  0, 'A não edita paciente de B (0 linhas)');
select is(pg_temp.touched($$ update public.patients set archived_at = now() where id = pg_temp.pid('a4') $$),
  0, 'A não arquiva paciente de B (0 linhas)');
select results_eq(
  $$ select full_name from public.search_patient_labels(pg_temp.a(), 'P', 50) $$,
  $$ values ('P1 so de A'::text), ('P2 cancelado de A'), ('P3 cadastrado por A'), ('P5 dos dois') $$,
  'a busca do agendar de A só traz os pacientes dele');
select is_empty(
  $$ select 1 from public.search_patient_labels(pg_temp.a(), 'P4') $$,
  'A não acha o paciente de B pelo nome');
select is_empty(
  $$ select 1 from public.find_patients_by_phone(pg_temp.a(), '+351912195004') $$,
  'o aviso de telefone repetido de A não mostra paciente de B');
select results_eq(
  $$ select full_name from public.find_patients_by_phone(pg_temp.a(), '+351912195001') $$,
  $$ values ('P1 so de A'::text) $$, 'e mostra o dele');
select results_eq(
  $$ select full_name from public.patient_labels(pg_temp.a(), array[
       pg_temp.pid('a1'), pg_temp.pid('a3'), pg_temp.pid('a4'), pg_temp.pid('a6'), pg_temp.pid('b1')])
      order by 1 $$,
  $$ values ('P1 so de A'::text), ('P3 cadastrado por A') $$,
  'patient_labels não dá nome nem telefone de paciente de outro a quem pede pelo id');

-- Marcar paciente que não se vê daria acesso a ele: recusado.
select throws_ok(pg_temp.book('a4', '2', '2027-04-01 09:00+00'), '42501', 'patient_not_visible',
  'A não marca para si um paciente que não vê (não se concede o acesso)');
select throws_ok(pg_temp.book('a6', '2', '2027-04-01 09:30+00'), '42501', 'patient_not_visible',
  'nem paciente sem atendimento com ele');
select lives_ok(pg_temp.book('a3', '2', '2027-04-01 10:00+00'), 'A marca o paciente que cadastrou');
select lives_ok(pg_temp.book('a1', '2', '2027-04-01 10:30+00'), 'A marca de novo o paciente dele');
select is_empty(
  $$ select 1 from public.patients where id = pg_temp.pid('a4') $$,
  'depois das tentativas A continua sem ver o paciente de B');

-- Isolamento entre clínicas.
select is_empty(
  $$ select 1 from public.patients where id = pg_temp.pid('b1') $$,
  'atendimento em nome dele noutra clínica não abre o paciente de lá');
select ok(
  not app.is_my_patient('b1950000-0000-4000-8000-00000000000b', pg_temp.pid('b1')),
  'is_my_patient: clínica de que não é membro = false');
select ok(not app.is_my_patient(pg_temp.a(), pg_temp.pid('b1')),
  'is_my_patient: paciente de outra clínica com o id forjado = false');
select throws_ok(
  $$ select * from public.search_patient_labels('b1950000-0000-4000-8000-00000000000b', 'P') $$,
  '42501', 'forbidden', 'A não busca na clínica B');
select throws_ok(
  $$ select * from public.patient_labels('b1950000-0000-4000-8000-00000000000b', array[pg_temp.pid('b1')]) $$,
  '42501', 'forbidden', 'A não pede rótulos da clínica B');

-- ===========================================================================
-- Profissional B, inativo, só agenda, equipe toda, administrador
-- ===========================================================================
select pg_temp.act_as('3');
select is(pg_temp.seen(), 'P4 so de B,P5 dos dois', 'B vê os dele; o paciente dos dois aparece para os dois');

select pg_temp.act_as('8');
select is(pg_temp.seen(), '', 'profissional inativo não vê nada, mesmo com atendimento');
select ok(not app.is_my_patient(pg_temp.a(), pg_temp.pid('a6')), 'is_my_patient: inativo = false');

select pg_temp.act_as('5');
select is(pg_temp.seen(), '', 'sem patients.view não lê o cadastro');
select is(
  (select count(*)::int from public.search_patient_labels(pg_temp.a(), 'P', 50)), 6,
  'quem só tem a agenda (sem patients.view) continua a buscar todos para marcar');
select results_eq(
  $$ select full_name from public.patient_labels(pg_temp.a(), array[pg_temp.pid('a4'), pg_temp.pid('a3')])
      order by 1 $$,
  $$ values ('P3 cadastrado por A'::text), ('P4 so de B') $$,
  'e a ver o rótulo de quem tem atendimento (agenda de toda a equipe)');

select pg_temp.act_as('6');
select is((select count(*)::int from public.patients), 6, '"Toda a equipe" vê todos da clínica');
select is(pg_temp.touched($$ update public.patients set occupation = 'y' where id = pg_temp.pid('a4') $$),
  1, '"Toda a equipe" edita qualquer um');
select is((select count(*)::int from public.search_patient_labels(pg_temp.a(), 'P', 50)), 6,
  '"Toda a equipe" busca todos');

select pg_temp.act_as('1');
select is((select count(*)::int from public.patients), 6, 'administrador vê todos');

-- Agenda de toda a equipe, mas pacientes "só os meus".
select pg_temp.act_as('7');
select is(pg_temp.seen(), '', 'sem atendimento próprio nem cadastro, não vê paciente');
select throws_ok(pg_temp.book('a4', '7', '2027-04-02 09:00+00'), '42501', 'patient_not_visible',
  'não marca para si paciente que não vê');
select throws_ok(pg_temp.book('a4', '3', '2027-04-02 09:30+00'), '42501', 'patient_not_visible',
  'nem para um colega');
select throws_ok(
  $$ update public.appointments set professional_user_id = '19500000-0000-4000-8000-000000000007'
      where organization_id = pg_temp.a() and patient_id = pg_temp.pid('a4') $$,
  '42501', 'patient_not_visible', 'nem puxa para si o atendimento de um paciente que não vê');
select is(
  pg_temp.touched($$ update public.appointments set notes = 'ok'
    where organization_id = pg_temp.a() and patient_id = pg_temp.pid('a4') $$),
  1, 'mas continua a editar o atendimento sem trocar o profissional');

-- Quem vê a equipe toda marca para o profissional A, que passa a ver.
select pg_temp.act_as('1');
select lives_ok(pg_temp.book('a6', '2', '2027-04-03 09:00+00'), 'a recepção marca qualquer paciente');
select pg_temp.act_as('2');
select ok(app.is_my_patient(pg_temp.a(), pg_temp.pid('a6')), 'e o profissional marcado passa a ver');

-- ===========================================================================
-- Perfis que já existiam: sem alcance viram "toda a equipe"; o "Profissional", "só os meus"
-- ===========================================================================
reset role;
set local request.jwt.claims = '';
update public.permission_catalog set has_scope = false where key = 'patients.view';
update public.role_permissions set scope = null
 where permission_key = 'patients.view' and organization_id in (pg_temp.a(), 'b1950000-0000-4000-8000-00000000000b');
update public.permission_catalog set has_scope = true where key = 'patients.view';
select app.backfill_patients_view_scope(pg_temp.a());
select results_eq(
  $$ select r.name, rp.scope from public.role_permissions rp join public.roles r on r.id = rp.role_id
      where rp.organization_id = pg_temp.a() and rp.permission_key = 'patients.view' order by 1 $$,
  $$ values ('Agenda de todos, pacientes meus'::text, 'team'::text), ('Equipe toda', 'team'),
            ('Profissional', 'own') $$,
  'perfil existente sem alcance vira "toda a equipe"; o "Profissional" vira "só os meus"');
select is(
  (select count(*)::int from public.role_permissions
    where organization_id = 'b1950000-0000-4000-8000-00000000000b'
      and permission_key = 'patients.view' and scope is null),
  1, 'a conversão fica na clínica pedida');
update public.role_permissions rp set scope = 'team'
  from public.roles r
 where r.id = rp.role_id and r.organization_id = pg_temp.a() and r.name = 'Profissional'
   and rp.permission_key = 'patients.view';
select app.backfill_patients_view_scope(pg_temp.a());
select is(
  (select rp.scope from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.organization_id = pg_temp.a() and r.name = 'Profissional' and rp.permission_key = 'patients.view'),
  'team', 'rodar de novo não desfaz o que a clínica escolheu');
set local role authenticated;
select pg_temp.act_as('2');
select is((select count(*)::int from public.patients), 6,
  'com o perfil em "Toda a equipe", o profissional passa a ver todos');

select * from finish();
rollback;
