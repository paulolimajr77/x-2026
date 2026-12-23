-- Vendas de pacote e de plano (tarefa 1.19): public.sales, public.register_sale,
-- public.cancel_sale, public.sale_balances e as travas de uso nos atendimentos
-- (app.check_sale_usage). Cobre: gravação da venda e dos lançamentos na mesma transação, parcelas
-- que somam o total, reenvio do mesmo pedido, saldo (a falta consome), pacote esgotado, vencido
-- e fora do período, cancelamento (apaga o pendente, mantém o pago), quem vende sem ver o
-- financeiro, o que não muda depois de criada, e isolamento A x B com chaves compostas.
-- A trava contra duas pessoas marcando a última sessão ao mesmo tempo é o "for update" da venda
-- (app.check_sale_usage); o pgTAP roda numa transação só e não consegue simular duas sessões.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(101);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- 1.27: este teste não é sobre o motivo. Quem muda para Falta ou Desmarcado sem um recebe "Outro";
-- a regra do motivo é coberta pelo 350.
create function pg_temp.fill_reason() returns trigger
language plpgsql security definer as $fill$
begin
  if new.status in ('cancelled', 'no_show') and new.status_reason_id is null then
    if tg_op = 'INSERT' or new.status is distinct from old.status then
      select r.id into new.status_reason_id from public.appointment_status_reasons r
       where r.organization_id = new.organization_id and r.label = 'Outro';
    end if;
  end if;
  return new;
end
$fill$;
create trigger appointments_q_test_reason before insert or update on public.appointments
  for each row execute function pg_temp.fill_reason();

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal (Lisboa), B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2200000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-220-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2200000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-220-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-220-%';

insert into auth.users (id, email)
select ('22000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste220.local'
  from unnest(array['01','02','03','04','05','06','07','08','09','10']) as n;

insert into public.roles (id, organization_id, name)
select ('c2200000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2200000-0000-4000-8000-00000000000a', v.name
  from (values ('03', 'Vende'), ('04', 'Só vê'), ('05', 'Edita'), ('06', 'Cancela'),
               ('08', 'Pacotes'), ('09', 'Nada')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key)
select ('c2200000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2200000-0000-4000-8000-00000000000a', v.key
  from (values
    ('03', 'sales.view'), ('03', 'sales.finance_view'), ('03', 'sales.create'),
    ('04', 'sales.view'),
    ('05', 'sales.view'), ('05', 'sales.edit'),
    ('06', 'sales.view'), ('06', 'sales.cancel'),
    ('08', 'patients.packages_view')
  ) as v(n, key);

-- O Profissional de fábrica nasce sem sales.create (1.43); aqui ele ganha venda com valores para provar
-- o alcance "só os meus" e que os lançamentos continuam fechados.
insert into public.role_permissions (role_id, organization_id, permission_key)
select r.id, r.organization_id, k
  from public.roles r, unnest(array['sales.finance_view', 'sales.create']) as k
 where r.organization_id = 'a2200000-0000-4000-8000-00000000000a' and r.name = 'Profissional';

-- 01 admin A; 02 e 10 Profissional A (saúde); 03..06, 08, 09 perfis de teste em A; 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('22000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '10', 'health_professional', 'Profissional'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '03', 'administrative', 'Vende'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Só vê'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'Edita'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'Cancela'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '08', 'administrative', 'Pacotes'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '09', 'administrative', 'Nada'),
    ('b2200000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name, phone_e164) values
  ('f2200000-0000-4000-8000-0000000000a1', 'a2200000-0000-4000-8000-00000000000a', 'Ana Alves', '+351912200001'),
  ('f2200000-0000-4000-8000-0000000000a2', 'a2200000-0000-4000-8000-00000000000a', 'Bia Alves', '+351912200002'),
  ('f2200000-0000-4000-8000-0000000000b1', 'b2200000-0000-4000-8000-00000000000b', 'Paciente de B', '+5511962200001');

insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, package_discount_enabled, plan_sessions_per_week) values
  ('e2200000-0000-4000-8000-0000000000a1', 'a2200000-0000-4000-8000-00000000000a', 'Fisioterapia', 30,
   true, true, true, 15000, true, 2),
  ('e2200000-0000-4000-8000-0000000000a2', 'a2200000-0000-4000-8000-00000000000a', 'Pilates', 30,
   true, true, false, 8000, false, null),
  ('e2200000-0000-4000-8000-0000000000a3', 'a2200000-0000-4000-8000-00000000000a', 'Só avulso', 30,
   true, false, false, 5000, false, null),
  ('e2200000-0000-4000-8000-0000000000b1', 'b2200000-0000-4000-8000-00000000000b', 'Serviço de B', 30,
   true, true, false, 4000, false, null);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '22000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '2200000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.usr(p text) returns uuid language sql immutable as $$
  select ('22000000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.usr(text) to authenticated;

-- Os ids das vendas criadas, por apelido.
create temp table keep (k text primary key, v uuid);
grant all on keep to authenticated;
create function pg_temp.sid(p text) returns uuid language sql stable as $$
  select v from keep where k = p
$$;
grant execute on function pg_temp.sid(text) to authenticated;

-- O JSON da venda (pacote de 5 em parcelas); p_extra troca ou acrescenta.
create function pg_temp.sale_json(p_req text, p_extra jsonb default '{}')
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'client_request_id', ('ce220000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f2200000-0000-4000-8000-0000000000a1',
    'service_id', 'e2200000-0000-4000-8000-0000000000a1',
    'kind', 'package', 'quantity', 5,
    'full_price_cents', 75000, 'discount_cents', 10000, 'total_cents', 65000,
    'unit_price_cents', 13000, 'payment_mode', 'installments') || p_extra
$$;
grant execute on function pg_temp.sale_json(text, jsonb) to authenticated;

-- 65000 em 3 parcelas mensais.
create function pg_temp.inst3() returns jsonb language sql immutable as $$
  select '[{"amount_cents":21666,"due_date":"2027-01-01"},
           {"amount_cents":21666,"due_date":"2027-02-01"},
           {"amount_cents":21668,"due_date":"2027-03-01"}]'::jsonb
$$;
grant execute on function pg_temp.inst3() to authenticated;

create function pg_temp.reg(p_org text, p_req text, p_extra jsonb default '{}',
    p_inst jsonb default null, p_appts jsonb default '[]')
returns uuid language sql as $$
  select public.register_sale(pg_temp.org(p_org), pg_temp.sale_json(p_req, p_extra),
                              coalesce(p_inst, pg_temp.inst3()), p_appts)
$$;
grant execute on function pg_temp.reg(text, text, jsonb, jsonb, jsonb) to authenticated;

-- O INSERT de um atendimento da venda.
create function pg_temp.appt_sql(p_sale text, p_starts text, p_kind text default 'package',
    p_patient text default 'a1', p_service text default 'a1', p_pro text default '02')
returns text language sql as $$
  select format($f$ insert into public.appointments (organization_id, patient_id, service_id,
      professional_user_id, starts_at, duration_min, charge_kind, sale_id)
    values (%L, %L, %L, %L, %L, 30, %L, %L) $f$,
    pg_temp.org('a'), 'f2200000-0000-4000-8000-0000000000' || p_patient,
    'e2200000-0000-4000-8000-0000000000' || p_service, pg_temp.usr(p_pro), p_starts, p_kind,
    pg_temp.sid(p_sale))
$$;
grant execute on function pg_temp.appt_sql(text, text, text, text, text, text) to authenticated;

create function pg_temp.balance(p_sale text) returns text language sql as $$
  select concat_ws(',', b.quantity, b.consumed, b.scheduled, b.remaining, b.unscheduled)
    from public.sale_balances(pg_temp.org('a'), array[pg_temp.sid(p_sale)]) b
$$;
grant execute on function pg_temp.balance(text) to authenticated;

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('public', 'sales', 'sales existe');
select ok((select relrowsecurity from pg_class where oid = 'public.sales'::regclass), 'RLS ligado');
select ok(
  not has_function_privilege('authenticated', 'app.check_sale_usage()', 'EXECUTE')
  and not has_function_privilege('anon', 'app.create_sale_entries(uuid, uuid, jsonb, boolean)', 'EXECUTE'),
  'a trava de uso não é chamável e a criação dos lançamentos não é chamável por anon'
);
select is(
  (select currency_locked_at is null from public.organizations where id = pg_temp.org('a')),
  true, 'antes da primeira venda a moeda da clínica A não está travada'
);

-- ===========================================================================
-- Registrar a venda: pacote de 5 em 3 parcelas (administrador)
-- ===========================================================================
select pg_temp.act_as('01');
set local role authenticated;
insert into keep select 's1', pg_temp.reg('a', '01');
reset role;

select results_eq(
  $$ select count(*)::int, sum(amount_cents)::bigint from public.finance_entries where sale_id = pg_temp.sid('s1') $$,
  $$ values (3, 65000::bigint) $$,
  'a venda gravou 3 lançamentos que somam 65000'
);
select results_eq(
  $$ select amount_cents, due_date::text, status, installment_number::int, installment_count::int
       from public.finance_entries where sale_id = pg_temp.sid('s1') order by installment_number $$,
  $$ values (21666::bigint, '2027-01-01'::text, 'pending'::text, 1, 3),
            (21666::bigint, '2027-02-01'::text, 'pending'::text, 2, 3),
            (21668::bigint, '2027-03-01'::text, 'pending'::text, 3, 3) $$,
  'parcelas mensais, o centavo na última, todas pendentes'
);
select results_eq(
  $$ select e.kind, e.description, e.patient_id, c.default_key, e.recurrence_kind
       from public.finance_entries e join public.finance_categories c on c.id = e.category_id
      where e.sale_id = pg_temp.sid('s1') and e.installment_number = 1 $$,
  $$ values ('income'::text, 'Fisioterapia · parcela 1/3'::text,
             'f2200000-0000-4000-8000-0000000000a1'::uuid, 'sales'::text, 'installments'::text) $$,
  'receita, "Serviço · parcela n/N", paciente, categoria padrão de vendas'
);
select results_eq(
  $$ select organization_id, created_by from public.finance_entries where sale_id = pg_temp.sid('s1') limit 1 $$,
  $$ values (pg_temp.org('a'), pg_temp.usr('01')) $$,
  'o lançamento é da clínica da venda e leva o autor da sessão'
);
select ok(
  (select currency_locked_at is not null from public.organizations where id = pg_temp.org('a')),
  'a primeira venda trava a moeda da clínica'
);
select results_eq(
  $$ select sold_on, created_by, kind, quantity, total_cents, cancelled_at is null
       from public.sales where id = pg_temp.sid('s1') $$,
  $$ values ((now() at time zone 'Europe/Lisbon')::date, pg_temp.usr('01'), 'package'::text, 5, 65000::bigint, true) $$,
  'a venda nasce com a data de hoje no fuso da clínica e o autor da sessão'
);

-- Reenvio do mesmo pedido: devolve a mesma venda e não grava nada de novo.
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.reg('a', '01'), pg_temp.sid('s1'), 'o mesmo client_request_id devolve a venda que já existe');
reset role;
select results_eq(
  $$ select (select count(*) from public.sales where organization_id = pg_temp.org('a'))::int,
            (select count(*) from public.finance_entries where sale_id = pg_temp.sid('s1'))::int $$,
  $$ values (1, 3) $$,
  'o reenvio não duplicou a venda nem os lançamentos'
);

-- Parcelas que não somam o total desfazem tudo.
select pg_temp.act_as('01');
set local role authenticated;
select throws_ok(
  $$ select pg_temp.reg('a', '02', '{}',
       '[{"amount_cents":30000,"due_date":"2027-01-01"},{"amount_cents":35001,"due_date":"2027-02-01"}]') $$,
  '22023', 'installments_mismatch', 'parcelas que somam diferente do total são recusadas'
);
select throws_ok(
  $$ select pg_temp.reg('a', '02', '{"payment_mode":"upfront"}') $$,
  '22023', 'installments_mismatch', 'à vista com mais de uma parcela é recusado'
);
select throws_ok(
  $$ select pg_temp.reg('a', '02', '{}', '[{"amount_cents":65000,"due_date":"2027-01-01"},{"amount_cents":0,"due_date":"2027-02-01"}]') $$,
  '22023', 'installments_mismatch', 'parcela zerada é recusada'
);
reset role;
select is(
  (select count(*)::int from public.sales where client_request_id = 'ce220000-0000-4000-8000-000000000002'),
  0, 'a venda recusada não ficou gravada'
);

-- ===========================================================================
-- Outras formas: por atendimento, "já recebi", plano
-- ===========================================================================
select pg_temp.act_as('01');
set local role authenticated;
insert into keep select 's3', pg_temp.reg('a', '03', '{"payment_mode":"per_session"}', '[]');
insert into keep select 's7', pg_temp.reg('a', '07',
  '{"payment_mode":"upfront","payment_method":"mbway","first_paid":true}',
  '[{"amount_cents":65000,"due_date":"2027-01-01"}]');
insert into keep select 's8', pg_temp.reg('a', '08', '{"payment_method":"mbway","first_paid":true}');
select throws_ok(
  $$ select pg_temp.reg('a', '30', '{"payment_mode":"per_session"}') $$,
  '22023', 'installments_mismatch', 'por atendimento não leva parcelas'
);
reset role;

select is(
  (select count(*)::int from public.finance_entries where sale_id = pg_temp.sid('s3')),
  0, 'por atendimento: nenhum lançamento agora'
);
select results_eq(
  $$ select status, paid_method, planned_method, description, installment_count
       from public.finance_entries where sale_id = pg_temp.sid('s7') $$,
  $$ values ('paid'::text, 'mbway'::text, 'mbway'::text, 'Fisioterapia'::text, null::smallint) $$,
  'à vista e "já recebi": um lançamento pago, com o nome do serviço'
);
select results_eq(
  $$ select installment_number::int, status from public.finance_entries
      where sale_id = pg_temp.sid('s8') order by installment_number $$,
  $$ values (1, 'paid'::text), (2, 'pending'::text), (3, 'pending'::text) $$,
  '"já recebi" grava só a primeira parcela como paga'
);

select pg_temp.act_as('01');
set local role authenticated;
insert into keep select 's4', pg_temp.reg('a', '04',
  '{"kind":"plan","plan_months":3,"period_start":"2027-01-04","period_end":"2027-04-03","quantity":26,
    "full_price_cents":120000,"discount_cents":6000,"total_cents":114000,"unit_price_cents":4384,
    "payment_mode":"upfront"}',
  '[{"amount_cents":114000,"due_date":"2027-01-04"}]');
select throws_ok(
  $$ select pg_temp.reg('a', '31',
       '{"kind":"plan","plan_months":3,"period_start":"2027-01-04","period_end":"2027-04-03","quantity":26,
         "full_price_cents":120000,"discount_cents":6000,"total_cents":114000,"unit_price_cents":4384,
         "payment_mode":"per_session"}', '[]') $$,
  '23514', null, 'por atendimento só vale para pacote'
);
select throws_ok(
  $$ select pg_temp.reg('a', '32', '{"service_id":"e2200000-0000-4000-8000-0000000000a2","kind":"plan",
       "plan_months":1,"period_start":"2027-01-04","period_end":"2027-02-03","payment_mode":"upfront"}',
       '[{"amount_cents":65000,"due_date":"2027-01-01"}]') $$,
  '23514', 'service_not_sold', 'serviço que não vende plano não vende plano'
);
select throws_ok(
  $$ select pg_temp.reg('a', '33', '{"service_id":"e2200000-0000-4000-8000-0000000000a3"}') $$,
  '23514', 'service_not_sold', 'serviço só avulso não vende pacote'
);
select throws_ok(
  $$ select pg_temp.reg('a', '34', '{"payment_method":"pix"}') $$,
  '22023', 'invalid_payment_method', 'forma de pagamento de outro país é recusada'
);
select throws_ok(
  $$ select pg_temp.reg('a', '35', '{"sales_owner_user_id":"22000000-0000-4000-8000-000000000007"}') $$,
  '23514', 'invalid_sales_owner', 'responsável de outra clínica é recusado'
);
select lives_ok(
  $$ select pg_temp.reg('a', '36', '{"sales_owner_user_id":"22000000-0000-4000-8000-000000000002","valid_until":"2027-12-31"}') $$,
  'responsável da própria clínica e validade são aceitos'
);
reset role;

select results_eq(
  $$ select plan_months::int, period_start::text, period_end::text, quantity, valid_until
       from public.sales where id = pg_temp.sid('s4') $$,
  $$ values (3, '2027-01-04'::text, '2027-04-03'::text, 26, null::date) $$,
  'o plano guarda vigência, período e as sessões do período'
);

-- Restrições da tabela (como postgres)
select throws_ok(
  format($$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
      full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id, sold_on)
    values (%L, 'f2200000-0000-4000-8000-0000000000a1', 'e2200000-0000-4000-8000-0000000000a1',
      'package', 5, 75000, 10000, 64999, 13000, 'upfront', gen_random_uuid(), '2027-01-01') $$, pg_temp.org('a')),
  '23514', null, 'total diferente de cheio menos desconto é recusado'
);
select throws_ok(
  format($$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
      full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id, sold_on)
    values (%L, 'f2200000-0000-4000-8000-0000000000a1', 'e2200000-0000-4000-8000-0000000000a1',
      'package', 5, 75000, 80000, -5000, 0, 'upfront', gen_random_uuid(), '2027-01-01') $$, pg_temp.org('a')),
  '23514', null, 'desconto maior que o valor cheio (total negativo) é recusado'
);
select throws_ok(
  format($$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
      full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id, sold_on)
    values (%L, 'f2200000-0000-4000-8000-0000000000a1', 'e2200000-0000-4000-8000-0000000000a1',
      'package', 5, 75000, 75000, 0, 0, 'upfront', gen_random_uuid(), '2027-01-01') $$, pg_temp.org('a')),
  '23514', null, 'venda de valor zero é recusada'
);
select throws_ok(
  format($$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
      full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id, sold_on)
    values (%L, 'f2200000-0000-4000-8000-0000000000a1', 'e2200000-0000-4000-8000-0000000000a1',
      'package', 1000, 75000, 0, 75000, 75, 'upfront', gen_random_uuid(), '2027-01-01') $$, pg_temp.org('a')),
  '23514', null, 'quantidade acima de 999 é recusada'
);
select throws_ok(
  format($$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity, plan_months,
      full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id, sold_on)
    values (%L, 'f2200000-0000-4000-8000-0000000000a1', 'e2200000-0000-4000-8000-0000000000a1',
      'package', 5, 3, 75000, 0, 75000, 15000, 'upfront', gen_random_uuid(), '2027-01-01') $$, pg_temp.org('a')),
  '23514', null, 'pacote não tem vigência de plano'
);

-- ===========================================================================
-- Uso nos atendimentos: esgotado, vencido, fora do período, divergências
-- ===========================================================================
select pg_temp.act_as('01');
set local role authenticated;
insert into keep select 's5', pg_temp.reg('a', '05', '{"valid_until":"2027-03-31"}');
insert into keep select 's6', pg_temp.reg('a', '06', '{"valid_until":"2027-03-31"}');
select lives_ok(
  $$ do $d$ begin
       for i in 1..5 loop
         execute pg_temp.appt_sql('s5', format('2027-03-%s 09:00:00+00', lpad(i::text, 2, '0')));
       end loop;
     end $d$ $$,
  'os 5 atendimentos do pacote de 5 são aceitos'
);
select throws_ok(
  pg_temp.appt_sql('s5', '2027-03-06 09:00:00+00'),
  '23514', 'sale_exhausted', 'o 6º atendimento de um pacote de 5 é recusado'
);
select is(pg_temp.balance('s5'), '5,0,5,5,0', 'saldo: 5 agendados, nada consumido, nada sem agendar');

update public.appointments set status = 'done'
 where sale_id = pg_temp.sid('s5') and starts_at = '2027-03-01 09:00:00+00';
update public.appointments set status = 'no_show'
 where sale_id = pg_temp.sid('s5') and starts_at = '2027-03-02 09:00:00+00';
update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic'
 where sale_id = pg_temp.sid('s5') and starts_at = '2027-03-03 09:00:00+00';
select is(pg_temp.balance('s5'), '5,2,2,3,1',
  'saldo: realizado e falta consomem (2), desmarcado devolve a sessão, 1 ainda sem agendar');
select lives_ok(
  pg_temp.appt_sql('s5', '2027-03-06 09:00:00+00'),
  'com a sessão devolvida, dá para agendar outra'
);
select throws_ok(
  pg_temp.appt_sql('s5', '2027-03-07 09:00:00+00'),
  '23514', 'sale_exhausted', 'e agora esgotou de novo'
);
select throws_ok(
  $$ update public.appointments set status = 'scheduled'
      where sale_id = pg_temp.sid('s5') and starts_at = '2027-03-03 09:00:00+00' $$,
  '23514', 'sale_exhausted', 'reabrir um desmarcado também respeita o saldo'
);
select lives_ok(
  $$ update public.appointments set notes = 'confirmado'
      where sale_id = pg_temp.sid('s5') and starts_at = '2027-03-06 09:00:00+00' $$,
  'editar a observação de um atendimento da venda não passa pela trava'
);

-- Vencido: o dia é o do fuso da clínica (Lisboa em horário de verão a partir de 28/03/2027).
select lives_ok(
  pg_temp.appt_sql('s6', '2027-03-31 22:30:00+00'),
  'às 23h30 de Lisboa do último dia da validade ainda vale'
);
select throws_ok(
  pg_temp.appt_sql('s6', '2027-03-31 23:30:00+00'),
  '23514', 'sale_expired', 'à 0h30 de Lisboa do dia seguinte, venceu'
);
select throws_ok(
  pg_temp.appt_sql('s6', '2027-04-15 09:00:00+00'),
  '23514', 'sale_expired', 'depois do valid_until o pacote venceu'
);

-- Plano: dentro do período
select lives_ok(
  pg_temp.appt_sql('s4', '2027-04-03 10:00:00+00', 'plan'),
  'o último dia do período do plano vale'
);
select throws_ok(
  pg_temp.appt_sql('s4', '2027-04-04 10:00:00+00', 'plan'),
  '23514', 'sale_out_of_period', 'depois do período do plano'
);
select throws_ok(
  pg_temp.appt_sql('s4', '2027-01-03 10:00:00+00', 'plan'),
  '23514', 'sale_out_of_period', 'antes do período do plano'
);

-- Divergências
select throws_ok(
  pg_temp.appt_sql('s1', '2027-05-03 09:00:00+00', 'package', 'a2'),
  '23514', 'sale_patient_mismatch', 'atendimento de outro paciente na venda'
);
select throws_ok(
  pg_temp.appt_sql('s1', '2027-05-03 09:00:00+00', 'package', 'a1', 'a2'),
  '23514', 'sale_service_mismatch', 'atendimento de outro serviço na venda'
);
select throws_ok(
  pg_temp.appt_sql('s1', '2027-05-03 09:00:00+00', 'plan'),
  '23514', 'sale_charge_mismatch', 'a cobrança do atendimento tem de ser a do tipo da venda'
);
reset role;

-- Quem não pode gravar o atendimento recebe a recusa da permissão, não o motivo da venda.
select pg_temp.act_as('09');
set local role authenticated;
select throws_ok(
  pg_temp.appt_sql('s1', '2027-05-03 09:00:00+00', 'package', 'a2'),
  '42501', null, 'sem agenda.create a recusa é a da permissão (a trava não conta nada da venda)'
);
reset role;

-- ===========================================================================
-- Saldo: quem pode ver
-- ===========================================================================
select pg_temp.act_as('01');
set local role authenticated;
select is(
  (select count(*)::int from public.sale_balances(pg_temp.org('a'),
     array[pg_temp.sid('s1'), pg_temp.sid('s5'), gen_random_uuid()])),
  2, 'devolve só as vendas da clínica que existem'
);
reset role;
select pg_temp.act_as('08');
set local role authenticated;
select is(pg_temp.balance('s1'), '5,0,0,5,5', 'quem vê pacotes do paciente (sem sales.view) vê o saldo');
reset role;
select pg_temp.act_as('04');
set local role authenticated;
select is(pg_temp.balance('s1'), '5,0,0,5,5', 'quem vê vendas vê o saldo');
reset role;
select pg_temp.act_as('09');
set local role authenticated;
select throws_ok(
  $$ select * from public.sale_balances(pg_temp.org('a'), array[pg_temp.sid('s1')]) $$,
  '42501', 'forbidden', 'sem nenhuma das permissões o saldo é recusado'
);
reset role;

-- ===========================================================================
-- Profissional (sales.create, sem financeiro) e perfis sem a permissão
-- ===========================================================================
select pg_temp.act_as('02');
set local role authenticated;
insert into keep select 's9', pg_temp.reg('a', '09');
select is((select count(*)::int from public.sales where id = pg_temp.sid('s9')), 1,
  'o Profissional registra a venda e a lê');
select is((select count(*)::int from public.finance_entries), 0,
  'mas não lê os lançamentos que a venda criou');
select lives_ok(
  $$ select pg_temp.reg('a', '10', '{}', null,
       '[{"starts_at":"2027-05-03T09:00:00Z","professional_user_id":"22000000-0000-4000-8000-000000000002","room_id":null}]') $$,
  'com "Agendar agora" para si mesmo, a venda e o atendimento são gravados'
);
select throws_ok(
  $$ select pg_temp.reg('a', '11', '{}', null,
       '[{"starts_at":"2027-05-04T09:00:00Z","professional_user_id":"22000000-0000-4000-8000-000000000010","room_id":null}]') $$,
  '42501', null, 'agendar para outro profissional (agenda só os meus) desfaz a venda inteira'
);
reset role;
select is(
  (select count(*)::int from public.sales where client_request_id = 'ce220000-0000-4000-8000-000000000011'),
  0, 'e a venda recusada não ficou'
);
select results_eq(
  $$ select a.charge_kind, a.sale_id = s.id, a.patient_id = s.patient_id, a.status
       from public.appointments a join public.sales s on s.id = a.sale_id
      where s.client_request_id = 'ce220000-0000-4000-8000-000000000010' $$,
  $$ values ('package'::text, true, true, 'scheduled'::text) $$,
  'o atendimento nasce Agendado, cobrança Pacote, ligado à venda e ao paciente'
);

select pg_temp.act_as('03');
set local role authenticated;
select lives_ok($$ select pg_temp.reg('a', '12') $$, 'quem só tem sales.create vende');
select throws_ok(
  $$ select pg_temp.reg('a', '13', '{}', null,
       '[{"starts_at":"2027-05-05T09:00:00Z","professional_user_id":"22000000-0000-4000-8000-000000000002","room_id":null}]') $$,
  '42501', null, 'sem agenda.create, "Agendar agora" é recusado e a venda inteira é desfeita'
);
select throws_ok(
  $$ select app.create_sale_entries(pg_temp.org('a'), pg_temp.sid('s1'), pg_temp.inst3(), false) $$,
  '42501', 'forbidden', 'não dá para acrescentar lançamentos a venda de outra pessoa'
);
reset role;
select is(
  (select count(*)::int from public.sales where client_request_id = 'ce220000-0000-4000-8000-000000000013'),
  0, 'a venda do "Agendar agora" recusado não ficou gravada'
);

select pg_temp.act_as('04');
set local role authenticated;
select throws_ok($$ select pg_temp.reg('a', '14') $$, '42501', null, 'só com sales.view não vende');
select throws_ok(
  $$ select app.create_sale_entries(pg_temp.org('a'), pg_temp.sid('s1'), pg_temp.inst3(), false) $$,
  '42501', 'forbidden', 'nem chama a criação dos lançamentos'
);
reset role;

select pg_temp.act_as('09');
set local role authenticated;
select is((select count(*)::int from public.sales), 0, 'sem sales.view nem packages_view não lê venda');
select throws_ok($$ select pg_temp.reg('a', '15') $$, '42501', null, 'e não vende');
reset role;

select pg_temp.act_as('08');
set local role authenticated;
select ok((select count(*)::int from public.sales) >= 10, 'patients.packages_view lê as vendas');
reset role;

-- ===========================================================================
-- O que não muda depois de criada; quem edita
-- ===========================================================================
select throws_ok(
  $$ update public.sales set total_cents = 1, full_price_cents = 1, discount_cents = 0 where id = pg_temp.sid('s1') $$,
  '23514', 'sale_amount_locked', 'o valor não muda depois de criada'
);
select throws_ok(
  $$ update public.sales set quantity = 6 where id = pg_temp.sid('s1') $$,
  '23514', 'sale_amount_locked', 'a quantidade não muda'
);
select throws_ok(
  $$ update public.sales set payment_mode = 'upfront' where id = pg_temp.sid('s1') $$,
  '23514', 'sale_amount_locked', 'a forma de cobrança não muda'
);
select throws_ok(
  $$ update public.sales set sold_on = sold_on + 1 where id = pg_temp.sid('s1') $$,
  '23514', 'sale_date_locked', 'a data da venda não muda'
);
select throws_ok(
  $$ update public.sales set organization_id = pg_temp.org('b') where id = pg_temp.sid('s1') $$,
  'P0L02', 'immutable_key', 'a venda não muda de clínica'
);
select throws_ok(
  $$ update public.sales set client_request_id = gen_random_uuid() where id = pg_temp.sid('s1') $$,
  'P0L02', 'immutable_key', 'o identificador do pedido não muda'
);

select pg_temp.act_as('05');
set local role authenticated;
select lives_ok(
  $$ update public.sales set valid_until = '2027-12-31',
       sales_owner_user_id = '22000000-0000-4000-8000-000000000002' where id = pg_temp.sid('s1') $$,
  'com sales.edit muda a validade e o responsável'
);
select throws_ok(
  $$ update public.sales set cancelled_at = now() where id = pg_temp.sid('s1') $$,
  '42501', 'forbidden', 'sales.edit não cancela'
);
select throws_ok(
  $$ update public.sales set sales_owner_user_id = '22000000-0000-4000-8000-000000000007' where id = pg_temp.sid('s1') $$,
  '23514', 'invalid_sales_owner', 'responsável de outra clínica é recusado na edição'
);
select throws_ok(
  $$ select public.cancel_sale(pg_temp.org('a'), pg_temp.sid('s1'), 'x') $$,
  '42501', 'forbidden', 'cancel_sale exige sales.cancel'
);
reset role;
select results_eq(
  $$ select valid_until::text, sales_owner_user_id from public.sales where id = pg_temp.sid('s1') $$,
  $$ values ('2027-12-31'::text, pg_temp.usr('02')) $$,
  'a edição valeu'
);

select pg_temp.act_as('06');
set local role authenticated;
select throws_ok(
  $$ update public.sales set valid_until = '2028-01-01' where id = pg_temp.sid('s1') $$,
  '42501', 'forbidden', 'sales.cancel sozinho não edita validade'
);
reset role;

select pg_temp.act_as('04');
set local role authenticated;
select results_eq(
  $$ with u as (update public.sales set valid_until = '2028-01-01' where id = pg_temp.sid('s1') returning 1)
     select count(*)::int from u $$,
  $$ values (0) $$, 'só com sales.view nenhuma linha é atualizada'
);
reset role;

-- ===========================================================================
-- Cancelar: apaga os pendentes, mantém os pagos
-- ===========================================================================
select pg_temp.act_as('06');
set local role authenticated;
select lives_ok(
  $$ select public.cancel_sale(pg_temp.org('a'), pg_temp.sid('s8'), 'Desistiu') $$,
  'sales.cancel cancela a venda (sem precisar de finance.delete)'
);
select throws_ok(
  $$ select public.cancel_sale(pg_temp.org('a'), pg_temp.sid('s8'), 'de novo') $$,
  '22023', 'sale_already_cancelled', 'cancelar duas vezes é recusado'
);
select throws_ok(
  $$ select public.cancel_sale(pg_temp.org('a'), gen_random_uuid(), null) $$,
  '22023', 'sale_not_found', 'venda que não existe'
);
reset role;
select results_eq(
  $$ select installment_number::int, status from public.finance_entries where sale_id = pg_temp.sid('s8') $$,
  $$ values (1, 'paid'::text) $$,
  'cancelar apagou as parcelas pendentes e manteve a paga'
);
select results_eq(
  $$ select cancel_reason, cancelled_at is not null from public.sales where id = pg_temp.sid('s8') $$,
  $$ values ('Desistiu'::text, true) $$,
  'a venda guarda o motivo e o momento'
);
select pg_temp.act_as('01');
set local role authenticated;
select throws_ok(
  pg_temp.appt_sql('s8', '2027-06-01 09:00:00+00'),
  '23514', 'sale_cancelled', 'venda cancelada não recebe atendimento'
);
reset role;
select throws_ok(
  $$ update public.sales set valid_until = '2028-01-01' where id = pg_temp.sid('s8') $$,
  '23514', 'sale_cancelled', 'venda cancelada não muda mais'
);

-- ===========================================================================
-- Isolamento A x B e chaves compostas
-- ===========================================================================
select pg_temp.act_as('07');
set local role authenticated;
insert into keep select 's16', public.register_sale(pg_temp.org('b'),
  pg_temp.sale_json('16', '{"patient_id":"f2200000-0000-4000-8000-0000000000b1","service_id":"e2200000-0000-4000-8000-0000000000b1"}'),
  pg_temp.inst3(), '[]');
select is((select count(*)::int from public.sales), 1, 'o administrador de B só enxerga a venda de B');
select is((select count(*)::int from public.finance_entries where sale_id = pg_temp.sid('s1')), 0,
  'e nenhum lançamento de A');
select throws_ok(
  $$ select * from public.sale_balances(pg_temp.org('a'), array[pg_temp.sid('s1')]) $$,
  '42501', 'forbidden', 'o saldo de uma venda de A não é lido por quem é de B'
);
select throws_ok(
  $$ select public.cancel_sale(pg_temp.org('a'), pg_temp.sid('s1'), 'x') $$,
  '42501', 'forbidden', 'nem cancelada'
);
reset role;

select pg_temp.act_as('01');
set local role authenticated;
select is((select count(*)::int from public.sales where organization_id = pg_temp.org('b')), 0,
  'o administrador de A não enxerga a venda de B');
select throws_ok(
  $$ select pg_temp.reg('b', '17') $$,
  '42501', null, 'e não registra venda em B'
);
reset role;

select throws_ok(
  format($$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
      full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id, sold_on)
    values (%L, 'f2200000-0000-4000-8000-0000000000a1', 'e2200000-0000-4000-8000-0000000000b1',
      'package', 5, 75000, 0, 75000, 15000, 'upfront', gen_random_uuid(), '2027-01-01') $$, pg_temp.org('a')),
  '23503', null, 'venda de A com serviço de B é recusada pela chave composta'
);
select throws_ok(
  format($$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
      full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id, sold_on)
    values (%L, 'f2200000-0000-4000-8000-0000000000b1', 'e2200000-0000-4000-8000-0000000000a1',
      'package', 5, 75000, 0, 75000, 15000, 'upfront', gen_random_uuid(), '2027-01-01') $$, pg_temp.org('a')),
  '23503', null, 'venda de A com paciente de B é recusada'
);
select throws_ok(
  format($$ insert into public.appointments (organization_id, patient_id, service_id,
      professional_user_id, starts_at, duration_min, charge_kind, sale_id)
    values (%L, 'f2200000-0000-4000-8000-0000000000a1', 'e2200000-0000-4000-8000-0000000000a1',
      %L, '2027-06-02 09:00:00+00', 30, 'package', %L) $$,
    pg_temp.org('a'), pg_temp.usr('02'), pg_temp.sid('s16')),
  '23503', null, 'atendimento de A ligado a venda de B é recusado'
);
select throws_ok(
  format($$ insert into public.finance_entries (organization_id, kind, description, amount_cents,
      due_date, category_id, sale_id)
    values (%L, 'income', 'x', 100, '2027-06-02',
      (select id from public.finance_categories where organization_id = %L and default_key = 'sales'), %L) $$,
    pg_temp.org('a'), pg_temp.org('a'), pg_temp.sid('s16')),
  '23503', null, 'lançamento de A ligado a venda de B é recusado'
);

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.sales' and action = 'insert'
             and organization_id = pg_temp.org('a')
             and after ->> 'id' = pg_temp.sid('s1')::text),
  'a venda aparece em app.audit_log'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.sales' and action = 'update'
             and organization_id = pg_temp.org('a')
             and after ->> 'id' = pg_temp.sid('s8')::text),
  'o cancelamento também'
);

select * from finish();
rollback;
