-- Tarefa 1.32c: o preço do atendimento (price_cents, price_note, price_changed_by, price_changed_at)
-- não sai mais da tabela pela API. Quem tem "ver valores" (finance.view ou patients.finance_view)
-- lê pela função public.appointment_prices, só da sua clínica e só do que a agenda já lhe mostra.
-- A escrita (marcar, mover, mudar a situação) continua como antes.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(38);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3930000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-393-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b3930000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-393-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-393-%';

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
select ('39300000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste393.local', now(),
       jsonb_build_object('full_name', 'Pessoa ' || n)
  from unnest(array['1', '2', '3', '4', '5', '6', '7', '8']) as n;

-- Perfis próprios de A:
--  f1 agenda (ver, marcar, editar, mudar situação) sem valores;
--  f2 agenda + finance.view; f3 agenda + patients.finance_view;
--  f4 agenda "só os meus" + finance.view.
insert into public.roles (id, organization_id, name) values
  ('a3930000-0000-4000-8000-0000000000f1', 'a3930000-0000-4000-8000-00000000000a', 'Sem valores'),
  ('a3930000-0000-4000-8000-0000000000f2', 'a3930000-0000-4000-8000-00000000000a', 'Com financeiro'),
  ('a3930000-0000-4000-8000-0000000000f3', 'a3930000-0000-4000-8000-00000000000a', 'Com valores do paciente'),
  ('a3930000-0000-4000-8000-0000000000f4', 'a3930000-0000-4000-8000-00000000000a', 'Só os meus com valores'),
  ('a3930000-0000-4000-8000-0000000000f5', 'a3930000-0000-4000-8000-00000000000a', 'Financeiro sem agenda');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('a3930000-0000-4000-8000-0000000000f1', 'a3930000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('a3930000-0000-4000-8000-0000000000f1', 'a3930000-0000-4000-8000-00000000000a', 'agenda.create', 'team', null),
  ('a3930000-0000-4000-8000-0000000000f1', 'a3930000-0000-4000-8000-00000000000a', 'agenda.edit', 'team', null),
  ('a3930000-0000-4000-8000-0000000000f1', 'a3930000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free'),
  ('a3930000-0000-4000-8000-0000000000f2', 'a3930000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('a3930000-0000-4000-8000-0000000000f2', 'a3930000-0000-4000-8000-00000000000a', 'finance.view', null, null),
  ('a3930000-0000-4000-8000-0000000000f3', 'a3930000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('a3930000-0000-4000-8000-0000000000f3', 'a3930000-0000-4000-8000-00000000000a', 'patients.finance_view', null, null),
  ('a3930000-0000-4000-8000-0000000000f4', 'a3930000-0000-4000-8000-00000000000a', 'agenda.view', 'own', null),
  ('a3930000-0000-4000-8000-0000000000f4', 'a3930000-0000-4000-8000-00000000000a', 'finance.view', null, null),
  ('a3930000-0000-4000-8000-0000000000f5', 'a3930000-0000-4000-8000-00000000000a', 'finance.view', null, null);

-- 1 sem valores; 2 financeiro; 3 valores do paciente; 4 profissional "só os meus" com valores;
-- 5 profissional de A (perfil Profissional); 8 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a3930000-0000-4000-8000-00000000000a', '39300000-0000-4000-8000-000000000001', 'administrative', 'active',
   'a3930000-0000-4000-8000-0000000000f1'),
  ('a3930000-0000-4000-8000-00000000000a', '39300000-0000-4000-8000-000000000002', 'administrative', 'active',
   'a3930000-0000-4000-8000-0000000000f2'),
  ('a3930000-0000-4000-8000-00000000000a', '39300000-0000-4000-8000-000000000003', 'administrative', 'active',
   'a3930000-0000-4000-8000-0000000000f3'),
  ('a3930000-0000-4000-8000-00000000000a', '39300000-0000-4000-8000-000000000004', 'health_professional', 'active',
   'a3930000-0000-4000-8000-0000000000f4'),
  ('a3930000-0000-4000-8000-00000000000a', '39300000-0000-4000-8000-000000000006', 'administrative', 'active',
   'a3930000-0000-4000-8000-0000000000f5');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('39300000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3930000-0000-4000-8000-00000000000a'::uuid, '5', 'health_professional', 'Profissional'),
    ('a3930000-0000-4000-8000-00000000000a'::uuid, '7', 'administrative', 'Administrador(a)'),
    ('b3930000-0000-4000-8000-00000000000b'::uuid, '8', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3930000-0000-4000-8000-0000000000a1', 'a3930000-0000-4000-8000-00000000000a', 'Paciente A'),
  ('f3930000-0000-4000-8000-0000000000b1', 'b3930000-0000-4000-8000-00000000000b', 'Paciente B');

insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e3930000-0000-4000-8000-0000000000a1', 'a3930000-0000-4000-8000-00000000000a', 'Fisio', 30, true, false, false, 5000),
  ('e3930000-0000-4000-8000-0000000000b1', 'b3930000-0000-4000-8000-00000000000b', 'Fisio B', 30, true, false, false, 9000);

-- a1: do profissional 4 (50 €); a2: do profissional 5 (50 €, com justificativa); b1: em B (90).
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents, price_note)
values
  ('aa393000-0000-4000-8000-0000000000a1', 'a3930000-0000-4000-8000-00000000000a',
   'f3930000-0000-4000-8000-0000000000a1', 'e3930000-0000-4000-8000-0000000000a1',
   '39300000-0000-4000-8000-000000000004', '2030-03-05 10:00+00', 30, 'single', 5000, null),
  ('aa393000-0000-4000-8000-0000000000a2', 'a3930000-0000-4000-8000-00000000000a',
   'f3930000-0000-4000-8000-0000000000a1', 'e3930000-0000-4000-8000-0000000000a1',
   '39300000-0000-4000-8000-000000000005', '2030-03-05 11:00+00', 30, 'single', 4500, 'Da casa'),
  ('aa393000-0000-4000-8000-0000000000b1', 'b3930000-0000-4000-8000-00000000000b',
   'f3930000-0000-4000-8000-0000000000b1', 'e3930000-0000-4000-8000-0000000000b1',
   '39300000-0000-4000-8000-000000000008', '2030-03-05 10:00+00', 30, 'single', 9000, null);
-- a3 (fora de ids_a): o admin 7 de A muda o preço pela sessão (o gatilho grava quem e quando).
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents)
values
  ('aa393000-0000-4000-8000-0000000000a3', 'a3930000-0000-4000-8000-00000000000a',
   'f3930000-0000-4000-8000-0000000000a1', 'e3930000-0000-4000-8000-0000000000a1',
   '39300000-0000-4000-8000-000000000005', '2030-03-05 14:00+00', 30, 'single', 5000);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '39300000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3930000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3930000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.ids_a() returns uuid[] language sql immutable as $$
  select array['aa393000-0000-4000-8000-0000000000a1', 'aa393000-0000-4000-8000-0000000000a2']::uuid[]
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.ids_a()
  to authenticated, anon;

-- ---------------------------------------------------------------------------
-- G. Privilégios: as 4 colunas de preço saem do select da sessão; o resto fica
-- ---------------------------------------------------------------------------
select is(has_column_privilege('authenticated', 'public.appointments', 'price_cents', 'select'), false,
  'G: a sessão não lê price_cents');
select is(has_column_privilege('authenticated', 'public.appointments', 'price_note', 'select'), false,
  'G: a sessão não lê price_note');
select is(has_column_privilege('authenticated', 'public.appointments', 'price_changed_by', 'select'), false,
  'G: a sessão não lê price_changed_by');
select is(has_column_privilege('authenticated', 'public.appointments', 'price_changed_at', 'select'), false,
  'G: a sessão não lê price_changed_at');
select is(has_column_privilege('authenticated', 'public.appointments', 'starts_at', 'select'), true,
  'G: a sessão continua lendo starts_at');
select is(
  (select count(*)::integer from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'appointments'
      and c.column_name not in ('price_cents', 'price_note', 'price_changed_by', 'price_changed_at')
      and not has_column_privilege('authenticated', 'public.appointments', c.column_name, 'select')),
  0, 'G: todas as outras colunas continuam legíveis');
select is(has_table_privilege('anon', 'public.appointments', 'select'), false,
  'G: sem login, nada da tabela');
select is(has_table_privilege('authenticated', 'public.appointments', 'insert'), true,
  'G: a sessão continua gravando (insert)');
select is(has_table_privilege('authenticated', 'public.appointments', 'update'), true,
  'G: a sessão continua gravando (update)');

-- ---------------------------------------------------------------------------
-- A. Sem permissão de valores: a tabela não entrega preço, a função devolve nada
-- ---------------------------------------------------------------------------
select pg_temp.act_as('1');
set local role authenticated;
select throws_ok($$select price_cents from public.appointments$$, '42501', null,
  'A: select de price_cents pela API: sem permissão');
select throws_ok($$select price_note from public.appointments$$, '42501', null,
  'A: select de price_note pela API: sem permissão');
select throws_ok($$select * from public.appointments$$, '42501', null,
  'A: select * pela API: sem permissão');
select is(
  (select count(*)::integer from public.appointments a
    where a.organization_id = pg_temp.a() and a.starts_at is not null and a.charge_kind = 'single'),
  3, 'A: as colunas sem valor continuam legíveis (os 3 atendimentos de A)');
select is((select count(*)::integer from public.appointment_prices(pg_temp.a(), pg_temp.ids_a())), 0,
  'A: sem finance.view nem patients.finance_view: zero linhas (sem erro)');

-- ---------------------------------------------------------------------------
-- B. Com finance.view: preço certo
-- ---------------------------------------------------------------------------
select pg_temp.act_as('2');
select is(
  (select array_agg(row(p.id, p.price_cents, p.price_note)::text order by p.id)
     from public.appointment_prices(pg_temp.a(), pg_temp.ids_a()) p),
  array[row('aa393000-0000-4000-8000-0000000000a1'::uuid, 5000::bigint, null::text)::text,
        row('aa393000-0000-4000-8000-0000000000a2'::uuid, 4500::bigint, 'Da casa'::text)::text],
  'B: com finance.view: preço e justificativa de cada atendimento');
select throws_ok($$select price_cents from public.appointments$$, '42501', null,
  'B: mesmo com finance.view, a tabela não entrega o preço (só a função)');

-- ---------------------------------------------------------------------------
-- C. Só com patients.finance_view: também devolve
-- ---------------------------------------------------------------------------
select pg_temp.act_as('7');
update public.appointments set price_cents = 3000, price_note = 'Desconto de retorno'
 where id = 'aa393000-0000-4000-8000-0000000000a3';
select pg_temp.act_as('2');
select is(
  (select row(p.price_cents, p.price_note, p.price_changed_by, p.price_changed_at)::text
     from public.appointment_prices(pg_temp.a(), array['aa393000-0000-4000-8000-0000000000a3']::uuid[]) p),
  row(3000::bigint, 'Desconto de retorno'::text, '39300000-0000-4000-8000-000000000007'::uuid, now())::text,
  'B (M1): preço alterado: devolve o valor, a justificativa, quem mudou e quando');

-- ---------------------------------------------------------------------------
-- B2 (M2). finance.view sem agenda.view: a agenda não lhe mostra nada, a função também não
-- ---------------------------------------------------------------------------
select pg_temp.act_as('6');
select is((select count(*)::integer from public.appointment_prices(pg_temp.a(), pg_temp.ids_a())), 0,
  'B2 (M2): finance.view sem agenda.view: zero linhas');

select pg_temp.act_as('3');
select is(
  (select p.price_cents from public.appointment_prices(pg_temp.a(),
     array['aa393000-0000-4000-8000-0000000000a2']::uuid[]) p),
  4500::bigint, 'C: só com patients.finance_view: devolve o preço');

-- ---------------------------------------------------------------------------
-- D. Alcance "só os meus": preço só dos próprios atendimentos
-- ---------------------------------------------------------------------------
select pg_temp.act_as('4');
select is(
  (select array_agg(p.id order by p.id) from public.appointment_prices(pg_temp.a(), pg_temp.ids_a()) p),
  array['aa393000-0000-4000-8000-0000000000a1']::uuid[],
  'D: "só os meus" com valores: só o preço do próprio atendimento');
select is(
  (select count(*)::integer from public.appointment_prices(pg_temp.a(),
     array['aa393000-0000-4000-8000-0000000000a2']::uuid[])),
  0, 'D: atendimento de outro profissional: nada');

-- ---------------------------------------------------------------------------
-- E. Outra clínica
-- ---------------------------------------------------------------------------
select pg_temp.act_as('2');
select is(
  (select count(*)::integer from public.appointment_prices(pg_temp.a(),
     array['aa393000-0000-4000-8000-0000000000b1']::uuid[])),
  0, 'E: id de atendimento de B com a própria clínica: nada');
select is(
  (select count(*)::integer from public.appointment_prices(pg_temp.b(),
     array['aa393000-0000-4000-8000-0000000000b1']::uuid[])),
  0, 'E: clínica que não é a sua: nada');
select is(
  (select count(*)::integer from public.appointment_prices(pg_temp.b(), pg_temp.ids_a())),
  0, 'E: clínica de outro com ids da sua: nada');
select is((select count(*)::integer from public.appointment_prices(null, pg_temp.ids_a())), 0,
  'E: clínica nula: nada');
select is((select count(*)::integer from public.appointment_prices(pg_temp.a(), null)), 0,
  'E: lista nula: nada');
-- O admin de B vê o de B (e só pela sua clínica).
select pg_temp.act_as('8');
select is(
  (select p.price_cents from public.appointment_prices(pg_temp.b(),
     array['aa393000-0000-4000-8000-0000000000b1', 'aa393000-0000-4000-8000-0000000000a1']::uuid[]) p),
  9000::bigint, 'E: admin de B: só o preço de B, mesmo pedindo um de A');
reset role;

-- ---------------------------------------------------------------------------
-- F. Sem login não executa
-- ---------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.appointment_prices(uuid, uuid[])', 'execute'), false,
  'F: anon não executa appointment_prices');
select is(has_function_privilege('authenticated', 'public.appointment_prices(uuid, uuid[])', 'execute'), true,
  'F: a sessão executa appointment_prices');
select is(
  (select p.prosecdef from pg_proc p where p.oid = 'public.appointment_prices(uuid, uuid[])'::regprocedure),
  true, 'F: appointment_prices é security definer');
set local role anon;
select throws_ok($$select * from public.appointment_prices(pg_temp.a(), pg_temp.ids_a())$$, '42501', null,
  'F: anon chamando: sem permissão');
reset role;

-- ---------------------------------------------------------------------------
-- H. A escrita continua: marcar avulso, mover, mudar situação, mudar a hora pela tabela
-- ---------------------------------------------------------------------------
select pg_temp.act_as('1');
set local role authenticated;
select throws_like(
  $$select public.create_appointment(pg_temp.a(), jsonb_build_object(
      'client_request_id', 'c3930000-0000-4000-8000-000000000002',
      'patient_id', 'f3930000-0000-4000-8000-0000000000a1',
      'service_id', 'e3930000-0000-4000-8000-0000000000a1',
      'professional_user_id', '39300000-0000-4000-8000-000000000005',
      'starts_at', '2030-03-07 10:00+00', 'duration_min', 30,
      'charge_kind', 'single', 'price_cents', 5000))$$,
  '%price_not_allowed%',
  'H: marcar avulso mandando preço (mesmo o de tabela) sem ver valores: recusa');
select lives_ok(
  $$select public.create_appointment(pg_temp.a(), jsonb_build_object(
      'client_request_id', 'c3930000-0000-4000-8000-000000000001',
      'patient_id', 'f3930000-0000-4000-8000-0000000000a1',
      'service_id', 'e3930000-0000-4000-8000-0000000000a1',
      'professional_user_id', '39300000-0000-4000-8000-000000000005',
      'starts_at', '2030-03-06 10:00+00', 'duration_min', 30,
      'charge_kind', 'single'))$$,
  'H: marcar avulso sem preço, sem ver valores: grava (nasce com o de tabela)');
select is(
  public.create_appointment(pg_temp.a(), jsonb_build_object(
      'client_request_id', 'c3930000-0000-4000-8000-000000000001',
      'patient_id', 'f3930000-0000-4000-8000-0000000000a1',
      'service_id', 'e3930000-0000-4000-8000-0000000000a1',
      'professional_user_id', '39300000-0000-4000-8000-000000000005',
      'starts_at', '2030-03-06 10:00+00', 'duration_min', 30,
      'charge_kind', 'single')),
  (select a.id from public.appointments a where a.client_request_id = 'c3930000-0000-4000-8000-000000000001'),
  'H: reenviar o mesmo pedido devolve o mesmo atendimento');
select lives_ok(
  $$update public.appointments set starts_at = '2030-03-05 12:00+00'
     where id = 'aa393000-0000-4000-8000-0000000000a2'$$,
  'H: mover o atendimento (mudar a hora) sem ver valores');
select lives_ok(
  $$select public.set_appointment_status(pg_temp.a(), 'aa393000-0000-4000-8000-0000000000a1', 'done', null, null)$$,
  'H: mudar a situação sem ver valores');
reset role;
select is(
  (select row(a.starts_at, a.price_cents, a.price_note)::text from public.appointments a
    where a.id = 'aa393000-0000-4000-8000-0000000000a2'),
  row('2030-03-05 12:00+00'::timestamptz, 4500::bigint, 'Da casa'::text)::text,
  'H: a hora mudou e o preço ficou como estava');
select is(
  (select row(a.status, a.price_cents)::text from public.appointments a
    where a.client_request_id = 'c3930000-0000-4000-8000-000000000001'),
  row('scheduled'::text, 5000::bigint)::text,
  'H: o avulso marcado gravou o preço de tabela');

select * from finish();
rollback;
