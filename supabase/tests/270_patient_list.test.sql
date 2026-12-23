-- Lista completa de pacientes (tarefa 1.9). Cobre: recusas de clínica/permissão/vínculo, alcance
-- "só os meus" na lista e nos indicadores, isolamento A x B, os seis filtros, a busca literal,
-- o resumo de pacote ou plano (saldo, venda mais recente, cancelada) e a igualdade entre os
-- indicadores e o total_count de cada filtro.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(40);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2700000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-270-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 20),
  ('b2700000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-270-b', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 20);

select app.seed_default_roles('a2700000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b2700000-0000-4000-8000-00000000000b');

insert into auth.users (id, email)
select ('27000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste270.local'
  from unnest(array['1', '2', '3', '4', '5', '6', '7']) as n;

insert into public.roles (id, organization_id, name) values
  ('c2700000-0000-4000-8000-000000000006', 'a2700000-0000-4000-8000-00000000000a', 'Só agenda'),
  ('c2700000-0000-4000-8000-000000000007', 'a2700000-0000-4000-8000-00000000000a',
   'Ver sem pacotes');

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c2700000-0000-4000-8000-000000000006', 'a2700000-0000-4000-8000-00000000000a',
   'agenda.view', 'team', null),
  ('c2700000-0000-4000-8000-000000000007', 'a2700000-0000-4000-8000-00000000000a',
   'patients.view', 'team', null);

-- 1 admin A · 2 e 3 profissionais A ("só os meus") · 4 admin de B · 5 profissional inativo ·
-- 6 sem patients.view · 7 com patients.view mas sem patients.packages_view.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('27000000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2700000-0000-4000-8000-00000000000a'::uuid, '1', 'administrative', 'active', 'Administrador(a)'),
    ('a2700000-0000-4000-8000-00000000000a'::uuid, '2', 'health_professional', 'active', 'Profissional'),
    ('a2700000-0000-4000-8000-00000000000a'::uuid, '3', 'health_professional', 'active', 'Profissional'),
    ('b2700000-0000-4000-8000-00000000000b'::uuid, '4', 'health_professional', 'active', 'Administrador(a)'),
    ('a2700000-0000-4000-8000-00000000000a'::uuid, '5', 'health_professional', 'inactive', 'Profissional'),
    ('a2700000-0000-4000-8000-00000000000a'::uuid, '6', 'administrative', 'active', 'Só agenda'),
    ('a2700000-0000-4000-8000-00000000000a'::uuid, '7', 'administrative', 'active', 'Ver sem pacotes')
  ) as v(org, n, kind, status, role_name);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '27000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a2700000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b2700000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f2700000-0000-4000-8000-0000000000' || p)::uuid
$$;
-- total_count do filtro (a mesma conta que os indicadores têm de devolver).
create function pg_temp.total(p_filter text) returns bigint language sql stable as $$
  select coalesce((select total_count from public.patient_list(pg_temp.a(), p_filter, null, 100, 0)
                    limit 1), 0)
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.pid(text),
  pg_temp.total(text) to authenticated;

-- a1 = Ana (61 dias, duas vendas) · a2 = Beto (59 dias) · a3 = Carla (61 dias, futura marcada) ·
-- a4 = Davi (sem atendimentos) · a5 = Eva (inativa) · a6 = Fabio (arquivado) · b1 = outra clínica.
insert into public.patients
  (id, organization_id, full_name, phone_e164, email, status, archived_at, created_by) values
  (pg_temp.pid('a1'), pg_temp.a(), 'Ana Retorno', '+351912270001', 'ana270@example.pt', 'active', null,
   '27000000-0000-4000-8000-000000000002'),
  (pg_temp.pid('a2'), pg_temp.a(), 'Beto Recente', '+351912270002', 'beto270@example.pt', 'active', null, null),
  (pg_temp.pid('a3'), pg_temp.a(), 'Carla Futuro', '+351912270003', null, 'active', null, null),
  (pg_temp.pid('a4'), pg_temp.a(), 'Davi Sem Visita', '+351912270004', null, 'active', null,
   '27000000-0000-4000-8000-000000000002'),
  (pg_temp.pid('a5'), pg_temp.a(), 'Eva Inativa', '+351912270005', null, 'inactive', null, null),
  (pg_temp.pid('a6'), pg_temp.a(), 'Fabio Arquivado', '+351912270006', null, 'active', now(), null),
  (pg_temp.pid('b1'), pg_temp.b(), 'Bruno Outra Clinica', '+351912270007', null, 'active', null, null);

insert into public.services
  (id, organization_id, name, duration_min, sells_single, sells_package, sells_plan, single_price_cents, plan_sessions_per_week)
values
  ('e2700000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Pacote A', 30, true, true, false, 4000, null),
  ('e2700000-0000-4000-8000-0000000000a2', pg_temp.a(), 'Plano A', 30, true, false, true, 4000, 2),
  ('e2700000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Serviço B', 30, true, true, false, 4000, null);

-- Duas vendas válidas (pacote de 5 e plano de 4) e uma cancelada (10 sessões, ignorada).
insert into public.sales (
  id, organization_id, patient_id, service_id, kind, quantity, plan_months, period_start,
  period_end, full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
  sold_on, created_at, created_by, client_request_id, cancelled_at, cancel_reason)
values
  ('d2700000-0000-4000-8000-000000000101', pg_temp.a(), pg_temp.pid('a1'),
   'e2700000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null, 5000, 0, 5000, 1000,
   'upfront', '2027-01-10', '2027-01-10 10:00+00', '27000000-0000-4000-8000-000000000002',
   'd2700000-0000-4000-8000-000000000111', null, null),
  ('d2700000-0000-4000-8000-000000000102', pg_temp.a(), pg_temp.pid('a1'),
   'e2700000-0000-4000-8000-0000000000a2', 'plan', 4, 3, '2027-02-01', '2027-04-30', 4000, 0,
   4000, 1000, 'upfront', '2027-02-10', '2027-02-10 10:00+00',
   '27000000-0000-4000-8000-000000000002', 'd2700000-0000-4000-8000-000000000112', null, null),
  ('d2700000-0000-4000-8000-000000000103', pg_temp.a(), pg_temp.pid('a1'),
   'e2700000-0000-4000-8000-0000000000a1', 'package', 10, null, null, null, 10000, 0, 10000, 1000,
   'upfront', '2027-03-01', '2027-03-01 10:00+00', '27000000-0000-4000-8000-000000000002',
   'd2700000-0000-4000-8000-000000000113', '2027-03-02 10:00+00', 'teste'),
  ('d2700000-0000-4000-8000-000000000104', pg_temp.b(), pg_temp.pid('b1'),
   'e2700000-0000-4000-8000-0000000000b1', 'package', 10, null, null, null, 10000, 0, 10000, 1000,
   'upfront', '2027-01-10', '2027-01-10 10:00+00', '27000000-0000-4000-8000-000000000004',
   'd2700000-0000-4000-8000-000000000114', null, null);

-- Ana: Realizado há 61 dias, Falta há 20, Agendado (no passado) há 10 e Desmarcado há 5. O saldo
-- desconta só Realizado e Falta (2), sobrando 3 de 5.
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
values
  (pg_temp.a(), pg_temp.pid('a1'), 'e2700000-0000-4000-8000-0000000000a1',
   '27000000-0000-4000-8000-000000000002', now() - interval '61 days', 30, 'package', 'done',
   'd2700000-0000-4000-8000-000000000101'),
  (pg_temp.a(), pg_temp.pid('a1'), 'e2700000-0000-4000-8000-0000000000a1',
   '27000000-0000-4000-8000-000000000002', now() - interval '20 days', 30, 'package', 'no_show',
   'd2700000-0000-4000-8000-000000000101'),
  (pg_temp.a(), pg_temp.pid('a1'), 'e2700000-0000-4000-8000-0000000000a1',
   '27000000-0000-4000-8000-000000000002', now() - interval '10 days', 30, 'package', 'scheduled',
   'd2700000-0000-4000-8000-000000000101'),
  (pg_temp.a(), pg_temp.pid('a1'), 'e2700000-0000-4000-8000-0000000000a1',
   '27000000-0000-4000-8000-000000000002', now() - interval '5 days', 30, 'package', 'cancelled',
   'd2700000-0000-4000-8000-000000000101');

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
values
  -- Beto: última visita há 59 dias (fora do retorno).
  (pg_temp.a(), pg_temp.pid('a2'), 'e2700000-0000-4000-8000-0000000000a1',
   '27000000-0000-4000-8000-000000000003', now() - interval '59 days', 30, 'courtesy', 'done'),
  -- Carla: última visita há 61 dias, mas tem marcada futura (fora do retorno).
  (pg_temp.a(), pg_temp.pid('a3'), 'e2700000-0000-4000-8000-0000000000a1',
   '27000000-0000-4000-8000-000000000003', now() - interval '61 days', 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('a3'), 'e2700000-0000-4000-8000-0000000000a1',
   '27000000-0000-4000-8000-000000000003', now() + interval '5 days', 30, 'courtesy', 'scheduled'),
  -- Carla: "Realizado" com data no futuro (lançamento errado) não pode virar a última visita.
  (pg_temp.a(), pg_temp.pid('a3'), 'e2700000-0000-4000-8000-0000000000a1',
   '27000000-0000-4000-8000-000000000003', now() + interval '2 days', 30, 'courtesy', 'done'),
  -- Clínica B: visita há 61 dias (não pode entrar nos números de A).
  (pg_temp.b(), pg_temp.pid('b1'), 'e2700000-0000-4000-8000-0000000000b1',
   '27000000-0000-4000-8000-000000000004', now() - interval '61 days', 30, 'courtesy', 'done');

-- ===========================================================================
-- app.in_clinic_month (sem grant: chamada direta como postgres)
-- ===========================================================================
select ok(app.in_clinic_month('2027-03-31 22:30+00', '2027-03-15 12:00+00', 'Europe/Lisbon'),
  '22:30 UTC de 31/03 ainda é março em Lisboa');
select ok(not app.in_clinic_month('2027-03-31 23:30+00', '2027-03-15 12:00+00', 'Europe/Lisbon'),
  '23:30 UTC de 31/03 já é abril em Lisboa');

set local role authenticated;

-- ===========================================================================
-- Administrador da clínica A: lista, filtros, busca, indicadores e vendas
-- ===========================================================================
select pg_temp.act_as('1');
select results_eq(
  $$ select full_name from public.patient_list(pg_temp.a(), 'active', null, 100, 0) order by 1 $$,
  $$ values ('Ana Retorno'::text), ('Beto Recente'), ('Carla Futuro'), ('Davi Sem Visita') $$,
  'Ativos: os quatro pacientes ativos e não arquivados, sem os de outra clínica');
select results_eq(
  $$ select active, need_return, with_appointments, new_this_month
       from public.patient_indicators(pg_temp.a()) $$,
  $$ values (4, 2, 3, 5) $$,
  'indicadores do admin: ativos, retorno, com atendimentos e novos no mês');
select is_empty(
  $$ select 1 from public.patient_list(pg_temp.a(), 'active', null, 100, 0)
      where full_name = 'Bruno Outra Clinica' $$,
  'paciente e atendimento da clínica B não entram na lista de A');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'inactive', null, 100, 0)),
  1, 'Inativos: só a Eva');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'without_appointments', null, 100, 0)),
  2, 'Sem atendimentos: Davi e a inativa Eva (o filtro não restringe situação)');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'with_appointments', null, 100, 0)),
  3, 'Com atendimentos: Ana, Beto e Carla');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'need_return', null, 100, 0)
            where full_name = 'Ana Retorno'), 1, 'Ana (61 dias, sem futura marcada) precisa de retorno');
select is_empty(
  $$ select 1 from public.patient_list(pg_temp.a(), 'need_return', null, 100, 0)
      where full_name = 'Beto Recente' $$,
  'Beto (59 dias) não precisa de retorno');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'need_return', null, 100, 0)
            where full_name = 'Carla Futuro'), 1,
  'Carla (61 dias, com futura marcada) também conta: a fila de retorno inclui quem já marcou');
select ok(
  (select last_visit_at < now() - interval '60 days'
     from public.patient_list(pg_temp.a(), 'active', 'Carla', 100, 0)),
  'Realizado com data no futuro não vira a última visita: Carla segue com a de 61 dias atrás');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'todos', null, 50, 0) $$,
  '22023', 'invalid_filter', 'filtro desconhecido é recusado');
select is_empty(
  $$ select 1 from public.patient_list(pg_temp.a(), 'active', null, 100, 0)
      where full_name = 'Fabio Arquivado' $$,
  'paciente arquivado nunca aparece');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'active', 'ana', 100, 0)),
  1, 'busca pelo nome não diferencia maiúsculas');
select is((select full_name from public.patient_list(pg_temp.a(), 'active', '912270002', 100, 0)),
  'Beto Recente', 'busca só com dígitos procura no telefone');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'active', 'ana270@', 100, 0)),
  1, 'busca com @ procura no e-mail');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'active', '%', 100, 0)),
  0, 'o % digitado é literal, não curinga');
select is((select count(*)::int from public.patient_list(pg_temp.a(), 'active', '_', 100, 0)),
  0, 'o _ digitado é literal, não curinga');

select is(
  (select sessions_total from public.patient_list(pg_temp.a(), 'active', 'Ana Retorno', 100, 0)),
  9, 'sessões compradas somam as duas vendas válidas (a cancelada não conta)');
select is(
  (select sessions_remaining from public.patient_list(pg_temp.a(), 'active', 'Ana Retorno', 100, 0)),
  7, 'restantes descontam Realizado e Falta, não Agendado nem Desmarcado');
select is(
  (select plan_name from public.patient_list(pg_temp.a(), 'active', 'Ana Retorno', 100, 0)),
  'Plano A', 'plano é o serviço da venda mais recente');
select is(
  (select plan_sold_on from public.patient_list(pg_temp.a(), 'active', 'Ana Retorno', 100, 0)),
  '2027-02-10'::date, 'a data do plano é a da venda mais recente');
select is(
  (select plan_others from public.patient_list(pg_temp.a(), 'active', 'Ana Retorno', 100, 0)),
  1, 'plan_others conta as outras vendas válidas');
select results_eq(
  $$ select sessions_remaining, sessions_total, plan_name, plan_sold_on, plan_others
       from public.patient_list(pg_temp.a(), 'active', 'Davi', 100, 0) $$,
  $$ values (null::integer, null::integer, null::text, null::date, null::integer) $$,
  'paciente sem venda tem os cinco campos nulos');

select is(pg_temp.total('active'), (select active::bigint from public.patient_indicators(pg_temp.a())),
  'indicador de ativos = total_count do filtro Ativos');
select is(pg_temp.total('need_return'),
  (select need_return::bigint from public.patient_indicators(pg_temp.a())),
  'indicador de retorno = total_count do filtro Precisam de retorno');
select is(pg_temp.total('with_appointments'),
  (select with_appointments::bigint from public.patient_indicators(pg_temp.a())),
  'indicador com atendimentos = total_count do filtro Com atendimentos');
select is(pg_temp.total('new_this_month'),
  (select new_this_month::bigint from public.patient_indicators(pg_temp.a())),
  'indicador novos no mês = total_count do filtro Novos no mês');
select is((select distinct total_count from public.patient_list(pg_temp.a(), 'active', null, 2, 1)),
  4::bigint, 'total_count conta depois do filtro e antes do limite');

-- ===========================================================================
-- Profissional "só os meus": lista e indicadores com o mesmo alcance
-- ===========================================================================
select pg_temp.act_as('2');
select results_eq(
  $$ select full_name from public.patient_list(pg_temp.a(), 'active', null, 100, 0) order by 1 $$,
  $$ values ('Ana Retorno'::text), ('Davi Sem Visita') $$,
  'com "só os meus" a lista traz apenas os atendidos por ele ou cadastrados por ele');
select results_eq(
  $$ select active, need_return, with_appointments, new_this_month
       from public.patient_indicators(pg_temp.a()) $$,
  $$ values (2, 1, 1, 2) $$,
  'os indicadores respeitam o mesmo alcance da lista');

-- ===========================================================================
-- Sem patients.packages_view: os cinco campos ficam nulos
-- ===========================================================================
select pg_temp.act_as('7');
select results_eq(
  $$ select sessions_remaining, sessions_total, plan_name, plan_sold_on, plan_others
       from public.patient_list(pg_temp.a(), 'active', 'Ana Retorno', 100, 0) $$,
  $$ values (null::integer, null::integer, null::text, null::date, null::integer) $$,
  'sem patients.packages_view não sai pacote, plano nem saldo');

-- ===========================================================================
-- Recusas: clínica alheia, sem patients.view e membro inativo
-- ===========================================================================
select pg_temp.act_as('4');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'active', null, 50, 0) $$,
  '42501', 'forbidden', 'usuário da clínica B não lista pacientes de A');
select throws_ok(
  $$ select * from public.patient_indicators(pg_temp.a()) $$,
  '42501', 'forbidden', 'usuário da clínica B não lê os indicadores de A');

select pg_temp.act_as('6');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'active', null, 50, 0) $$,
  '42501', 'forbidden', 'membro sem patients.view não lista');
select throws_ok(
  $$ select * from public.patient_indicators(pg_temp.a()) $$,
  '42501', 'forbidden', 'membro sem patients.view não lê indicadores');

select pg_temp.act_as('5');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'active', null, 50, 0) $$,
  '42501', 'forbidden', 'membro inativo não lista');
select throws_ok(
  $$ select * from public.patient_indicators(pg_temp.a()) $$,
  '42501', 'forbidden', 'membro inativo não lê indicadores');

-- ===========================================================================
-- Privilégios: só authenticated executa as funções públicas
-- ===========================================================================
select ok(
  not has_function_privilege('anon', 'public.patient_list(uuid, text, text, int, int)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.patient_list(uuid, text, text, int, int)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.patient_list(uuid, text, text, int, int)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.patient_indicators(uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.patient_indicators(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.patient_indicators(uuid)', 'EXECUTE'),
  'patient_list e patient_indicators: só authenticated');

select * from finish();
rollback;
