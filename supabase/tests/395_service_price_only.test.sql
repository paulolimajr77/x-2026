-- Tarefa 1.33 parte 2: sem preço por profissional (o preço é o do serviço).
--  - o preço avulso do serviço vale para todo profissional da lista (agenda);
--  - venda de pacote com qualquer profissional da lista, ou nenhum, pelo valor do pack do serviço;
--  - a venda não prende: venda antiga presa marca sessão com outro profissional;
--  - public.change_sale_professional recusa com sale_not_bound;
--  - preço por profissional mandado ao save_service não é gravado;
--  - a permissão sales.change_professional não existe mais;
--  - professional_not_in_service continua;
--  - isolamento A x B.
-- "Linha antiga" = preço por profissional gravado direto nas tabelas: mesmo que sobre, não vale.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(43);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal (Lisboa), B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3950000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-395-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b3950000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-395-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-395-%';

insert into auth.users (id, email)
select ('39500000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste395.local'
  from unnest(array['01','02','03','04','05','06']) as n;

-- 05 = Recepção: lê e escreve a agenda da equipe, vende; sem agenda.price_override.
insert into public.roles (id, organization_id, name) values
  ('c3950000-0000-4000-8000-000000000005', 'a3950000-0000-4000-8000-00000000000a', 'Recepção');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c3950000-0000-4000-8000-000000000005', 'a3950000-0000-4000-8000-00000000000a', 'agenda.view', 'team'),
  ('c3950000-0000-4000-8000-000000000005', 'a3950000-0000-4000-8000-00000000000a', 'agenda.create', 'team'),
  ('c3950000-0000-4000-8000-000000000005', 'a3950000-0000-4000-8000-00000000000a', 'agenda.edit', 'team'),
  ('c3950000-0000-4000-8000-000000000005', 'a3950000-0000-4000-8000-00000000000a', 'patients.view', 'team'),
  ('c3950000-0000-4000-8000-000000000005', 'a3950000-0000-4000-8000-00000000000a', 'sales.view', null),
  ('c3950000-0000-4000-8000-000000000005', 'a3950000-0000-4000-8000-00000000000a', 'sales.finance_view', null),
  ('c3950000-0000-4000-8000-000000000005', 'a3950000-0000-4000-8000-00000000000a', 'sales.create', null);

-- 01 admin A; 02 Ana, 03 Rui (na lista), 04 Bia (fora da lista); 05 Recepção; 06 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('39500000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3950000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a3950000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a3950000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Profissional'),
    ('a3950000-0000-4000-8000-00000000000a'::uuid, '04', 'health_professional', 'Profissional'),
    ('a3950000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'Recepção'),
    ('b3950000-0000-4000-8000-00000000000b'::uuid, '06', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3950000-0000-4000-8000-0000000000a1', 'a3950000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3950000-0000-4000-8000-0000000000b1', 'b3950000-0000-4000-8000-00000000000b', 'Paciente de B');

-- a1 Fisio: avulso 60 € e pacote, com Ana e Rui. a2 Massagem: pacote, sem lista.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e3950000-0000-4000-8000-0000000000a1', 'a3950000-0000-4000-8000-00000000000a', 'Fisio', 30, true, true, false, 6000),
  ('e3950000-0000-4000-8000-0000000000a2', 'a3950000-0000-4000-8000-00000000000a', 'Massagem', 30, true, true, false, 5000),
  ('e3950000-0000-4000-8000-0000000000b1', 'b3950000-0000-4000-8000-00000000000b', 'Serviço de B', 30, true, true, false, 4000);
insert into public.service_packs (id, organization_id, service_id, sessions, total_cents) values
  ('d3950000-0000-4000-8000-0000000000a1', 'a3950000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-0000000000a1', 5, 30000),
  ('d3950000-0000-4000-8000-0000000000a2', 'a3950000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-0000000000a2', 5, 20000),
  ('d3950000-0000-4000-8000-0000000000b1', 'b3950000-0000-4000-8000-00000000000b', 'e3950000-0000-4000-8000-0000000000b1', 5, 15000);
-- Linhas antigas: Rui com avulso de 120 € e pack de 5 a 500 €.
insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents) values
  ('a3950000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-0000000000a1', '39500000-0000-4000-8000-000000000002', null),
  ('a3950000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-0000000000a1', '39500000-0000-4000-8000-000000000003', 12000);
insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents) values
  ('a3950000-0000-4000-8000-00000000000a', 'd3950000-0000-4000-8000-0000000000a1', '39500000-0000-4000-8000-000000000003', 50000);

-- Ajudantes ------------------------------------------------------------------
create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '39500000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '3950000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('39500000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.u(text) to authenticated;

create function pg_temp.svc(p text) returns uuid language sql immutable as $$
  select ('e3950000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.svc(text) to authenticated;

create function pg_temp.pack(p text) returns uuid language sql immutable as $$
  select ('d3950000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.pack(text) to authenticated;

create function pg_temp.appt(p text) returns uuid language sql immutable as $$
  select ('aa395000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.appt(text) to authenticated;

-- INSERT de um atendimento de A.
create function pg_temp.mk(p_id text, p_prof text, p_kind text default 'single',
    p_price bigint default null, p_sale uuid default null, p_service text default 'a1')
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id,
      professional_user_id, starts_at, duration_min, charge_kind, price_cents, sale_id)
  values (pg_temp.appt(p_id), pg_temp.org('a'), 'f3950000-0000-4000-8000-0000000000a1',
      pg_temp.svc(p_service), pg_temp.u(p_prof),
      '2027-03-01 08:00+00'::timestamptz + (p_id::int * interval '1 hour'), 30, p_kind, p_price, p_sale)
$$;
grant execute on function pg_temp.mk(text, text, text, bigint, uuid, text) to authenticated;

-- Venda de pacote de 5 sessões, por atendimento. p_prof nulo = sem profissional.
create function pg_temp.reg(p_req text, p_service text, p_total bigint, p_prof uuid)
returns uuid language sql as $$
  select public.register_sale(pg_temp.org('a'), jsonb_build_object(
    'client_request_id', ('ce395000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f3950000-0000-4000-8000-0000000000a1',
    'service_id', pg_temp.svc(p_service), 'kind', 'package', 'quantity', 5,
    'full_price_cents', p_total, 'discount_cents', 0, 'total_cents', p_total,
    'unit_price_cents', p_total / 5, 'payment_mode', 'per_session',
    'service_pack_id', pg_temp.pack(p_service), 'professional_user_id', p_prof), '[]', '[]')
$$;
grant execute on function pg_temp.reg(text, text, bigint, uuid) to authenticated;

create function pg_temp.sale_at(p_sale uuid) returns timestamptz language sql security definer as $$
  select s.updated_at from public.sales s where s.id = p_sale
$$;
grant execute on function pg_temp.sale_at(uuid) to authenticated;

create temp table keep (k text primary key, v uuid);
grant all on keep to authenticated;
create function pg_temp.k(p text) returns uuid language sql stable as $$
  select v from keep where k = p
$$;
grant execute on function pg_temp.k(text) to authenticated;

-- Venda antiga presa ao Rui (como era antes: preço por profissional prendia o pacote).
alter table public.sales disable trigger sales_check_pack;
alter table public.sales disable trigger sales_check_professional;
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id,
    professional_user_id)
values ('5a395000-0000-4000-8000-0000000000a1', 'a3950000-0000-4000-8000-00000000000a',
    'f3950000-0000-4000-8000-0000000000a1', 'e3950000-0000-4000-8000-0000000000a1', 'package', 5,
    50000, 0, 50000, 10000, 'per_session', 'ce395000-0000-4000-8000-0000000000f1',
    '39500000-0000-4000-8000-000000000003');
alter table public.sales enable trigger sales_check_pack;
alter table public.sales enable trigger sales_check_professional;
insert into keep values ('old', '5a395000-0000-4000-8000-0000000000a1');

-- ===========================================================================
-- Permissão que saiu
-- ===========================================================================
select is(
  (select count(*)::int from public.permission_catalog where key = 'sales.change_professional'),
  0, 'sales.change_professional não está mais no catálogo');
select is(
  (select count(*)::int from public.role_permissions where permission_key = 'sales.change_professional'),
  0, 'nenhum perfil guarda sales.change_professional');
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('c3950000-0000-4000-8000-000000000005', pg_temp.org('a'), 'sales.change_professional') $$,
  null, null, 'não dá para conceder a permissão que saiu');
select pg_temp.act_as('01');
set local role authenticated;
select is(public.has_permission(pg_temp.org('a'), 'sales.change_professional'), false,
  'nem o Administrador tem a permissão que saiu');

-- ===========================================================================
-- Preço avulso: o do serviço, para todo profissional da lista
-- ===========================================================================
reset role;
select pg_temp.act_as('05');
set local role authenticated;
select ok(not app.service_priced_per_professional(pg_temp.org('a'), pg_temp.svc('a1')),
  'mesmo com linhas antigas de preço, o serviço não é "por profissional"');
select lives_ok($$ select pg_temp.mk('01', '02', 'single', null) $$,
  'Ana: preço nulo, nasce com o do serviço, sem "Alterar preço"');
select lives_ok($$ select pg_temp.mk('02', '03', 'single', null) $$,
  'Rui: o mesmo preço do serviço (nulo, nasce com o de tabela), sem "Alterar preço"');
select throws_like($$ select pg_temp.mk('03', '03', 'single', 12000) $$,
  '%price_not_allowed%', 'o antigo preço próprio do Rui agora é preço fora da tabela');
select throws_like($$ select pg_temp.mk('04', '04', 'single', null) $$,
  '%professional_not_in_service%', 'quem não está na lista não agenda o serviço');
select is(
  (select count(*)::int from public.appointments
    where id in (pg_temp.appt('01'), pg_temp.appt('02'))),
  2, 'a Recepção lê as marcações que fez');

-- ===========================================================================
-- Venda de pacote: qualquer profissional (ou nenhum), valor do pack do serviço
-- ===========================================================================
select lives_ok($$ insert into keep select 'none', pg_temp.reg('01', 'a1', 30000, null) $$,
  'venda sem profissional passa com o valor do pack do serviço');
select lives_ok($$ insert into keep select 'ana', pg_temp.reg('02', 'a1', 30000, pg_temp.u('02')) $$,
  'venda com a Ana passa com o mesmo valor');
select lives_ok($$ insert into keep select 'rui', pg_temp.reg('03', 'a1', 30000, pg_temp.u('03')) $$,
  'venda com o Rui passa com o mesmo valor');
select throws_like($$ select pg_temp.reg('04', 'a1', 50000, pg_temp.u('03')) $$,
  '%pack_price_mismatch%', 'o antigo valor de pack do Rui é recusado');
select throws_like($$ select pg_temp.reg('05', 'a1', 30000, pg_temp.u('04')) $$,
  '%professional_not_in_service%', 'venda com profissional fora da lista continua recusada');
select throws_like($$ select pg_temp.reg('06', 'a1', 30000, pg_temp.u('06')) $$,
  '%professional_not_in_service%', 'venda com profissional de outra clínica é recusada');
select lives_ok($$ insert into keep select 'mass', pg_temp.reg('07', 'a2', 20000, pg_temp.u('04')) $$,
  'serviço sem lista: qualquer profissional passa');
select is(
  (select count(*)::int from public.sales
    where id in (pg_temp.k('none'), pg_temp.k('ana'), pg_temp.k('rui'), pg_temp.k('mass'))
      and professional_user_id is null),
  4, 'nenhuma venda nova fica presa a um profissional');

-- ===========================================================================
-- Sessões: a venda antiga presa deixa de prender
-- ===========================================================================
select is(
  (select c.professional_user_id from public.charge_options(pg_temp.org('a'),
     'f3950000-0000-4000-8000-0000000000a1', pg_temp.svc('a1'), '2027-03-01') c
    where c.sale_id = pg_temp.k('old')),
  null, 'o Agendar não prende mais a venda antiga');
select lives_ok($$ select pg_temp.mk('05', '02', 'package', null, pg_temp.k('old')) $$,
  'sessão da venda do Rui com a Ana passa');
select lives_ok(
  $$ update public.appointments set professional_user_id = pg_temp.u('03') where id = pg_temp.appt('05') $$,
  'e remarcar entre os profissionais da lista também');
select throws_like(
  $$ update public.appointments set professional_user_id = pg_temp.u('04') where id = pg_temp.appt('05') $$,
  '%professional_not_in_service%', 'mas não para quem está fora da lista');
select lives_ok($$ select pg_temp.mk('06', '02', 'package', null, pg_temp.k('rui')) $$,
  'sessão de venda nova feita "com o Rui" marca com a Ana');

-- ===========================================================================
-- A troca de profissional não existe mais
-- ===========================================================================
reset role;
select pg_temp.act_as('01');
set local role authenticated;
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('old'), pg_temp.u('02'),
       null, 'Férias do Rui', pg_temp.sale_at(pg_temp.k('old'))) $$,
  '%sale_not_bound%', 'venda antiga presa: sale_not_bound');
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('ana'), pg_temp.u('03'),
       25000, 'Valor combinado', pg_temp.sale_at(pg_temp.k('ana'))) $$,
  '%sale_not_bound%', 'venda nova: sale_not_bound, também com valor novo');
select is(
  (select row(s.professional_user_id, a.total_cents)::text
     from public.sales s, public.sale_amounts(pg_temp.org('a'), pg_temp.k('old')) a
    where s.id = pg_temp.k('old')),
  row(pg_temp.u('03'), 50000::bigint)::text, 'a venda antiga fica como estava');

-- ===========================================================================
-- save_service: grava só quem faz
-- ===========================================================================
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'),
       jsonb_build_object('id', pg_temp.svc('a1'), 'name', 'Fisio', 'duration_min', 30,
         'sells_single', true, 'sells_package', true, 'sells_plan', false, 'single_price_cents', 6000),
       '[]', '[]', '[{"sessions":5,"total_cents":30000,"sort":0}]',
       jsonb_build_array(
         jsonb_build_object('user_id', pg_temp.u('02'), 'single_price_cents', 7000,
           'packs', jsonb_build_array(jsonb_build_object('sessions', 5, 'total_cents', 31000))),
         jsonb_build_object('user_id', pg_temp.u('04'), 'single_price_cents', 12000,
           'packs', jsonb_build_array(jsonb_build_object('sessions', 5, 'total_cents', 40000)))),
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  'save_service aceita a lista mesmo com preços (ignorados)');
select is(
  (select string_agg(sp.user_id::text, ',' order by sp.user_id)
     from public.service_professionals sp where sp.service_id = pg_temp.svc('a1')),
  pg_temp.u('02')::text || ',' || pg_temp.u('04')::text,
  'a lista de quem faz é a que foi mandada');
reset role;
select is(
  (select count(*)::int from public.service_professionals sp
    where sp.service_id = pg_temp.svc('a1') and sp.single_price_cents is not null),
  0, 'nenhum preço avulso por profissional é gravado');
set local role authenticated;
select is(
  (select count(*)::int from public.service_pack_prices pp where pp.pack_id = pg_temp.pack('a1')),
  0, 'nenhum preço de pack por profissional é gravado');
-- Sobra de preço gravada antes da regra (ou direto no banco): guardar de novo a apaga.
reset role;
update public.service_professionals set single_price_cents = 9000
  where service_id = pg_temp.svc('a1') and user_id = pg_temp.u('02');
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'),
       jsonb_build_object('id', pg_temp.svc('a1'), 'name', 'Fisio', 'duration_min', 30,
         'sells_single', true, 'sells_package', true, 'sells_plan', false, 'single_price_cents', 6000),
       '[]', '[]', null, jsonb_build_array(jsonb_build_object('user_id', pg_temp.u('02'))),
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  'guardar de novo com a sobra de preço passa');
reset role;
select is(
  (select count(*)::int from public.service_professionals sp
    where sp.service_id = pg_temp.svc('a1') and sp.single_price_cents is not null),
  0, 'guardar de novo apaga a sobra de preço por profissional');
set local role authenticated;

-- ===========================================================================
-- Isolamento A x B
-- ===========================================================================
reset role;
select pg_temp.act_as('06');
set local role authenticated;
select is(
  (select count(*)::int from public.service_professionals where organization_id = pg_temp.org('a'))
  + (select count(*)::int from public.service_packs where organization_id = pg_temp.org('a')),
  0, 'clínica B não lê a lista nem os packs de A');
select throws_ok(
  $$ select public.save_service(pg_temp.org('a'),
       jsonb_build_object('id', pg_temp.svc('a1'), 'name', 'Invadido', 'duration_min', 30,
         'sells_single', true, 'sells_package', false, 'sells_plan', false, 'single_price_cents', 1),
       '[]', '[]', null, '[]') $$,
  null, null, 'clínica B não grava serviço de A passando o p_org de A');
select throws_like(
  $$ select public.save_service(pg_temp.org('b'),
       jsonb_build_object('id', pg_temp.svc('a1'), 'name', 'Invadido', 'duration_min', 30,
         'sells_single', true, 'sells_package', false, 'sells_plan', false, 'single_price_cents', 1),
       '[]', '[]', null, '[]') $$,
  '%service_not_found%', 'nem passando a própria clínica com o id do serviço de A');
select throws_ok(
  $$ select pg_temp.reg('20', 'a1', 30000, null) $$,
  null, null, 'clínica B não vende em A passando o p_org de A');
select throws_ok(
  $$ select pg_temp.mk('07', '02', 'single', 6000) $$,
  null, null, 'clínica B não agenda em A');
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('old'), pg_temp.u('06'),
       null, 'Invasão', pg_temp.sale_at(pg_temp.k('old'))) $$,
  '%forbidden%', 'clínica B com o p_org de A: forbidden (não descobre nada da venda)');
select throws_ok(
  $$ select public.change_sale_professional(pg_temp.org('b'), pg_temp.k('old'), pg_temp.u('06'),
       null, 'Invasão', pg_temp.sale_at(pg_temp.k('old'))) $$,
  null, null, 'nem passando a própria clínica com o id da venda de A');
reset role;
select is(
  (select s.name || ':' || s.single_price_cents
     from public.services s where s.id = pg_temp.svc('a1')),
  'Fisio:6000', 'o serviço de A não mudou');
select is(
  (select s.professional_user_id from public.sales s where s.id = pg_temp.k('old')),
  pg_temp.u('03'), 'a venda de A não mudou');
select is(
  (select count(*)::int from public.sales where organization_id = pg_temp.org('b')),
  0, 'nada foi gravado em B');
select ok(not has_function_privilege('anon',
    'public.change_sale_professional(uuid, uuid, uuid, bigint, text, timestamptz)', 'execute')
  and not has_function_privilege('anon',
    'public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz)', 'execute'),
  'sem login ninguém chama a troca nem o save_service');

select * from finish();
rollback;
