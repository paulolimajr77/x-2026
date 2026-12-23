-- Fila de retorno (tarefa 1.13): public.return_queue, public.patient_contact_logs,
-- public.log_patient_contact e public.set_patient_next_contact.
-- Cobre faixas e fronteiras, atendimento futuro, inativo/sem visita/arquivado/desmarcado, fuso,
-- filtro por profissional, alcance "só os meus", recusas (sem permissão, membro inativo, outra
-- clínica, anon), autoria e instante do contato, somente-acréscimo, próximo contato, isolamento
-- A x B e o registro de auditoria.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(51);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-300-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b3000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-300-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-300-%';

insert into auth.users (id, email)
select ('30000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste300.local'
  from unnest(array['01','02','03','04','05','06','07']) as n;

insert into public.roles (id, organization_id, name) values
  ('c3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a', 'Vê e edita'),
  ('c3000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-00000000000a', 'Só vê'),
  ('c3000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'Só os meus'),
  ('c3000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'Sem pacientes');

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a',
   'patients.view', 'team', null),
  ('c3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a',
   'patients.edit', null, null),
  ('c3000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-00000000000a',
   'patients.view', 'team', null),
  ('c3000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a',
   'patients.view', 'own', null),
  ('c3000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a',
   'patients.edit', null, null),
  ('c3000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a',
   'agenda.view', 'team', null);

-- 01 admin A · 02 "Vê e edita" (profissional) · 03 "Só vê" · 04 "Só os meus" (profissional) ·
-- 05 sem patients.view · 06 inativo · 07 admin de B (profissional).
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('30000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'active', 'Administrador(a)'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'active', 'Vê e edita'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '03', 'administrative', 'active', 'Só vê'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '04', 'health_professional', 'active', 'Só os meus'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'active', 'Sem pacientes'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '06', 'health_professional', 'inactive', 'Profissional'),
    ('b3000000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'active', 'Administrador(a)')
  ) as v(org, n, kind, status, role_name);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '30000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3000000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3000000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f3000000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.usr(p text) returns uuid language sql immutable as $$
  select ('30000000-0000-4000-8000-0000000000' || p)::uuid
$$;
-- Dia civil em Lisboa deslocado (positivo = futuro, negativo = passado).
create function pg_temp.lisbon_day(p_offset integer) returns date language sql stable as $$
  select (now() at time zone 'Europe/Lisbon')::date + p_offset
$$;
-- Instante no dia civil de Lisboa deslocado, na hora informada: a conta é por dia civil, então
-- ancorar aqui evita que a hora de agora mude o resultado.
create function pg_temp.lisbon_at(p_offset integer, p_time time) returns timestamptz
language sql stable as $$
  select ((now() at time zone 'Europe/Lisbon')::date + p_offset + p_time) at time zone 'Europe/Lisbon'
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.pid(text),
  pg_temp.usr(text), pg_temp.lisbon_day(integer), pg_temp.lisbon_at(integer, time)
  to authenticated;

insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents)
values
  ('e3000000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Consulta A', 30, true, 5000),
  ('e3000000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Consulta B', 30, true, 5000);

-- A: pacientes ativos com visita em 70, 59, 60, 89 e 90 dias; inativa e ativa há 10 dias; sem
-- visita; arquivado com visita; só desmarcado/falta; "só os meus" (70 dias); Lisboa às 23:30.
-- B: um paciente com visita há 70 dias.
insert into public.patients (id, organization_id, full_name, status, archived_at) values
  (pg_temp.pid('01'), pg_temp.a(), 'Ana Setenta', 'active', null),
  (pg_temp.pid('59'), pg_temp.a(), 'Beto Cinquenta', 'active', null),
  (pg_temp.pid('60'), pg_temp.a(), 'Carla Sessenta', 'active', null),
  (pg_temp.pid('89'), pg_temp.a(), 'Davi Oitenta', 'active', null),
  (pg_temp.pid('90'), pg_temp.a(), 'Eva Noventa', 'active', null),
  (pg_temp.pid('a0'), pg_temp.a(), 'Fabia Inativa', 'inactive', null),
  (pg_temp.pid('a1'), pg_temp.a(), 'Gabi Nuncaveio', 'active', null),
  (pg_temp.pid('a2'), pg_temp.a(), 'Hugo Arquivado', 'active', now()),
  (pg_temp.pid('a3'), pg_temp.a(), 'Iris Cancelada', 'active', null),
  (pg_temp.pid('a4'), pg_temp.a(), 'Joao So Meu', 'active', null),
  (pg_temp.pid('a5'), pg_temp.a(), 'Lia Lisboa', 'active', null),
  (pg_temp.pid('b1'), pg_temp.b(), 'Bruno Outra Clinica', 'active', null);

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
values
  (pg_temp.a(), pg_temp.pid('01'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-70, time '12:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('59'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-59, time '12:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('60'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-60, time '12:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('89'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-89, time '12:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('90'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-90, time '12:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('a0'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-10, time '12:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('a2'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-70, time '12:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('a3'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-70, time '12:00'), 30, 'courtesy', 'cancelled'),
  (pg_temp.a(), pg_temp.pid('a3'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-50, time '12:00'), 30, 'courtesy', 'no_show'),
  (pg_temp.a(), pg_temp.pid('a4'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('04'),
   pg_temp.lisbon_at(-70, time '12:00'), 30, 'courtesy', 'done'),
  -- Lisboa, 23:30 do dia civil de lá: conta no dia de Lisboa, 61 dias atrás.
  (pg_temp.a(), pg_temp.pid('a5'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   pg_temp.lisbon_at(-61, time '23:30'), 30, 'courtesy', 'done'),
  (pg_temp.b(), pg_temp.pid('b1'), 'e3000000-0000-4000-8000-0000000000b1', pg_temp.usr('07'),
   now() - interval '70 days', 30, 'courtesy', 'done');

set local role authenticated;

-- ===========================================================================
-- (a) 70 dias entra em 60_90 e, sem marcação futura, precisa de contato
-- ===========================================================================
select pg_temp.act_as('02');
select is(
  (select bucket from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('01')),
  '60_90', 'última visita há 70 dias cai em 60_90');
select is(
  (select has_future_appointment from public.return_queue(pg_temp.a())
    where patient_id = pg_temp.pid('01')),
  false, 'sem atendimento futuro marcado, precisa de contato');
select is(
  (select days_since from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('01')),
  70, 'os dias desde a última visita são 70');
-- (b) fronteiras 59/60/89/90
select is(
  (select bucket from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('59')),
  '30_60', '59 dias ainda é 30_60');
select is(
  (select bucket from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('60')),
  '60_90', '60 dias já é 60_90');
select is(
  (select bucket from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('89')),
  '60_90', '89 dias ainda é 60_90');
select is(
  (select bucket from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('90')),
  '90_plus', '90 dias já é 90_plus');

-- Atendimento futuro marcado: o paciente passa a ter marcação.
reset role;
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
values (pg_temp.a(), pg_temp.pid('01'), 'e3000000-0000-4000-8000-0000000000a1',
   pg_temp.usr('02'), now() + interval '7 days', 30, 'courtesy', 'scheduled');
set local role authenticated;
select pg_temp.act_as('02');
select is(
  (select has_future_appointment from public.return_queue(pg_temp.a())
    where patient_id = pg_temp.pid('01')),
  true, 'com agendamento futuro, já tem atendimento marcado');

-- ===========================================================================
-- (c) inativo, sem visita, arquivado e desmarcado/falta
-- ===========================================================================
select is(
  (select bucket from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('a0')),
  'inactive', 'paciente inativo cai na faixa inactive');
select is_empty(
  $$ select 1 from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('a1') $$,
  'paciente que nunca teve atendimento realizado fica fora');
select is_empty(
  $$ select 1 from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('a2') $$,
  'paciente arquivado fica fora');
select is_empty(
  $$ select 1 from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('a3') $$,
  'desmarcado e falta não contam como visita');

-- ===========================================================================
-- (d) fuso da clínica
-- ===========================================================================
select is(
  (select days_since from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('a5')),
  61, 'visita às 23:30 de Lisboa conta no dia civil de Lisboa');

-- ===========================================================================
-- (e) filtro por profissional
-- ===========================================================================
select results_eq(
  $$ select full_name from public.return_queue(pg_temp.a(), pg_temp.usr('04')) $$,
  $$ values ('Joao So Meu'::text) $$,
  'p_professional filtra pelo profissional do último atendimento realizado');

-- ===========================================================================
-- (f) alcance "só os meus"
-- ===========================================================================
select pg_temp.act_as('04');
select results_eq(
  $$ select full_name from public.return_queue(pg_temp.a()) $$,
  $$ values ('Joao So Meu'::text) $$,
  'com patients.view "só os meus", só os pacientes dele');

-- ===========================================================================
-- (g) recusas: sem permissão, membro inativo e usuário de outra clínica
-- ===========================================================================
select pg_temp.act_as('05');
select throws_ok(
  $$ select * from public.return_queue(pg_temp.a()) $$,
  '42501', 'forbidden', 'sem patients.view não lê a fila');

select pg_temp.act_as('06');
select throws_ok(
  $$ select * from public.return_queue(pg_temp.a()) $$,
  '42501', 'forbidden', 'membro inativo não lê a fila');

select pg_temp.act_as('07');
select throws_ok(
  $$ select * from public.return_queue(pg_temp.a()) $$,
  '42501', 'forbidden', 'usuário da clínica B não lê a fila de A');

-- ===========================================================================
-- (h) privilégios
-- ===========================================================================
select ok(
  not has_function_privilege('anon', 'public.return_queue(uuid, uuid, integer, integer, text, text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.return_queue(uuid, uuid, integer, integer, text, text)', 'EXECUTE'),
  'return_queue: anon não executa, authenticated sim');

-- ===========================================================================
-- (i) registrar contato
-- ===========================================================================
select pg_temp.act_as('02');
select ok(
  public.log_patient_contact(pg_temp.a(), pg_temp.pid('01'), 'whatsapp', 'Falou com a paciente')
  is not null,
  'com patients.edit grava o contato e devolve o id');
select is(
  (select created_by from public.patient_contact_logs
    where organization_id = pg_temp.a() and patient_id = pg_temp.pid('01')),
  pg_temp.usr('02'), 'a autoria é de quem chamou, preenchida pelo banco');
select ok(
  (select contacted_at from public.patient_contact_logs
    where organization_id = pg_temp.a() and patient_id = pg_temp.pid('01'))
  between now() - interval '2 minutes' and now() + interval '2 minutes',
  'o instante do contato é o do servidor');

select pg_temp.act_as('03');
select throws_ok(
  $$ select public.log_patient_contact(pg_temp.a(), pg_temp.pid('01'), 'phone', null) $$,
  '42501', null, 'sem patients.edit não registra contato');
select is(
  (select count(*)::int from public.patient_contact_logs
    where organization_id = pg_temp.a() and patient_id = pg_temp.pid('01')),
  1, 'e nada é gravado');
select pg_temp.act_as('02');
select throws_ok(
  $$ select public.log_patient_contact(pg_temp.a(), pg_temp.pid('b1'), 'phone', null) $$,
  '23503', null, 'contato de paciente de outra clínica é recusado pela chave estrangeira');
select throws_ok(
  $$ select public.log_patient_contact(pg_temp.a(), pg_temp.pid('01'), 'sms', null) $$,
  '23514', null, 'canal desconhecido é recusado');
select throws_ok(
  $$ select public.log_patient_contact(pg_temp.a(), pg_temp.pid('01'), 'email', repeat('x', 201)) $$,
  '23514', null, 'resultado com mais de 200 caracteres é recusado');

-- ===========================================================================
-- (j) a tabela é somente-acréscimo
-- ===========================================================================
select pg_temp.act_as('01');
select throws_ok(
  $$ update public.patient_contact_logs set outcome = 'mudado'
      where organization_id = pg_temp.a() $$,
  '42501', null, 'nem o admin altera um contato');
select pg_temp.act_as('01');
select throws_ok(
  $$ delete from public.patient_contact_logs where organization_id = pg_temp.a() $$,
  '42501', null, 'nem o admin apaga um contato');
select ok(
  not has_table_privilege('authenticated', 'public.patient_contact_logs', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.patient_contact_logs', 'DELETE')
  and not has_table_privilege('service_role', 'public.patient_contact_logs', 'UPDATE')
  and not has_table_privilege('service_role', 'public.patient_contact_logs', 'DELETE'),
  'ninguém tem update nem delete na tabela');

-- ===========================================================================
-- (k) próximo contato
-- ===========================================================================
select pg_temp.act_as('02');
select lives_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('60'),
       pg_temp.lisbon_day(5)) $$,
  'marca o próximo contato');
select is(
  (select next_contact_on from public.patients where id = pg_temp.pid('60')),
  pg_temp.lisbon_day(5), 'a data ficou gravada no paciente');
select throws_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('60'),
       pg_temp.lisbon_day(-1)) $$,
  '22023', 'invalid_day', 'data de ontem é recusada');
select throws_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('b1'),
       pg_temp.lisbon_day(5)) $$,
  'P0002', 'patient_not_found', 'paciente de outra clínica não é encontrado');
select lives_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('60'), null) $$,
  'nulo limpa o próximo contato');
select is(
  (select next_contact_on from public.patients where id = pg_temp.pid('60')),
  null::date, 'o próximo contato ficou vazio');
select pg_temp.act_as('03');
select throws_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('60'),
       pg_temp.lisbon_day(5)) $$,
  'P0002', 'patient_not_found', 'sem patients.edit, a RLS esconde a linha');

-- ===========================================================================
-- (l) isolamento: B não enxerga os contatos de A
-- ===========================================================================
select pg_temp.act_as('07');
select is(
  (select count(*)::int from public.patient_contact_logs),
  0, 'usuário de B não vê contato de paciente de A');

-- ===========================================================================
-- (l2) escrita cruzada, alcance "só os meus", privilégios e dados no limite (revisão cega)
-- ===========================================================================
select pg_temp.act_as('07');
select throws_ok(
  $$ select public.log_patient_contact(pg_temp.a(), pg_temp.pid('01'), 'phone', null) $$,
  '42501', null, 'usuário de B não registra contato em paciente de A');
select throws_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('01'),
       pg_temp.lisbon_day(5)) $$,
  'P0002', 'patient_not_found', 'usuário de B não marca próximo contato em paciente de A');

select pg_temp.act_as('04');
select throws_ok(
  $$ select public.log_patient_contact(pg_temp.a(), pg_temp.pid('01'), 'phone', null) $$,
  '42501', null, '"só os meus" não registra contato em paciente alheio');
select throws_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('01'),
       pg_temp.lisbon_day(5)) $$,
  'P0002', 'patient_not_found', '"só os meus" não marca próximo contato em paciente alheio');
select lives_ok(
  $$ select public.log_patient_contact(pg_temp.a(), pg_temp.pid('a4'), 'phone', null) $$,
  '"só os meus" registra contato em paciente dele');
select lives_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('a4'),
       pg_temp.lisbon_day(5)) $$,
  '"só os meus" marca próximo contato em paciente dele');

select ok(
  not has_function_privilege('anon', 'public.log_patient_contact(uuid, uuid, text, text)', 'EXECUTE')
  and not has_function_privilege('anon',
        'public.set_patient_next_contact(uuid, uuid, date)', 'EXECUTE'),
  'anon não executa registrar contato nem marcar próximo contato');

select pg_temp.act_as('02');
insert into public.patient_contact_logs
  (organization_id, patient_id, channel, contacted_at, created_by)
values (pg_temp.a(), pg_temp.pid('01'), 'phone', timestamptz '2000-01-01', pg_temp.usr('03'));
select ok(
  (select created_by = pg_temp.usr('02') and contacted_at > now() - interval '2 minutes'
     from public.patient_contact_logs
    where organization_id = pg_temp.a() and patient_id = pg_temp.pid('01') and channel = 'phone'),
  'insert direto não forja autoria nem instante');

-- Atendimento "realizado" com data futura não é visita: o paciente fica fora da fila.
reset role;
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
values (pg_temp.a(), pg_temp.pid('a1'), 'e3000000-0000-4000-8000-0000000000a1', pg_temp.usr('02'),
   now() + interval '5 days', 30, 'courtesy', 'done');
select pg_temp.act_as('02');
select is_empty(
  $$ select 1 from public.return_queue(pg_temp.a()) where patient_id = pg_temp.pid('a1') $$,
  'visita realizada no futuro não entra na fila');
select throws_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('a2'),
       pg_temp.lisbon_day(5)) $$,
  'P0002', 'patient_not_found', 'paciente arquivado não recebe próximo contato');
select throws_ok(
  $$ select public.set_patient_next_contact(pg_temp.a(), pg_temp.pid('60'),
       pg_temp.lisbon_day(2200)) $$,
  '22023', 'invalid_day', 'data a mais de cinco anos é recusada');

select pg_temp.act_as('02');
select is(
  (select need_return from public.patient_indicators(pg_temp.a())),
  (select count(*)::integer from public.return_queue(pg_temp.a())
    where bucket in ('60_90', '90_plus')),
  'o cartão Precisam de retorno da lista é a fila de 60 dias ou mais inteira');

-- ===========================================================================
-- (m) registro de auditoria
-- ===========================================================================
reset role;
select ok(
  exists (select 1 from app.audit_log l
           where l.organization_id = pg_temp.a()
             and l.entity = 'public.patient_contact_logs'
             and l.action = 'insert'),
  'a inserção do contato entrou no registro de atividades');

select * from finish();
rollback;
