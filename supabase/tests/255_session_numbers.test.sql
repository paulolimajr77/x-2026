-- Número da sessão do pacote (tarefa 1.14b): public.session_numbers.
-- Isolamento A x B, alcance "só os meus", as três chaves que liberam a leitura, Desmarcado fora,
-- Falta dentro, ordem por data e remarcação. Tudo dentro de begin/rollback; UUIDs fixos.
begin;
select plan(29);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2550000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-255-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2550000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-255-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-255-%';

insert into auth.users (id, email)
select ('25500000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste255.local'
  from unnest(array['01','02','03','04','05','06','07','08','09']) as n;

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '25500000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '2550000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.usr(p text) returns uuid language sql immutable as $$
  select ('25500000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.usr(text) to authenticated;

create function pg_temp.apt(p text) returns uuid language sql immutable as $$
  select ('a1255000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.apt(text) to authenticated;

create function pg_temp.sale(p text) returns uuid language sql immutable as $$
  select ('c2550000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.sale(text) to authenticated;

create function pg_temp.pat(p text) returns uuid language sql immutable as $$
  select ('d2550000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.pat(text) to authenticated;

create function pg_temp.svc(p text) returns uuid language sql immutable as $$
  select ('e2550000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.svc(text) to authenticated;

-- 09 sem a agenda; 05 vê a agenda mas não tem nenhuma das três chaves; 07 e 08 diferem só no
-- alcance de agenda.view (os dois têm sales.view).
insert into public.roles (id, organization_id, name, audience)
select ('f2550000-0000-4000-8000-0000000000' || v.n)::uuid, pg_temp.org('a'), v.name, v.audience
  from (values
    ('09', 'Sem agenda', 'both'),
    ('05', 'Só agenda', 'both'),
    ('07', 'Só os meus', 'health_professional'),
    ('08', 'Agenda toda', 'health_professional')
  ) as v(n, name, audience);

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('f2550000-0000-4000-8000-0000000000' || v.n)::uuid, pg_temp.org('a'), v.key, v.scope, null
  from (values
    ('09', 'patients.view', 'team'), ('09', 'sales.view', null),
    ('05', 'agenda.view', 'team'),
    ('07', 'agenda.view', 'own'), ('07', 'sales.view', null),
    ('08', 'agenda.view', 'team'), ('08', 'sales.view', null)
  ) as v(n, key, scope);

-- 01 admin A; 02 e 03 Profissional A; 04 inativo A; 05 só a agenda; 06 admin B; 09 sem agenda.view;
-- 07 vê só os seus; 08 vê a agenda toda. Os dois últimos têm sales.view.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('25500000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    (pg_temp.org('a'), '01', 'administrative', 'active', 'Administrador(a)'),
    (pg_temp.org('a'), '02', 'health_professional', 'active', 'Profissional'),
    (pg_temp.org('a'), '03', 'health_professional', 'active', 'Profissional'),
    (pg_temp.org('a'), '04', 'health_professional', 'inactive', 'Profissional'),
    (pg_temp.org('a'), '05', 'administrative', 'active', 'Só agenda'),
    (pg_temp.org('b'), '06', 'health_professional', 'active', 'Administrador(a)'),
    (pg_temp.org('a'), '07', 'health_professional', 'active', 'Só os meus'),
    (pg_temp.org('a'), '08', 'health_professional', 'active', 'Agenda toda'),
    (pg_temp.org('a'), '09', 'administrative', 'active', 'Sem agenda')
  ) as v(org, n, kind, status, role_name);

-- Paciente e serviço de cada clínica.
insert into public.patients (id, organization_id, full_name, phone_e164) values
  (pg_temp.pat('01'), pg_temp.org('a'), 'Paciente A', '+351912255001'),
  (pg_temp.pat('02'), pg_temp.org('b'), 'Paciente B', '+551192255002');

insert into public.services
  (id, organization_id, name, duration_min, sells_package, single_price_cents) values
  (pg_temp.svc('01'), pg_temp.org('a'), 'Fisioterapia A', 60, true, 15000),
  (pg_temp.svc('02'), pg_temp.org('b'), 'Fisioterapia B', 60, true, 15000);

-- Pacote de 5 em A e de 3 em B.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
  full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id)
values
  (pg_temp.sale('01'), pg_temp.org('a'), pg_temp.pat('01'), pg_temp.svc('01'), 'package', 5,
   65000, 0, 65000, 13000, 'upfront', gen_random_uuid()),
  (pg_temp.sale('02'), pg_temp.org('b'), pg_temp.pat('02'), pg_temp.svc('02'), 'package', 3,
   39000, 0, 39000, 13000, 'upfront', gen_random_uuid());

-- Atendimento da venda, um por dia de março de 2027.
create function pg_temp.mk_appt(
  p_id text, p_sale text, p_pro text, p_day integer, p_status text default 'scheduled'
) returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, status, charge_kind, sale_id)
  select pg_temp.apt(p_id), s.organization_id, s.patient_id, s.service_id,
         pg_temp.usr(p_pro), make_timestamptz(2027, 3, p_day, 9, 0, 0, 'UTC'), 60, p_status, s.kind,
         s.id
    from public.sales s
   where s.id = pg_temp.sale(p_sale)
$$;
grant execute on function pg_temp.mk_appt(text, text, text, integer, text) to authenticated;

select pg_temp.mk_appt('01', '01', '07', 10);
select pg_temp.mk_appt('02', '01', '03', 11);
select pg_temp.mk_appt('03', '01', '07', 12, 'no_show');
select pg_temp.mk_appt('04', '01', '02', 13, 'cancelled');
select pg_temp.mk_appt('05', '01', '03', 14);
select pg_temp.mk_appt('b1', '02', '06', 10);

-- Avulso da mesma paciente, sem venda.
insert into public.appointments (id, organization_id, patient_id, service_id,
  professional_user_id, starts_at, duration_min, charge_kind, price_cents)
values (pg_temp.apt('06'), pg_temp.org('a'), pg_temp.pat('01'), pg_temp.svc('01'),
  pg_temp.usr('02'), make_timestamptz(2027, 3, 20, 9, 0, 0, 'UTC'), 60, 'single', 15000);

select ok(
  not has_function_privilege('anon', 'public.session_numbers(uuid, uuid[])', 'execute'),
  'anon não executa a função');

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Quem pergunta
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select throws_ok($$ select * from public.session_numbers(null, array[pg_temp.apt('01')]) $$,
  '42501', 'forbidden', 'clínica nula é recusada');
select throws_ok(
  $$ select * from public.session_numbers(pg_temp.org('b'), array[pg_temp.apt('01')]) $$,
  '42501', 'forbidden', 'admin de A não pergunta como se fosse B');

select pg_temp.act_as('04');
select throws_ok(
  $$ select * from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('01')]) $$,
  '42501', 'forbidden', 'vínculo inativo é recusado');

select pg_temp.act_as('09');
select throws_ok(
  $$ select * from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('01')]) $$,
  '42501', 'forbidden', 'sem agenda.view é recusado');
select pg_temp.act_as('05');
select is(
  (select count(*) from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('01')])),
  0::bigint, 'sem sales.view, patients.packages_view e agenda.create devolve vazio, sem erro');

select pg_temp.act_as('01');
select throws_ok(
  $$ select * from public.session_numbers(pg_temp.org('a'),
       (select array_agg(gen_random_uuid()) from generate_series(1, 1001))) $$,
  '22023', 'too_many_ids', 'mais de 1000 ids é recusado');

-- ---------------------------------------------------------------------------
-- Isolamento A x B
-- ---------------------------------------------------------------------------
select pg_temp.act_as('06');
select is(
  (select count(*) from public.session_numbers(pg_temp.org('b'), array[pg_temp.apt('01')])),
  0::bigint, 'B não recebe o atendimento de A pedido com p_org de B');
select is(
  (select session_number from public.session_numbers(pg_temp.org('b'), array[pg_temp.apt('b1')])),
  1, 'B recebe a própria sessão');
select is(
  (select session_total from public.session_numbers(pg_temp.org('b'), array[pg_temp.apt('b1')])),
  3, 'o total é o da venda de B');

select pg_temp.act_as('01');
select is(
  (select count(*) from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('b1')])),
  0::bigint, 'A não recebe o atendimento de B pedido com p_org de A');

-- ---------------------------------------------------------------------------
-- Números em A (admin): Desmarcado fora, Falta dentro, ordem por data
-- ---------------------------------------------------------------------------
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('01')])),
  1, 'a primeira sessão é 1');
select is(
  (select session_total from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('01')])),
  5, 'o total é a quantidade da venda');
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('02')])),
  2, 'a segunda, por data, é 2');
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('03')])),
  3, 'Falta conta e recebe número');
select is(
  (select count(*) from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('04')])),
  0::bigint, 'Desmarcado não recebe número');
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('05')])),
  4, 'a sessão seguinte não conta a desmarcada');
select is(
  (select count(*) from public.session_numbers(pg_temp.org('a'),
     array[pg_temp.apt('01'), pg_temp.apt('02'), pg_temp.apt('03'),
           pg_temp.apt('04'), pg_temp.apt('05')])),
  4::bigint, 'de cinco ids, só quatro recebem número');
select is(
  (select count(*) from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('06')])),
  0::bigint, 'avulso não recebe número');

-- ---------------------------------------------------------------------------
-- Alcance "só os meus" (07): recebe só os seus, mas o número conta os do colega
-- ---------------------------------------------------------------------------
select pg_temp.act_as('07');
select is(
  (select array_agg(appointment_id order by appointment_id) from public.session_numbers(
     pg_temp.org('a'), array[pg_temp.apt('01'), pg_temp.apt('02'), pg_temp.apt('03')])),
  array[pg_temp.apt('01'), pg_temp.apt('03')], 'só os meus recebe apenas os próprios');
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('01')])),
  1, 'o próprio continua sendo 1');
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('03')])),
  3, 'o número conta a sessão do colega anterior');
select is(
  (select count(*) from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('02')])),
  0::bigint, 'o atendimento do colega não volta');
-- 1.14b-a: a posição vem pronta; nada do atendimento do colega sai junto.
select is(
  (select array_agg(k order by k)
     from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('03')]) r,
          jsonb_object_keys(to_jsonb(r)) as k),
  array['appointment_id', 'session_number', 'session_total'],
  'volta só o próprio atendimento, o número e o total: sem data, nome ou id do colega');

-- ---------------------------------------------------------------------------
-- Agenda toda com vendas (08): os quatro, com os mesmos números
-- ---------------------------------------------------------------------------
select pg_temp.act_as('08');
select is(
  (select count(*) from public.session_numbers(pg_temp.org('a'),
     array[pg_temp.apt('01'), pg_temp.apt('02'), pg_temp.apt('03'),
           pg_temp.apt('04'), pg_temp.apt('05')])),
  4::bigint, 'quem vê a agenda toda recebe os quatro');
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('03')])),
  3, 'com o mesmo número');

-- ---------------------------------------------------------------------------
-- Remarcar reordena
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
update public.appointments
   set starts_at = make_timestamptz(2027, 3, 9, 9, 0, 0, 'UTC')
 where id = pg_temp.apt('05');
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('05')])),
  1, 'remarcada para antes, a sessão vira 1');
select is(
  (select session_number from public.session_numbers(pg_temp.org('a'), array[pg_temp.apt('01')])),
  2, 'e a antiga primeira vira 2');

reset role;
select ok(
  has_function_privilege('authenticated', 'public.session_numbers(uuid, uuid[])', 'execute'),
  'authenticated executa a função');

select * from finish();
rollback;
