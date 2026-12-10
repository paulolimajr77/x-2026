-- Tarefa 1.42-a: o plano mensal é fechado no banco (como o pacote, só ao criar a venda).
--  - o serviço tem de vender plano e a duração (plan_months) tem de ser uma das cadastradas
--    (plan_term_mismatch); sem a mensalidade de 1 mês não há valor cheio;
--  - valor cheio = mensalidade de 1 mês x meses; total = mensalidade da duração x meses;
--    desconto = a diferença; valor da sessão = floor(total / sessões) (plan_price_mismatch);
--  - fim do período = início + meses - 1 dia, início obrigatório (plan_period_mismatch);
--  - sessões entre vezes por semana x semanas completas e x semanas arredondadas para cima
--    (plan_quantity_mismatch);
--  - vale também no insert direto e nada disso muda para o pacote;
--  - isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(28);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a4080000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-408-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b4080000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-408-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-408-%';

insert into auth.users (id, email) values
  ('40800000-0000-4000-8000-000000000001', 'u1@teste408.local'),
  ('40800000-0000-4000-8000-000000000004', 'u4@teste408.local');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.uid, 'administrative', 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = 'Administrador(a)')
  from (values
    ('a4080000-0000-4000-8000-00000000000a'::uuid, '40800000-0000-4000-8000-000000000001'::uuid),
    ('b4080000-0000-4000-8000-00000000000b'::uuid, '40800000-0000-4000-8000-000000000004'::uuid)
  ) as v(org, uid);

insert into public.patients (id, organization_id, full_name) values
  ('f4080000-0000-4000-8000-0000000000a1', 'a4080000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f4080000-0000-4000-8000-0000000000b1', 'b4080000-0000-4000-8000-00000000000b', 'Paciente de B');

-- a1 Plano 2x por semana (1 mês 500 €, 3 meses 480 €/mês, 12 meses 450 €/mês); a2 só pacote;
-- a3 plano sem a mensalidade de 1 mês no cadastro (só 3 meses); b1 plano de B (3 meses 300 €/mês).
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, plan_sessions_per_week) values
  ('e4080000-0000-4000-8000-0000000000a1', 'a4080000-0000-4000-8000-00000000000a', 'Pilates plano', 30, false, false, true, 5000, 2),
  ('e4080000-0000-4000-8000-0000000000a2', 'a4080000-0000-4000-8000-00000000000a', 'Só pacote', 30, false, true, false, 5000, null),
  ('e4080000-0000-4000-8000-0000000000a3', 'a4080000-0000-4000-8000-00000000000a', 'Plano sem 1 mês', 30, false, false, true, 5000, 1),
  ('e4080000-0000-4000-8000-0000000000b1', 'b4080000-0000-4000-8000-00000000000b', 'Plano de B', 30, false, false, true, 5000, 2);
insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents) values
  ('a4080000-0000-4000-8000-00000000000a', 'e4080000-0000-4000-8000-0000000000a1', 1, 50000),
  ('a4080000-0000-4000-8000-00000000000a', 'e4080000-0000-4000-8000-0000000000a1', 3, 48000),
  ('a4080000-0000-4000-8000-00000000000a', 'e4080000-0000-4000-8000-0000000000a1', 12, 45000),
  ('a4080000-0000-4000-8000-00000000000a', 'e4080000-0000-4000-8000-0000000000a3', 3, 40000),
  ('b4080000-0000-4000-8000-00000000000b', 'e4080000-0000-4000-8000-0000000000b1', 1, 35000),
  ('b4080000-0000-4000-8000-00000000000b', 'e4080000-0000-4000-8000-0000000000b1', 3, 30000);
insert into public.service_packs (id, organization_id, service_id, sessions, total_cents, sort) values
  ('b4080000-0000-4000-8000-0000000000a2', 'a4080000-0000-4000-8000-00000000000a', 'e4080000-0000-4000-8000-0000000000a2', 5, 20000, 0);

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '40800000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.svc(p text) returns uuid language sql immutable as $$
  select ('e4080000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.svc(text) to authenticated;

-- Venda de plano; o que vem em p_extra troca o campo do mesmo nome (para montar cada recusa).
create function pg_temp.sale_json(p_req text, p_service text, p_months int, p_start date, p_qty int,
    p_full bigint, p_total bigint, p_extra jsonb default '{}')
returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'client_request_id', ('ce408000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f4080000-0000-4000-8000-0000000000a1',
    'service_id', pg_temp.svc(p_service),
    'kind', 'plan', 'quantity', p_qty, 'plan_months', p_months,
    'period_start', p_start,
    'period_end', ((p_start + make_interval(months => p_months))::date - 1),
    'full_price_cents', p_full, 'discount_cents', p_full - p_total, 'total_cents', p_total,
    'unit_price_cents', p_total / p_qty, 'payment_mode', 'upfront')) || p_extra
$$;
grant execute on function pg_temp.sale_json(text, text, int, date, int, bigint, bigint, jsonb) to authenticated;

create function pg_temp.reg(p_req text, p_service text, p_months int, p_start date, p_qty int,
    p_full bigint, p_total bigint, p_extra jsonb default '{}')
returns uuid language sql as $$
  select public.register_sale('a4080000-0000-4000-8000-00000000000a'::uuid,
    pg_temp.sale_json(p_req, p_service, p_months, p_start, p_qty, p_full, p_total, p_extra),
    jsonb_build_array(jsonb_build_object('amount_cents', p_total, 'due_date', p_start)),
    '[]'::jsonb)
$$;
grant execute on function pg_temp.reg(text, text, int, date, int, bigint, bigint, jsonb) to authenticated;

select pg_temp.act_as('01');
set local role authenticated;

-- ---- o caso certo ----------------------------------------------------------------------------
-- 3 meses a partir de 01/01/2027: 90 dias = 12 semanas completas (13 arredondando): 24 a 26 sessões.
select lives_ok(
  $$ select pg_temp.reg('01', 'a1', 3, '2027-01-01', 25, 150000, 144000) $$,
  '3 meses, 25 sessões, 1.440 € (480 € x 3; cheio 1.500 €): vende');
select lives_ok(
  $$ select pg_temp.reg('02', 'a1', 3, '2027-01-01', 24, 150000, 144000) $$,
  'o mínimo (24 = 2 x 12 semanas completas) vende');
select lives_ok(
  $$ select pg_temp.reg('03', 'a1', 3, '2027-01-01', 26, 150000, 144000) $$,
  'o máximo (26 = 2 x 13 semanas) vende');
-- 12 meses de 450 € com mensalidade cheia de 500 €: cheio 6.000 €, desconto 600 €, total 5.400 €.
select lives_ok(
  $$ select pg_temp.reg('04', 'a1', 12, '2027-01-01', 104, 600000, 540000) $$,
  '12 meses, 104 sessões, 5.400 € (desconto de 600 €): vende');
select lives_ok(
  $$ select pg_temp.reg('05', 'a1', 1, '2027-01-31', 8, 50000, 50000) $$,
  '1 mês a partir de 31/01: o fim é 27/02 (mês curto) e vende');

-- ---- recusas ---------------------------------------------------------------------------------
select throws_like(
  $$ select pg_temp.reg('10', 'a1', 2, '2027-01-01', 17, 100000, 96000) $$,
  '%plan_term_mismatch%', 'duração não cadastrada (2 meses): plan_term_mismatch');
select throws_like(
  $$ select pg_temp.reg('11', 'a2', 3, '2027-01-01', 25, 150000, 144000) $$,
  '%service_not_sold%', 'serviço que não vende plano: service_not_sold (guarda que já existia)');
select throws_like(
  $$ select pg_temp.reg('12', 'a3', 3, '2027-01-01', 13, 120000, 120000) $$,
  '%plan_term_mismatch%', 'serviço sem a mensalidade de 1 mês no cadastro: plan_term_mismatch');
select throws_like(
  $$ select pg_temp.reg('13', 'a1', 3, '2027-01-01', 25, 150000, 100000) $$,
  '%plan_price_mismatch%', 'desconto à mão (total 1.000 € em vez de 1.440 €): plan_price_mismatch');
select throws_like(
  $$ select pg_temp.reg('14', 'a1', 3, '2027-01-01', 25, 150000, 143999) $$,
  '%plan_price_mismatch%', 'um centavo abaixo do total: plan_price_mismatch');
select throws_like(
  $$ select pg_temp.reg('15', 'a1', 3, '2027-01-01', 25, 150000, 144001) $$,
  '%plan_price_mismatch%', 'um centavo acima do total: plan_price_mismatch');
select throws_like(
  $$ select pg_temp.reg('16', 'a1', 3, '2027-01-01', 25, 144000, 144000) $$,
  '%plan_price_mismatch%', 'valor cheio sem o desconto da duração: plan_price_mismatch');
select throws_like(
  $$ select pg_temp.reg('17', 'a1', 12, '2027-01-01', 104, 600000, 400000) $$,
  '%plan_price_mismatch%', '12 meses com 2.000 € de desconto à mão: plan_price_mismatch');
select throws_like(
  $$ select pg_temp.reg('18', 'a1', 3, '2027-01-01', 25, 150000, 144000, '{"unit_price_cents": 6000}') $$,
  '%plan_price_mismatch%', 'valor da sessão diferente de floor(total / sessões): plan_price_mismatch');
select throws_like(
  $$ select pg_temp.reg('20', 'a1', 3, '2027-01-01', 25, 150000, 144000, '{"period_end": "2027-03-30"}') $$,
  '%plan_period_mismatch%', 'fim um dia antes do certo: plan_period_mismatch');
select throws_like(
  $$ select pg_temp.reg('21', 'a1', 3, '2027-01-01', 25, 150000, 144000, '{"period_end": "2027-04-01"}') $$,
  '%plan_period_mismatch%', 'fim um dia depois do certo: plan_period_mismatch');
select throws_like(
  $$ select pg_temp.reg('22', 'a1', 1, '2027-01-31', 8, 50000, 50000, '{"period_end": "2027-02-28"}') $$,
  '%plan_period_mismatch%', 'mês curto: 28/02 não é o fim certo de 31/01 + 1 mês: plan_period_mismatch');
select throws_like(
  $$ select pg_temp.reg('24', 'a1', 3, '2027-01-01', 23, 150000, 144000) $$,
  '%plan_quantity_mismatch%', '23 sessões (abaixo de 2 x 12 semanas): plan_quantity_mismatch');
select throws_like(
  $$ select pg_temp.reg('25', 'a1', 3, '2027-01-01', 27, 150000, 144000) $$,
  '%plan_quantity_mismatch%', '27 sessões (acima de 2 x 13 semanas): plan_quantity_mismatch');
select throws_like(
  $$ select pg_temp.reg('26', 'a1', 3, '2027-01-01', 999, 150000, 144000) $$,
  '%plan_quantity_mismatch%', '999 sessões: plan_quantity_mismatch');
select throws_like(
  $$ select pg_temp.reg('27', 'a1', 3, '2027-01-01', 25, 150000, 144000, '{"service_pack_id": "b4080000-0000-4000-8000-0000000000a2"}') $$,
  '%pack_mismatch%', 'plano com pack: pack_mismatch (como antes)');

-- Insert direto na tabela também é recusado (o gatilho vale para qualquer caminho).
reset role;
select throws_like(
  $$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity, plan_months,
         period_start, period_end, full_price_cents, discount_cents, total_cents, unit_price_cents,
         payment_mode, sold_on, client_request_id)
     values ('a4080000-0000-4000-8000-00000000000a', 'f4080000-0000-4000-8000-0000000000a1',
         pg_temp.svc('a1'), 'plan', 25, 3, '2027-01-01', '2027-03-31', 150000, 100000, 50000, 2000,
         'upfront', '2030-06-03', 'ce408000-0000-4000-8000-0000000000f1') $$,
  '%plan_price_mismatch%', 'o insert direto na tabela também é recusado');
select lives_ok(
  $$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity, plan_months,
         period_start, period_end, full_price_cents, discount_cents, total_cents, unit_price_cents,
         payment_mode, sold_on, client_request_id)
     values ('a4080000-0000-4000-8000-00000000000a', 'f4080000-0000-4000-8000-0000000000a1',
         pg_temp.svc('a1'), 'plan', 25, 3, '2027-01-01', '2027-03-31', 150000, 6000, 144000, 5760,
         'upfront', '2030-06-03', 'ce408000-0000-4000-8000-0000000000f2') $$,
  'o insert direto certo passa');

-- Pacote não muda: continua preso ao pack.
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.register_sale('a4080000-0000-4000-8000-00000000000a',
       jsonb_build_object('client_request_id', 'ce408000-0000-4000-8000-0000000000e1',
         'patient_id', 'f4080000-0000-4000-8000-0000000000a1', 'service_id', pg_temp.svc('a2'),
         'kind', 'package', 'quantity', 5, 'full_price_cents', 20000, 'discount_cents', 0,
         'total_cents', 20000, 'unit_price_cents', 4000, 'payment_mode', 'per_session',
         'service_pack_id', 'b4080000-0000-4000-8000-0000000000a2'), '[]', '[]') $$,
  'venda de pacote com pack segue vendendo');

-- ---- isolamento A x B -------------------------------------------------------------------------
select throws_like(
  $$ select public.register_sale('a4080000-0000-4000-8000-00000000000a',
       pg_temp.sale_json('30', 'b1', 3, '2027-01-01', 25, 105000, 90000),
       '[{"amount_cents": 90000, "due_date": "2027-01-01"}]', '[]') $$,
  '%plan_term_mismatch%', 'serviço e durações de B não valem numa venda de A: plan_term_mismatch');
select throws_ok(
  $$ select public.register_sale('b4080000-0000-4000-8000-00000000000b',
       pg_temp.sale_json('31', 'a1', 3, '2027-01-01', 25, 150000, 144000),
       '[{"amount_cents": 144000, "due_date": "2027-01-01"}]', '[]') $$,
  null, null, 'o administrador de A não vende na clínica B');
reset role;
select is(
  (select count(*)::int from public.sales where organization_id = 'b4080000-0000-4000-8000-00000000000b'),
  0, 'nenhuma venda foi gravada na clínica B');
select is(
  (select count(*)::int from public.sales where organization_id = 'a4080000-0000-4000-8000-00000000000a'
      and kind = 'plan'),
  6, 'só as 6 vendas certas ficaram na clínica A (5 pelo register_sale e o insert direto)');

select * from finish();
rollback;
