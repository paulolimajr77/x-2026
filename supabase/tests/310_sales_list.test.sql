-- Lista de vendas e planos acabando (tarefa 1.20). Cobre: recusas de clínica/permissão/vínculo,
-- isolamento A x B, mês da venda por sold_on (com o dia civil da clínica), situação, saldo igual
-- ao de public.sale_balances, dinheiro só com sales.finance_view, nome do paciente pelo alcance
-- de patients.view (inclusive a busca que não pode virar oráculo), cartões do resumo e a janela
-- de "acabando" com a renovação mais nova.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(57);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3100000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-310-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 20),
  ('b3100000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-310-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 20);

select app.seed_default_roles('a3100000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b3100000-0000-4000-8000-00000000000b');

insert into auth.users (id, email)
select ('31000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste310.local'
  from unnest(array['1', '2', '3', '4', '5', '6', '8', '9']) as n;

-- Perfis que só diferem na chave testada.
insert into public.roles (id, organization_id, name) values
  ('c3100000-0000-4000-8000-000000000001', 'a3100000-0000-4000-8000-00000000000a',
   'Vê sem dinheiro'),
  ('c3100000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-00000000000a',
   'Só os meus'),
  ('c3100000-0000-4000-8000-000000000003', 'a3100000-0000-4000-8000-00000000000a',
   'Sem pacientes'),
  ('c3100000-0000-4000-8000-000000000004', 'a3100000-0000-4000-8000-00000000000a',
   'Sem vendas');

insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c3100000-0000-4000-8000-000000000001', 'a3100000-0000-4000-8000-00000000000a',
   'sales.view', null),
  ('c3100000-0000-4000-8000-000000000001', 'a3100000-0000-4000-8000-00000000000a',
   'patients.view', 'team'),
  ('c3100000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-00000000000a',
   'sales.view', null),
  ('c3100000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-00000000000a',
   'sales.finance_view', null),
  ('c3100000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-00000000000a',
   'patients.view', 'own'),
  ('c3100000-0000-4000-8000-000000000003', 'a3100000-0000-4000-8000-00000000000a',
   'sales.view', null),
  ('c3100000-0000-4000-8000-000000000004', 'a3100000-0000-4000-8000-00000000000a',
   'patients.view', 'team');

-- 1 admin A ("vê tudo") · 2 sem dinheiro · 3 "só os meus" · 4 sem pacientes ·
-- 5 sem vendas · 6 sem dinheiro mas inativo · 9 profissional colega · 8 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('31000000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r
         where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '1', 'administrative', 'active',
     'Administrador(a)'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '2', 'administrative', 'active',
     'Vê sem dinheiro'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '3', 'health_professional', 'active',
     'Só os meus'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '4', 'administrative', 'active',
     'Sem pacientes'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '5', 'administrative', 'active',
     'Sem vendas'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '6', 'administrative', 'inactive',
     'Vê sem dinheiro'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '9', 'health_professional', 'active',
     'Profissional'),
    ('b3100000-0000-4000-8000-00000000000b'::uuid, '8', 'administrative', 'active',
     'Administrador(a)')
  ) as v(org, n, kind, status, role_name);

insert into public.patients (id, organization_id, full_name, created_by) values
  ('f3100000-0000-4000-8000-0000000000a1', 'a3100000-0000-4000-8000-00000000000a',
   'Ana Pacote', '31000000-0000-4000-8000-000000000003'),
  ('f3100000-0000-4000-8000-0000000000a2', 'a3100000-0000-4000-8000-00000000000a',
   'Beto Colega', '31000000-0000-4000-8000-000000000009'),
  ('f3100000-0000-4000-8000-0000000000e1', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Um', null),
  ('f3100000-0000-4000-8000-0000000000e2', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Dois', null),
  ('f3100000-0000-4000-8000-0000000000e3', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Três', null),
  ('f3100000-0000-4000-8000-0000000000e4', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Quatro', null),
  ('f3100000-0000-4000-8000-0000000000e5', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Cinco', null),
  ('f3100000-0000-4000-8000-0000000000e6', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Seis', null),
  ('f3100000-0000-4000-8000-0000000000e7', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Sete', null),
  ('f3100000-0000-4000-8000-0000000000e8', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Oito', null),
  ('f3100000-0000-4000-8000-0000000000e9', 'a3100000-0000-4000-8000-00000000000a',
   'Eva Nove', null),
  ('f3100000-0000-4000-8000-0000000000b1', 'b3100000-0000-4000-8000-00000000000b',
   'Bruno Outra Clínica', null);

insert into public.services
  (id, organization_id, name, duration_min, sells_single, sells_package, sells_plan,
   single_price_cents, plan_sessions_per_week) values
  ('e3100000-0000-4000-8000-0000000000a1', 'a3100000-0000-4000-8000-00000000000a',
   'Fisioterapia', 30, true, true, false, 4000, null),
  ('e3100000-0000-4000-8000-0000000000a2', 'a3100000-0000-4000-8000-00000000000a',
   'Plano Mensal', 30, true, false, true, 4000, 2),
  ('e3100000-0000-4000-8000-0000000000b1', 'b3100000-0000-4000-8000-00000000000b',
   'Serviço B', 30, true, true, false, 4000, null);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '31000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3100000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3100000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f3100000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.sid(p text) returns uuid language sql immutable as $$
  select ('d3100000-0000-4000-8000-00000000' || p)::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Lisbon')::date
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.pid(text),
  pg_temp.sid(text), pg_temp.today() to authenticated;

-- Vendas do mês fixo (2030-06 e 2030-07), longe de "hoje", para os cartões e a situação.
insert into public.sales (
  id, organization_id, patient_id, service_id, kind, quantity, plan_months, period_start,
  period_end, full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
  sold_on, sales_owner_user_id, client_request_id, cancelled_at, cancel_reason)
values
  -- Em aberto: um lançamento pendente.
  (pg_temp.sid('0101'), pg_temp.a(), pg_temp.pid('a1'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null,
   10000, 0, 10000, 2000, 'upfront', '2030-06-30',
   '31000000-0000-4000-8000-000000000009', gen_random_uuid(), null, null),
  -- Paga: todos os lançamentos pagos.
  (pg_temp.sid('0102'), pg_temp.a(), pg_temp.pid('a2'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 4, null, null, null,
   8000, 0, 8000, 2000, 'upfront', '2030-06-30', null, gen_random_uuid(), null, null),
  -- Plano em aberto, sem atendimentos: conta no "sem agendar".
  (pg_temp.sid('0115'), pg_temp.a(), pg_temp.pid('a1'),
   'e3100000-0000-4000-8000-0000000000a2', 'plan', 6, 1, '2030-06-01', '2030-06-30',
   6000, 0, 6000, 1000, 'upfront', '2030-06-10', null, gen_random_uuid(), null, null),
  -- Por atendimento, sem lançamentos: paga.
  (pg_temp.sid('0105'), pg_temp.a(), pg_temp.pid('a1'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null,
   5000, 0, 5000, 1000, 'per_session', '2030-06-20', null, gen_random_uuid(), null, null),
  -- Cancelada, com um pendente que sobrou de antes do cancelamento.
  (pg_temp.sid('0104'), pg_temp.a(), pg_temp.pid('a1'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 6, null, null, null,
   6000, 0, 6000, 1000, 'upfront', '2030-06-15', null, gen_random_uuid(),
   '2030-06-16 10:00+00', 'teste'),
  (pg_temp.sid('0103'), pg_temp.a(), pg_temp.pid('a1'),
   'e3100000-0000-4000-8000-0000000000a2', 'plan', 6, 1, '2030-07-01', '2030-07-31',
   6000, 0, 6000, 1000, 'upfront', '2030-07-01', null, gen_random_uuid(), null, null),
  (pg_temp.sid('0106'), pg_temp.a(), pg_temp.pid('a1'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null,
   5000, 0, 5000, 1000, 'upfront', '2030-07-10', null, gen_random_uuid(), null, null),
  -- Clínica B: não pode entrar em nada de A.
  (pg_temp.sid('0301'), pg_temp.b(), pg_temp.pid('b1'),
   'e3100000-0000-4000-8000-0000000000b1', 'package', 3, null, null, null,
   3000, 0, 3000, 1000, 'upfront', '2030-06-05', null, gen_random_uuid(), null, null);

insert into public.finance_entries (
  organization_id, kind, description, amount_cents, due_date, category_id, status, paid_at,
  patient_id, sale_id)
values
  (pg_temp.a(), 'income', 'Fisioterapia', 5000, '2030-07-01',
   (select c.id from public.finance_categories c
     where c.organization_id = pg_temp.a() and c.kind = 'income' and c.default_key = 'sales'),
   'pending', null, pg_temp.pid('a1'), pg_temp.sid('0101')),
  (pg_temp.a(), 'income', 'Fisioterapia', 8000, '2030-06-30',
   (select c.id from public.finance_categories c
     where c.organization_id = pg_temp.a() and c.kind = 'income' and c.default_key = 'sales'),
   'paid', now(), pg_temp.pid('a2'), pg_temp.sid('0102')),
  (pg_temp.a(), 'income', 'Fisioterapia', 6000, '2030-06-15',
   (select c.id from public.finance_categories c
     where c.organization_id = pg_temp.a() and c.kind = 'income' and c.default_key = 'sales'),
   'pending', null, pg_temp.pid('a1'), pg_temp.sid('0104'));

-- Saldo da venda 0106: realizados, falta, agendado e desmarcado.
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
values
  (pg_temp.a(), pg_temp.pid('a1'), 'e3100000-0000-4000-8000-0000000000a1',
   '31000000-0000-4000-8000-000000000009', '2030-07-02 09:00+00', 30, 'package', 'done',
   pg_temp.sid('0106')),
  (pg_temp.a(), pg_temp.pid('a1'), 'e3100000-0000-4000-8000-0000000000a1',
   '31000000-0000-4000-8000-000000000009', '2030-07-03 09:00+00', 30, 'package', 'no_show',
   pg_temp.sid('0106')),
  (pg_temp.a(), pg_temp.pid('a1'), 'e3100000-0000-4000-8000-0000000000a1',
   '31000000-0000-4000-8000-000000000009', '2030-07-04 09:00+00', 30, 'package', 'scheduled',
   pg_temp.sid('0106')),
  (pg_temp.a(), pg_temp.pid('a1'), 'e3100000-0000-4000-8000-0000000000a1',
   '31000000-0000-4000-8000-000000000009', '2030-07-05 09:00+00', 30, 'package', 'cancelled',
   pg_temp.sid('0106'));

-- Vendas de "acabando", relativas ao dia de hoje da clínica A.
insert into public.sales (
  id, organization_id, patient_id, service_id, kind, quantity, plan_months, period_start,
  period_end, valid_until, full_price_cents, discount_cents, total_cents, unit_price_cents,
  payment_mode, sold_on, client_request_id, cancelled_at, cancel_reason)
values
  (pg_temp.sid('0201'), pg_temp.a(), pg_temp.pid('e1'),
   'e3100000-0000-4000-8000-0000000000a2', 'plan', 8, 1,
   pg_temp.today() - 40, pg_temp.today() + 10, null, 8000, 0, 8000, 1000, 'upfront',
   pg_temp.today() - 40, gen_random_uuid(), null, null),
  (pg_temp.sid('0202'), pg_temp.a(), pg_temp.pid('e2'),
   'e3100000-0000-4000-8000-0000000000a2', 'plan', 8, 1,
   pg_temp.today() - 40, pg_temp.today() + 20, null, 8000, 0, 8000, 1000, 'upfront',
   pg_temp.today() - 40, gen_random_uuid(), null, null),
  (pg_temp.sid('0203'), pg_temp.a(), pg_temp.pid('e3'),
   'e3100000-0000-4000-8000-0000000000a2', 'plan', 8, 1,
   pg_temp.today() - 40, pg_temp.today() - 8, null, 8000, 0, 8000, 1000, 'upfront',
   pg_temp.today() - 40, gen_random_uuid(), null, null),
  (pg_temp.sid('0204'), pg_temp.a(), pg_temp.pid('e4'),
   'e3100000-0000-4000-8000-0000000000a2', 'plan', 8, 1,
   pg_temp.today() - 40, pg_temp.today() - 5, null, 8000, 0, 8000, 1000, 'upfront',
   pg_temp.today() - 40, gen_random_uuid(), null, null),
  (pg_temp.sid('0205'), pg_temp.a(), pg_temp.pid('e4'),
   'e3100000-0000-4000-8000-0000000000a2', 'plan', 8, 1,
   pg_temp.today() - 2, pg_temp.today() + 60, null, 8000, 0, 8000, 1000, 'upfront',
   pg_temp.today() - 2, gen_random_uuid(), null, null),
  (pg_temp.sid('0206'), pg_temp.a(), pg_temp.pid('e5'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null, null,
   5000, 0, 5000, 1000, 'upfront', pg_temp.today() - 30, gen_random_uuid(), null, null),
  (pg_temp.sid('0207'), pg_temp.a(), pg_temp.pid('e6'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null, null,
   5000, 0, 5000, 1000, 'upfront', pg_temp.today() - 30, gen_random_uuid(), null, null),
  (pg_temp.sid('0208'), pg_temp.a(), pg_temp.pid('e7'),
   'e3100000-0000-4000-8000-0000000000a2', 'plan', 8, 1,
   pg_temp.today() - 40, pg_temp.today() + 5, null, 8000, 0, 8000, 1000, 'upfront',
   pg_temp.today() - 40, gen_random_uuid(), now(), 'teste'),
  (pg_temp.sid('0209'), pg_temp.a(), pg_temp.pid('e8'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 4, null, null, null,
   pg_temp.today() + 12, 4000, 0, 4000, 1000, 'upfront', pg_temp.today() - 20,
   gen_random_uuid(), null, null),
  (pg_temp.sid('0210'), pg_temp.a(), pg_temp.pid('e9'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 4, null, null, null,
   pg_temp.today() + 40, 4000, 0, 4000, 1000, 'upfront', pg_temp.today() - 20,
   gen_random_uuid(), null, null),
  -- Pacote do paciente do colega, com 1 restante (vendido depois das outras vendas dele, para não
  -- ser substituído por uma mais nova): entra, mas "só os meus" não vê o nome.
  (pg_temp.sid('0211'), pg_temp.a(), pg_temp.pid('a2'),
   'e3100000-0000-4000-8000-0000000000a1', 'package', 1, null, null, null, null,
   1000, 0, 1000, 1000, 'upfront', '2031-01-01', gen_random_uuid(), null, null);

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
select pg_temp.a(), pg_temp.pid('e5'), 'e3100000-0000-4000-8000-0000000000a1',
       '31000000-0000-4000-8000-000000000009',
       now() - make_interval(days => n), 30, 'package', 'done', pg_temp.sid('0206')
  from generate_series(1, 4) as n;

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
select pg_temp.a(), pg_temp.pid('e6'), 'e3100000-0000-4000-8000-0000000000a1',
       '31000000-0000-4000-8000-000000000009',
       now() - make_interval(days => n), 30, 'package', 'done', pg_temp.sid('0207')
  from generate_series(1, 2) as n;

-- ===========================================================================
-- sales_month: mês, ordem, dinheiro e situação (admin da clínica A)
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('1');

select is(
  (select count(*)::int from public.sales_month(pg_temp.a(), '2030-06-15')),
  5, 'junho traz as cinco vendas do mês, inclusive a cancelada');

select results_eq(
  $$ select sale_id from public.sales_month(pg_temp.a(), '2030-06-15') $$,
  $$ values (pg_temp.sid('0101')), (pg_temp.sid('0102')), (pg_temp.sid('0105')),
            (pg_temp.sid('0104')), (pg_temp.sid('0115')) $$,
  'ordem: sold_on desc, depois nome do paciente, depois a venda');

select results_eq(
  $$ select sale_id from public.sales_month(pg_temp.a(), '2030-07-20') $$,
  $$ values (pg_temp.sid('0106')), (pg_temp.sid('0103')) $$,
  '30/06 e 01/07 caem em meses diferentes; a de julho não entra em junho');

select is(
  (select status from public.sales_month(pg_temp.a(), '2030-06-15')
    where sale_id = pg_temp.sid('0101')),
  'open', 'com lançamento pendente a venda fica em aberto');

select is(
  (select status from public.sales_month(pg_temp.a(), '2030-06-15')
    where sale_id = pg_temp.sid('0102')),
  'paid', 'com todos os lançamentos pagos a venda fica paga');

select is(
  (select status from public.sales_month(pg_temp.a(), '2030-06-15')
    where sale_id = pg_temp.sid('0105')),
  'paid', 'por atendimento sem pendente fica paga');

-- 1.20-d: venda que não é por atendimento e ficou sem lançamento (excluído no Financeiro).
select is(
  (select status from public.sales_month(pg_temp.a(), '2030-06-15')
    where sale_id = pg_temp.sid('0115')),
  'no_charge', 'sem lançamento nenhum a venda fica "Sem cobrança", não "Em aberto"');
select is(
  (select open_cents from public.sales_month(pg_temp.a(), '2030-06-15')
    where sale_id = pg_temp.sid('0115')),
  0::bigint, 'e não há nada a receber');
select ok(
  not has_function_privilege('authenticated', 'app.sale_payment_status(uuid, uuid)', 'execute'),
  'a conta da situação não é chamável pela sessão');

select is(
  (select status from public.sales_month(pg_temp.a(), '2030-06-15')
    where sale_id = pg_temp.sid('0104')),
  'cancelled', 'venda cancelada aparece como cancelada');

select is(
  (select open_cents from public.sales_month(pg_temp.a(), '2030-06-15')
    where sale_id = pg_temp.sid('0104')),
  0::bigint, 'venda cancelada não tem valor em aberto');

select results_eq(
  $$ select total_cents, open_cents from public.sales_month(pg_temp.a(), '2030-06-15')
      where sale_id = pg_temp.sid('0101') $$,
  $$ values (10000::bigint, 5000::bigint) $$,
  'com sales.finance_view saem o total e o em aberto');

select results_eq(
  $$ select remaining, unscheduled from public.sales_month(pg_temp.a(), '2030-07-20')
      where sale_id = pg_temp.sid('0106') $$,
  $$ select b.remaining, b.unscheduled from public.sale_balances(pg_temp.a(),
       array[pg_temp.sid('0106')]) b $$,
  'restantes e sem agendar batem com public.sale_balances');

select results_eq(
  $$ select sale_id from public.sales_month(pg_temp.a(), '2030-07-20', 'package') $$,
  $$ values (pg_temp.sid('0106')) $$,
  'filtrar por pacote deixa o plano de fora');

select results_eq(
  $$ select sale_id from public.sales_month(pg_temp.a(), '2030-07-20', 'plan') $$,
  $$ values (pg_temp.sid('0103')) $$,
  'filtrar por plano deixa o pacote de fora');

select throws_ok(
  $$ select * from public.sales_month(pg_temp.a(), '2030-06-15', 'servico') $$,
  '22023', 'invalid_kind', 'tipo desconhecido é recusado');

select results_eq(
  $$ select sale_id from public.sales_month(pg_temp.a(), '2030-06-15', null, 'Beto') $$,
  $$ values (pg_temp.sid('0102')) $$,
  'a busca acha pelo nome do paciente; o % digitado é literal');

select is_empty(
  $$ select 1 from public.sales_month(pg_temp.a(), '2030-06-15') 
      where patient_name = 'Bruno Outra Clínica' $$,
  'nada da clínica B entra na lista de A');

-- O banco põe a data da venda no dia civil da clínica, mesmo sem ela no pedido.
insert into public.sales (
  id, organization_id, patient_id, service_id, kind, quantity, full_price_cents,
  discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id)
values (pg_temp.sid('0199'), pg_temp.a(), pg_temp.pid('a1'),
  'e3100000-0000-4000-8000-0000000000a1', 'package', 1, 1000, 0, 1000, 1000, 'upfront',
  gen_random_uuid());
reset role;
select is(
  (select sold_on from public.sales where id = pg_temp.sid('0199')),
  pg_temp.today(), 'venda sem data nasce no dia civil da clínica (Europe/Lisbon)');
delete from public.sales where id = pg_temp.sid('0199');

-- ===========================================================================
-- Dinheiro e nome do paciente pelo alcance
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('2');

select results_eq(
  $$ select total_cents, open_cents from public.sales_month(pg_temp.a(), '2030-06-15')
      where sale_id = pg_temp.sid('0101') $$,
  $$ values (null::bigint, null::bigint) $$,
  'sem sales.finance_view o dinheiro vem nulo');

select results_eq(
  $$ select quantity, remaining, status, patient_name
       from public.sales_month(pg_temp.a(), '2030-06-15') where sale_id = pg_temp.sid('0101') $$,
  $$ values (5, 5, 'open'::text, 'Ana Pacote'::text) $$,
  'sem sales.finance_view o resto da linha continua');

select pg_temp.act_as('3');

select results_eq(
  $$ select patient_id, patient_name from public.sales_month(pg_temp.a(), '2030-06-15')
      where sale_id = pg_temp.sid('0102') $$,
  $$ values (null::uuid, null::text) $$,
  'com "só os meus" a venda do paciente do colega vem sem nome nem id');

select results_eq(
  $$ select patient_id, patient_name from public.sales_month(pg_temp.a(), '2030-06-15')
      where sale_id = pg_temp.sid('0101') $$,
  $$ values (pg_temp.pid('a1'), 'Ana Pacote'::text) $$,
  'com "só os meus" o paciente da própria pessoa aparece');

select is_empty(
  $$ select 1 from public.sales_month(pg_temp.a(), '2030-06-15', null, 'Beto') $$,
  'a busca não acha o paciente restrito (a busca não vira oráculo)');

select pg_temp.act_as('4');

select results_eq(
  $$ select patient_id, patient_name from public.sales_month(pg_temp.a(), '2030-06-15')
      where sale_id = pg_temp.sid('0101') $$,
  $$ values (null::uuid, null::text) $$,
  'sem patients.view nenhuma venda mostra o paciente');

-- ===========================================================================
-- Resumo do mês
-- ===========================================================================
select pg_temp.act_as('1');

select results_eq(
  $$ select sold_cents, sold_count, open_cents, paid_count, paid_cents, unscheduled_sessions
       from public.sales_month_summary(pg_temp.a(), '2030-06-15') $$,
  $$ values (29000::bigint, 4, 5000::bigint, 2, 13000::bigint, 20) $$,
  'resumo: soma e contagens certas, cancelada fora e sessões de pacote e de plano');

select pg_temp.act_as('2');

select results_eq(
  $$ select sold_cents, sold_count, open_cents, paid_count, paid_cents, unscheduled_sessions
       from public.sales_month_summary(pg_temp.a(), '2030-06-15') $$,
  $$ values (null::bigint, 4, null::bigint, 2, null::bigint, 20) $$,
  'sem sales.finance_view o dinheiro do resumo vem nulo e as contagens ficam');

select pg_temp.act_as('8');

select results_eq(
  $$ select sold_cents, sold_count from public.sales_month_summary(pg_temp.b(), '2030-06-15') $$,
  $$ values (3000::bigint, 1) $$,
  'o resumo de B conta só a venda de B');

-- ===========================================================================
-- Planos e pacotes acabando
-- ===========================================================================
select pg_temp.act_as('1');

select results_eq(
  $$ select sale_id from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0201') $$,
  $$ values (pg_temp.sid('0201')) $$,
  'plano que termina em hoje+10 entra');

select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0202') $$,
  'plano que termina em hoje+20 fica fora');

select is(
  (select count(*)::int from public.ending_sales(pg_temp.a(), pg_temp.today())
    where sale_id = pg_temp.sid('0203')),
  1, 'plano que terminou há 8 dias e não foi renovado entra');

select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0204') $$,
  'com venda mais nova do mesmo paciente e serviço a antiga sai');

select is(
  (select count(*)::int from public.ending_sales(pg_temp.a(), pg_temp.today())
    where sale_id = pg_temp.sid('0206')),
  1, 'pacote com 1 restante entra mesmo sem validade');

select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0207') $$,
  'pacote com 3 restantes e sem validade fica fora');

select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0208') $$,
  'venda cancelada nunca entra');

select is(
  (select count(*)::int from public.ending_sales(pg_temp.a(), pg_temp.today())
    where sale_id = pg_temp.sid('0209')),
  1, 'pacote com validade na janela entra mesmo com sessões sobrando');

select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0210') $$,
  'pacote com validade em hoje+40 fica fora');

select is(
  (select sale_id from public.ending_sales(pg_temp.a(), pg_temp.today())
    where coalesce(period_end, valid_until) is not null
    order by abs(coalesce(period_end, valid_until) - pg_temp.today()), sale_id
    limit 1),
  pg_temp.sid('0203'), 'a data mais próxima de hoje vem primeiro');

select results_eq(
  $$ select sale_id from public.ending_sales(pg_temp.a(), null) order by sale_id $$,
  $$ select sale_id from public.ending_sales(pg_temp.a(), pg_temp.today()) order by sale_id $$,
  'sem p_today vale o dia civil da clínica');

select pg_temp.act_as('3');

select results_eq(
  $$ select patient_id, patient_name from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0211') $$,
  $$ values (null::uuid, null::text) $$,
  'em "acabando" o nome do paciente do colega também fica restrito');

select pg_temp.act_as('1');

select results_eq(
  $$ select patient_id, patient_name from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0211') $$,
  $$ values (pg_temp.pid('a2'), 'Beto Colega'::text) $$,
  'quem vê todos os pacientes vê o nome em "acabando"');

-- ===========================================================================
-- Recusas: sem a permissão, membro inativo e outra clínica
-- ===========================================================================
select pg_temp.act_as('5');

select throws_ok(
  $$ select * from public.sales_month(pg_temp.a(), '2030-06-15') $$,
  '42501', 'forbidden', 'sem sales.view não lista');

select throws_ok(
  $$ select * from public.sales_month_summary(pg_temp.a(), '2030-06-15') $$,
  '42501', 'forbidden', 'sem sales.view não lê o resumo');

select throws_ok(
  $$ select * from public.ending_sales(pg_temp.a(), pg_temp.today()) $$,
  '42501', 'forbidden', 'sem sales.view não lê os planos acabando');

select pg_temp.act_as('6');

select throws_ok(
  $$ select * from public.sales_month(pg_temp.a(), '2030-06-15') $$,
  '42501', 'forbidden', 'membro inativo não lista');

select throws_ok(
  $$ select * from public.sales_month_summary(pg_temp.a(), '2030-06-15') $$,
  '42501', 'forbidden', 'membro inativo não lê o resumo');

select throws_ok(
  $$ select * from public.ending_sales(pg_temp.a(), pg_temp.today()) $$,
  '42501', 'forbidden', 'membro inativo não lê os planos acabando');

select pg_temp.act_as('8');

select throws_ok(
  $$ select * from public.sales_month(pg_temp.a(), '2030-06-15') $$,
  '42501', 'forbidden', 'usuário da clínica B não lista vendas de A');

select throws_ok(
  $$ select * from public.sales_month_summary(pg_temp.a(), '2030-06-15') $$,
  '42501', 'forbidden', 'usuário da clínica B não lê o resumo de A');

select throws_ok(
  $$ select * from public.ending_sales(pg_temp.a(), pg_temp.today()) $$,
  '42501', 'forbidden', 'usuário da clínica B não lê os planos acabando de A');

-- ===========================================================================
-- Privilégios: só authenticated executa as três
-- ===========================================================================
select ok(
  not has_function_privilege('anon', 'public.sales_month(uuid, date, text, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.sales_month_summary(uuid, date)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.ending_sales(uuid, date)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.sales_month(uuid, date, text, text)',
    'EXECUTE')
  and has_function_privilege('authenticated', 'public.sales_month_summary(uuid, date)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.ending_sales(uuid, date)', 'EXECUTE'),
  'sales_month, sales_month_summary e ending_sales: só authenticated');

-- ===========================================================================
-- sale_installments: as parcelas do painel, sem nome do paciente nem total da venda
-- ===========================================================================
select pg_temp.act_as('1');

select results_eq(
  $$ select n, count, state, amount_cents, due_date
       from public.sale_installments(pg_temp.a(), pg_temp.sid('0101')) $$,
  $$ values (1, 1, 'upcoming'::text, 5000::bigint, '2030-07-01'::date) $$,
  'com sales.finance_view a parcela traz valor e vencimento');

select results_eq(
  $$ select to_jsonb(i) ? 'patient_name' or to_jsonb(i) ? 'total_cents'
       from public.sale_installments(pg_temp.a(), pg_temp.sid('0101')) i $$,
  $$ values (false) $$,
  'a função nunca devolve nome do paciente nem total da venda');

select pg_temp.act_as('2');

select results_eq(
  $$ select n, count, state, amount_cents, due_date
       from public.sale_installments(pg_temp.a(), pg_temp.sid('0101')) $$,
  $$ values (1, 1, 'upcoming'::text, null::bigint, null::date) $$,
  'sem sales.finance_view a parcela vem sem valor e sem vencimento');

select pg_temp.act_as('5');

select throws_ok(
  $$ select * from public.sale_installments(pg_temp.a(), pg_temp.sid('0101')) $$,
  '42501', 'forbidden', 'sem sales.view não lê as parcelas');

select pg_temp.act_as('8');

select throws_ok(
  $$ select * from public.sale_installments(pg_temp.a(), pg_temp.sid('0101')) $$,
  '42501', 'forbidden', 'usuário da clínica B não lê as parcelas de A');

select ok(
  not has_function_privilege('anon', 'public.sale_installments(uuid, uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.sale_installments(uuid, uuid)', 'EXECUTE'),
  'sale_installments: só authenticated');

select * from finish();
rollback;
