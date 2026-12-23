-- Tarefa 1.10c: número do seguro do paciente, packs prontos do serviço (public.service_packs e
-- save_service com p_packs), venda ligada a um pack (sales.service_pack_id) e atendimento com
-- "Cobrança a definir" (appointments.charge_kind = 'pending'). Inclui isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(49);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal (Lisboa), B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3600000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-360-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b3600000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-360-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-360-%';

insert into auth.users (id, email)
select ('36000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste360.local'
  from unnest(array['01','02','04','07']) as n;

insert into public.roles (id, organization_id, name)
values ('c3600000-0000-4000-8000-000000000004', 'a3600000-0000-4000-8000-00000000000a', 'Só agenda');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c3600000-0000-4000-8000-000000000004', 'a3600000-0000-4000-8000-00000000000a', 'agenda.view', 'team');

-- 01 admin A; 02 Profissional A; 04 só vê a agenda; 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('36000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3600000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a3600000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a3600000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Só agenda'),
    ('b3600000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.insurances (id, organization_id, name) values
  ('13600000-0000-4000-8000-0000000000a1', 'a3600000-0000-4000-8000-00000000000a', 'Seguro Teste 360');

insert into public.patients (id, organization_id, full_name) values
  ('f3600000-0000-4000-8000-0000000000a1', 'a3600000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3600000-0000-4000-8000-0000000000b1', 'b3600000-0000-4000-8000-00000000000b', 'Paciente de B');

-- a1 Fisioterapia: avulso e pacote (60 €). a2 Pilates 10: só pacote (70 €). a3 Só avulso (50 €).
-- b1 serviço de B.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e3600000-0000-4000-8000-0000000000a1', 'a3600000-0000-4000-8000-00000000000a', 'Fisioterapia', 30, true, true, false, 6000),
  ('e3600000-0000-4000-8000-0000000000a2', 'a3600000-0000-4000-8000-00000000000a', 'Pilates 10', 30, false, true, false, 7000),
  ('e3600000-0000-4000-8000-0000000000a3', 'a3600000-0000-4000-8000-00000000000a', 'Só avulso', 30, true, false, false, 5000),
  ('e3600000-0000-4000-8000-0000000000b1', 'b3600000-0000-4000-8000-00000000000b', 'Serviço de B', 30, true, true, false, 4000);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '36000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '3600000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.svc(p text) returns uuid language sql immutable as $$
  select ('e3600000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.svc(text) to authenticated;

create function pg_temp.appt(p text) returns uuid language sql immutable as $$
  select ('aa360000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.appt(text) to authenticated;

-- O pack ativo ou não do serviço, pela quantidade de sessões (lido como postgres).
create function pg_temp.pack(p_service text, p_sessions int) returns uuid
language sql stable security definer as $$
  select p.id from public.service_packs p
   where p.service_id = pg_temp.svc(p_service) and p.sessions = p_sessions
$$;
grant execute on function pg_temp.pack(text, int) to authenticated;

-- O serviço como o editor manda (só pacote, 70 €).
create function pg_temp.pilates_json() returns jsonb language sql immutable as $$
  select jsonb_build_object('id', 'e3600000-0000-4000-8000-0000000000a2', 'name', 'Pilates 10',
    'duration_min', 30, 'sells_single', false, 'sells_package', true, 'sells_plan', false,
    'single_price_cents', 7000)
$$;
grant execute on function pg_temp.pilates_json() to authenticated;

-- Venda de pacote do Pilates 10 à vista; p_extra troca ou acrescenta. 1.33: a venda de pack é
-- pelo valor do pack, sem desconto (full = total = valor do pack).
create function pg_temp.sale_json(p_req text, p_extra jsonb default '{}')
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'client_request_id', ('ce360000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f3600000-0000-4000-8000-0000000000a1',
    'service_id', 'e3600000-0000-4000-8000-0000000000a2',
    'kind', 'package', 'quantity', 5,
    'full_price_cents', 30000, 'discount_cents', 0, 'total_cents', 30000,
    'unit_price_cents', 6000, 'payment_mode', 'upfront') || p_extra
$$;
grant execute on function pg_temp.sale_json(text, jsonb) to authenticated;

create function pg_temp.reg(p_org text, p_req text, p_extra jsonb default '{}')
returns uuid language sql as $$
  select public.register_sale(pg_temp.org(p_org), pg_temp.sale_json(p_req, p_extra),
    jsonb_build_array(jsonb_build_object(
      'amount_cents', coalesce((p_extra ->> 'total_cents')::bigint, 30000), 'due_date', '2027-01-04')),
    '[]'::jsonb)
$$;
grant execute on function pg_temp.reg(text, text, jsonb) to authenticated;

-- INSERT de um atendimento de A.
create function pg_temp.mk(p_id text, p_kind text, p_service text default 'a2',
    p_price bigint default null, p_sale uuid default null)
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id,
      professional_user_id, starts_at, duration_min, charge_kind, price_cents, sale_id)
  values (pg_temp.appt(p_id), pg_temp.org('a'), 'f3600000-0000-4000-8000-0000000000a1',
      pg_temp.svc(p_service), '36000000-0000-4000-8000-000000000002',
      '2027-01-04 10:00+00'::timestamptz + (p_id::int * interval '1 hour'), 30, p_kind, p_price, p_sale)
$$;
grant execute on function pg_temp.mk(text, text, text, bigint, uuid) to authenticated;

-- Os lançamentos do atendimento ("valor,situação"; vazio = nenhum), lidos como postgres.
create function pg_temp.charge(p text) returns text language sql security definer as $$
  select coalesce(string_agg(concat_ws(',', e.amount_cents, e.status), ';'), '')
    from public.finance_entries e where e.appointment_id = pg_temp.appt(p)
$$;
grant execute on function pg_temp.charge(text) to authenticated;

create temp table keep (k text primary key, v uuid);
grant all on keep to authenticated;

-- ===========================================================================
-- Estrutura e privilégios
-- ===========================================================================
select has_column('public', 'patients', 'insurance_number', 'o paciente guarda o número do seguro');
select has_table('public', 'service_packs', 'existe a tabela dos packs prontos');
select has_column('public', 'sales', 'service_pack_id', 'a venda guarda o pack escolhido');
select ok(
  not has_table_privilege('anon', 'public.service_packs', 'SELECT')
  and not has_table_privilege('authenticated', 'public.service_packs', 'DELETE')
  and has_table_privilege('authenticated', 'public.service_packs', 'SELECT, INSERT, UPDATE'),
  'pack não se apaga pela API (venda antiga aponta para ele); anon não lê');

-- ===========================================================================
-- (A) Número do seguro
-- ===========================================================================
select pg_temp.act_as('01');
set local role authenticated;

select throws_ok(
  $$ update public.patients set insurance_number = '123456789'
      where id = 'f3600000-0000-4000-8000-0000000000a1' $$,
  '23514', null, 'número sem seguro escolhido é recusado');
select throws_ok(
  $$ update public.patients set insurance_id = '13600000-0000-4000-8000-0000000000a1',
       insurance_number = 'abc$%' where id = 'f3600000-0000-4000-8000-0000000000a1' $$,
  '23514', null, 'número com caractere inválido é recusado');
select throws_ok(
  $$ update public.patients set insurance_id = '13600000-0000-4000-8000-0000000000a1',
       insurance_number = repeat('1', 41) where id = 'f3600000-0000-4000-8000-0000000000a1' $$,
  '23514', null, 'número com mais de 40 caracteres é recusado');
select lives_ok(
  $$ update public.patients set insurance_id = '13600000-0000-4000-8000-0000000000a1',
       insurance_number = 'AB 123.456/7-8' where id = 'f3600000-0000-4000-8000-0000000000a1' $$,
  'número válido com seguro é gravado');
select throws_ok(
  $$ update public.patients set insurance_id = null where id = 'f3600000-0000-4000-8000-0000000000a1' $$,
  '23514', null, 'tirar o seguro sem tirar o número é recusado');

-- O recibo leva o seguro e o número (para faturar a consulta).
reset role;
insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
    category_id, status, paid_at, paid_method, patient_id)
select 'fe360000-0000-4000-8000-0000000000a1', pg_temp.org('a'), 'income', 'Consulta', 6000,
       '2027-01-04', c.id, 'paid', now(), 'cash', 'f3600000-0000-4000-8000-0000000000a1'
  from public.finance_categories c
 where c.organization_id = pg_temp.org('a') and c.kind = 'income' and c.default_key = 'sales';
select pg_temp.act_as('01');
set local role authenticated;
select is(
  public.finance_receipt(pg_temp.org('a'), 'fe360000-0000-4000-8000-0000000000a1') -> 'payer' -> 'insurance',
  '{"name": "Seguro Teste 360", "number": "AB 123.456/7-8"}'::jsonb,
  'o recibo traz o seguro e o número do paciente');
reset role;
update public.patients set insurance_number = null where id = 'f3600000-0000-4000-8000-0000000000a1';
select pg_temp.act_as('01');
set local role authenticated;
select is(
  public.finance_receipt(pg_temp.org('a'), 'fe360000-0000-4000-8000-0000000000a1') -> 'payer' -> 'insurance' ->> 'number',
  null, 'sem número, o recibo traz só o seguro');

-- ===========================================================================
-- (C) Packs prontos
-- ===========================================================================
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.pilates_json(), '[]', '[]',
       '[{"sessions":5,"total_cents":30000,"sort":0},{"sessions":10,"total_cents":55000,"sort":1}]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a2'))) $$,
  'save_service grava os packs junto com o serviço');
reset role;
select is(
  (select string_agg(p.sessions || ':' || p.total_cents || ':' || p.active, ',' order by p.sort)
     from public.service_packs p where p.service_id = pg_temp.svc('a2')),
  '5:30000:true,10:55000:true', 'os dois packs ficam ativos, na ordem');
set local role authenticated;
-- 1.33: o teto "pack <= avulso x sessões" saiu (o pack é o preço; o avulso pode nem existir). O pack
-- de 10 sobe para 950 € (acima de 70 € x 10) e é aceito; o "religar" mais abaixo o devolve a 550 €.
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.pilates_json(), '[]', '[]',
       '[{"sessions":5,"total_cents":30000,"sort":0},{"sessions":10,"total_cents":95000,"sort":1}]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a2'))) $$,
  'pack mais caro que avulso x sessões é aceito (sem o teto)');
select throws_like(
  $$ insert into public.service_packs (organization_id, service_id, sessions, total_cents)
     values (pg_temp.org('a'), pg_temp.svc('a3'), 5, 20000) $$,
  '%pack_requires_package%', 'pack em serviço que não vende pacote é recusado');
select throws_like(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.pilates_json(), '[]', '[]',
       (select jsonb_agg(jsonb_build_object('sessions', n, 'total_cents', n * 6000, 'sort', n))
          from generate_series(2, 12) n),
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a2'))) $$,
  '%too_many_packs%', 'o 11.º pack ativo é recusado');
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.pilates_json(), '[]', '[]', null,
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a2'))) $$,
  'save_service sem packs (nulo) não mexe neles');
select is(
  (select count(*)::int from public.service_packs p where p.service_id = pg_temp.svc('a2') and p.active),
  2, 'packs continuam ativos quando a lista vem nula');
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.pilates_json(), '[]', '[]',
       '[{"sessions":5,"total_cents":30000,"sort":0}]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a2'))) $$,
  'save_service com um pack a menos');
select is(
  (select string_agg(p.sessions || ':' || p.active, ',' order by p.sessions)
     from public.service_packs p where p.service_id = pg_temp.svc('a2')),
  '5:true,10:false', 'pack sumido da lista fica desligado, nunca apagado');
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.pilates_json(), '[]', '[]',
       '[{"sessions":5,"total_cents":30000,"sort":0},{"sessions":10,"total_cents":55000,"sort":1}]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a2'))) $$,
  'religar o pack de 10 pela lista');
select is(
  (select count(*)::int from public.service_packs p where p.service_id = pg_temp.svc('a2') and p.active),
  2, 'o pack de 10 volta a valer (o mesmo registro)');

reset role;
select pg_temp.act_as('02');
set local role authenticated;
select throws_ok(
  $$ insert into public.service_packs (organization_id, service_id, sessions, total_cents)
     values (pg_temp.org('a'), pg_temp.svc('a1'), 5, 25000) $$,
  '42501', null, 'quem não edita serviços não cria pack');
select is(
  (select count(*)::int from public.service_packs p where p.service_id = pg_temp.svc('a2')),
  2, 'membro da clínica lê os packs');

reset role;
select pg_temp.act_as('07');
set local role authenticated;
select is(
  (select count(*)::int from public.service_packs p where p.organization_id = pg_temp.org('a')),
  0, 'clínica B não lê os packs de A');
select throws_like(
  $$ select public.register_sale(pg_temp.org('b'), jsonb_build_object(
       'client_request_id', 'ce360000-0000-4000-8000-0000000000b1',
       'patient_id', 'f3600000-0000-4000-8000-0000000000b1',
       'service_id', 'e3600000-0000-4000-8000-0000000000b1',
       'kind', 'package', 'quantity', 5, 'full_price_cents', 20000, 'discount_cents', 0,
       'total_cents', 20000, 'unit_price_cents', 4000, 'payment_mode', 'per_session',
       'service_pack_id', pg_temp.pack('a2', 5)), '[]', '[]') $$,
  '%pack_mismatch%', 'clínica B não usa pack de A na venda');

-- ===========================================================================
-- Venda com pack
-- ===========================================================================
reset role;
-- O Pilates 10 passa a vender plano também, para provar que o pack só vale no pacote.
update public.services set sells_plan = true, plan_sessions_per_week = 2 where id = pg_temp.svc('a2');
select pg_temp.act_as('01');
set local role authenticated;

select lives_ok(
  $$ insert into keep select 'v1', pg_temp.reg('a', '01', jsonb_build_object('service_pack_id', pg_temp.pack('a2', 5))) $$,
  'venda com o pack de 5 e quantidade 5 é gravada');
select is(
  (select s.service_pack_id from public.sales s where s.id = (select v from keep where k = 'v1')),
  pg_temp.pack('a2', 5), 'a venda guarda o pack');
select throws_like(
  $$ select pg_temp.reg('a', '02', jsonb_build_object('service_pack_id', pg_temp.pack('a2', 5),
       'quantity', 6, 'full_price_cents', 42000, 'discount_cents', 12000)) $$,
  '%pack_mismatch%', 'quantidade diferente das sessões do pack é recusada');
select throws_like(
  $$ select pg_temp.reg('a', '03', jsonb_build_object('service_pack_id', pg_temp.pack('a2', 5),
       'service_id', pg_temp.svc('a1'), 'full_price_cents', 30000, 'discount_cents', 0)) $$,
  '%pack_mismatch%', 'pack de outro serviço é recusado');
select throws_like(
  $$ select pg_temp.reg('a', '04', jsonb_build_object('service_pack_id', pg_temp.pack('a2', 5),
       'kind', 'plan', 'plan_months', 1, 'period_start', '2027-01-01', 'period_end', '2027-01-31')) $$,
  '%pack_mismatch%', 'pack só vale em venda de pacote');
select throws_like(
  $$ update public.sales set service_pack_id = null where id = (select v from keep where k = 'v1') $$,
  '%sale_amount_locked%', 'o pack da venda não muda depois de criada');

reset role;
update public.service_packs set active = false where id = pg_temp.pack('a2', 10);
select pg_temp.act_as('01');
set local role authenticated;
select throws_like(
  $$ select pg_temp.reg('a', '05', jsonb_build_object('service_pack_id', pg_temp.pack('a2', 10),
       'quantity', 10, 'full_price_cents', 70000, 'discount_cents', 15000, 'total_cents', 55000)) $$,
  '%pack_mismatch%', 'pack desligado não entra em venda nova');

-- ===========================================================================
-- (D) Cobrança a definir
-- ===========================================================================
select lives_ok($$ select pg_temp.mk('01', 'pending') $$,
  'atendimento com cobrança a definir é gravado sem preço');
select is(pg_temp.charge('01'), '', 'cobrança a definir não cria lançamento');
select throws_ok($$ select pg_temp.mk('02', 'pending', 'a2', 7000) $$,
  '23514', null, 'cobrança a definir não leva preço');
select throws_ok($$ select pg_temp.mk('03', 'pending', 'a2', null, (select v from keep where k = 'v1')) $$,
  '23514', null, 'cobrança a definir não leva venda');

select lives_ok(
  $$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('01'), (select v from keep where k = 'v1')) $$,
  '"Usar em um pacote" resolve a cobrança a definir');
select is(
  (select a.charge_kind || ':' || coalesce(a.sale_id::text, '') from public.appointments a where a.id = pg_temp.appt('01')),
  'package:' || (select v from keep where k = 'v1')::text, 'o atendimento passa a contar na venda');
select is(pg_temp.charge('01'), '', 'venda paga à vista: nenhum lançamento avulso');

select lives_ok($$ select pg_temp.mk('04', 'pending') $$, 'outro atendimento a definir (só pacote)');
select throws_like(
  $$ update public.appointments set charge_kind = 'single', price_cents = 7000 where id = pg_temp.appt('04') $$,
  '%single_not_sold%', 'avulso em serviço só de pacote é recusado ao resolver');
select lives_ok(
  $$ update public.appointments set charge_kind = 'courtesy' where id = pg_temp.appt('04') $$,
  'cortesia resolve a cobrança a definir');
select is(pg_temp.charge('04'), '', 'cortesia não cria lançamento');

-- 1.36 (a): quem marca à mão não deixa "a definir" em serviço que vende avulso; só a IA (lei 5).
select throws_ok($$ select pg_temp.mk('05', 'pending', 'a1') $$,
  '23514', 'pending_requires_package_only', 'atendimento a definir de serviço que vende avulso é recusado');
-- O "a definir" do avulso vem da IA; quem tem agenda.edit resolve.
reset role;
select set_config('request.jwt.claims', '', true);
select app.set_audit_context('ai_agent', null, null);
select pg_temp.mk('05', 'pending', 'a1');
select app.set_audit_context('ui', null, null);
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ update public.appointments set charge_kind = 'single', price_cents = 6000 where id = pg_temp.appt('05') $$,
  'avulso resolve quando o serviço vende avulso');
select is(pg_temp.charge('05'), '6000,pending', 'o avulso cria o lançamento');

select lives_ok($$ select pg_temp.mk('06', 'pending') $$, 'mais um atendimento a definir');
reset role;
select pg_temp.act_as('04');
set local role authenticated;
update public.appointments set charge_kind = 'courtesy' where id = pg_temp.appt('06');
reset role;
select is(
  (select a.charge_kind from public.appointments a where a.id = pg_temp.appt('06')),
  'pending', 'quem não tem agenda.edit não resolve a cobrança');

select * from finish();
rollback;
