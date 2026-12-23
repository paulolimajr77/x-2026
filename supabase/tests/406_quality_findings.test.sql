-- Tarefa 1.41 (achados do levantamento de qualidade): o que é do banco.
--  1. Trocar só o profissional de um avulso com preço alterado e justificativa: aceito, e o preço, a
--     justificativa e quem/quando mudou o preço ficam como estavam.
--  4. Parcela de venda e valor recebido: o valor da parcela só muda e a parcela só some pelo ajuste ou
--     cancelamento da venda (sale_entry_locked); lançamento pago não muda de valor (paid_entry_locked);
--     avulso pendente continua livre; reopen_entry pede motivo e respeita o prazo da clínica
--     (org_settings.entry_reopen_days, mudado por set_entry_reopen_days); Administrador reabre fora do prazo.
--  5. public.save_business_hours grava os 7 dias numa transação só.
-- Isolamento A x B em cada pedaço; um perfil que LÊ a linha e não tem a permissão em cada recusa.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(105);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack é do 392.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a4060000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-406-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b4060000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-406-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-406-%';

insert into auth.users (id, email)
select ('40600000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste406.local'
  from unnest(array['1', '2', '3', '4', '5', '6', '7', '8']) as n;

-- 2 financeiro (edita e apaga lançamento, sem ser Administrador); 3 só vê o financeiro e os horários;
-- 7 configura as formas de pagamento.
insert into public.roles (id, organization_id, name) values
  ('c4060000-0000-4000-8000-000000000002', 'a4060000-0000-4000-8000-00000000000a', 'Financeiro'),
  ('c4060000-0000-4000-8000-000000000003', 'a4060000-0000-4000-8000-00000000000a', 'Só vê'),
  ('c4060000-0000-4000-8000-000000000007', 'a4060000-0000-4000-8000-00000000000a', 'Pagamentos');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c4060000-0000-4000-8000-000000000002', 'a4060000-0000-4000-8000-00000000000a', 'finance.view', null),
  ('c4060000-0000-4000-8000-000000000002', 'a4060000-0000-4000-8000-00000000000a', 'finance.create', null),
  ('c4060000-0000-4000-8000-000000000002', 'a4060000-0000-4000-8000-00000000000a', 'finance.edit', null),
  ('c4060000-0000-4000-8000-000000000002', 'a4060000-0000-4000-8000-00000000000a', 'finance.delete', null),
  ('c4060000-0000-4000-8000-000000000003', 'a4060000-0000-4000-8000-00000000000a', 'finance.view', null),
  ('c4060000-0000-4000-8000-000000000003', 'a4060000-0000-4000-8000-00000000000a', 'clinic_settings.hours_view', null),
  ('c4060000-0000-4000-8000-000000000007', 'a4060000-0000-4000-8000-00000000000a', 'clinic_settings.payment_methods_view', null),
  ('c4060000-0000-4000-8000-000000000007', 'a4060000-0000-4000-8000-00000000000a', 'clinic_settings.payment_methods_edit', null);

-- 1 admin A; 2 financeiro; 3 só vê; 4, 5 e 6 profissionais de A; 7 pagamentos; 8 admin B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('40600000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a4060000-0000-4000-8000-00000000000a'::uuid, '1', 'administrative', 'Administrador(a)'),
    ('a4060000-0000-4000-8000-00000000000a'::uuid, '2', 'administrative', 'Financeiro'),
    ('a4060000-0000-4000-8000-00000000000a'::uuid, '3', 'administrative', 'Só vê'),
    ('a4060000-0000-4000-8000-00000000000a'::uuid, '4', 'health_professional', 'Profissional'),
    ('a4060000-0000-4000-8000-00000000000a'::uuid, '5', 'health_professional', 'Profissional'),
    ('a4060000-0000-4000-8000-00000000000a'::uuid, '6', 'health_professional', 'Profissional'),
    ('a4060000-0000-4000-8000-00000000000a'::uuid, '7', 'administrative', 'Pagamentos'),
    ('b4060000-0000-4000-8000-00000000000b'::uuid, '8', 'administrative', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f4060000-0000-4000-8000-0000000000a1', 'a4060000-0000-4000-8000-00000000000a', 'Ana Ficha'),
  ('f4060000-0000-4000-8000-0000000000b1', 'b4060000-0000-4000-8000-00000000000b', 'Paciente de B');

insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e4060000-0000-4000-8000-0000000000a1', 'a4060000-0000-4000-8000-00000000000a', 'Fisio', 30, true, true, false, 5000),
  ('e4060000-0000-4000-8000-0000000000b1', 'b4060000-0000-4000-8000-00000000000b', 'Fisio B', 30, true, true, false, 9000);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '40600000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a4060000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b4060000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('40600000-0000-4000-8000-00000000000' || p)::uuid
$$;
create function pg_temp.sid(p text) returns uuid language sql immutable as $$
  select ('d4060000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.eid(p text) returns uuid language sql immutable as $$
  select ('ee406000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.xid(p text) returns uuid language sql immutable as $$
  select ('aa406000-0000-4000-8000-0000000000' || p)::uuid
$$;
-- Versões vistas pela tela (lidas como dono, sem depender da RLS de quem chama).
create function pg_temp.sver(p text) returns timestamptz language sql stable security definer as $$
  select s.updated_at from public.sales s where s.id = pg_temp.sid(p)
$$;
create function pg_temp.ever(p text) returns timestamptz language sql stable security definer as $$
  select e.updated_at from public.finance_entries e where e.id = pg_temp.eid(p)
$$;
create function pg_temp.cat(p_org uuid) returns uuid language sql stable as $$
  select c.id from public.finance_categories c
   where c.organization_id = p_org and c.kind = 'income' and c.default_key = 'sales'
$$;
-- Os 7 dias de uma semana de horários: segunda e quarta com os horários pedidos; terça, quinta e
-- sexta 08:00-18:00; sábado 09:00-13:00; domingo fechado.
create function pg_temp.week(p_open1 text, p_close1 text, p_open3 text, p_close3 text)
returns jsonb language sql immutable as $$
  select jsonb_build_array(
    jsonb_build_object('weekday', 1, 'is_open', true, 'opens_at', p_open1, 'closes_at', p_close1),
    jsonb_build_object('weekday', 2, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
    jsonb_build_object('weekday', 3, 'is_open', true, 'opens_at', p_open3, 'closes_at', p_close3),
    jsonb_build_object('weekday', 4, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
    jsonb_build_object('weekday', 5, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
    jsonb_build_object('weekday', 6, 'is_open', true, 'opens_at', '09:00', 'closes_at', '13:00'),
    jsonb_build_object('weekday', 7, 'is_open', false, 'opens_at', null, 'closes_at', null))
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.u(text),
  pg_temp.sid(text), pg_temp.eid(text), pg_temp.xid(text), pg_temp.sver(text), pg_temp.ever(text),
  pg_temp.cat(uuid), pg_temp.week(text, text, text, text) to authenticated;

-- Atendimentos avulsos (como postgres: o gatilho confia no papel e guarda o que vier).
--  x1: do profissional 5, 45 € (tabela 50 €) com justificativa, preço alterado por 4 em 2030-01-01;
--  x2: igual, para mudar só a hora; x3: preço igual à tabela, sem justificativa.
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents, price_note, price_changed_by, price_changed_at)
values
  (pg_temp.xid('01'), pg_temp.a(), 'f4060000-0000-4000-8000-0000000000a1',
   'e4060000-0000-4000-8000-0000000000a1', pg_temp.u('5'), '2030-03-05 10:00+00', 30, 'single', 4500,
   'Da casa', pg_temp.u('4'), '2030-01-01 10:00+00'),
  (pg_temp.xid('02'), pg_temp.a(), 'f4060000-0000-4000-8000-0000000000a1',
   'e4060000-0000-4000-8000-0000000000a1', pg_temp.u('5'), '2030-03-05 11:00+00', 30, 'single', 4500,
   'Da casa', pg_temp.u('4'), '2030-01-01 10:00+00'),
  (pg_temp.xid('03'), pg_temp.a(), 'f4060000-0000-4000-8000-0000000000a1',
   'e4060000-0000-4000-8000-0000000000a1', pg_temp.u('5'), '2030-03-05 12:00+00', 30, 'single', 5000,
   null, null, null);

-- Vendas (A): 01 parcelada com uma parcela paga e duas pendentes (10 000 = 4 000 + 3 000 + 3 000);
-- 02 com uma paga e uma pendente, que o cancelamento apaga. B: 91.
insert into public.sales (
  id, organization_id, patient_id, service_id, kind, quantity, full_price_cents, discount_cents,
  total_cents, unit_price_cents, payment_mode, sold_on, client_request_id)
values
  (pg_temp.sid('01'), pg_temp.a(), 'f4060000-0000-4000-8000-0000000000a1',
   'e4060000-0000-4000-8000-0000000000a1', 'package', 5, 10000, 0, 10000, 2000, 'installments',
   '2030-06-01', gen_random_uuid()),
  (pg_temp.sid('02'), pg_temp.a(), 'f4060000-0000-4000-8000-0000000000a1',
   'e4060000-0000-4000-8000-0000000000a1', 'package', 5, 10000, 0, 10000, 2000, 'installments',
   '2030-06-02', gen_random_uuid()),
  (pg_temp.sid('03'), pg_temp.a(), 'f4060000-0000-4000-8000-0000000000a1',
   'e4060000-0000-4000-8000-0000000000a1', 'package', 5, 5000, 0, 5000, 1000, 'upfront',
   '2030-06-03', gen_random_uuid()),
  (pg_temp.sid('91'), pg_temp.b(), 'f4060000-0000-4000-8000-0000000000b1',
   'e4060000-0000-4000-8000-0000000000b1', 'package', 3, 6000, 0, 6000, 2000, 'upfront',
   '2030-06-01', gen_random_uuid());

-- Lançamentos (A). a1..a3: parcelas da venda 01. b1..b2: da venda 02. v1 e v3: avulsos pendentes;
-- v2: avulso pago. r1..r4: avulsos pagos para reabrir (r1, r2 e r5 há 2 dias; r3 e r4 há 10;
-- r6 há 30). p1: parcela paga da venda 01 que será reaberta no fim.
insert into public.finance_entries (
  id, organization_id, kind, description, amount_cents, due_date, category_id, status, paid_at,
  patient_id, sale_id)
values
  (pg_temp.eid('a1'), pg_temp.a(), 'income', 'Fisio 1/3', 4000, '2030-06-02', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '2 days', 'f4060000-0000-4000-8000-0000000000a1', pg_temp.sid('01')),
  (pg_temp.eid('a2'), pg_temp.a(), 'income', 'Fisio 2/3', 3000, '2030-07-02', pg_temp.cat(pg_temp.a()), 'pending',
   null, 'f4060000-0000-4000-8000-0000000000a1', pg_temp.sid('01')),
  (pg_temp.eid('a3'), pg_temp.a(), 'income', 'Fisio 3/3', 3000, '2030-08-02', pg_temp.cat(pg_temp.a()), 'pending',
   null, 'f4060000-0000-4000-8000-0000000000a1', pg_temp.sid('01')),
  (pg_temp.eid('b1'), pg_temp.a(), 'income', 'Pacote 1/2', 5000, '2030-06-03', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '1 day', 'f4060000-0000-4000-8000-0000000000a1', pg_temp.sid('02')),
  (pg_temp.eid('b2'), pg_temp.a(), 'income', 'Pacote 2/2', 5000, '2030-07-03', pg_temp.cat(pg_temp.a()), 'pending',
   null, 'f4060000-0000-4000-8000-0000000000a1', pg_temp.sid('02')),
  (pg_temp.eid('f1'), pg_temp.a(), 'income', 'Aluguer de sala', 2000, '2030-06-05', pg_temp.cat(pg_temp.a()), 'pending',
   null, null, null),
  (pg_temp.eid('f3'), pg_temp.a(), 'income', 'Outra receita', 1500, '2030-06-06', pg_temp.cat(pg_temp.a()), 'pending',
   null, null, null),
  (pg_temp.eid('f2'), pg_temp.a(), 'income', 'Receita paga', 3000, '2030-06-07', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '3 days', null, null),
  (pg_temp.eid('d1'), pg_temp.a(), 'income', 'Reabrir 1', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '2 days', null, null),
  (pg_temp.eid('d2'), pg_temp.a(), 'income', 'Reabrir 2', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '2 days', null, null),
  (pg_temp.eid('d3'), pg_temp.a(), 'income', 'Reabrir 3', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '10 days', null, null),
  (pg_temp.eid('d4'), pg_temp.a(), 'income', 'Reabrir 4', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '10 days', null, null),
  (pg_temp.eid('d5'), pg_temp.a(), 'income', 'Reabrir 5', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '2 days', null, null),
  (pg_temp.eid('d6'), pg_temp.a(), 'income', 'Reabrir 6', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '30 days', null, null),
  -- d7: recebimento lançado com a data no futuro (registrado há 10 dias, ver o ajuste abaixo);
  -- d8: lançado ontem com a data de um mês atrás (registrado há 1 dia); e1: pendente para pagar pela API;
  -- b7: a única parcela, já paga, da venda 03 (o ajuste para mais cria a parcela do aumento).
  (pg_temp.eid('d7'), pg_temp.a(), 'income', 'Reabrir 7', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'paid',
   now() + interval '30 days', null, null),
  (pg_temp.eid('d8'), pg_temp.a(), 'income', 'Reabrir 8', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '30 days', null, null),
  (pg_temp.eid('e1'), pg_temp.a(), 'income', 'Receber pela API', 1000, '2030-06-08', pg_temp.cat(pg_temp.a()), 'pending',
   null, null, null),
  (pg_temp.eid('b7'), pg_temp.a(), 'income', 'Venda 03 inteira', 5000, '2030-06-03', pg_temp.cat(pg_temp.a()), 'paid',
   now() - interval '1 day', 'f4060000-0000-4000-8000-0000000000a1', pg_temp.sid('03'));
-- B: uma receita paga há 3 dias e uma parcela da venda 91.
insert into public.finance_entries (
  id, organization_id, kind, description, amount_cents, due_date, category_id, status, paid_at,
  patient_id, sale_id)
values
  (pg_temp.eid('c1'), pg_temp.b(), 'income', 'Receita de B', 1000, '2030-06-08', pg_temp.cat(pg_temp.b()), 'paid',
   now() - interval '3 days', null, null),
  (pg_temp.eid('c2'), pg_temp.b(), 'income', 'Parcela de B', 6000, '2030-06-09', pg_temp.cat(pg_temp.b()), 'pending',
   null, 'f4060000-0000-4000-8000-0000000000b1', pg_temp.sid('91'));

-- A hora real do registro (paid_recorded_at) dos pagos semeados: a mesma de paid_at, menos d7 (registrado há
-- 10 dias, com a data no futuro) e d8 (registrado há 1 dia, com a data de 30 dias atrás). O papel de
-- confiança (postgres) pode gravar a coluna; a API não. Bloco condicional só para o teste continuar
-- rodando (e falhar pelo comportamento) enquanto a coluna não existe; pode virar um update simples.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'finance_entries'
                and column_name = 'paid_recorded_at') then
    execute 'update public.finance_entries set paid_recorded_at = paid_at where status = ''paid''';
    execute $q$update public.finance_entries set paid_recorded_at = now() - interval '10 days'
                where id = 'ee406000-0000-4000-8000-0000000000d7'$q$;
    execute $q$update public.finance_entries set paid_recorded_at = now() - interval '1 day'
                where id = 'ee406000-0000-4000-8000-0000000000d8'$q$;
  end if;
end $$;

-- ===========================================================================
-- Objetos e permissões de execução
-- ===========================================================================
select has_function('public', 'save_business_hours', array['uuid', 'jsonb'],
  'public.save_business_hours existe');
select has_function('public', 'set_entry_reopen_days', array['uuid', 'integer'],
  'public.set_entry_reopen_days existe');
select has_function('public', 'reopen_entry',
  array['uuid', 'uuid', 'timestamp with time zone', 'text'], 'reopen_entry ganhou o motivo');
select hasnt_function('public', 'reopen_entry',
  array['uuid', 'uuid', 'timestamp with time zone'],
  'a reopen_entry sem motivo não existe mais (não é caminho para fugir do motivo)');
select has_column('public', 'org_settings', 'entry_reopen_days', 'org_settings.entry_reopen_days existe');
select has_column('public', 'finance_entries', 'reopen_reason', 'finance_entries.reopen_reason existe');
select has_column('public', 'finance_entries', 'reopened_by', 'finance_entries.reopened_by existe');
select has_column('public', 'finance_entries', 'reopened_at', 'finance_entries.reopened_at existe');
select has_column('public', 'finance_entries', 'paid_recorded_at', 'finance_entries.paid_recorded_at existe');
select col_type_is('public', 'finance_entries', 'paid_recorded_at', 'timestamp with time zone',
  'paid_recorded_at é timestamptz');
select has_trigger('public', 'finance_entries', 'finance_entries_sale_lock',
  'finance_entries tem o gatilho da trava da parcela de venda');
select has_trigger('public', 'org_settings', 'zz_guard_immutable_keys',
  'org_settings continua com zz_guard_immutable_keys');
select ok(
  coalesce(has_function_privilege('authenticated', to_regprocedure('public.save_business_hours(uuid, jsonb)')::oid, 'execute'), false)
  and not coalesce(has_function_privilege('anon', to_regprocedure('public.save_business_hours(uuid, jsonb)')::oid, 'execute'), true),
  'GRANT: save_business_hours só para a sessão (não para anon)');
select ok(
  coalesce(has_function_privilege('authenticated', to_regprocedure('public.set_entry_reopen_days(uuid, integer)')::oid, 'execute'), false)
  and not coalesce(has_function_privilege('anon', to_regprocedure('public.set_entry_reopen_days(uuid, integer)')::oid, 'execute'), true),
  'GRANT: set_entry_reopen_days só para a sessão (não para anon)');
select ok(
  coalesce(has_function_privilege('authenticated', to_regprocedure('public.reopen_entry(uuid, uuid, timestamptz, text)')::oid, 'execute'), false)
  and not coalesce(has_function_privilege('anon', to_regprocedure('public.reopen_entry(uuid, uuid, timestamptz, text)')::oid, 'execute'), true),
  'GRANT: reopen_entry (com motivo) só para a sessão (não para anon)');

-- ===========================================================================
-- Item 1: trocar só o profissional não mexe no preço, na justificativa nem em quem/quando mudou
-- ===========================================================================
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ update public.appointments set professional_user_id = pg_temp.u('6') where id = pg_temp.xid('01') $$,
  '1: trocar só o profissional do avulso com preço alterado é aceito');
select lives_ok(
  $$ update public.appointments set starts_at = '2030-03-06 11:00+00' where id = pg_temp.xid('02') $$,
  '1: mudar só o horário do avulso com preço alterado é aceito');
select lives_ok(
  $$ update public.appointments set professional_user_id = pg_temp.u('6') where id = pg_temp.xid('03') $$,
  '1: trocar só o profissional do avulso no preço de tabela é aceito');
reset role;
select results_eq(
  $$ select professional_user_id, price_cents::integer, price_note, price_changed_by, price_changed_at
       from public.appointments where id = pg_temp.xid('01') $$,
  $$ values (pg_temp.u('6'), 4500, 'Da casa'::text, pg_temp.u('4'), '2030-01-01 10:00+00'::timestamptz) $$,
  '1: trocar o profissional deixa o preço, a justificativa e quem e quando mudou o preço como estavam');
select results_eq(
  $$ select price_cents::integer, price_note, price_changed_by, price_changed_at
       from public.appointments where id = pg_temp.xid('02') $$,
  $$ values (4500, 'Da casa'::text, pg_temp.u('4'), '2030-01-01 10:00+00'::timestamptz) $$,
  '1: mudar só o horário deixa o preço e quem o mudou como estavam');
select results_eq(
  $$ select price_cents::integer, price_note, price_changed_by, price_changed_at is null
       from public.appointments where id = pg_temp.xid('03') $$,
  $$ values (5000, null::text, null::uuid, true) $$,
  '1: avulso no preço de tabela continua sem justificativa nem autor');

-- ===========================================================================
-- Item 4: parcela de venda travada
-- ===========================================================================
select pg_temp.act_as('1');
set local role authenticated;
select throws_ok(
  $$ update public.finance_entries set amount_cents = 3500 where id = pg_temp.eid('a2') $$,
  '23514', 'sale_entry_locked', '4: o Administrador não muda o valor de parcela pendente de venda');
select throws_ok(
  $$ delete from public.finance_entries where id = pg_temp.eid('a2') $$,
  '23514', 'sale_entry_locked', '4: o Administrador não exclui parcela pendente de venda');
select lives_ok(
  $$ update public.finance_entries set description = 'Fisio 2/3 (nova data)', due_date = '2030-07-10'
      where id = pg_temp.eid('a2') $$,
  '4: o resto da parcela (descrição e vencimento) continua editável');
select throws_like(
  $$ update public.finance_entries set amount_cents = 4500 where id = pg_temp.eid('a1') $$,
  '%entry_locked%', '4: parcela paga de venda não muda de valor');
select pg_temp.act_as('2');
select throws_ok(
  $$ update public.finance_entries set amount_cents = 3500 where id = pg_temp.eid('a2') $$,
  '23514', 'sale_entry_locked', '4: quem tem finance.edit (sem ser Administrador) também não muda o valor da parcela');
select throws_ok(
  $$ delete from public.finance_entries where id = pg_temp.eid('a3') $$,
  '23514', 'sale_entry_locked', '4: quem tem finance.delete também não exclui parcela de venda');
select throws_ok(
  $$ update public.finance_entries set amount_cents = 3500 where id = pg_temp.eid('f2') $$,
  '23514', 'paid_entry_locked', '4: lançamento avulso pago não muda de valor');
select throws_ok(
  $$ update public.finance_entries set status = 'pending', paid_at = null where id = pg_temp.eid('f2') $$,
  '23514', 'reopen_required', '4: voltar a pendente direto pela API (sem motivo nem prazo) é recusado');
select throws_ok(
  $$ update public.finance_entries set reopen_reason = 'à mão' where id = pg_temp.eid('f1') $$,
  '23514', 'reopen_required', '4: o motivo da reabertura não se grava à mão');
select throws_ok(
  $$ update public.finance_entries set sale_id = (select sale_id from public.finance_entries where id = pg_temp.eid('a2')) where id = pg_temp.eid('f1') $$,
  '23514', 'sale_entry_locked', '4: avulso não se liga a uma venda pela API (UPDATE)');
select throws_ok(
  $$ update public.finance_entries set sale_id = null where id = pg_temp.eid('a2') $$,
  '23514', 'sale_entry_locked', '4: parcela de venda não se solta da venda pela API');
select throws_ok(
  $$ update public.finance_entries set paid_at = now() + interval '30 days' where id = pg_temp.eid('f2') $$,
  '23514', 'paid_entry_locked', '4: a data de um recebimento já pago não muda pela API');
select pg_temp.act_as('1');
select throws_ok(
  $$ update public.finance_entries set amount_cents = 3500 where id = pg_temp.eid('f2') $$,
  '23514', 'paid_entry_locked', '4: nem para o Administrador');
select lives_ok(
  $$ update public.finance_entries set amount_cents = 2500 where id = pg_temp.eid('f1') $$,
  '4: avulso pendente continua livre para mudar o valor');
select lives_ok(
  $$ delete from public.finance_entries where id = pg_temp.eid('f3') $$,
  '4: avulso pendente continua livre para excluir');
reset role;
select results_eq(
  $$ select amount_cents::integer, status from public.finance_entries where id = pg_temp.eid('f1') $$,
  $$ values (2500, 'pending'::text) $$, '4: o avulso pendente ficou com o valor novo');
select is(
  (select count(*)::integer from public.finance_entries
    where id in (pg_temp.eid('a2'), pg_temp.eid('a3'), pg_temp.eid('f3'))),
  2, '4: as recusas não apagaram nada; só o avulso pendente saiu');

-- INSERT pela API: parcela de venda só nasce pela venda (sale_entry_locked); o que é do banco (motivo e
-- autor da reabertura, hora real do registro) a API não grava: nesses casos o gatilho ZERA o valor
-- enviado (o INSERT é aceito, o campo fica nulo ou vira o valor do banco).
select pg_temp.act_as('2');
set local role authenticated;
select throws_ok(
  $$ insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
       category_id, patient_id, sale_id)
     values (pg_temp.a(), 'income', 'Parcela inventada', 1000, '2030-09-01', pg_temp.cat(pg_temp.a()),
       'f4060000-0000-4000-8000-0000000000a1', pg_temp.sid('01')) $$,
  '23514', 'sale_entry_locked', '4: quem tem finance.create (sem ser Administrador) não cria parcela presa a uma venda pela API');
select pg_temp.act_as('1');
select throws_ok(
  $$ insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
       category_id, patient_id, sale_id)
     values (pg_temp.a(), 'income', 'Parcela inventada', 1000, '2030-09-01', pg_temp.cat(pg_temp.a()),
       'f4060000-0000-4000-8000-0000000000a1', pg_temp.sid('01')) $$,
  '23514', 'sale_entry_locked', '4: nem o Administrador cria parcela presa a uma venda pela API');
select pg_temp.act_as('3');
select throws_ok(
  $$ insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date, category_id)
     values (pg_temp.a(), 'income', 'Sem permissão', 1000, '2030-09-01', pg_temp.cat(pg_temp.a())) $$,
  '42501', null, '4: quem só vê o financeiro (lê as linhas) não cria lançamento');
select pg_temp.act_as('8');
select throws_ok(
  $$ insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date, category_id)
     values (pg_temp.a(), 'income', 'De fora', 1000, '2030-09-01', pg_temp.cat(pg_temp.a())) $$,
  '42501', null, '4: a clínica B não cria lançamento na A (passando a organização dela)');
select throws_ok(
  $$ insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
       category_id, patient_id, sale_id)
     values (pg_temp.b(), 'income', 'Parcela inventada B', 1000, '2030-09-01', pg_temp.cat(pg_temp.b()),
       'f4060000-0000-4000-8000-0000000000b1', pg_temp.sid('91')) $$,
  '23514', 'sale_entry_locked', '4: a trava de INSERT vale também na clínica B');
select pg_temp.act_as('2');
select lives_ok(
  $$ insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
       category_id, reopen_reason, reopened_by, reopened_at)
     values (pg_temp.eid('b5'), pg_temp.a(), 'income', 'Avulso com reabertura inventada', 1000, '2030-09-01',
       pg_temp.cat(pg_temp.a()), 'à mão', pg_temp.u('4'), now()) $$,
  '4: o avulso criado pela API é aceito, mesmo com motivo e autor de reabertura no pedido');
select lives_ok(
  $$ insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
       category_id, status, paid_at, paid_recorded_at)
     values (pg_temp.eid('b6'), pg_temp.a(), 'income', 'Avulso pago com registro inventado', 1000, '2030-09-01',
       pg_temp.cat(pg_temp.a()), 'paid', now() + interval '30 days', '2000-01-01 00:00+00') $$,
  '4: o avulso criado já pago é aceito, mesmo com a hora do registro no pedido');
select lives_ok(
  $$ update public.finance_entries set status = 'paid', paid_at = now() + interval '5 days'
      where id = pg_temp.eid('e1') $$,
  '4: marcar pago pela API, com a data do recebimento no futuro, é aceito');
select lives_ok(
  $$ update public.finance_entries set description = 'Receita paga (editada)',
       paid_recorded_at = '2000-01-01 00:00+00' where id = pg_temp.eid('f2') $$,
  '4: o pedido de mudar a hora do registro de um pago, pela API, não derruba o resto da edição');
reset role;
select results_eq(
  $$ select to_jsonb(f)->>'reopen_reason', to_jsonb(f)->>'reopened_by', to_jsonb(f)->>'reopened_at'
       from public.finance_entries f where f.id = pg_temp.eid('b5') $$,
  $$ values (null::text, null::text, null::text) $$,
  '4: INSERT pela API zera o motivo, o autor e a data da reabertura');
select results_eq(
  $$ select (to_jsonb(f)->>'paid_recorded_at')::timestamptz between now() - interval '1 minute' and now() + interval '1 minute'
       from public.finance_entries f where f.id = pg_temp.eid('b6') $$,
  $$ values (true) $$,
  '4: INSERT já pago: a hora do registro é a do banco (agora), não a enviada');
select results_eq(
  $$ select (to_jsonb(f)->>'paid_recorded_at')::timestamptz between now() - interval '1 minute' and now() + interval '1 minute'
       from public.finance_entries f where f.id = pg_temp.eid('e1') $$,
  $$ values (true) $$,
  '4: ao passar a pago pela API, a hora do registro é agora, mesmo com paid_at no futuro');
select is(
  (select to_jsonb(f)->>'paid_recorded_at' from public.finance_entries f where f.id = pg_temp.eid('f2')),
  (select to_jsonb(f)->>'paid_at' from public.finance_entries f where f.id = pg_temp.eid('f2')),
  '4: UPDATE da API não muda a hora do registro de quem já estava pago (a coluna enviada é ignorada)');

-- Ajuste da venda: refaz as parcelas pendentes e a soma continua igual ao total.
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ select public.adjust_sale(pg_temp.a(), pg_temp.sid('01'), 9000, null, 'Desconto combinado', pg_temp.sver('01')) $$,
  '4: o ajuste da venda (total menor) passa pela trava');
reset role;
select is(
  (select sum(amount_cents)::integer from public.finance_entries where sale_id = pg_temp.sid('01')),
  9000, '4: a soma das parcelas é o total novo (9 000)');
select results_eq(
  $$ select amount_cents::integer, status from public.finance_entries
      where sale_id = pg_temp.sid('01') order by due_date, id $$,
  $$ values (4000, 'paid'::text), (2500, 'pending'::text), (2500, 'pending'::text) $$,
  '4: a parcela paga fica; as pendentes dividem o que falta');
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ select public.adjust_sale(pg_temp.a(), pg_temp.sid('01'), 12000, null, 'Voltou a subir', pg_temp.sver('01')) $$,
  '4: o ajuste da venda (total maior) passa pela trava');
reset role;
select is(
  (select sum(amount_cents)::integer from public.finance_entries where sale_id = pg_temp.sid('01')),
  12000, '4: a soma das parcelas é o total novo (12 000)');
select is(
  (select total_cents::integer from public.sales where id = pg_temp.sid('01')),
  12000, '4: o total da venda é o que o ajuste pediu');

-- Ajuste para mais de uma venda toda paga: a função cria a parcela do aumento (INSERT com sale_id feito pelo banco).
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ select public.adjust_sale(pg_temp.a(), pg_temp.sid('03'), 7000, null, 'Aumento combinado', pg_temp.sver('03')) $$,
  '4: o ajuste que precisa de parcela nova (tudo pago) cria a parcela pela função da venda');
reset role;
select results_eq(
  $$ select count(*)::integer, sum(amount_cents)::integer from public.finance_entries
      where sale_id = pg_temp.sid('03') $$,
  $$ values (2, 7000) $$,
  '4: a parcela do aumento existe e a soma das parcelas é o total novo (7 000)');

-- Registrar a venda cria as parcelas (INSERT com sale_id feito pelo banco) e a soma bate o total.
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ select public.register_sale(pg_temp.a(),
       jsonb_build_object('client_request_id', 'ce406000-0000-4000-8000-0000000000d1'::uuid,
         'patient_id', 'f4060000-0000-4000-8000-0000000000a1',
         'service_id', 'e4060000-0000-4000-8000-0000000000a1', 'kind', 'package', 'quantity', 3,
         'full_price_cents', 6000, 'discount_cents', 0, 'total_cents', 6000, 'unit_price_cents', 2000,
         'payment_mode', 'installments'),
       '[{"amount_cents":3000,"due_date":"2030-09-01"},{"amount_cents":3000,"due_date":"2030-10-01"}]'::jsonb,
       '[]'::jsonb) $$,
  '4: registrar a venda em duas parcelas passa pela trava de INSERT');
reset role;
select results_eq(
  $$ select count(*)::integer, sum(f.amount_cents)::integer
       from public.finance_entries f join public.sales s on s.id = f.sale_id
      where s.client_request_id = 'ce406000-0000-4000-8000-0000000000d1' $$,
  $$ values (2, 6000) $$,
  '4: a venda registrada tem as 2 parcelas e a soma é o total (6 000)');

-- Cancelar a venda continua apagando as parcelas pendentes e guardando as pagas.
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ select public.cancel_sale(pg_temp.a(), pg_temp.sid('02'), 'Desistiu') $$,
  '4: cancelar a venda passa pela trava');
reset role;
select results_eq(
  $$ select status, amount_cents::integer from public.finance_entries where sale_id = pg_temp.sid('02') $$,
  $$ values ('paid'::text, 5000) $$,
  '4: o cancelamento apagou a parcela pendente e guardou a paga');

-- ===========================================================================
-- Item 4: reabrir um recebimento (motivo e prazo)
-- ===========================================================================
select pg_temp.act_as('2');
set local role authenticated;
select throws_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d2'), pg_temp.ever('d2'), '   ') $$,
  '22023', 'reason_required', '4: reabrir sem motivo (só espaços) é recusado');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d2'), pg_temp.ever('d2'), repeat('x', 201)) $$,
  '22023', 'reason_required', '4: motivo com mais de 200 letras é recusado');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d2'), pg_temp.ever('d2'), null) $$,
  '22023', 'reason_required', '4: motivo nulo é recusado');
select lives_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d1'), pg_temp.ever('d1'), '  Valor lançado errado  ') $$,
  '4: dentro do prazo (padrão de 7 dias), quem tem finance.edit reabre com motivo');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d3'), pg_temp.ever('d3'), 'Passou do prazo') $$,
  '22023', 'reopen_window_closed', '4: pago há 10 dias, fora do prazo de 7: quem não é Administrador não reabre');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d7'), pg_temp.ever('d7'), 'Data no futuro') $$,
  '22023', 'reopen_window_closed',
  '4: recebimento lançado com paid_at no futuro, mas registrado há 10 dias (prazo de 7): fecha pelo registro real');
select lives_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d8'), pg_temp.ever('d8'), 'Lançado ontem com data antiga') $$,
  '4: recebimento lançado ontem com paid_at de 30 dias atrás ainda cabe no prazo (conta o registro, não a data digitada)');
select pg_temp.act_as('3');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d5'), pg_temp.ever('d5'), 'Sem permissão') $$,
  '22023', 'entry_not_found', '4: quem só vê o financeiro (lê a linha) não reabre');
select pg_temp.act_as('1');
select lives_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d6'), pg_temp.ever('d6'), 'Estorno autorizado') $$,
  '4: o Administrador reabre mesmo pago há 30 dias (fora do prazo)');
reset role;
select results_eq(
  $$ select f.status, f.paid_at is null, to_jsonb(f)->>'reopen_reason',
            (to_jsonb(f)->>'reopened_by')::uuid, to_jsonb(f)->>'reopened_at' is not null
       from public.finance_entries f where f.id = pg_temp.eid('d1') $$,
  $$ values ('pending'::text, true, 'Valor lançado errado'::text, pg_temp.u('2'), true) $$,
  '4: o lançamento reaberto guarda o motivo (aparado), quem reabriu e quando');
select is(
  (select to_jsonb(f)->>'paid_recorded_at' from public.finance_entries f where f.id = pg_temp.eid('d1')),
  null, '4: ao reabrir, a hora do registro do recebimento é zerada');
select is(
  (select count(*)::integer from app.audit_log l
    where l.organization_id = pg_temp.a() and l.entity = 'public.finance_entries'
      and l.entity_id = pg_temp.eid('d1')::text and l.action = 'update'
      and l.actor_user_id = pg_temp.u('2')
      and l.after->>'reopen_reason' = 'Valor lançado errado'),
  1, '4: o motivo vai para o registro de atividades, com o autor');

-- O prazo é da clínica: 0 a 90 dias, mudado por quem configura as formas de pagamento.
select is(
  (select (to_jsonb(o)->>'entry_reopen_days')::integer from public.org_settings o where o.organization_id = pg_temp.a()),
  7, '4: o prazo de fábrica é 7 dias');
select pg_temp.act_as('3');
set local role authenticated;
select throws_ok(
  $$ select public.set_entry_reopen_days(pg_temp.a(), 30) $$,
  '42501', 'forbidden', '4: quem só vê o financeiro não muda o prazo');
select pg_temp.act_as('7');
-- Mudança de 09/12: antes o perfil com payment_methods_edit mudava o prazo; agora só o Administrador.
select throws_ok(
  $$ select public.set_entry_reopen_days(pg_temp.a(), 30) $$,
  '42501', 'forbidden', '4: quem tem clinic_settings.payment_methods_edit sem ser Administrador não muda o prazo');
select pg_temp.act_as('1');
select throws_ok(
  $$ select public.set_entry_reopen_days(pg_temp.a(), 91) $$,
  '22023', 'invalid_days', '4: prazo acima de 90 dias é recusado (para o Administrador)');
select throws_ok(
  $$ select public.set_entry_reopen_days(pg_temp.a(), -1) $$,
  '22023', 'invalid_days', '4: prazo negativo é recusado (para o Administrador)');
select lives_ok(
  $$ select public.set_entry_reopen_days(pg_temp.a(), 30) $$,
  '4: o Administrador muda o prazo');
select is(
  (select (to_jsonb(o)->>'entry_reopen_days')::integer from public.org_settings o where o.organization_id = pg_temp.a()),
  30, '4: o prazo novo vale (lido pela sessão)');
select throws_ok(
  $$ update public.org_settings set entry_reopen_days = 90 where organization_id = pg_temp.a() $$,
  '42501', null, '4: o prazo não se grava direto na tabela');
select pg_temp.act_as('2');
select lives_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d3'), pg_temp.ever('d3'), 'Agora cabe no prazo') $$,
  '4: com o prazo de 30 dias, o pago há 10 dias já pode ser reaberto por quem tem finance.edit');
reset role;

-- Reabrir uma parcela de venda não destrava o valor dela.
select pg_temp.act_as('2');
set local role authenticated;
select lives_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('a1'), pg_temp.ever('a1'), 'Cliente pediu estorno') $$,
  '4: parcela paga de venda pode ser reaberta (com motivo)');
select throws_ok(
  $$ update public.finance_entries set amount_cents = 1000 where id = pg_temp.eid('a1') $$,
  '23514', 'sale_entry_locked', '4: reaberta, a parcela continua sem poder mudar de valor');
reset role;

-- Isolamento A x B do prazo e da reabertura.
select pg_temp.act_as('8');
set local role authenticated;
select is(
  (select count(*)::integer from public.org_settings where organization_id = pg_temp.a()),
  0, '4: a clínica B não lê o prazo da A');
select throws_ok(
  $$ select public.set_entry_reopen_days(pg_temp.a(), 1) $$,
  '42501', 'forbidden', '4: a clínica B não grava o prazo da A (nem passando o p_org dela)');
select lives_ok(
  $$ select public.set_entry_reopen_days(pg_temp.b(), 1) $$,
  '4: a clínica B grava o próprio prazo');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.a(), pg_temp.eid('d5'), pg_temp.ever('d5'), 'De outra clínica') $$,
  '22023', 'entry_not_found', '4: a clínica B não reabre lançamento da A (passando o p_org dela)');
select throws_ok(
  $$ update public.finance_entries set amount_cents = 1 where id = pg_temp.eid('c2') $$,
  '23514', 'sale_entry_locked', '4: a trava vale também na clínica B');
reset role;
select is(
  (select (to_jsonb(o)->>'entry_reopen_days')::integer from public.org_settings o where o.organization_id = pg_temp.a()),
  30, '4: o prazo da A continua o da A');
select is(
  (select (to_jsonb(o)->>'entry_reopen_days')::integer from public.org_settings o where o.organization_id = pg_temp.b()),
  1, '4: o prazo da B é o da B');
select is(
  (select status from public.finance_entries where id = pg_temp.eid('d5')),
  'paid', '4: o lançamento da A que a B tentou reabrir continua pago');

-- ===========================================================================
-- Item 5: os 7 horários numa transação só
-- ===========================================================================
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ select public.save_business_hours(pg_temp.a(), pg_temp.week('09:00', '17:00', '08:00', '18:00')) $$,
  '5: o Administrador grava os 7 dias');
reset role;
select results_eq(
  $$ select weekday::integer, is_open, opens_at::text, closes_at::text from public.business_hours
      where organization_id = pg_temp.a() and weekday in (1, 6, 7) order by weekday $$,
  $$ values (1, true, '09:00:00'::text, '17:00:00'::text),
            (6, true, '09:00:00'::text, '13:00:00'::text),
            (7, false, null::text, null::text) $$,
  '5: segunda 09:00-17:00, sábado aberto de manhã e domingo fechado');
select pg_temp.act_as('1');
set local role authenticated;
select throws_ok(
  $$ select public.save_business_hours(pg_temp.a(), pg_temp.week('10:00', '12:00', '08:00', '07:00')) $$,
  '23514', null, '5: dia inválido no meio (quarta termina antes de começar) recusa tudo');
reset role;
select results_eq(
  $$ select weekday::integer, opens_at::text, closes_at::text from public.business_hours
      where organization_id = pg_temp.a() and weekday in (1, 3) order by weekday $$,
  $$ values (1, '09:00:00'::text, '17:00:00'::text), (3, '08:00:00'::text, '18:00:00'::text) $$,
  '5: nada foi gravado: a segunda (válida, antes do dia ruim) ficou como estava');
select pg_temp.act_as('1');
set local role authenticated;
select throws_ok(
  $$ select public.save_business_hours(pg_temp.a(), (pg_temp.week('08:00', '18:00', '08:00', '18:00') - 6)) $$,
  '22023', 'invalid_days', '5: menos de 7 dias é recusado');
select throws_ok(
  $$ select public.save_business_hours(pg_temp.a(),
       jsonb_build_array(
         jsonb_build_object('weekday', 1, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
         jsonb_build_object('weekday', 1, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
         jsonb_build_object('weekday', 2, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
         jsonb_build_object('weekday', 3, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
         jsonb_build_object('weekday', 4, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
         jsonb_build_object('weekday', 5, 'is_open', true, 'opens_at', '08:00', 'closes_at', '18:00'),
         jsonb_build_object('weekday', 6, 'is_open', false, 'opens_at', null, 'closes_at', null))) $$,
  '22023', 'invalid_days', '5: dia da semana repetido (e outro faltando) é recusado');
select pg_temp.act_as('3');
select throws_ok(
  $$ select public.save_business_hours(pg_temp.a(), pg_temp.week('11:00', '12:00', '08:00', '18:00')) $$,
  '42501', 'forbidden', '5: quem só lê os horários (clinic_settings.hours_view) não grava');
select pg_temp.act_as('8');
select throws_ok(
  $$ select public.save_business_hours(pg_temp.a(), pg_temp.week('11:00', '12:00', '08:00', '18:00')) $$,
  '42501', 'forbidden', '5: a clínica B não grava os horários da A (passando o p_org dela)');
select lives_ok(
  $$ select public.save_business_hours(pg_temp.b(), pg_temp.week('07:00', '19:00', '08:00', '18:00')) $$,
  '5: a clínica B grava os próprios horários');
reset role;
select is(
  (select opens_at::text from public.business_hours where organization_id = pg_temp.a() and weekday = 1),
  '09:00:00', '5: a segunda da A não mudou com o que a B e quem só lê tentaram');
select is(
  (select opens_at::text from public.business_hours where organization_id = pg_temp.b() and weekday = 1),
  '07:00:00', '5: a segunda da B é a que a B gravou');

select * from finish();
rollback;
