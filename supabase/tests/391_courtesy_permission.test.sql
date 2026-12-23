-- Tarefa 1.32 PR 2 (dono, 08/12): Cortesia é permissão configurável (agenda.courtesy).
-- Cobre: catálogo; o Profissional de fábrica nasce com ela; o administrador desliga; inserir com
-- Cortesia ou mudar PARA Cortesia sem a permissão é recusado (courtesy_not_allowed); a cortesia já
-- gravada continua editável; sair da Cortesia não depende dela; papel de confiança passa;
-- isolamento A x B (a recusa é a da RLS, sem falar da cortesia).
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(26);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3910000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-391-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b3910000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-391-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-391-%';

insert into auth.users (id, email)
select ('39100000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste391.local'
  from unnest(array['1', '2', '3', '4', '5']) as n;

-- Perfil de A com agenda (toda a equipe) e SEM a cortesia.
insert into public.roles (id, organization_id, name) values
  ('c3910000-0000-4000-8000-000000000003', 'a3910000-0000-4000-8000-00000000000a', 'Agenda sem cortesia'),
  ('c3910000-0000-4000-8000-000000000004', 'a3910000-0000-4000-8000-00000000000a', 'Só ver a agenda');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c3910000-0000-4000-8000-000000000003', 'a3910000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3910000-0000-4000-8000-000000000003', 'a3910000-0000-4000-8000-00000000000a', 'agenda.create', 'team', null),
  ('c3910000-0000-4000-8000-000000000003', 'a3910000-0000-4000-8000-00000000000a', 'agenda.edit', 'team', null),
  ('c3910000-0000-4000-8000-000000000004', 'a3910000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null);

-- 1 admin A; 2 profissional A (perfil de fábrica); 3 "Agenda sem cortesia" em A; 4 admin B;
-- 5 profissional B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('39100000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3910000-0000-4000-8000-00000000000a'::uuid, '1', 'administrative', 'Administrador(a)'),
    ('a3910000-0000-4000-8000-00000000000a'::uuid, '2', 'health_professional', 'Profissional'),
    ('a3910000-0000-4000-8000-00000000000a'::uuid, '3', 'administrative', 'Agenda sem cortesia'),
    ('b3910000-0000-4000-8000-00000000000b'::uuid, '4', 'administrative', 'Administrador(a)'),
    ('b3910000-0000-4000-8000-00000000000b'::uuid, '5', 'health_professional', 'Profissional')
  ) as v(org, n, kind, role_name);

-- O paciente de A é do profissional 2 (o Profissional vê só os seus).
insert into public.patients (id, organization_id, full_name, created_by) values
  ('f3910000-0000-4000-8000-0000000000a1', 'a3910000-0000-4000-8000-00000000000a', 'Paciente A',
   '39100000-0000-4000-8000-000000000002'),
  ('f3910000-0000-4000-8000-0000000000b1', 'b3910000-0000-4000-8000-00000000000b', 'Paciente B',
   '39100000-0000-4000-8000-000000000005');

-- Avulso de 50 € em A e de R$ 80 em B.
insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e3910000-0000-4000-8000-0000000000a1', 'a3910000-0000-4000-8000-00000000000a', 'Fisio', 30, true, 5000),
  ('e3910000-0000-4000-8000-0000000000b1', 'b3910000-0000-4000-8000-00000000000b', 'Fisio B', 30, true, 8000);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '39100000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

-- INSERT de um atendimento de A (profissional 2, paciente a1) com a cobrança pedida.
create function pg_temp.ins_a(p_id text, p_start text, p_kind text, p_price bigint default null)
returns text language sql as $$
  select format(
    'insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents)
     values (%L, %L, %L, %L, %L, %L, 30, %L, %s)',
    'aa391000-0000-4000-8000-0000000000' || p_id,
    'a3910000-0000-4000-8000-00000000000a',
    'f3910000-0000-4000-8000-0000000000a1',
    'e3910000-0000-4000-8000-0000000000a1',
    '39100000-0000-4000-8000-000000000002',
    p_start, p_kind, coalesce(p_price::text, 'null'))
$$;
grant execute on function pg_temp.ins_a(text, text, text, bigint) to authenticated;

create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('aa391000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- Já gravados pelo banco (papel de confiança): uma cortesia em A e uma em B.
select lives_ok(pg_temp.ins_a('01', '2027-03-15T09:00:00Z', 'courtesy'),
  'papel de confiança grava cortesia sem permissão');
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind)
values ('aa391000-0000-4000-8000-0000000000b1', 'b3910000-0000-4000-8000-00000000000b',
    'f3910000-0000-4000-8000-0000000000b1', 'e3910000-0000-4000-8000-0000000000b1',
    '39100000-0000-4000-8000-000000000005', '2027-03-15T09:00:00Z', 30, 'courtesy');

-- ===========================================================================
-- Catálogo e semeadura
-- ===========================================================================
select results_eq(
  $$ select area, depends_on, restricted, has_scope, levels is null
       from public.permission_catalog where key = 'agenda.courtesy' $$,
  $$ values ('agenda'::text, array['agenda.create']::text[], false, false, true) $$,
  'agenda.courtesy: área agenda, depende de agenda.create, sem alcance nem nível'
);
select is(
  (select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.name = 'Profissional' and r.organization_id in
          ('a3910000-0000-4000-8000-00000000000a', 'b3910000-0000-4000-8000-00000000000b')
      and rp.permission_key = 'agenda.courtesy' and rp.scope is null and rp.level is null),
  2,
  'o Profissional de fábrica nasce com a cortesia, nas duas clínicas'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key) values
       ('c3910000-0000-4000-8000-000000000004', 'a3910000-0000-4000-8000-00000000000a', 'agenda.courtesy') $$,
  'P0L05', 'permission_dependency',
  'cortesia sem agenda.create no perfil é recusada (dependência)'
);

-- ===========================================================================
-- Com e sem a permissão (como authenticated)
-- ===========================================================================
set local role authenticated;

select pg_temp.act_as('3'); -- "Agenda sem cortesia"
select throws_ok(
  pg_temp.ins_a('10', '2027-03-15T10:00:00Z', 'courtesy'),
  '42501', 'courtesy_not_allowed',
  'sem agenda.courtesy não marca atendimento como cortesia'
);
select lives_ok(
  pg_temp.ins_a('11', '2027-03-15T11:00:00Z', 'single'),
  'sem a cortesia, o avulso de tabela continua'
);
select throws_ok(
  $$ update public.appointments set charge_kind = 'courtesy', price_cents = null where id = pg_temp.id('11') $$,
  '42501', 'courtesy_not_allowed',
  'sem agenda.courtesy não muda a cobrança PARA cortesia'
);
select is(
  (select charge_kind from public.appointments where id = pg_temp.id('11')),
  'single',
  'a cobrança recusada ficou como estava'
);
select lives_ok(
  $$ update public.appointments set notes = 'Trazer exames' where id = pg_temp.id('01') $$,
  'a cortesia já gravada continua editável sem a permissão'
);
select lives_ok(
  $$ update public.appointments set charge_kind = 'courtesy', price_cents = null, notes = 'x'
      where id = pg_temp.id('01') $$,
  'regravar a mesma cortesia não muda a cobrança e passa'
);
select lives_ok(
  $$ update public.appointments set charge_kind = 'single', price_cents = null where id = pg_temp.id('01') $$,
  'sair da cortesia não depende da permissão'
);
select is(
  (select charge_kind from public.appointments where id = pg_temp.id('01')),
  'single',
  'a cortesia virou avulso'
);
select throws_ok(
  $$ update public.appointments set charge_kind = 'courtesy', price_cents = null where id = pg_temp.id('01') $$,
  '42501', 'courtesy_not_allowed',
  'e voltar para cortesia já pede a permissão'
);

select pg_temp.act_as('2'); -- Profissional de fábrica
select lives_ok(
  pg_temp.ins_a('20', '2027-03-15T12:00:00Z', 'courtesy'),
  'o Profissional de fábrica marca cortesia'
);
select lives_ok(
  $$ update public.appointments set charge_kind = 'courtesy', price_cents = null where id = pg_temp.id('11') $$,
  'e muda o avulso para cortesia'
);

select pg_temp.act_as('1'); -- Administrador(a) de A
select lives_ok(
  pg_temp.ins_a('30', '2027-03-15T13:00:00Z', 'courtesy'),
  'o Administrador(a) (perfil protegido) tem a cortesia'
);
select lives_ok(
  $$ delete from public.role_permissions
      where organization_id = 'a3910000-0000-4000-8000-00000000000a'
        and permission_key = 'agenda.courtesy'
        and role_id = (select r.id from public.roles r
                        where r.organization_id = 'a3910000-0000-4000-8000-00000000000a'
                          and r.name = 'Profissional') $$,
  'o administrador da clínica desliga a cortesia do Profissional'
);
select is(
  (select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.organization_id = 'a3910000-0000-4000-8000-00000000000a' and r.name = 'Profissional'
      and rp.permission_key = 'agenda.courtesy'),
  0,
  'a cortesia saiu do Profissional de A'
);

select pg_temp.act_as('2');
select throws_ok(
  pg_temp.ins_a('21', '2027-03-15T14:00:00Z', 'courtesy'),
  '42501', 'courtesy_not_allowed',
  'desligada, o Profissional não marca mais cortesia'
);

-- ===========================================================================
-- Isolamento entre clínicas
-- ===========================================================================
select pg_temp.act_as('4'); -- Administrador(a) de B
select throws_ok(
  pg_temp.ins_a('40', '2027-03-15T15:00:00Z', 'courtesy'),
  '42501', 'new row violates row-level security policy for table "appointments"',
  'admin de B não grava cortesia em A, e a recusa é a da RLS'
);
select is_empty(
  $$ update public.appointments set charge_kind = 'courtesy', price_cents = null
      where organization_id = 'a3910000-0000-4000-8000-00000000000a' returning id $$,
  'admin de B não muda a cobrança de A para cortesia'
);
select lives_ok(
  $$ update public.appointments set notes = 'de B' where id = 'aa391000-0000-4000-8000-0000000000b1' $$,
  'admin de B edita a cortesia de B'
);

select pg_temp.act_as('5'); -- Profissional de B: a permissão de A não vale em B, nem o contrário
select lives_ok(
  $$ insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, charge_kind)
     values ('aa391000-0000-4000-8000-0000000000b2', 'b3910000-0000-4000-8000-00000000000b',
       'f3910000-0000-4000-8000-0000000000b1', 'e3910000-0000-4000-8000-0000000000b1',
       '39100000-0000-4000-8000-000000000005', '2027-03-15T10:00:00Z', 30, 'courtesy') $$,
  'desligar em A não tira a cortesia do Profissional de B'
);

select pg_temp.act_as('3');
select throws_ok(
  $$ insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, charge_kind)
     values ('aa391000-0000-4000-8000-0000000000b3', 'b3910000-0000-4000-8000-00000000000b',
       'f3910000-0000-4000-8000-0000000000b1', 'e3910000-0000-4000-8000-0000000000b1',
       '39100000-0000-4000-8000-000000000005', '2027-03-15T11:00:00Z', 30, 'courtesy') $$,
  '42501', 'new row violates row-level security policy for table "appointments"',
  'perfil de A não grava cortesia em B (RLS)'
);
select is(
  (select count(*)::int from public.appointments where organization_id = 'b3910000-0000-4000-8000-00000000000b'),
  0,
  'e não lê os atendimentos de B'
);

reset role;
select is(
  (select count(*)::int from public.appointments
    where organization_id = 'b3910000-0000-4000-8000-00000000000b' and notes = 'de B'),
  1,
  'a edição de B ficou em B'
);

select * from finish();
rollback;
