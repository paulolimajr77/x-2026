-- Planos e pacotes acabando (tarefa 1.20-a): pacote todo usado sai da lista 60 dias depois da
-- última sessão usada, quando não há venda mais nova do mesmo serviço.
-- Cobre: 59 dias fica, 60 e 61 dias saem, sessão de falta conta como usada, validade dentro da
-- janela não segura um pacote todo usado há 60 dias, pacote com saldo continua, venda mais nova
-- e cancelada ficam de fora, plano segue a janela de 14 dias, isolamento A x B e privilégios.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(15);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3120000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-312-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 20),
  ('b3120000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-312-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 20);

select app.seed_default_roles('a3120000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b3120000-0000-4000-8000-00000000000b');

insert into auth.users (id, email)
select ('31200000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste312.local'
  from unnest(array['1', '2', '3']) as n;

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('31200000-0000-4000-8000-00000000000' || v.n)::uuid, 'administrative', 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.is_protected)
  from (values
    ('a3120000-0000-4000-8000-00000000000a'::uuid, '1'),
    ('b3120000-0000-4000-8000-00000000000b'::uuid, '2')
  ) as v(org, n);

-- O atendimento exige profissional de saúde ativo da clínica.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a3120000-0000-4000-8000-00000000000a', '31200000-0000-4000-8000-000000000003',
       'health_professional', 'active', r.id
  from public.roles r
 where r.organization_id = 'a3120000-0000-4000-8000-00000000000a' and r.name = 'Profissional';

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '31200000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3120000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3120000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f3120000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.sid(p text) returns uuid language sql immutable as $$
  select ('d3120000-0000-4000-8000-' || lpad(p, 12, '0'))::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Lisbon')::date
$$;
create function pg_temp.lisbon_at(p_offset integer, p_time time) returns timestamptz
language sql stable as $$
  select ((now() at time zone 'Europe/Lisbon')::date + p_offset + p_time) at time zone 'Europe/Lisbon'
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.pid(text),
  pg_temp.sid(text), pg_temp.today(), pg_temp.lisbon_at(integer, time) to authenticated;

insert into public.services
  (id, organization_id, name, duration_min, sells_single, sells_package, sells_plan,
   single_price_cents, plan_sessions_per_week)
values
  ('e3120000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Fisioterapia', 30, true, true, false,
   5000, null),
  ('e3120000-0000-4000-8000-0000000000a2', pg_temp.a(), 'Plano Mensal', 30, true, false, true,
   4000, 2),
  ('e3120000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Serviço B', 30, true, true, false,
   4000, null);

insert into public.patients (id, organization_id, full_name) values
  (pg_temp.pid('01'), pg_temp.a(), 'Pacote 59 dias'),
  (pg_temp.pid('02'), pg_temp.a(), 'Pacote 60 dias'),
  (pg_temp.pid('03'), pg_temp.a(), 'Pacote 61 dias com validade'),
  (pg_temp.pid('04'), pg_temp.a(), 'Pacote com saldo'),
  (pg_temp.pid('05'), pg_temp.a(), 'Pacote com venda nova'),
  (pg_temp.pid('06'), pg_temp.a(), 'Pacote 30 dias'),
  (pg_temp.pid('07'), pg_temp.a(), 'Pacote falta 60 dias'),
  (pg_temp.pid('08'), pg_temp.a(), 'Pacote cancelado'),
  (pg_temp.pid('09'), pg_temp.a(), 'Plano acabando'),
  (pg_temp.pid('10'), pg_temp.a(), 'Plano longe'),
  (pg_temp.pid('b1'), pg_temp.b(), 'Bruno Outra Clínica');

insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
    client_request_id)
values
  -- Todo usado, última sessão há 59 dias: continua na lista.
  (pg_temp.sid('0101'), pg_temp.a(), pg_temp.pid('01'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.today() - 90, gen_random_uuid()),
  -- Todo usado há 60 dias: sai.
  (pg_temp.sid('0102'), pg_temp.a(), pg_temp.pid('02'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.today() - 90, gen_random_uuid()),
  -- Todo usado há 61 dias, validade dentro da janela: a validade não segura.
  (pg_temp.sid('0103'), pg_temp.a(), pg_temp.pid('03'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.today() - 90, gen_random_uuid()),
  -- Uma sessão por usar: continua (restante 1).
  (pg_temp.sid('0104'), pg_temp.a(), pg_temp.pid('04'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.today() - 90, gen_random_uuid()),
  -- Todo usado há 61 dias, mas venda nova do mesmo serviço: fora de qualquer forma.
  (pg_temp.sid('0105'), pg_temp.a(), pg_temp.pid('05'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.today() - 90, gen_random_uuid()),
  (pg_temp.sid('0106'), pg_temp.a(), pg_temp.pid('05'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 4, 20000, 0, 20000, 5000, 'upfront',
   pg_temp.today() - 5, gen_random_uuid()),
  -- Todo usado há 30 dias: continua.
  (pg_temp.sid('0107'), pg_temp.a(), pg_temp.pid('06'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.today() - 90, gen_random_uuid()),
  -- Todo usado há 60 dias com a última sessão em falta: também sai.
  (pg_temp.sid('0108'), pg_temp.a(), pg_temp.pid('07'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.today() - 90, gen_random_uuid()),
  -- Cancelado: fora.
  (pg_temp.sid('0109'), pg_temp.a(), pg_temp.pid('08'),
   'e3120000-0000-4000-8000-0000000000a1', 'package', 2, 10000, 0, 10000, 5000, 'upfront',
   pg_temp.today() - 20, gen_random_uuid()),
  -- Clínica B: não pode entrar em nada de A.
  (pg_temp.sid('0301'), pg_temp.b(), pg_temp.pid('b1'),
   'e3120000-0000-4000-8000-0000000000b1', 'package', 1, 4000, 0, 4000, 4000, 'upfront',
   pg_temp.today() - 90, gen_random_uuid());

-- Planos (com meses e período já no insert): um acaba em 10 dias, outro em 40.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    plan_months, period_start, period_end, full_price_cents, discount_cents, total_cents,
    unit_price_cents, payment_mode, sold_on, client_request_id)
values
  (pg_temp.sid('0110'), pg_temp.a(), pg_temp.pid('09'),
   'e3120000-0000-4000-8000-0000000000a2', 'plan', 4, 1, pg_temp.today() - 30,
   pg_temp.today() + 10, 8000, 0, 8000, 2000, 'upfront', pg_temp.today() - 30,
   gen_random_uuid()),
  (pg_temp.sid('0111'), pg_temp.a(), pg_temp.pid('10'),
   'e3120000-0000-4000-8000-0000000000a2', 'plan', 4, 1, pg_temp.today() - 30,
   pg_temp.today() + 40, 8000, 0, 8000, 2000, 'upfront', pg_temp.today() - 30,
   gen_random_uuid());
update public.sales set valid_until = pg_temp.today() + 5
 where id = pg_temp.sid('0103');

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, sale_id)
values
  (pg_temp.a(), pg_temp.pid('01'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-70, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0101')),
  (pg_temp.a(), pg_temp.pid('01'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-59, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0101')),
  (pg_temp.a(), pg_temp.pid('02'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-70, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0102')),
  (pg_temp.a(), pg_temp.pid('02'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-60, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0102')),
  (pg_temp.a(), pg_temp.pid('03'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-80, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0103')),
  (pg_temp.a(), pg_temp.pid('03'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-61, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0103')),
  (pg_temp.a(), pg_temp.pid('04'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-90, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0104')),
  (pg_temp.a(), pg_temp.pid('05'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-80, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0105')),
  (pg_temp.a(), pg_temp.pid('05'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-61, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0105')),
  (pg_temp.a(), pg_temp.pid('06'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-40, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0107')),
  (pg_temp.a(), pg_temp.pid('06'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-30, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0107')),
  (pg_temp.a(), pg_temp.pid('07'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-80, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0108')),
  (pg_temp.a(), pg_temp.pid('07'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-60, time '09:00'), 30,
   'package', 'no_show', pg_temp.sid('0108')),
  (pg_temp.a(), pg_temp.pid('08'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-15, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0109')),
  (pg_temp.a(), pg_temp.pid('08'), 'e3120000-0000-4000-8000-0000000000a1',
   '31200000-0000-4000-8000-000000000003', pg_temp.lisbon_at(-10, time '09:00'), 30,
   'package', 'done', pg_temp.sid('0109'));

-- A venda cancelada não aceita uso novo: cancela depois de gravar os atendimentos.
update public.sales set cancelled_at = now(), cancel_reason = 'teste'
 where id = pg_temp.sid('0109');

set local role authenticated;

-- ===========================================================================
-- (a) Pacote todo usado: 59 dias fica, 60 sai, 61 sai
-- ===========================================================================
select pg_temp.act_as('1');
select results_eq(
  $$ select sale_id from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0101') $$,
  $$ values (pg_temp.sid('0101')) $$,
  'pacote todo usado há 59 dias continua na lista');
select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0102') $$,
  'pacote todo usado há 60 dias sai da lista');
select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0103') $$,
  'a data de validade não segura um pacote todo usado há 61 dias');
select results_eq(
  $$ select sale_id from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0104') $$,
  $$ values (pg_temp.sid('0104')) $$,
  'pacote com uma sessão por usar continua na lista');
select results_eq(
  $$ select sale_id from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0107') $$,
  $$ values (pg_temp.sid('0107')) $$,
  'pacote todo usado há 30 dias continua na lista');
select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0108') $$,
  'a falta conta como sessão usada: 60 dias depois também sai');

-- ===========================================================================
-- (b) Venda mais nova e cancelada
-- ===========================================================================
select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0105') $$,
  'a venda antiga some quando há venda mais nova do mesmo serviço');
select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0109') $$,
  'venda cancelada não entra');

-- ===========================================================================
-- (c) Plano segue a janela de 14 dias
-- ===========================================================================
select results_eq(
  $$ select sale_id from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0110') $$,
  $$ values (pg_temp.sid('0110')) $$,
  'plano que termina em 10 dias entra');
select is_empty(
  $$ select 1 from public.ending_sales(pg_temp.a(), pg_temp.today())
      where sale_id = pg_temp.sid('0111') $$,
  'plano que termina em 40 dias fica fora');

-- ===========================================================================
-- (d) A lista inteira: nenhum pacote usado há 60 dias ou mais
-- ===========================================================================
select is(
  (select count(*)::int from public.ending_sales(pg_temp.a(), pg_temp.today())
    where kind = 'package'
      and sale_id in (pg_temp.sid('0101'), pg_temp.sid('0102'), pg_temp.sid('0103'),
                      pg_temp.sid('0107'), pg_temp.sid('0108'))),
  2, 'só continuam os pacotes usados há 59 e há 30 dias');

-- ===========================================================================
-- (e) Isolamento A x B
-- ===========================================================================
select pg_temp.act_as('2');
select throws_ok(
  $$ select * from public.ending_sales(pg_temp.a(), pg_temp.today()) $$,
  '42501', 'forbidden', 'usuário da clínica B não lê a lista de A');
select results_eq(
  $$ select sale_id from public.ending_sales(pg_temp.b(), pg_temp.today()) $$,
  $$ values (pg_temp.sid('0301')) $$,
  'a clínica B vê só a própria venda (pacote ainda com saldo)');

-- ===========================================================================
-- (f) Recusas e privilégios
-- ===========================================================================
select pg_temp.act_as('1');
select throws_ok(
  $$ select * from public.ending_sales('00000000-0000-4000-8000-000000000000', null) $$,
  '42501', 'forbidden', 'clínica que não é de quem chama é recusada');
select ok(
  not has_function_privilege('anon', 'public.ending_sales(uuid, date)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.ending_sales(uuid, date)', 'EXECUTE'),
  'ending_sales: anon não executa, authenticated sim');

select * from finish();
rollback;
