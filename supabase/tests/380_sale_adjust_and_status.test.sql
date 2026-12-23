-- Tarefa 1.29: situação da venda numa função só (app.sale_payment_status), usada pela lista de
-- vendas e pela ficha (public.patient_sales); ajuste de total e de sessões pelo painel da venda
-- (public.adjust_sale) com justificativa e histórico; registro das impressões da ficha
-- (public.record_print). Inclui isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(61);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3800000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-380-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b3800000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-380-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-380-%';

insert into auth.users (id, email)
select ('38000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste380.local'
  from unnest(array['1', '2', '3', '4', '5', '6', '7', '8']) as n;

-- 2 edita venda sem ver valores; 3 só vê vendas; 4 vê pacientes sem vendas.
insert into public.roles (id, organization_id, name) values
  ('c3800000-0000-4000-8000-000000000002', 'a3800000-0000-4000-8000-00000000000a', 'Edita sem dinheiro'),
  ('c3800000-0000-4000-8000-000000000003', 'a3800000-0000-4000-8000-00000000000a', 'Só vê vendas'),
  ('c3800000-0000-4000-8000-000000000004', 'a3800000-0000-4000-8000-00000000000a', 'Sem vendas'),
  ('c3800000-0000-4000-8000-000000000006', 'a3800000-0000-4000-8000-00000000000a', 'Agenda sem histórico'),
  ('c3800000-0000-4000-8000-000000000007', 'a3800000-0000-4000-8000-00000000000a', 'Só os meus');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c3800000-0000-4000-8000-000000000002', 'a3800000-0000-4000-8000-00000000000a', 'sales.view', null),
  ('c3800000-0000-4000-8000-000000000002', 'a3800000-0000-4000-8000-00000000000a', 'sales.edit', null),
  ('c3800000-0000-4000-8000-000000000002', 'a3800000-0000-4000-8000-00000000000a', 'patients.view', 'team'),
  ('c3800000-0000-4000-8000-000000000003', 'a3800000-0000-4000-8000-00000000000a', 'sales.view', null),
  ('c3800000-0000-4000-8000-000000000003', 'a3800000-0000-4000-8000-00000000000a', 'sales.finance_view', null),
  ('c3800000-0000-4000-8000-000000000003', 'a3800000-0000-4000-8000-00000000000a', 'patients.view', 'team'),
  ('c3800000-0000-4000-8000-000000000004', 'a3800000-0000-4000-8000-00000000000a', 'patients.view', 'team'),
  -- 6 vê a agenda e o paciente, mas não o histórico de atendimentos nem o financeiro dele.
  ('c3800000-0000-4000-8000-000000000006', 'a3800000-0000-4000-8000-00000000000a', 'agenda.view', 'team'),
  ('c3800000-0000-4000-8000-000000000006', 'a3800000-0000-4000-8000-00000000000a', 'patients.view', 'team'),
  ('c3800000-0000-4000-8000-000000000006', 'a3800000-0000-4000-8000-00000000000a', 'finance.view', null),
  -- 7 vê tudo da ficha, mas só dos próprios pacientes.
  ('c3800000-0000-4000-8000-000000000007', 'a3800000-0000-4000-8000-00000000000a', 'patients.view', 'own'),
  ('c3800000-0000-4000-8000-000000000007', 'a3800000-0000-4000-8000-00000000000a', 'sales.view', null),
  ('c3800000-0000-4000-8000-000000000007', 'a3800000-0000-4000-8000-00000000000a', 'agenda.view', 'team'),
  ('c3800000-0000-4000-8000-000000000007', 'a3800000-0000-4000-8000-00000000000a', 'patients.appointments_view', null);

-- 1 admin A; 5 profissional de A; 8 admin B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('38000000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3800000-0000-4000-8000-00000000000a'::uuid, '1', 'administrative', 'Administrador(a)'),
    ('a3800000-0000-4000-8000-00000000000a'::uuid, '2', 'administrative', 'Edita sem dinheiro'),
    ('a3800000-0000-4000-8000-00000000000a'::uuid, '3', 'administrative', 'Só vê vendas'),
    ('a3800000-0000-4000-8000-00000000000a'::uuid, '4', 'administrative', 'Sem vendas'),
    ('a3800000-0000-4000-8000-00000000000a'::uuid, '5', 'health_professional', 'Profissional'),
    ('a3800000-0000-4000-8000-00000000000a'::uuid, '6', 'administrative', 'Agenda sem histórico'),
    ('a3800000-0000-4000-8000-00000000000a'::uuid, '7', 'administrative', 'Só os meus'),
    ('b3800000-0000-4000-8000-00000000000b'::uuid, '8', 'administrative', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3800000-0000-4000-8000-0000000000a1', 'a3800000-0000-4000-8000-00000000000a', 'Ana Ficha'),
  ('f3800000-0000-4000-8000-0000000000b1', 'b3800000-0000-4000-8000-00000000000b', 'Paciente de B');

insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, plan_sessions_per_week) values
  ('e3800000-0000-4000-8000-0000000000a1', 'a3800000-0000-4000-8000-00000000000a', 'Fisio', 30, true, true, false, 2000, null),
  ('e3800000-0000-4000-8000-0000000000a2', 'a3800000-0000-4000-8000-00000000000a', 'Plano', 30, true, false, true, 2000, 2),
  ('e3800000-0000-4000-8000-0000000000b1', 'b3800000-0000-4000-8000-00000000000b', 'Serviço B', 30, true, true, false, 2000, null);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '38000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3800000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3800000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.sid(p text) returns uuid language sql immutable as $$
  select ('d3800000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('38000000-0000-4000-8000-00000000000' || p)::uuid
$$;
-- Versão da venda vista pela tela (lida como dono, sem depender da RLS de quem chama).
create function pg_temp.ver(p text) returns timestamptz language sql stable security definer as $$
  select s.updated_at from public.sales s where s.id = ('d3800000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.sid(text),
  pg_temp.u(text), pg_temp.ver(text) to authenticated;

insert into public.sales (
  id, organization_id, patient_id, service_id, kind, quantity, plan_months, period_start,
  period_end, full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
  sold_on, client_request_id, cancelled_at, cancel_reason)
values
  -- 01 paga: o único lançamento está pago.
  (pg_temp.sid('01'), pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1',
   'e3800000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null,
   10000, 0, 10000, 2000, 'upfront', '2030-06-01', gen_random_uuid(), null, null),
  -- 02 em aberto: 40 € pagos e 60 € pendentes; 2 sessões usadas e 1 agendada.
  (pg_temp.sid('02'), pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1',
   'e3800000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null,
   11000, 1000, 10000, 2000, 'installments', '2030-06-02', gen_random_uuid(), null, null),
  -- 03 por atendimento, sem pendente: paga.
  (pg_temp.sid('03'), pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1',
   'e3800000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null,
   10000, 0, 10000, 2000, 'per_session', '2030-06-03', gen_random_uuid(), null, null),
  -- 04 cancelada, com um pendente que sobrou.
  (pg_temp.sid('04'), pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1',
   'e3800000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null,
   10000, 0, 10000, 2000, 'upfront', '2030-06-04', gen_random_uuid(), '2030-06-05 10:00+00', 'teste'),
  -- 05 por atendimento: 1 sessão paga (20 €) e 1 pendente (20 €).
  (pg_temp.sid('05'), pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1',
   'e3800000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null,
   10000, 0, 10000, 2000, 'per_session', '2030-06-05', gen_random_uuid(), null, null),
  -- 06 plano: o ajuste só muda o total.
  (pg_temp.sid('06'), pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1',
   'e3800000-0000-4000-8000-0000000000a2', 'plan', 8, 1, '2030-06-01', '2030-06-30',
   8000, 0, 8000, 1000, 'upfront', '2030-06-06', gen_random_uuid(), null, null),
  -- 91 de B.
  (pg_temp.sid('91'), pg_temp.b(), 'f3800000-0000-4000-8000-0000000000b1',
   'e3800000-0000-4000-8000-0000000000b1', 'package', 3, null, null, null,
   6000, 0, 6000, 2000, 'upfront', '2030-06-01', gen_random_uuid(), null, null);

create function pg_temp.cat(p_org uuid) returns uuid language sql stable as $$
  select c.id from public.finance_categories c
   where c.organization_id = p_org and c.kind = 'income' and c.default_key = 'sales'
$$;

insert into public.finance_entries (
  organization_id, kind, description, amount_cents, due_date, category_id, status, paid_at,
  patient_id, sale_id)
values
  (pg_temp.a(), 'income', 'Fisio', 10000, '2030-06-01', pg_temp.cat(pg_temp.a()), 'paid', now(),
   'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('01')),
  (pg_temp.a(), 'income', 'Fisio 1/2', 4000, '2030-06-02', pg_temp.cat(pg_temp.a()), 'paid', now(),
   'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('02')),
  (pg_temp.a(), 'income', 'Fisio 2/2', 6000, '2030-07-02', pg_temp.cat(pg_temp.a()), 'pending', null,
   'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('02')),
  (pg_temp.a(), 'income', 'Fisio', 10000, '2030-06-04', pg_temp.cat(pg_temp.a()), 'pending', null,
   'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('04')),
  -- 05: além das sessões (lançadas pelos atendimentos abaixo), uma taxa à mão paga e outra
  -- pendente: o ajuste da venda por atendimento não as conta nem as reescreve.
  (pg_temp.a(), 'income', 'Taxa de material', 3000, '2030-06-05', pg_temp.cat(pg_temp.a()), 'paid', now(),
   'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('05')),
  (pg_temp.a(), 'income', 'Taxa de material 2', 5000, '2030-06-06', pg_temp.cat(pg_temp.a()), 'pending', null,
   'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('05')),
  (pg_temp.a(), 'income', 'Fisio', 4000, '2030-06-06', pg_temp.cat(pg_temp.a()), 'pending', null,
   'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('06'));

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
values
  (pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1', 'e3800000-0000-4000-8000-0000000000a1',
   pg_temp.u('5'), '2030-06-03 09:00+00', 30, 'package', 'done', pg_temp.sid('02')),
  (pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1', 'e3800000-0000-4000-8000-0000000000a1',
   pg_temp.u('5'), '2030-06-10 09:00+00', 30, 'package', 'done', pg_temp.sid('02')),
  (pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1', 'e3800000-0000-4000-8000-0000000000a1',
   pg_temp.u('5'), '2030-06-17 09:00+00', 30, 'package', 'scheduled', pg_temp.sid('02')),
  -- 05 por atendimento: cada atendimento lança a sua sessão (20 €); a primeira é paga.
  (pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1', 'e3800000-0000-4000-8000-0000000000a1',
   pg_temp.u('5'), '2030-06-05 09:00+00', 30, 'package', 'done', pg_temp.sid('05')),
  (pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1', 'e3800000-0000-4000-8000-0000000000a1',
   pg_temp.u('5'), '2030-06-12 09:00+00', 30, 'package', 'scheduled', pg_temp.sid('05'));
update public.finance_entries e set status = 'paid', paid_at = now()
 where e.sale_id = pg_temp.sid('05') and e.appointment_id is not null
   and e.due_date = '2030-06-05';

-- ---------------------------------------------------------------------------
-- 1. Situação da venda: uma função só
-- ---------------------------------------------------------------------------
select has_function('app', 'sale_payment_status', array['uuid', 'uuid'],
  'app.sale_payment_status existe');
select is(app.sale_payment_status(pg_temp.a(), pg_temp.sid('01')), 'paid', 'tudo pago: paid');
select is(app.sale_payment_status(pg_temp.a(), pg_temp.sid('02')), 'open', 'com pendente: open');
select is(app.sale_payment_status(pg_temp.a(), pg_temp.sid('03')), 'paid',
  'por atendimento sem pendente: paid');
select is(app.sale_payment_status(pg_temp.a(), pg_temp.sid('04')), 'cancelled', 'cancelada: cancelled');
select is(app.sale_payment_status(pg_temp.b(), pg_temp.sid('01')), null::text,
  'venda de outra clínica não tem situação');

select pg_temp.act_as('1');
set local role authenticated;

-- A função não é chamável pela sessão: o que a lista e a ficha devolvem é comparado como dono.
create temp table listed as select m.sale_id, m.status from public.sales_month(pg_temp.a(), '2030-06-01') m;
create temp table charted as
  select p.sale_id, p.status from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1') p;
reset role;
select is(
  (select count(*)::integer from listed m
    where m.status is distinct from app.sale_payment_status(pg_temp.a(), m.sale_id)),
  0, 'a lista de vendas usa a mesma situação');
select is(
  (select count(*)::integer from charted p
    where p.status is distinct from app.sale_payment_status(pg_temp.a(), p.sale_id)),
  0, 'a ficha usa a mesma situação');
set local role authenticated;
select is(
  (select array_agg(p.status order by p.sold_on)
     from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1') p),
  array['paid', 'open', 'paid', 'cancelled', 'open', 'open'],
  'ficha: paga, em aberto, paga, cancelada, em aberto, em aberto');
select is(
  (select p.total_cents from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1') p
    where p.sale_id = pg_temp.sid('02')),
  10000::bigint, 'com sales.finance_view sai o total');
select is(
  (select p.open_cents from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1') p
    where p.sale_id = pg_temp.sid('02')),
  6000::bigint, 'e o que falta receber');
select is(
  (select p.remaining from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1') p
    where p.sale_id = pg_temp.sid('02')),
  3, 'restantes = 5 - 2 usadas');

select pg_temp.act_as('2');
select is(
  (select count(*)::integer from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1') p
    where p.total_cents is not null or p.open_cents is not null),
  0, 'sem sales.finance_view a ficha vem sem dinheiro');
select is(
  (select count(*)::integer from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1')),
  6, 'mas as linhas continuam');

select pg_temp.act_as('4');
select throws_like(
  $$select * from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1')$$,
  '%forbidden%', 'sem sales.view a ficha não lê vendas');

select pg_temp.act_as('8');
select throws_like(
  $$select * from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1')$$,
  '%forbidden%', 'admin de B não lê vendas de A');
select is(
  (select count(*)::integer from public.patient_sales(pg_temp.b(), 'f3800000-0000-4000-8000-0000000000a1')),
  0, 'paciente de A pedido pela clínica B: nada');

-- ---------------------------------------------------------------------------
-- 2. Ajuste da venda: recusas
-- ---------------------------------------------------------------------------
select has_function('public', 'adjust_sale',
  array['uuid', 'uuid', 'bigint', 'integer', 'text', 'timestamp with time zone'],
  'public.adjust_sale existe');

select pg_temp.act_as('3');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), 12000, null, 'Desconto novo', pg_temp.ver('02'))$$,
  '%forbidden%', 'sem sales.edit não ajusta');

select pg_temp.act_as('2');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), 12000, null, 'Desconto novo', pg_temp.ver('02'))$$,
  '%forbidden%', 'sem sales.finance_view não muda o total');

select pg_temp.act_as('1');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), 12000, null, '  ', pg_temp.ver('02'))$$,
  '%reason_required%', 'sem justificativa não grava');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), 3000, null, 'Total menor', pg_temp.ver('02'))$$,
  '%total_below_received%', 'total abaixo do recebido é recusado');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), null, 2, 'Menos sessões', pg_temp.ver('02'))$$,
  '%quantity_below_used%', 'sessões abaixo das usadas e agendadas é recusado');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), 12000, null, 'Total novo', '2000-01-01')$$,
  '%sale_changed%', 'versão velha é recusada');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), 10000, 5, 'Nada muda', pg_temp.ver('02'))$$,
  '%nothing_to_change%', 'sem mudança não grava');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('04'), 12000, null, 'Cancelada', pg_temp.ver('04'))$$,
  '%sale_cancelled%', 'venda cancelada não se ajusta');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('06'), null, 10, 'Mais sessões', pg_temp.ver('06'))$$,
  '%plan_quantity_locked%', 'no plano só o total muda');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), null, 0, 'Zero sessões', pg_temp.ver('02'))$$,
  '%invalid_quantity%', 'zero sessões é recusado');

select pg_temp.act_as('8');
select throws_like(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), 12000, null, 'De fora', pg_temp.ver('02'))$$,
  '%forbidden%', 'admin de B não ajusta venda de A');
select throws_like(
  $$select public.adjust_sale(pg_temp.b(), pg_temp.sid('02'), 12000, null, 'De fora', pg_temp.ver('02'))$$,
  '%sale_not_found%', 'nem pela própria clínica com o id de A');

-- ---------------------------------------------------------------------------
-- 3. Ajuste da venda: o que grava
-- ---------------------------------------------------------------------------
select pg_temp.act_as('1');
select lives_ok(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), 12000, null, 'Sessão extra combinada', pg_temp.ver('02'))$$,
  'administrador ajusta o total com justificativa');

reset role;
select is((select total_cents from public.sales where id = pg_temp.sid('02')), 12000::bigint,
  'o total da venda muda');
select is((select full_price_cents - discount_cents from public.sales where id = pg_temp.sid('02')),
  12000::bigint, 'valor cheio acompanha (desconto mantido)');
select is(
  (select sum(amount_cents)::bigint from public.finance_entries
    where sale_id = pg_temp.sid('02') and status = 'pending'),
  8000::bigint, 'o que falta pagar passa a 120 - 40 recebidos');
select is(
  (select sum(amount_cents)::bigint from public.finance_entries
    where sale_id = pg_temp.sid('02') and status = 'paid'),
  4000::bigint, 'o recebido não muda');
select is(
  (select row(a.kind, a.actor_user_id, (a.before->>'total_cents')::bigint, (a.after->>'total_cents')::bigint, a.reason)::text
     from public.sale_adjustments a where a.sale_id = pg_temp.sid('02')),
  row('price', pg_temp.u('1'), 10000::bigint, 12000::bigint, 'Sessão extra combinada')::text,
  'o histórico guarda autor real, antes, depois e justificativa');

select pg_temp.act_as('2');
set local role authenticated;
select lives_ok(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('02'), null, 8, 'Mais 3 sessões de cortesia', pg_temp.ver('02'))$$,
  'quem edita venda sem ver valores muda as sessões');
reset role;
select is((select quantity from public.sales where id = pg_temp.sid('02')), 8, 'sessões passam a 8');
select is((select total_cents from public.sales where id = pg_temp.sid('02')), 12000::bigint,
  'o total fica');
select is(
  (select row(a.actor_user_id, (a.before->>'quantity')::int, (a.after->>'quantity')::int)::text
     from public.sale_adjustments a where a.sale_id = pg_temp.sid('02') and a.kind = 'quantity'),
  row(pg_temp.u('2'), 5, 8)::text, 'histórico da quantidade com o autor');

-- Por atendimento: mais sessões mantêm o valor de cada uma; o total acompanha.
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('05'), null, 6, 'Mais uma sessão', pg_temp.ver('05'))$$,
  'venda por atendimento aceita mais sessões');
reset role;
select is((select row(quantity, unit_price_cents, total_cents)::text from public.sales where id = pg_temp.sid('05')),
  row(6, 2000::bigint, 12000::bigint)::text, 'por atendimento: 6 sessões de 20 € = 120 €');
select is(
  (select amount_cents from public.finance_entries
    where sale_id = pg_temp.sid('05') and description = 'Taxa de material 2'),
  5000::bigint, 'a taxa pendente lançada à mão não é reescrita');

select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$select public.adjust_sale(pg_temp.a(), pg_temp.sid('05'), 14000, null, 'Valor novo das sessões', pg_temp.ver('05'))$$,
  'venda por atendimento aceita total novo');
reset role;
select is(
  (select row(s.unit_price_cents, s.total_cents)::text from public.sales s where s.id = pg_temp.sid('05')),
  row(2400::bigint, 14000::bigint)::text,
  'sessões não pagas: (140 - 20 recebidos na sessão) / 5 = 24 €; a taxa paga não conta como sessão');
select is(
  (select array_agg(amount_cents order by appointment_id is null, amount_cents)
     from public.finance_entries where sale_id = pg_temp.sid('05') and status = 'pending'),
  array[2400, 5000]::bigint[], 'a sessão pendente passa a 24 €; a taxa pendente fica 50 €');

-- O histórico continua só de acréscimo.
select throws_like(
  $$update public.sale_adjustments set reason = 'outra coisa' where sale_id = pg_temp.sid('02')$$,
  '%append_only%', 'histórico não se altera');

-- As parcelas trazem o id do lançamento (o painel abre o lançamento e recebe a próxima).
select pg_temp.act_as('1');
set local role authenticated;
select is(
  (select array_agg(i.entry_id order by i.entry_id)
     from public.sale_installments(pg_temp.a(), pg_temp.sid('02')) i),
  (select array_agg(e.id order by e.id) from public.finance_entries e where e.sale_id = pg_temp.sid('02')),
  'parcelas da venda com o id de cada lançamento');
reset role;

-- Parcela presa a uma venda só nasce pela venda (registrar ou ajustar): pela API (insert direto ou
-- create_finance_entries, que roda como quem chama) é recusada, seja qual for o paciente ou a venda.
insert into public.patients (id, organization_id, full_name) values
  ('f3800000-0000-4000-8000-0000000000a2', 'a3800000-0000-4000-8000-00000000000a', 'Outro Paciente');
select pg_temp.act_as('1');
set local role authenticated;
select throws_like(
  $$insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
      category_id, patient_id, sale_id)
    values (pg_temp.a(), 'income', 'Sessão extra', 1500, '2030-07-10',
      (select c.id from public.finance_categories c where c.organization_id = pg_temp.a()
        and c.kind = 'income' and c.default_key = 'sales'),
      'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('01'))$$,
  '%sale_entry_locked%', 'lançamento novo ligado à venda do mesmo paciente é recusado pela API');
select throws_like(
  $$insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
      category_id, patient_id, sale_id)
    values (pg_temp.a(), 'income', 'Sessão extra', 1500, '2030-07-10',
      (select c.id from public.finance_categories c where c.organization_id = pg_temp.a()
        and c.kind = 'income' and c.default_key = 'sales'),
      'f3800000-0000-4000-8000-0000000000a2', pg_temp.sid('01'))$$,
  '%sale_entry_locked%', 'lançamento de outro paciente também não entra na venda');
select throws_like(
  $$insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
      category_id, patient_id, sale_id)
    values (pg_temp.a(), 'income', 'Sessão extra', 1500, '2030-07-10',
      (select c.id from public.finance_categories c where c.organization_id = pg_temp.a()
        and c.kind = 'income' and c.default_key = 'sales'),
      'f3800000-0000-4000-8000-0000000000a1', pg_temp.sid('04'))$$,
  '%sale_entry_locked%', 'venda cancelada não recebe lançamento novo');
select throws_like(
  $$select public.create_finance_entries(pg_temp.a(),
     jsonb_build_array(jsonb_build_object('kind', 'income', 'description', 'Pela tela',
       'amount_cents', 900, 'due_date', '2030-07-11',
       'category_id', (select c.id from public.finance_categories c where c.organization_id = pg_temp.a()
          and c.kind = 'income' and c.default_key = 'sales'),
       'patient_id', 'f3800000-0000-4000-8000-0000000000a1', 'sale_id', pg_temp.sid('01'))),
     'ce380000-0000-4000-8000-000000000001')$$,
  '%sale_entry_locked%', 'create_finance_entries recusa a venda ligada');
select is(
  (select count(*)::integer from public.finance_entries e
    where e.client_request_id = 'ce380000-0000-4000-8000-000000000001'),
  0, 'e nada é gravado');
reset role;

-- ---------------------------------------------------------------------------
-- 4. Impressão registrada
-- ---------------------------------------------------------------------------
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$select public.record_print(pg_temp.a(), 'patient.sales', 'f3800000-0000-4000-8000-0000000000a1')$$,
  'imprimir o relatório de vendas fica registrado');
reset role;
select is(
  (select count(*)::integer from app.audit_log l
    where l.organization_id = pg_temp.a() and l.action = 'print'
      and l.actor_user_id = pg_temp.u('1')
      and l.metadata->>'event' = 'patient.sales'
      and l.patient_id = 'f3800000-0000-4000-8000-0000000000a1'),
  1, 'registro com autor, paciente e o que foi impresso');

select pg_temp.act_as('4');
set local role authenticated;
select throws_like(
  $$select public.record_print(pg_temp.a(), 'patient.sales', 'f3800000-0000-4000-8000-0000000000a1')$$,
  '%forbidden%', 'sem sales.view não imprime vendas');
-- A impressão exige as mesmas permissões da aba (achado da revisão cega).
select pg_temp.act_as('6');
select throws_like(
  $$select public.record_print(pg_temp.a(), 'patient.appointments', 'f3800000-0000-4000-8000-0000000000a1')$$,
  '%forbidden%', 'sem patients.appointments_view não imprime os atendimentos (a aba não aparece)');
select throws_like(
  $$select public.record_print(pg_temp.a(), 'patient.finance', 'f3800000-0000-4000-8000-0000000000a1')$$,
  '%forbidden%', 'sem patients.finance_view não imprime o extrato (a aba não aparece)');
-- "Só os meus": paciente de outra pessoa não sai na ficha nem na impressão.
select pg_temp.act_as('7');
select is(
  (select count(*)::integer from public.patient_sales(pg_temp.a(), 'f3800000-0000-4000-8000-0000000000a1')),
  0, '"só os meus": vendas de paciente alheio não saem');
select throws_like(
  $$select public.record_print(pg_temp.a(), 'patient.appointments', 'f3800000-0000-4000-8000-0000000000a1')$$,
  '%not_found%', '"só os meus": paciente alheio não é impresso');
select pg_temp.act_as('8');
select throws_like(
  $$select public.record_print(pg_temp.b(), 'sale', pg_temp.sid('02'))$$,
  '%not_found%', 'id de outra clínica não é impresso');

select * from finish();
rollback;
