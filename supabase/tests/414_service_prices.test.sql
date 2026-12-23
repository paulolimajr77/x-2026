-- Tarefa 1.43: o preço de tabela do serviço não sai mais das 6 tabelas de serviço pela API.
-- Quem tem "ver valores" (finance.view, patients.finance_view, sales.finance_view) ou edita serviços
-- (clinic_settings.services_edit) lê pela função public.service_price_list, só da sua clínica.
-- O avulso agendado por quem não vê valores nasce com o preço de tabela (gatilho), e a venda
-- passa a exigir sales.finance_view (sales.create depende dela).
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(73);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a4140000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-414-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b4140000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-414-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-414-%';

insert into auth.users (id, email)
select ('41400000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste414.local'
  from unnest(array['01','02','03','04','05','06','07','08','09','10','11']) as n;

-- Perfis próprios de A:
--  c2 finance.view; c3 patients.finance_view; c4 só clinic_settings.services_edit;
--  c5 só clinic_settings.services_view; c6 vendas SEM sales.finance_view (inserido com os gatilhos
--  de dependência desligados: é o resto de antes da regra); c7 vendas COM sales.finance_view;
--  c9 só sales.finance_view; c10 agenda sem valores; c12 agenda com valores e agenda.price_override.
insert into public.roles (id, organization_id, name) values
  ('c4140000-0000-4000-8000-000000000002', 'a4140000-0000-4000-8000-00000000000a', 'Financeiro'),
  ('c4140000-0000-4000-8000-000000000003', 'a4140000-0000-4000-8000-00000000000a', 'Valores do paciente'),
  ('c4140000-0000-4000-8000-000000000004', 'a4140000-0000-4000-8000-00000000000a', 'Edita serviços'),
  ('c4140000-0000-4000-8000-000000000005', 'a4140000-0000-4000-8000-00000000000a', 'Vê serviços'),
  ('c4140000-0000-4000-8000-000000000006', 'a4140000-0000-4000-8000-00000000000a', 'Vende sem valores'),
  ('c4140000-0000-4000-8000-000000000007', 'a4140000-0000-4000-8000-00000000000a', 'Vende com valores'),
  ('c4140000-0000-4000-8000-000000000009', 'a4140000-0000-4000-8000-00000000000a', 'Só valores de venda'),
  ('c4140000-0000-4000-8000-000000000010', 'a4140000-0000-4000-8000-00000000000a', 'Agenda sem valores'),
  ('c4140000-0000-4000-8000-000000000012', 'a4140000-0000-4000-8000-00000000000a', 'Agenda com valores e ajuste');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c4140000-0000-4000-8000-0000000000' || v.r)::uuid, 'a4140000-0000-4000-8000-00000000000a', v.k, v.s, null
  from (values
    ('02', 'finance.view', null), ('03', 'patients.finance_view', null),
    ('04', 'clinic_settings.services_view', null), ('04', 'clinic_settings.services_edit', null),
    ('05', 'clinic_settings.services_view', null),
    ('07', 'sales.view', null), ('07', 'sales.finance_view', null), ('07', 'sales.create', null),
    ('07', 'patients.view', 'team'),
    ('09', 'sales.view', null), ('09', 'sales.finance_view', null),
    ('10', 'agenda.view', 'team'), ('10', 'agenda.create', 'team'), ('10', 'agenda.edit', 'team'),
    ('12', 'agenda.view', 'team'), ('12', 'agenda.create', 'team'), ('12', 'agenda.edit', 'team'),
    ('12', 'finance.view', null), ('12', 'agenda.price_override', null)
  ) as v(r, k, s);
-- c10 também muda a situação (desmarcar), para a remarcação fora do prazo (R).
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c4140000-0000-4000-8000-000000000010', 'a4140000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free');
set local session_replication_role = replica;
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c4140000-0000-4000-8000-000000000006', 'a4140000-0000-4000-8000-00000000000a', 'sales.view', null, null),
  ('c4140000-0000-4000-8000-000000000006', 'a4140000-0000-4000-8000-00000000000a', 'sales.create', null, null),
  ('c4140000-0000-4000-8000-000000000006', 'a4140000-0000-4000-8000-00000000000a', 'patients.view', 'team', null);
set local session_replication_role = origin;

-- 01 Profissional de fábrica; 02 financeiro; 03 valores do paciente; 04 edita serviços; 05 vê serviços;
-- 06 vende sem valores; 07 vende com valores; 08 admin de B; 09 só valores de venda; 10 agenda sem valores;
-- 11 agenda com valores e com ajuste de preço.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('41400000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       coalesce(v.role_id, (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name))
  from (values
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '01', 'health_professional', 'Profissional', null::uuid),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '02', 'administrative', null, 'c4140000-0000-4000-8000-000000000002'::uuid),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '03', 'administrative', null, 'c4140000-0000-4000-8000-000000000003'::uuid),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', null, 'c4140000-0000-4000-8000-000000000004'::uuid),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', null, 'c4140000-0000-4000-8000-000000000005'::uuid),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', null, 'c4140000-0000-4000-8000-000000000006'::uuid),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '07', 'administrative', null, 'c4140000-0000-4000-8000-000000000007'::uuid),
    ('b4140000-0000-4000-8000-00000000000b'::uuid, '08', 'administrative', 'Administrador(a)', null),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '09', 'administrative', null, 'c4140000-0000-4000-8000-000000000009'::uuid),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '10', 'health_professional', null, 'c4140000-0000-4000-8000-000000000010'::uuid),
    ('a4140000-0000-4000-8000-00000000000a'::uuid, '11', 'health_professional', null, 'c4140000-0000-4000-8000-000000000012'::uuid)
  ) as v(org, n, kind, role_name, role_id);

insert into public.patients (id, organization_id, full_name) values
  ('f4140000-0000-4000-8000-0000000000a1', 'a4140000-0000-4000-8000-00000000000a', 'Paciente A');

-- A: serviço de 50 € com tudo (avulso 5000; profissional 01 a 45 €; pack de 5 por 200 €, 190 € com o
-- profissional 01; faixa de 2 por 48 €; plano de 3 meses a 40 €). B: serviço de 90 € e pack de 400 €.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, package_discount_enabled, plan_sessions_per_week) values
  ('e4140000-0000-4000-8000-0000000000a1', 'a4140000-0000-4000-8000-00000000000a', 'Fisio', 30,
   true, true, true, 5000, true, 2),
  ('e4140000-0000-4000-8000-0000000000b1', 'b4140000-0000-4000-8000-00000000000b', 'Fisio B', 30,
   true, true, false, 9000, false, null);
insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents) values
  ('a4140000-0000-4000-8000-00000000000a', 'e4140000-0000-4000-8000-0000000000a1',
   '41400000-0000-4000-8000-000000000001', 4500);
insert into public.service_professionals (organization_id, service_id, user_id) values
  ('a4140000-0000-4000-8000-00000000000a', 'e4140000-0000-4000-8000-0000000000a1',
   '41400000-0000-4000-8000-000000000010');
insert into public.service_packs (id, organization_id, service_id, sessions, total_cents) values
  ('d4140000-0000-4000-8000-0000000000a1', 'a4140000-0000-4000-8000-00000000000a',
   'e4140000-0000-4000-8000-0000000000a1', 5, 20000),
  ('d4140000-0000-4000-8000-0000000000b1', 'b4140000-0000-4000-8000-00000000000b',
   'e4140000-0000-4000-8000-0000000000b1', 5, 40000);
insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents) values
  ('a4140000-0000-4000-8000-00000000000a', 'd4140000-0000-4000-8000-0000000000a1',
   '41400000-0000-4000-8000-000000000001', 19000);
insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents) values
  ('a4140000-0000-4000-8000-00000000000a', 'e4140000-0000-4000-8000-0000000000a1', 2, 4800);
insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents) values
  ('a4140000-0000-4000-8000-00000000000a', 'e4140000-0000-4000-8000-0000000000a1', 3, 4000);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '41400000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a4140000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b4140000-0000-4000-8000-00000000000b'::uuid
$$;
-- O JSON de uma venda de pacote de 5 (sem parcelas: pagamento por sessão).
create function pg_temp.sale_json(p_req text) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'client_request_id', ('ce414000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f4140000-0000-4000-8000-0000000000a1',
    'service_id', 'e4140000-0000-4000-8000-0000000000a1',
    'kind', 'package', 'quantity', 5,
    'full_price_cents', 25000, 'discount_cents', 5000, 'total_cents', 20000,
    'unit_price_cents', 4000, 'payment_mode', 'per_session')
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.sale_json(text)
  to authenticated, anon;

-- ---------------------------------------------------------------------------
-- G. Privilégios: as 6 colunas de preço saem do select da sessão; o resto fica
-- ---------------------------------------------------------------------------
select is(has_column_privilege('authenticated', 'public.services', 'single_price_cents', 'select'), false,
  'G: a sessão não lê services.single_price_cents');
select is(has_column_privilege('authenticated', 'public.service_professionals', 'single_price_cents', 'select'), false,
  'G: a sessão não lê service_professionals.single_price_cents');
select is(has_column_privilege('authenticated', 'public.service_packs', 'total_cents', 'select'), false,
  'G: a sessão não lê service_packs.total_cents');
select is(has_column_privilege('authenticated', 'public.service_pack_prices', 'total_cents', 'select'), false,
  'G: a sessão não lê service_pack_prices.total_cents');
select is(has_column_privilege('authenticated', 'public.service_package_tiers', 'unit_price_cents', 'select'), false,
  'G: a sessão não lê service_package_tiers.unit_price_cents');
select is(has_column_privilege('authenticated', 'public.service_plan_terms', 'monthly_price_cents', 'select'), false,
  'G: a sessão não lê service_plan_terms.monthly_price_cents');
select is(
  (select count(*)::integer from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name in ('services', 'service_professionals', 'service_packs', 'service_pack_prices',
                           'service_package_tiers', 'service_plan_terms')
      and c.column_name not in ('single_price_cents', 'total_cents', 'unit_price_cents', 'monthly_price_cents')
      and not has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'select')),
  0, 'G: todas as outras colunas das 6 tabelas continuam legíveis');
select is(has_table_privilege('authenticated', 'public.services', 'insert')
      and has_table_privilege('authenticated', 'public.services', 'update')
      and has_table_privilege('authenticated', 'public.service_packs', 'insert')
      and has_table_privilege('authenticated', 'public.service_plan_terms', 'delete'),
  true, 'G: a escrita (insert, update, delete) continua como antes');

-- A função: existe, só para quem tem login, security definer.
select has_function('public', 'service_price_list', array['uuid'], 'F: service_price_list existe');
select is(
  (select coalesce(bool_or(has_function_privilege('authenticated', p.oid, 'execute')), false)
     from pg_proc p where p.oid = to_regprocedure('public.service_price_list(uuid)')),
  true, 'F: a sessão executa service_price_list');
select is(
  (select coalesce(bool_or(has_function_privilege('anon', p.oid, 'execute')), true)
     from pg_proc p where p.oid = to_regprocedure('public.service_price_list(uuid)')),
  false, 'F: anon não executa service_price_list');
select is(
  (select p.prosecdef from pg_proc p where p.oid = to_regprocedure('public.service_price_list(uuid)')),
  true, 'F: service_price_list é security definer');

-- ---------------------------------------------------------------------------
-- P. Profissional de fábrica (sem valores): colunas negadas, o resto lê, a função não devolve nada
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select throws_ok($$select single_price_cents from public.services$$, '42501', null,
  'P: Profissional não lê services.single_price_cents');
select throws_ok($$select single_price_cents from public.service_professionals$$, '42501', null,
  'P: Profissional não lê service_professionals.single_price_cents');
select throws_ok($$select total_cents from public.service_packs$$, '42501', null,
  'P: Profissional não lê service_packs.total_cents');
select throws_ok($$select total_cents from public.service_pack_prices$$, '42501', null,
  'P: Profissional não lê service_pack_prices.total_cents');
select throws_ok($$select unit_price_cents from public.service_package_tiers$$, '42501', null,
  'P: Profissional não lê service_package_tiers.unit_price_cents');
select throws_ok($$select monthly_price_cents from public.service_plan_terms$$, '42501', null,
  'P: Profissional não lê service_plan_terms.monthly_price_cents');
select is((select count(*)::integer from public.services where name = 'Fisio'), 1,
  'P: a coluna sem preço (services.name) continua legível');
select is((select count(*)::integer from public.service_price_list(pg_temp.a())), 0,
  'P: Profissional chamando a função da própria clínica: 0 linhas');

-- ---------------------------------------------------------------------------
-- V. Quem vê valores ou edita serviços recebe as 6 espécies de preço
-- ---------------------------------------------------------------------------
select pg_temp.act_as('02');
select is((select array_agg(kind || ':' || cents order by kind) from public.service_price_list(pg_temp.a())),
  array['pack:20000', 'pack_user:19000', 'plan:4000', 'professional:4500', 'single:5000', 'tier:4800'],
  'V: finance.view recebe as 6 espécies com os valores de A');
select pg_temp.act_as('03');
select is((select count(distinct kind)::integer from public.service_price_list(pg_temp.a())), 6,
  'V: patients.finance_view recebe as 6 espécies');
select pg_temp.act_as('09');
select is((select count(distinct kind)::integer from public.service_price_list(pg_temp.a())), 6,
  'V: sales.finance_view recebe as 6 espécies');
select pg_temp.act_as('04');
select is((select count(distinct kind)::integer from public.service_price_list(pg_temp.a())), 6,
  'V: só clinic_settings.services_edit (sem valores) recebe as 6 espécies');
select pg_temp.act_as('05');
select is((select count(*)::integer from public.service_price_list(pg_temp.a())), 0,
  'V: só clinic_settings.services_view: 0 linhas');

-- ---------------------------------------------------------------------------
-- I. Isolamento entre A e B
-- ---------------------------------------------------------------------------
select pg_temp.act_as('02');
select is((select count(*)::integer from public.service_price_list(pg_temp.b())), 0,
  'I: financeiro de A pedindo a clínica B: 0 linhas');
select pg_temp.act_as('08');
select is((select array_agg(kind || ':' || cents order by kind) from public.service_price_list(pg_temp.b())),
  array['pack:40000', 'single:9000'], 'I: admin de B recebe só os preços de B');
select is((select count(*)::integer from public.service_price_list(pg_temp.a())), 0,
  'I: admin de B pedindo a clínica A: 0 linhas');
select pg_temp.act_as('02');
select is((select count(*)::integer from public.service_price_list(pg_temp.a())
            where service_id = 'e4140000-0000-4000-8000-0000000000b1'), 0,
  'I: a lista de A não traz serviço de B');
reset role;
set local role anon;
select throws_ok($$select * from public.service_price_list(pg_temp.a())$$, '42501', null,
  'I: anon chamando: sem permissão');
reset role;

-- ---------------------------------------------------------------------------
-- A. Avulso agendado por quem não vê valores nasce com o preço de tabela
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('10');
select lives_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind)
  values ('aa414000-0000-4000-8000-0000000000a1', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000001', '2030-03-05 10:00+00', 30, 'single')$$,
  'A: quem não vê valores agenda o avulso sem preço');
reset role;
select is((select price_cents from public.appointments where id = 'aa414000-0000-4000-8000-0000000000a1'),
  5000::bigint, 'A: nasceu com o preço de tabela do serviço (50 €), não com o do profissional (45 €)');
set local role authenticated;
select pg_temp.act_as('10');
select lives_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind)
  values ('aa414000-0000-4000-8000-0000000000a2', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000010', '2030-03-05 11:00+00', 30, 'single')$$,
  'A: o mesmo para profissional sem preço próprio');
reset role;
select is((select price_cents from public.appointments where id = 'aa414000-0000-4000-8000-0000000000a2'),
  5000::bigint, 'A: nasceu com o preço de tabela do serviço (50 €)');
set local role authenticated;
select pg_temp.act_as('10');
select throws_ok($$insert into public.appointments (organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('a4140000-0000-4000-8000-00000000000a', 'f4140000-0000-4000-8000-0000000000a1',
    'e4140000-0000-4000-8000-0000000000a1', '41400000-0000-4000-8000-000000000010',
    '2030-03-05 12:00+00', 30, 'single', 1)$$, '42501', 'price_not_allowed',
  'A: preço diferente do de tabela continua exigindo agenda.price_override');
reset role;

-- A2. Quem não vê valores nunca manda preço (certo ou errado); o preço combinado não se perde
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e4140000-0000-4000-8000-0000000000a2', 'a4140000-0000-4000-8000-00000000000a', 'Massagem', 30,
   true, false, false, 7000);
set local role authenticated;
select pg_temp.act_as('10');
select throws_ok($$insert into public.appointments (organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('a4140000-0000-4000-8000-00000000000a', 'f4140000-0000-4000-8000-0000000000a1',
    'e4140000-0000-4000-8000-0000000000a1', '41400000-0000-4000-8000-000000000010',
    '2030-03-05 13:00+00', 30, 'single', 5000)$$, '42501', 'price_not_allowed',
  'A2: sem ver valores, mandar o preço IGUAL ao de tabela também é recusado');
select throws_ok($$insert into public.appointments (organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('a4140000-0000-4000-8000-00000000000a', 'f4140000-0000-4000-8000-0000000000a1',
    'e4140000-0000-4000-8000-0000000000a1', '41400000-0000-4000-8000-000000000010',
    '2030-03-05 13:00+00', 30, 'single', 4000)$$, '42501', 'price_not_allowed',
  'A2: sem ver valores, mandar preço diferente é recusado');
select pg_temp.act_as('11');
select lives_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('aa414000-0000-4000-8000-0000000000a3', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000010', '2030-03-05 14:00+00', 30, 'single', 5000)$$,
  'A2: quem vê valores manda o preço igual ao de tabela e grava');
select lives_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents, price_note)
  values ('aa414000-0000-4000-8000-0000000000a4', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000010', '2030-03-05 15:00+00', 30, 'single', 4000, 'Desconto combinado')$$,
  'A2: quem vê valores e ajusta preço cria o atendimento com preço combinado');
select pg_temp.act_as('10');
select lives_ok($$update public.appointments set notes = 'Trazer exames'
   where id = 'aa414000-0000-4000-8000-0000000000a4'$$,
  'A2: quem não vê valores muda só as observações do atendimento com preço combinado');
reset role;
select is((select row(a.price_cents, a.price_note, a.price_changed_by)::text from public.appointments a
            where a.id = 'aa414000-0000-4000-8000-0000000000a4'),
  row(4000::bigint, 'Desconto combinado'::text, '41400000-0000-4000-8000-000000000011'::uuid)::text,
  'A2: o preço combinado, a nota e quem o mudou ficaram como estavam (só observações)');
set local role authenticated;
select pg_temp.act_as('10');
select lives_ok($$update public.appointments set price_cents = null, notes = 'Outra observação'
   where id = 'aa414000-0000-4000-8000-0000000000a4'$$,
  'A2: quem não vê valores manda preço nulo no update: aceito');
reset role;
select is((select row(a.price_cents, a.price_note, a.price_changed_by)::text from public.appointments a
            where a.id = 'aa414000-0000-4000-8000-0000000000a4'),
  row(4000::bigint, 'Desconto combinado'::text, '41400000-0000-4000-8000-000000000011'::uuid)::text,
  'A2: preço nulo no update não apaga o preço combinado nem o registro de quem o mudou');
set local role authenticated;
select pg_temp.act_as('10');
select throws_ok($$update public.appointments set price_cents = 1
   where id = 'aa414000-0000-4000-8000-0000000000a4'$$, '42501', 'price_not_allowed',
  'A2: quem não vê valores não muda o preço para outro valor');
select throws_ok($$update public.appointments set price_cents = 4000
   where id = 'aa414000-0000-4000-8000-0000000000a4'$$, '42501', 'price_not_allowed',
  'A2: mandar o preço IGUAL ao atual no update também é recusado (não dá para sondar o preço)');
select pg_temp.act_as('11');
select lives_ok($$update public.appointments set price_cents = null
   where id = 'aa414000-0000-4000-8000-0000000000a4'$$,
  'A2: quem vê valores e ajusta preço manda nulo no update: aceito');
reset role;
select is((select row(a.price_cents, a.price_note, a.price_changed_by)::text from public.appointments a
            where a.id = 'aa414000-0000-4000-8000-0000000000a4'),
  row(4000::bigint, 'Desconto combinado'::text, '41400000-0000-4000-8000-000000000011'::uuid)::text,
  'A2: nulo de quem vê valores também mantém o preço combinado');
set local role authenticated;
select pg_temp.act_as('10');
select lives_ok($$update public.appointments set service_id = 'e4140000-0000-4000-8000-0000000000a2',
     price_cents = null where id = 'aa414000-0000-4000-8000-0000000000a4'$$,
  'A2: quem não vê valores troca o serviço com preço nulo');
reset role;
select is((select row(a.price_cents, a.price_note, a.price_changed_by)::text from public.appointments a
            where a.id = 'aa414000-0000-4000-8000-0000000000a4'),
  row(7000::bigint, null::text, null::uuid)::text,
  'A2: serviço trocado: o preço vira o de tabela do novo serviço (70 €), sem nota nem autor');
select is((select price_cents from public.appointments where id = 'aa414000-0000-4000-8000-0000000000a3'),
  5000::bigint, 'A2: o avulso de quem vê valores gravou o preço de tabela (50 €)');

-- ---------------------------------------------------------------------------
-- S. Venda "não vende": sales.create depende de sales.finance_view
-- ---------------------------------------------------------------------------
select ok((select c.depends_on @> array['sales.view', 'sales.finance_view']::text[]
              and cardinality(c.depends_on) = 2
             from public.permission_catalog c where c.key = 'sales.create'),
  'S: sales.create depende de sales.view e sales.finance_view');
insert into public.roles (id, organization_id, name) values
  ('c4140000-0000-4000-8000-000000000011', 'a4140000-0000-4000-8000-00000000000a', 'Teste de dependência');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c4140000-0000-4000-8000-000000000011', 'a4140000-0000-4000-8000-00000000000a', 'sales.view', null, null);
select throws_ok($$insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
  values ('c4140000-0000-4000-8000-000000000011', 'a4140000-0000-4000-8000-00000000000a', 'sales.create', null, null)$$,
  'P0L05', 'permission_dependency', 'S: não salva perfil com sales.create sem sales.finance_view');
select lives_ok($$insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
  values ('c4140000-0000-4000-8000-000000000011', 'a4140000-0000-4000-8000-00000000000a', 'sales.finance_view', null, null),
         ('c4140000-0000-4000-8000-000000000011', 'a4140000-0000-4000-8000-00000000000a', 'sales.create', null, null)$$,
  'S: com sales.finance_view no mesmo perfil, salva');
select is((select count(*)::integer from public.role_permissions c
            where c.permission_key = 'sales.create'
              and c.role_id <> 'c4140000-0000-4000-8000-000000000006'
              and not exists (select 1 from public.role_permissions f
                               where f.role_id = c.role_id and f.permission_key = 'sales.finance_view')),
  0, 'S: nenhum perfil tem sales.create sem sales.finance_view (fora o resto plantado neste teste)');
select is((select count(*)::integer from public.role_permissions rp
             join public.roles r on r.id = rp.role_id
            where r.organization_id = pg_temp.a() and r.name = 'Profissional'
              and rp.permission_key = 'sales.create'),
  0, 'S: o perfil de fábrica Profissional de clínica nova nasce sem sales.create');

set local role authenticated;
select pg_temp.act_as('06');
select throws_ok($$select public.register_sale(pg_temp.a(), pg_temp.sale_json('01'), '[]'::jsonb, '[]'::jsonb)$$,
  '42501', null, 'S: register_sale sem sales.finance_view é recusado');
select pg_temp.act_as('07');
select lives_ok($$select public.register_sale(pg_temp.a(), pg_temp.sale_json('02'), '[]'::jsonb, '[]'::jsonb)$$,
  'S: com sales.finance_view e sales.create, a venda é registrada');
reset role;
select is((select count(*)::integer from public.sales where organization_id = pg_temp.a()), 1,
  'S: só a venda de quem vê valores foi gravada');

-- ---------------------------------------------------------------------------
-- R. Remarcar fora do prazo: a cópia leva o preço combinado, sem que quem não vê valores o escolha
-- ---------------------------------------------------------------------------
insert into public.patients (id, organization_id, full_name) values
  ('f4140000-0000-4000-8000-0000000000a2', 'a4140000-0000-4000-8000-00000000000a', 'Paciente A2'),
  ('f4140000-0000-4000-8000-0000000000b1', 'b4140000-0000-4000-8000-00000000000b', 'Paciente B');
-- Originais criados como postgres, com mais de 15 min de vida (a remarcação exige): b1 a 5 h (dentro
-- do prazo de 24 h, vai gerar a cópia); b2 do mesmo paciente e serviço (a marca vale); b3 de outro
-- paciente; b4 de outro serviço; b5 da clínica B. Todos com o preço combinado de 40 € e nota.
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents, price_note, created_at) values
  ('aa414000-0000-4000-8000-0000000000b1', 'a4140000-0000-4000-8000-00000000000a',
   'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
   '41400000-0000-4000-8000-000000000010', now() + interval '5 hours', 30, 'single', 4000,
   'Desconto combinado', now() - interval '1 day'),
  ('aa414000-0000-4000-8000-0000000000b2', 'a4140000-0000-4000-8000-00000000000a',
   'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
   '41400000-0000-4000-8000-000000000010', '2030-04-01 10:00+00', 30, 'single', 4000,
   'Desconto combinado', now() - interval '1 day'),
  ('aa414000-0000-4000-8000-0000000000b3', 'a4140000-0000-4000-8000-00000000000a',
   'f4140000-0000-4000-8000-0000000000a2', 'e4140000-0000-4000-8000-0000000000a1',
   '41400000-0000-4000-8000-000000000010', '2030-04-01 11:00+00', 30, 'single', 4000,
   'Desconto combinado', now() - interval '1 day'),
  ('aa414000-0000-4000-8000-0000000000b4', 'a4140000-0000-4000-8000-00000000000a',
   'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a2',
   '41400000-0000-4000-8000-000000000010', '2030-04-01 12:00+00', 30, 'single', 4000,
   'Desconto combinado', now() - interval '1 day');
-- O gatilho grava created_at = agora; a remarcação exige mais de 15 min de vida, então envelhecemos a linha.
set local session_replication_role = replica;
update public.appointments set created_at = now() - interval '1 day'
 where id = 'aa414000-0000-4000-8000-0000000000b1';
-- B não tem profissional de saúde; só a linha importa
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, ends_at, duration_min, charge_kind, price_cents, price_note, created_at) values
  ('aa414000-0000-4000-8000-0000000000b5', 'b4140000-0000-4000-8000-00000000000b',
   'f4140000-0000-4000-8000-0000000000b1', 'e4140000-0000-4000-8000-0000000000b1',
   '41400000-0000-4000-8000-000000000008', '2030-04-01 13:00+00', '2030-04-01 13:30+00', 30, 'single', 4000,
   'Desconto combinado', now() - interval '1 day');
set local session_replication_role = origin;
select is((select row(price_cents, price_note)::text from public.appointments
            where id = 'aa414000-0000-4000-8000-0000000000b1'),
  row(4000::bigint, 'Desconto combinado'::text)::text, 'R: o original ficou com o preço combinado (40 €)');

insert into public.org_settings (organization_id, cancel_deadline_hours)
values ('a4140000-0000-4000-8000-00000000000a', 24)
on conflict (organization_id) do update set cancel_deadline_hours = 24;
set local role authenticated;
select pg_temp.act_as('10');
select lives_ok($$select public.reschedule_appointment('a4140000-0000-4000-8000-00000000000a',
    'aa414000-0000-4000-8000-0000000000b1', '2030-04-02 10:00+00', null, null, 'patient', null,
    (select a.updated_at from public.appointments a where a.id = 'aa414000-0000-4000-8000-0000000000b1'),
    (select r.id from public.appointment_status_reasons r
      where r.organization_id = 'a4140000-0000-4000-8000-00000000000a' and r.label = 'Outro'))$$,
  'R: quem não vê valores remarca fora do prazo (nasce a cópia)');
reset role;
select is((select row(a.price_cents, a.price_note)::text from public.appointments a
            where a.patient_id = 'f4140000-0000-4000-8000-0000000000a1' and a.starts_at = '2030-04-02 10:00+00'
              and a.id <> 'aa414000-0000-4000-8000-0000000000b1'),
  row(4000::bigint, 'Desconto combinado'::text)::text,
  'R: a cópia leva o MESMO preço combinado (40 €, não o de tabela) e a mesma nota');
select is((select count(*)::integer from public.appointments a
            where a.patient_id = 'f4140000-0000-4000-8000-0000000000a1' and a.starts_at = '2030-04-02 10:00+00'
              and a.id <> 'aa414000-0000-4000-8000-0000000000b1'), 1,
  'R: nasceu uma cópia (outra marcação, não a original movida)');
select is((select status from public.appointments where id = 'aa414000-0000-4000-8000-0000000000b1'),
  'cancelled', 'R: a original ficou Desmarcada fora do prazo');

-- A marca da remarcação é uma linha em app.price_copies, que só o banco escreve: forjar um GUC
-- (a marca antiga) não faz nada, e o preço enviado continua recusado.
set local role authenticated;
select pg_temp.act_as('10');
select set_config('app.price_copy_of', 'aa414000-0000-4000-8000-0000000000b2', true);
select throws_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('aa414000-0000-4000-8000-0000000000c1', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000010', '2030-04-03 10:00+00', 30, 'single', 5000)$$,
  '42501', 'price_not_allowed', 'R: forjar a marca com set_config não vale: preço de tabela (50 €) continua recusado');
select throws_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('aa414000-0000-4000-8000-0000000000c2', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000010', '2030-04-03 11:00+00', 30, 'single', 1)$$,
  '42501', 'price_not_allowed', 'R: forjar a marca com set_config não vale: outro preço também é recusado');
reset role;
select is((select count(*) from public.appointments
            where id in ('aa414000-0000-4000-8000-0000000000c1', 'aa414000-0000-4000-8000-0000000000c2')),
  0::bigint, 'R: com a marca forjada, nenhuma marcação nasce');
-- Marca real (linha em app.price_copies) apontando para atendimento de outro paciente (b3), de outro
-- serviço (b4) e da outra clínica (b5): a cópia NÃO leva o preço deles, nasce com o de tabela (50 €).
insert into app.price_copies (new_id, from_id) values
  ('aa414000-0000-4000-8000-0000000000d1', 'aa414000-0000-4000-8000-0000000000b3'),
  ('aa414000-0000-4000-8000-0000000000d2', 'aa414000-0000-4000-8000-0000000000b4'),
  ('aa414000-0000-4000-8000-0000000000d3', 'aa414000-0000-4000-8000-0000000000b5');
set local role authenticated;
select pg_temp.act_as('10');
select lives_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('aa414000-0000-4000-8000-0000000000d1', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000010', '2030-04-03 11:00+00', 30, 'single', null)$$,
  'R: marca de atendimento de outro paciente: a cópia não leva o preço dele');
select lives_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('aa414000-0000-4000-8000-0000000000d2', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000010', '2030-04-03 12:00+00', 30, 'single', null)$$,
  'R: marca de atendimento de outro serviço: a cópia não leva o preço dele');
select lives_ok($$insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values ('aa414000-0000-4000-8000-0000000000d3', 'a4140000-0000-4000-8000-00000000000a',
    'f4140000-0000-4000-8000-0000000000a1', 'e4140000-0000-4000-8000-0000000000a1',
    '41400000-0000-4000-8000-000000000010', '2030-04-03 13:00+00', 30, 'single', null)$$,
  'R: marca de atendimento de a outra clínica: a cópia não leva o preço dele');
reset role;
select is((select array_agg(price_cents order by id) from public.appointments
            where id in ('aa414000-0000-4000-8000-0000000000d1', 'aa414000-0000-4000-8000-0000000000d2',
                         'aa414000-0000-4000-8000-0000000000d3')),
  array[5000, 5000, 5000]::bigint[], 'R: com marca que não confere, a cópia nasce com o preço de tabela (50 €)');

-- ---------------------------------------------------------------------------
-- P2. Pagar para marcar com quem não vê valores: preço nulo não escapa da regra
-- ---------------------------------------------------------------------------
insert into public.org_settings (organization_id, booking_payment_mode)
values ('a4140000-0000-4000-8000-00000000000a', 'full')
on conflict (organization_id) do update set booking_payment_mode = 'full';
select set_config('app.price_copy_of', '', true);
set local role authenticated;
select pg_temp.act_as('10');
select lives_ok($$select public.create_appointment('a4140000-0000-4000-8000-00000000000a', jsonb_build_object(
    'client_request_id', 'ce414000-0000-4000-8000-0000000000f1',
    'patient_id', 'f4140000-0000-4000-8000-0000000000a1',
    'service_id', 'e4140000-0000-4000-8000-0000000000a1',
    'professional_user_id', '41400000-0000-4000-8000-000000000010',
    'starts_at', '2030-05-01 10:00+00'::timestamptz, 'duration_min', 30, 'charge_kind', 'single'))$$,
  'P2: quem não vê valores marca o avulso sem preço, com pagar para marcar ligado');
reset role;
select is((select a.status from public.appointments a
            where a.client_request_id = 'ce414000-0000-4000-8000-0000000000f1'),
  'pending_payment', 'P2: nasce Aguardando pagamento, nunca Agendado sem pagamento');
select is((select a.price_cents from public.appointments a
            where a.client_request_id = 'ce414000-0000-4000-8000-0000000000f1'),
  5000::bigint, 'P2: com o preço de tabela (50 €) já preenchido');

select * from finish();
rollback;
