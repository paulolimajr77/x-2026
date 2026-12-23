-- Fila de retorno paginada e pacote terminado (tarefas 1.13-b e 1.20-a, repescagem).
-- Cobre: 50 por página com total_count da fila inteira, alinhamento de página/offset,
-- contagens dos chips vindas do banco inteiro (nunca da página), filtro por profissional,
-- alcance "só os meus", janela de 60 dias sem contato para o pacote terminado, venda mais nova
-- do mesmo serviço que tira o selo, campos nulos para quem não vê as vendas, recusas (sem
-- permissão, membro inativo, outra clínica, anon) e isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(35);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3020000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-302-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b3020000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-302-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-302-%';

insert into auth.users (id, email)
select ('30200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste302.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;

insert into public.roles (id, organization_id, name) values
  ('c3020000-0000-4000-8000-000000000001', 'a3020000-0000-4000-8000-00000000000a',
   'Vê sem vendas'),
  ('c3020000-0000-4000-8000-000000000002', 'a3020000-0000-4000-8000-00000000000a',
   'Só os meus'),
  ('c3020000-0000-4000-8000-000000000003', 'a3020000-0000-4000-8000-00000000000a',
   'Sem pacientes');

insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c3020000-0000-4000-8000-000000000001', 'a3020000-0000-4000-8000-00000000000a',
   'patients.view', 'team'),
  ('c3020000-0000-4000-8000-000000000002', 'a3020000-0000-4000-8000-00000000000a',
   'patients.view', 'own'),
  ('c3020000-0000-4000-8000-000000000003', 'a3020000-0000-4000-8000-00000000000a',
   'agenda.view', 'team');

-- 01 admin A · 02 vê pacientes sem ver vendas · 03 \"só os meus\" (profissional) ·
-- 04 admin de B · 05 sem patients.view · 06 membro inativo ·
-- 07 profissional de saúde de A (atende a fila) · 08 profissional de saúde de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('30200000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3020000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'active',
     'Administrador(a)'),
    ('a3020000-0000-4000-8000-00000000000a'::uuid, '02', 'administrative', 'active',
     'Vê sem vendas'),
    ('a3020000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'active',
     'Só os meus'),
    ('b3020000-0000-4000-8000-00000000000b'::uuid, '04', 'administrative', 'active',
     'Administrador(a)'),
    ('a3020000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'active',
     'Sem pacientes'),
    ('a3020000-0000-4000-8000-00000000000a'::uuid, '06', 'health_professional', 'inactive',
     'Profissional'),
    ('a3020000-0000-4000-8000-00000000000a'::uuid, '07', 'health_professional', 'active',
     'Profissional'),
    ('b3020000-0000-4000-8000-00000000000b'::uuid, '08', 'health_professional', 'active',
     'Profissional')
  ) as v(org, n, kind, status, role_name);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '30200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3020000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3020000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f3020000-0000-4000-8000-' || lpad(p, 12, '0'))::uuid
$$;
create function pg_temp.usr(p text) returns uuid language sql immutable as $$
  select ('30200000-0000-4000-8000-0000000000' || p)::uuid
$$;
-- Dia civil em Lisboa deslocado (positivo = futuro, negativo = passado).
create function pg_temp.lisbon_day(p_offset integer) returns date language sql stable as $$
  select (now() at time zone 'Europe/Lisbon')::date + p_offset
$$;
-- Instante no dia civil de Lisboa deslocado, na hora informada.
create function pg_temp.lisbon_at(p_offset integer, p_time time) returns timestamptz
language sql stable as $$
  select ((now() at time zone 'Europe/Lisbon')::date + p_offset + p_time) at time zone 'Europe/Lisbon'
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.pid(text),
  pg_temp.usr(text), pg_temp.lisbon_day(integer), pg_temp.lisbon_at(integer, time)
  to authenticated;

insert into public.services
  (id, organization_id, name, duration_min, sells_single, sells_package, single_price_cents)
values
  ('e3020000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Fisioterapia', 30, true, true, 5000),
  ('e3020000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Consulta B', 30, true, true, 5000);

-- 55 pacientes ativos em A com última visita há 70 dias (fila inteira maior que uma página),
-- mais um paciente em B. O paciente 01 também é do profissional \"só os meus\".
insert into public.patients (id, organization_id, full_name)
select pg_temp.pid(lpad(n::text, 4, '0')), pg_temp.a(),
       'Paciente ' || lpad(n::text, 2, '0')
  from generate_series(1, 55) as n;
insert into public.patients (id, organization_id, full_name)
values (pg_temp.pid('b1'), pg_temp.b(), 'Bruno Outra Clínica');

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
select pg_temp.a(), pg_temp.pid(lpad(n::text, 4, '0')),
       'e3020000-0000-4000-8000-0000000000a1', pg_temp.usr('07'),
       pg_temp.lisbon_at(-70, time '12:00'), 30, 'courtesy', 'done'
  from generate_series(1, 55) as n;
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
values
  (pg_temp.b(), pg_temp.pid('b1'), 'e3020000-0000-4000-8000-0000000000b1', pg_temp.usr('08'),
   now() - interval '70 days', 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('0001'), 'e3020000-0000-4000-8000-0000000000a1',
   pg_temp.usr('03'), pg_temp.lisbon_at(-70, time '15:00'), 30, 'courtesy', 'done');

-- Pacote do paciente 01: todo usado, última sessão há 61 dias → terminado.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
    client_request_id)
values (('d3020000-0000-4000-8000-000000000001')::uuid, pg_temp.a(), pg_temp.pid('0001'),
        'e3020000-0000-4000-8000-0000000000a1', 'package', 3, 15000, 0, 15000, 5000, 'upfront',
        pg_temp.lisbon_day(-90), gen_random_uuid());

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
values
  (pg_temp.a(), pg_temp.pid('0001'), 'e3020000-0000-4000-8000-0000000000a1', pg_temp.usr('03'),
   pg_temp.lisbon_at(-61, time '09:00'), 30, 'package', 'done',
   'd3020000-0000-4000-8000-000000000001'),
  (pg_temp.a(), pg_temp.pid('0001'), 'e3020000-0000-4000-8000-0000000000a1', pg_temp.usr('03'),
   pg_temp.lisbon_at(-61, time '10:00'), 30, 'package', 'done',
   'd3020000-0000-4000-8000-000000000001'),
  (pg_temp.a(), pg_temp.pid('0001'), 'e3020000-0000-4000-8000-0000000000a1', pg_temp.usr('03'),
   pg_temp.lisbon_at(-61, time '11:00'), 30, 'package', 'done',
   'd3020000-0000-4000-8000-000000000001');

-- Pacote do paciente 02: todo usado, última sessão há 59 dias → ainda não terminou.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
    client_request_id)
values (('d3020000-0000-4000-8000-000000000002')::uuid, pg_temp.a(), pg_temp.pid('0002'),
        'e3020000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
        pg_temp.lisbon_day(-90), gen_random_uuid());

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
values
  (pg_temp.a(), pg_temp.pid('0002'), 'e3020000-0000-4000-8000-0000000000a1', pg_temp.usr('07'),
   pg_temp.lisbon_at(-59, time '09:00'), 30, 'package', 'done',
   'd3020000-0000-4000-8000-000000000002'),
  (pg_temp.a(), pg_temp.pid('0002'), 'e3020000-0000-4000-8000-0000000000a1', pg_temp.usr('07'),
   pg_temp.lisbon_at(-59, time '10:00'), 30, 'package', 'done',
   'd3020000-0000-4000-8000-000000000002');

-- Pacote do paciente 03: todo usado há 61 dias, mas há venda mais nova do mesmo serviço → sem selo.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
    client_request_id)
values
  (('d3020000-0000-4000-8000-000000000003')::uuid, pg_temp.a(), pg_temp.pid('0003'),
   'e3020000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.lisbon_day(-90), gen_random_uuid()),
  (('d3020000-0000-4000-8000-000000000004')::uuid, pg_temp.a(), pg_temp.pid('0003'),
   'e3020000-0000-4000-8000-0000000000a1', 'package', 4, 20000, 0, 20000, 5000, 'upfront',
   pg_temp.lisbon_day(-5), gen_random_uuid());

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
values
  (pg_temp.a(), pg_temp.pid('0003'), 'e3020000-0000-4000-8000-0000000000a1', pg_temp.usr('07'),
   pg_temp.lisbon_at(-61, time '09:00'), 30, 'package', 'done',
   'd3020000-0000-4000-8000-000000000003'),
  (pg_temp.a(), pg_temp.pid('0003'), 'e3020000-0000-4000-8000-0000000000a1', pg_temp.usr('07'),
   pg_temp.lisbon_at(-61, time '10:00'), 30, 'package', 'done',
   'd3020000-0000-4000-8000-000000000003');

set local role authenticated;

-- ===========================================================================
-- (a) Página de 50 com o total da fila inteira
-- ===========================================================================
select pg_temp.act_as('01');
select is(
  (select count(*)::int from public.return_queue(pg_temp.a(), null, 50, 0)),
  50, 'a primeira página traz 50 pacientes');
select is(
  (select distinct total_count from public.return_queue(pg_temp.a(), null, 50, 0)),
  55::bigint, 'total_count é a fila inteira, não a página');
select is(
  (select count(*)::int from public.return_queue(pg_temp.a(), null, 50, 50)),
  5, 'a segunda página traz os 5 que sobram');
select is(
  (select count(*)::int from public.return_queue(pg_temp.a(), null, 10, 2)),
  10, 'limit e offset alinham a página');
select is_empty(
  $$ select 1 from public.return_queue(pg_temp.a(), null, 50, 200) $$,
  'offset além da fila não inventa linha');

-- ===========================================================================
-- (b) Contagens do banco inteiro, não das linhas mostradas
-- ===========================================================================
select is(
  (select queue from public.return_queue_counts(pg_temp.a())),
  54, 'o chip da fila conta a fila inteira mesmo pedindo uma linha');
select is(
  (select "60_90" from public.return_queue_counts(pg_temp.a())),
  54, 'a faixa 60_90 conta os 54 pacientes da fila');
select is(
  (select "30_60" from public.return_queue_counts(pg_temp.a())),
  1, 'a faixa 30_60 conta o paciente de 59 dias');
select is(
  (select ended_package from public.return_queue_counts(pg_temp.a())),
  1, 'o chip do pacote terminado conta só o pacote que terminou');
select results_eq(
  $$ select count(*)::int from public.return_queue(pg_temp.a(), null, 50, 0) $$,
  $$ values (50) $$,
  'e a página continua com 50, sem depender das contagens');

-- ===========================================================================
-- (c) Pacote terminado: serviço e data da última sessão
-- (a fila inteira, até 200: o paciente 01, com 61 dias, cai fora da 1ª página de 50)
-- ===========================================================================
select is(
  (select ended_package_service from public.return_queue(pg_temp.a(), null, 200, 0)
    where patient_id = pg_temp.pid('0001')),
  'Fisioterapia', 'quem tem pacote terminado recebe o nome do serviço');
select is(
  (select ended_package_last_on from public.return_queue(pg_temp.a(), null, 200, 0)
    where patient_id = pg_temp.pid('0001')),
  pg_temp.lisbon_day(-61), 'e a data da última sessão usada');
select is(
  (select ended_package_service from public.return_queue(pg_temp.a(), null, 200, 0)
    where patient_id = pg_temp.pid('0002')),
  null::text, 'pacote usado há 59 dias ainda não terminou');
select is(
  (select ended_package_service from public.return_queue(pg_temp.a(), null, 200, 0)
    where patient_id = pg_temp.pid('0003')),
  null::text, 'venda mais nova do mesmo serviço tira o selo antes dos 60 dias');
select is(
  (select count(*)::int from public.return_queue(pg_temp.a(), null, 200, 0)
    where patient_id = pg_temp.pid('0004') and ended_package_service is not null),
  0, 'quem nunca teve pacote não tem selo');

-- ===========================================================================
-- (d) Sem sales.view o selo não vai (nem o serviço nem a data)
-- ===========================================================================
select pg_temp.act_as('02');
select is(
  (select ended_package_service from public.return_queue(pg_temp.a(), null, 200, 0)
    where patient_id = pg_temp.pid('0001')),
  null::text, 'sem sales.view o serviço do pacote vem nulo');
select is(
  (select ended_package_last_on from public.return_queue(pg_temp.a(), null, 200, 0)
    where patient_id = pg_temp.pid('0001')),
  null::date, 'sem sales.view a data do pacote vem nula');
select is(
  (select ended_package from public.return_queue_counts(pg_temp.a())),
  0, 'sem sales.view o chip do pacote terminado fica zerado');
select is(
  (select total_count from public.return_queue(pg_temp.a(), null, 50, 0) limit 1),
  55::bigint, 'mas a fila continua inteira');

-- ===========================================================================
-- (e) Filtro por profissional
-- ===========================================================================
select pg_temp.act_as('01');
select is(
  (select total_count from public.return_queue(pg_temp.a(), pg_temp.usr('03'), 50, 0) limit 1),
  1::bigint, 'com p_professional o total conta só os pacientes dele');
select is(
  (select count(*)::int from public.return_queue(pg_temp.a(), pg_temp.usr('03'), 50, 0)),
  1, 'e a página traz só ele');
select is(
  (select queue from public.return_queue_counts(pg_temp.a(), pg_temp.usr('03'))),
  1, 'as contagens dos chips seguem o profissional escolhido');

-- ===========================================================================
-- (f) Alcance "só os meus"
-- ===========================================================================
select pg_temp.act_as('03');
select results_eq(
  $$ select patient_id from public.return_queue(pg_temp.a(), null, 50, 0) $$,
  $$ values (pg_temp.pid('0001')) $$,
  'com patients.view "só os meus", só o paciente dele');
select is(
  (select total_count from public.return_queue(pg_temp.a(), null, 50, 0) limit 1),
  1::bigint, 'e o total conta só o que ele vê');
select is(
  (select queue from public.return_queue_counts(pg_temp.a())),
  1, 'as contagens dos chips também');

-- ===========================================================================
-- (g) Recusas: sem permissão, membro inativo e usuário de outra clínica
-- ===========================================================================
select pg_temp.act_as('05');
select throws_ok(
  $$ select * from public.return_queue(pg_temp.a()) $$,
  '42501', 'forbidden', 'sem patients.view não lê a fila');
select throws_ok(
  $$ select * from public.return_queue_counts(pg_temp.a()) $$,
  '42501', 'forbidden', 'sem patients.view não lê as contagens');

select pg_temp.act_as('06');
select throws_ok(
  $$ select * from public.return_queue(pg_temp.a()) $$,
  '42501', 'forbidden', 'membro inativo não lê a fila');

select pg_temp.act_as('04');
select throws_ok(
  $$ select * from public.return_queue(pg_temp.a()) $$,
  '42501', 'forbidden', 'usuário da clínica B não lê a fila de A');
select throws_ok(
  $$ select * from public.return_queue_counts(pg_temp.a()) $$,
  '42501', 'forbidden', 'usuário da clínica B não lê as contagens de A');

-- ===========================================================================
-- (h) Isolamento: B só enxerga B, inclusive nos campos do pacote
-- ===========================================================================
select results_eq(
  $$ select full_name from public.return_queue(pg_temp.b(), null, 50, 0) $$,
  $$ values ('Bruno Outra Clínica'::text) $$,
  'a clínica B só vê a própria fila');
select is(
  (select total_count from public.return_queue(pg_temp.b(), null, 50, 0) limit 1),
  1::bigint, 'e o total é só o dela');

-- ===========================================================================
-- (i) Privilégios
-- ===========================================================================
select ok(
  not has_function_privilege('anon',
    'public.return_queue(uuid, uuid, integer, integer, text, text)', 'EXECUTE')
  and has_function_privilege('authenticated',
    'public.return_queue(uuid, uuid, integer, integer, text, text)', 'EXECUTE'),
  'return_queue paginada: anon não executa, authenticated sim');
select ok(
  not has_function_privilege('anon',
    'public.return_queue_counts(uuid, uuid)', 'EXECUTE')
  and has_function_privilege('authenticated',
    'public.return_queue_counts(uuid, uuid)', 'EXECUTE'),
  'return_queue_counts: anon não executa, authenticated sim');
select ok(
  not has_function_privilege('authenticated',
    'app.return_queue_rows(uuid, uuid, text, text)', 'EXECUTE'),
  'a função interna da fila não é chamável pelo app');

select * from finish();
rollback;
