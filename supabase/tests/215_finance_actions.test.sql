-- Financeiro › ações do lançamento (tarefa 1.21c): public.reopen_entry, o resumo do mês com os
-- vencidos por tipo (public.finance_month_summary), public.finance_entry_contact,
-- public.finance_receipt e public.sale_summary.
-- Cobre: voltar para pendente (situação, instante visto, permissão, isolamento A x B), vencidos no
-- fuso da clínica, contato de cobrança e recibo (só quem tem financeiro, só o que cabe, e o
-- registro de leitura sensível), resumo da venda sem valores para quem não vê o financeiro.
-- O "agora" do banco não se fixa dentro do pgTAP: a virada do dia é testada com clínicas em fusos
-- extremos (Pacific/Kiritimati e Etc/GMT+12) e, em Lisboa e São Paulo, com datas calculadas a
-- partir de now() no fuso de cada clínica.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(82);
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Lisboa, B = São Paulo, C e D = fusos extremos
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2150000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-215-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2150000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-215-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30),
  ('c2150000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-215-c', 'PT', 'EUR', 'pt-PT', 'Pacific/Kiritimati', 30),
  ('d2150000-0000-4000-8000-00000000000d', 'Clínica D', 'teste-215-d', 'PT', 'EUR', 'pt-PT', 'Etc/GMT+12', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-215-%';

insert into auth.users (id, email)
select ('21500000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste215.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;

insert into public.roles (id, organization_id, name)
select ('c2150000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2150000-0000-4000-8000-00000000000a', v.name
  from (values ('03', 'Ficha: vê'), ('04', 'Ficha: edita'), ('05', 'Financeiro: vê'),
               ('06', 'Só vendas'), ('08', 'Pacotes')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key)
select ('c2150000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2150000-0000-4000-8000-00000000000a', v.key
  from (values
    ('03', 'patients.finance_view'),
    ('04', 'patients.finance_view'), ('04', 'patients.finance_edit'),
    ('05', 'finance.view'),
    ('06', 'sales.view'),
    ('08', 'patients.packages_view')
  ) as v(n, key);

-- 01 admin A; 02 Profissional A (sem financeiro); 03..06 e 08 perfis de teste em A; 07 admin de B,
-- C e D.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('21500000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2150000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a2150000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a2150000-0000-4000-8000-00000000000a'::uuid, '03', 'administrative', 'Ficha: vê'),
    ('a2150000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Ficha: edita'),
    ('a2150000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'Financeiro: vê'),
    ('a2150000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'Só vendas'),
    ('a2150000-0000-4000-8000-00000000000a'::uuid, '08', 'administrative', 'Pacotes'),
    ('b2150000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)'),
    ('c2150000-0000-4000-8000-00000000000c'::uuid, '07', 'administrative', 'Administrador(a)'),
    ('d2150000-0000-4000-8000-00000000000d'::uuid, '07', 'administrative', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

-- Pacientes de A: a1 com dados de cobrança (telefone e documento próprios), a2 só com o telefone do
-- cadastro, a3 sem telefone nenhum. b1 é de B.
insert into public.patients (id, organization_id, full_name, tax_id, phone_e164,
    billing_name, billing_tax_id, billing_phone_e164) values
  ('f2150000-0000-4000-8000-0000000000a1', 'a2150000-0000-4000-8000-00000000000a', 'Ana Alves', '111222333',
   '+351912150001', 'Empresa Alves Lda', '500100200', '+351912150009'),
  ('f2150000-0000-4000-8000-0000000000a2', 'a2150000-0000-4000-8000-00000000000a', 'Bia Alves', '444555666',
   '+351912150002', null, null, null),
  ('f2150000-0000-4000-8000-0000000000a3', 'a2150000-0000-4000-8000-00000000000a', 'Cid Alves', null,
   null, null, null, null),
  ('f2150000-0000-4000-8000-0000000000b1', 'b2150000-0000-4000-8000-00000000000b', 'Paciente de B', '777888999',
   '+5511962150001', null, null, null);

insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, package_discount_enabled, plan_sessions_per_week) values
  ('e2150000-0000-4000-8000-0000000000a1', 'a2150000-0000-4000-8000-00000000000a', 'Fisioterapia', 30,
   true, true, false, 15000, true, null),
  ('e2150000-0000-4000-8000-0000000000b1', 'b2150000-0000-4000-8000-00000000000b', 'Serviço de B', 30,
   true, true, false, 4000, false, null);

insert into public.org_payment_methods (organization_id, method_key, name) values
  ('a2150000-0000-4000-8000-00000000000a', 'custom_00000000000215a1', 'Cheque de A');

-- Dados da clínica A que saem no recibo.
update public.clinic_profiles
   set legal_name = 'Alfa Saúde, Lda', trade_name = 'Clínica Alfa', tax_id = '509999999',
       email = 'geral@alfa.example', street = 'Rua das Flores', street_number = '10',
       city = 'Lisboa', postal_code = '1000-001'
 where organization_id = 'a2150000-0000-4000-8000-00000000000a';

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '21500000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '2150000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('ee215000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.id(text) to authenticated;

create function pg_temp.pat(p text) returns uuid language sql immutable as $$
  select ('f2150000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.pat(text) to authenticated;

-- Insere um lançamento como postgres. p_extra: colunas extras (jsonb de texto) para a linha.
create function pg_temp.add(
  p_id text, p_org text, p_kind text, p_due date, p_cents bigint, p_status text default 'pending',
  p_patient uuid default null, p_method text default null, p_sale uuid default null,
  p_n smallint default null, p_count smallint default null)
returns void language plpgsql as $$
begin
  insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
      category_id, status, paid_at, paid_method, patient_id, sale_id, installment_number,
      installment_count, recurrence_kind, recurrence_group_id)
  select pg_temp.id(p_id), pg_temp.org(p_org), p_kind, 'Tratamento sigiloso ' || p_id, p_cents, p_due,
         c.id, p_status, case when p_status = 'paid' then '2027-03-05T10:00:00Z'::timestamptz end,
         p_method, p_patient, p_sale, p_n, p_count,
         case when p_n is null then 'single' else 'installments' end,
         case when p_n is null then null else p_sale end
    from public.finance_categories c
   where c.organization_id = pg_temp.org(p_org)
     and c.default_key = case p_kind when 'income' then 'sales' else 'operational' end;
end;
$$;

-- Os instantes de updated_at que "a tela viu".
create temp table seen (id uuid primary key, updated_at timestamptz);
grant select on seen to authenticated;

-- Lançamentos de A
select pg_temp.add('01', 'a', 'income', '2020-03-01', 5000, 'pending', pg_temp.pat('a1'));
select pg_temp.add('02', 'a', 'income', '2020-03-02', 6000, 'paid', pg_temp.pat('a1'), 'mbway');
select pg_temp.add('03', 'a', 'expense', '2020-03-03', 700, 'paid', null, 'cash');
select pg_temp.add('04', 'a', 'expense', '2020-03-04', 800, 'pending');
select pg_temp.add('05', 'a', 'income', '2020-03-05', 900, 'pending', pg_temp.pat('a2'));
select pg_temp.add('06', 'a', 'income', '2020-03-06', 1000, 'pending');
select pg_temp.add('07', 'a', 'income', '2020-03-07', 1100, 'paid', null, 'cash');
select pg_temp.add('08', 'a', 'income', '2020-03-08', 1200, 'pending', pg_temp.pat('a3'));
select pg_temp.add('09', 'a', 'income', '2020-03-09', 12345, 'paid', pg_temp.pat('a1'), 'mbway');
select pg_temp.add('10', 'a', 'income', '2020-03-10', 2500, 'paid', pg_temp.pat('a2'), 'custom_00000000000215a1');
select pg_temp.add('11', 'a', 'income', '2020-03-11', 3300, 'paid', pg_temp.pat('a2'), 'cash');
select pg_temp.add('12', 'a', 'income', '2020-03-12', 3400, 'paid', pg_temp.pat('a2'), 'cash');
-- Lançamentos de B
select pg_temp.add('b1', 'b', 'income', '2020-03-01', 5000, 'pending', pg_temp.pat('b1'));
select pg_temp.add('b2', 'b', 'income', '2020-03-02', 6000, 'paid', pg_temp.pat('b1'), 'pix');

-- Venda de A em 3 parcelas (uma paga, uma vencida, uma a vencer) e uma venda de B.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity, full_price_cents,
    discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id) values
  ('5a215000-0000-4000-8000-0000000000a1', 'a2150000-0000-4000-8000-00000000000a', pg_temp.pat('a1'),
   'e2150000-0000-4000-8000-0000000000a1', 'package', 5, 75000, 10000, 65000, 13000, 'installments',
   'ce215000-0000-4000-8000-0000000000a1'),
  ('5a215000-0000-4000-8000-0000000000b1', 'b2150000-0000-4000-8000-00000000000b', pg_temp.pat('b1'),
   'e2150000-0000-4000-8000-0000000000b1', 'package', 5, 75000, 10000, 65000, 13000, 'upfront',
   'ce215000-0000-4000-8000-0000000000b1');
select pg_temp.add('a1', 'a', 'income', '2020-04-01', 21666, 'paid', pg_temp.pat('a1'), 'mbway',
  '5a215000-0000-4000-8000-0000000000a1', 1::smallint, 3::smallint);
select pg_temp.add('a2', 'a', 'income', '2020-05-01', 21666, 'pending', pg_temp.pat('a1'), null,
  '5a215000-0000-4000-8000-0000000000a1', 2::smallint, 3::smallint);
select pg_temp.add('a3', 'a', 'income', '2099-06-01', 21668, 'pending', pg_temp.pat('a1'), null,
  '5a215000-0000-4000-8000-0000000000a1', 3::smallint, 3::smallint);

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_function('public', 'reopen_entry', array['uuid', 'uuid', 'timestamp with time zone', 'text'], 'reopen_entry existe');
select has_function('public', 'finance_entry_contact', array['uuid', 'uuid'], 'finance_entry_contact existe');
select has_function('public', 'finance_receipt', array['uuid', 'uuid'], 'finance_receipt existe');
select has_function('public', 'sale_summary', array['uuid', 'uuid'], 'sale_summary existe');
select ok(
  not has_function_privilege('anon', 'public.finance_receipt(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.finance_entry_contact(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.sale_summary(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.reopen_entry(uuid, uuid, timestamptz, text)', 'execute'),
  'anon não executa nenhuma das quatro'
);

-- ===========================================================================
-- reopen_entry: voltar para pendente
-- ===========================================================================
insert into seen select id, updated_at from public.finance_entries
 where id in (pg_temp.id('02'), pg_temp.id('03'), pg_temp.id('04'), pg_temp.id('10'), pg_temp.id('11'));

set local role authenticated;
select pg_temp.act_as('01');

select lives_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('02'),
       (select updated_at from seen where id = pg_temp.id('02')), 'Motivo de teste') $$,
  'receita paga volta para pendente'
);
select results_eq(
  $$ select status, paid_at is null, paid_method is null
       from public.finance_entries where id = pg_temp.id('02') $$,
  $$ values ('pending'::text, true, true) $$,
  'fica pendente, sem data nem forma de pagamento'
);
select ok(
  (select e.updated_at > s.updated_at from public.finance_entries e join seen s using (id)
    where e.id = pg_temp.id('02')),
  'o instante de atualização avança'
);
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('02'), now(), 'Motivo de teste') $$,
  '22023', 'entry_not_paid', 'o que já está pendente não volta de novo'
);
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('04'), now(), 'Motivo de teste') $$,
  '22023', 'entry_not_paid', 'despesa pendente: entry_not_paid'
);
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('03'), '2000-01-01T00:00:00Z', 'Motivo de teste') $$,
  '22023', 'entry_changed', 'instante velho: entry_changed'
);
select is(
  (select status from public.finance_entries where id = pg_temp.id('03')), 'paid',
  'a recusa não mexeu no lançamento'
);
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), 'ee215000-0000-4000-8000-0000000000ff',
       '2000-01-01T00:00:00Z', 'Motivo de teste') $$,
  '22023', 'entry_not_found', 'id que não existe: entry_not_found'
);
select lives_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('03'),
       (select updated_at from seen where id = pg_temp.id('03')), 'Motivo de teste') $$,
  'despesa paga também volta'
);
select results_eq(
  $$ select status, paid_at is null, paid_method is null
       from public.finance_entries where id = pg_temp.id('03') $$,
  $$ values ('pending'::text, true, true) $$,
  'despesa: pendente, sem data nem forma'
);

-- Profissional (sem financeiro) não acha a linha.
select pg_temp.act_as('02');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('11'),
       (select updated_at from seen where id = pg_temp.id('11')), 'Motivo de teste') $$,
  '22023', 'entry_not_found', 'Profissional sem financeiro: entry_not_found'
);
-- Só ver (patients.finance_view) não basta para voltar.
select pg_temp.act_as('03');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('11'),
       (select updated_at from seen where id = pg_temp.id('11')), 'Motivo de teste') $$,
  '22023', 'entry_not_found', 'quem só vê pela ficha não volta lançamento'
);
-- Pela ficha com edição: só receita de paciente.
select pg_temp.act_as('04');
select lives_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('11'),
       (select updated_at from seen where id = pg_temp.id('11')), 'Motivo de teste') $$,
  'patients.finance_edit volta a receita de paciente'
);
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('04'), now(), 'Motivo de teste') $$,
  '22023', 'entry_not_found', 'patients.finance_edit não alcança despesa'
);
-- Clínica B não reabre lançamento de A, nem escolhendo A, nem escolhendo B.
select pg_temp.act_as('07');
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('a'), pg_temp.id('10'),
       (select updated_at from seen where id = pg_temp.id('10')), 'Motivo de teste') $$,
  '22023', 'entry_not_found', 'admin de B não reabre lançamento de A (clínica A)'
);
select throws_ok(
  $$ select public.reopen_entry(pg_temp.org('b'), pg_temp.id('10'),
       (select updated_at from seen where id = pg_temp.id('10')), 'Motivo de teste') $$,
  '22023', 'entry_not_found', 'admin de B não reabre lançamento de A (clínica B)'
);
reset role;
select is(
  (select status from public.finance_entries where id = pg_temp.id('10')), 'paid',
  'o lançamento de A continua pago'
);

-- Registro de atividades: o antes e o depois, pelo gatilho de sempre.
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.finance_entries' and action = 'update'
             and organization_id = pg_temp.org('a')
             and after ->> 'id' = pg_temp.id('02')::text
             and before ->> 'status' = 'paid' and after ->> 'status' = 'pending'),
  'o registro guarda o antes (pago) e o depois (pendente)'
);

-- ===========================================================================
-- finance_month_summary: vencidos por tipo, "hoje" no fuso da clínica
-- ===========================================================================
select set_config('request.jwt.claims', '', true);
select pg_temp.add('c1', 'a', 'income', '2021-05-02', 10);
select pg_temp.add('c2', 'a', 'expense', '2021-05-03', 20);
select pg_temp.add('c3', 'a', 'expense', '2021-05-04', 40, 'paid', null, 'cash');
select pg_temp.add('c4', 'a', 'income', '2099-01-10', 500);
-- Hoje em Lisboa: ainda não venceu.
select pg_temp.add('c5', 'a', 'income', (now() at time zone 'Europe/Lisbon')::date, 33);
-- Ontem em São Paulo: venceu.
select pg_temp.add('c6', 'b', 'expense', (now() at time zone 'America/Sao_Paulo')::date - 1, 77);
-- O mesmo dia civil: já passou em Kiritimati (UTC+14) e é hoje em UTC-12.
select pg_temp.add('d1', 'c', 'income', (now() at time zone 'Etc/GMT+12')::date, 300);
select pg_temp.add('d2', 'c', 'expense', (now() at time zone 'Etc/GMT+12')::date, 200);
select pg_temp.add('d3', 'd', 'income', (now() at time zone 'Etc/GMT+12')::date, 300);
select pg_temp.add('d4', 'd', 'expense', (now() at time zone 'Etc/GMT+12')::date, 200);

set local role authenticated;
select pg_temp.act_as('01');
select results_eq(
  $$ select receivable_cents, payable_cents, result_cents, overdue_count,
            overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('a'), '2021-05-20') $$,
  $$ values (10::bigint, 20::bigint, -50::bigint, 2, 10::bigint, 20::bigint) $$,
  'vencidos por tipo: só pendente com vencimento antes de hoje'
);
select results_eq(
  $$ select receivable_cents, payable_cents, result_cents, overdue_count,
            overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('a'), '2099-01-01') $$,
  $$ values (500::bigint, 0::bigint, 500::bigint, 0, 0::bigint, 0::bigint) $$,
  'mês futuro: nada vencido'
);
select results_eq(
  $$ select overdue_count, overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('a'),
         (now() at time zone 'Europe/Lisbon')::date) $$,
  $$ values (0, 0::bigint, 0::bigint) $$,
  'Lisboa: vencer hoje não é vencido'
);
select results_eq(
  $$ select overdue_count, overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('a'), '2031-01-01') $$,
  $$ values (0, 0::bigint, 0::bigint) $$,
  'mês vazio devolve zeros'
);
select pg_temp.act_as('07');
select results_eq(
  $$ select overdue_count, overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('b'),
         (now() at time zone 'America/Sao_Paulo')::date - 1) $$,
  $$ values (1, 0::bigint, 77::bigint) $$,
  'São Paulo: o dia de ontem no fuso da clínica está vencido'
);
select results_eq(
  $$ select overdue_count, overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('c'), (now() at time zone 'Etc/GMT+12')::date) $$,
  $$ values (2, 300::bigint, 200::bigint) $$,
  'em Pacific/Kiritimati esse dia já passou'
);
select results_eq(
  $$ select overdue_count, overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('d'), (now() at time zone 'Etc/GMT+12')::date) $$,
  $$ values (0, 0::bigint, 0::bigint) $$,
  'em UTC-12 esse dia é hoje: não está vencido'
);
select results_eq(
  $$ select overdue_count, overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('a'), '2021-05-20') $$,
  $$ values (0, 0::bigint, 0::bigint) $$,
  'outra clínica não soma nada de A'
);
select pg_temp.act_as('02');
select results_eq(
  $$ select overdue_count, overdue_receivable_cents, overdue_payable_cents
       from public.finance_month_summary(pg_temp.org('a'), '2021-05-20') $$,
  $$ values (0, 0::bigint, 0::bigint) $$,
  'sem financeiro, zeros'
);
reset role;

-- ===========================================================================
-- finance_entry_contact: telefone de cobrança
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('01');
select results_eq(
  $$ select first_name, phone_e164 from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('01')) $$,
  $$ values ('Ana'::text, '+351912150009'::text) $$,
  'devolve o telefone de cobrança quando existe'
);
select results_eq(
  $$ select first_name, phone_e164 from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('05')) $$,
  $$ values ('Bia'::text, '+351912150002'::text) $$,
  'sem telefone de cobrança, o do cadastro'
);
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('08')) $$,
  'paciente sem telefone nenhum: vazio'
);
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('04')) $$,
  'despesa: vazio'
);
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('09')) $$,
  'receita paga: vazio'
);
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('06')) $$,
  'receita sem paciente: vazio'
);
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('a'), 'ee215000-0000-4000-8000-0000000000ff') $$,
  'lançamento que não existe: vazio'
);
select pg_temp.act_as('03');
select results_eq(
  $$ select phone_e164 from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('01')) $$,
  $$ values ('+351912150009'::text) $$,
  'patients.finance_view também pode cobrar'
);
select pg_temp.act_as('02');
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('01')) $$,
  'Profissional sem financeiro: vazio'
);
select pg_temp.act_as('06');
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('01')) $$,
  'só vendas: vazio'
);
select pg_temp.act_as('07');
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('a'), pg_temp.id('01')) $$,
  'admin de B pedindo A: vazio'
);
select is_empty(
  $$ select * from public.finance_entry_contact(pg_temp.org('b'), pg_temp.id('01')) $$,
  'admin de B com o lançamento de A na clínica B: vazio'
);
select results_eq(
  $$ select phone_e164 from public.finance_entry_contact(pg_temp.org('b'), pg_temp.id('b1')) $$,
  $$ values ('+5511962150001'::text) $$,
  'B lê o contato do próprio lançamento'
);
reset role;

select ok(
  exists (select 1 from app.audit_log
           where action = 'read' and entity = 'public.finance_entries'
             and organization_id = pg_temp.org('a') and entity_id = pg_temp.id('01')::text
             and patient_id = pg_temp.pat('a1')
             and actor_user_id = '21500000-0000-4000-8000-000000000001'
             and metadata ->> 'event' = 'finance.charge_whatsapp'),
  'a busca do contato grava finance.charge_whatsapp'
);
select is(
  (select count(*)::int from app.audit_log where metadata ->> 'event' = 'finance.charge_whatsapp'),
  4, 'só as buscas que devolveram contato foram registradas (01, 01, 03 e B)'
);

-- ===========================================================================
-- finance_receipt
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('01');
select throws_ok(
  $$ select public.finance_receipt(pg_temp.org('a'), pg_temp.id('01')) $$,
  '22023', 'receipt_unavailable', 'receita pendente: receipt_unavailable'
);
select throws_ok(
  $$ select public.finance_receipt(pg_temp.org('a'), pg_temp.id('03')) $$,
  '22023', 'receipt_unavailable', 'despesa: receipt_unavailable'
);
select throws_ok(
  $$ select public.finance_receipt(pg_temp.org('a'), pg_temp.id('07')) $$,
  '22023', 'receipt_unavailable', 'receita paga sem paciente: receipt_unavailable'
);
select throws_ok(
  $$ select public.finance_receipt(pg_temp.org('a'), 'ee215000-0000-4000-8000-0000000000ff') $$,
  '22023', 'receipt_unavailable', 'lançamento que não existe: receipt_unavailable'
);
select is(
  public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) #>> '{clinic,name}', 'Clínica Alfa',
  'o recibo traz o nome fantasia da clínica'
);
select is(
  public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) #>> '{clinic,tax_id}', '509999999',
  'e o documento'
);
select is(
  public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) #>> '{clinic,address}',
  'Rua das Flores, 10, Lisboa, 1000-001', 'e o endereço'
);
select is(
  public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) #>> '{clinic,city}', 'Lisboa',
  'e a cidade'
);
select is(
  public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) #>> '{clinic,email}', 'geral@alfa.example',
  'e o e-mail'
);
select results_eq(
  $$ select r #>> '{payer,name}', r #>> '{payer,tax_id}'
       from (select public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) as r) x $$,
  $$ values ('Empresa Alves Lda'::text, '500100200'::text) $$,
  'pagador: os dados de cobrança do paciente quando preenchidos'
);
select results_eq(
  $$ select r #>> '{payer,name}', r #>> '{payer,tax_id}'
       from (select public.finance_receipt(pg_temp.org('a'), pg_temp.id('12')) as r) x $$,
  $$ values ('Bia Alves'::text, '444555666'::text) $$,
  'sem dados de cobrança, o nome e o documento do paciente'
);
select results_eq(
  $$ select (r ->> 'amount_cents')::bigint, r ->> 'currency', r ->> 'description',
            (r ->> 'paid_at')::timestamptz, r ->> 'paid_method', r ->> 'method_name'
       from (select public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) as r) x $$,
  $$ values (12345::bigint, 'EUR'::text, 'Tratamento sigiloso 09'::text,
             '2027-03-05T10:00:00Z'::timestamptz, 'mbway'::text, null::text) $$,
  'valor, moeda, descrição, data e forma usada'
);
select is(
  public.finance_receipt(pg_temp.org('a'), pg_temp.id('10')) ->> 'method_name', 'Cheque de A',
  'forma própria da clínica: o nome atual dela'
);
select pg_temp.act_as('03');
select is(
  public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) #>> '{payer,name}', 'Empresa Alves Lda',
  'patients.finance_view também emite'
);
select pg_temp.act_as('02');
select throws_ok(
  $$ select public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) $$,
  '22023', 'receipt_unavailable', 'Profissional sem financeiro: receipt_unavailable'
);
select pg_temp.act_as('06');
select throws_ok(
  $$ select public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) $$,
  '22023', 'receipt_unavailable', 'só vendas: receipt_unavailable'
);
select pg_temp.act_as('07');
select throws_ok(
  $$ select public.finance_receipt(pg_temp.org('a'), pg_temp.id('09')) $$,
  '22023', 'receipt_unavailable', 'admin de B pedindo A: receipt_unavailable'
);
select throws_ok(
  $$ select public.finance_receipt(pg_temp.org('b'), pg_temp.id('09')) $$,
  '22023', 'receipt_unavailable', 'admin de B com o lançamento de A na clínica B: receipt_unavailable'
);
select is(
  public.finance_receipt(pg_temp.org('b'), pg_temp.id('b2')) #>> '{payer,name}', 'Paciente de B',
  'B emite o recibo do próprio lançamento'
);
reset role;

select ok(
  exists (select 1 from app.audit_log
           where action = 'print' and entity = 'public.finance_entries'
             and organization_id = pg_temp.org('a') and entity_id = pg_temp.id('09')::text
             and patient_id = pg_temp.pat('a1')
             and actor_user_id = '21500000-0000-4000-8000-000000000001'
             and metadata ->> 'event' = 'finance.receipt_print'),
  'emitir o recibo grava finance.receipt_print'
);
select is(
  (select count(*)::int from app.audit_log
    where metadata ->> 'event' = 'finance.receipt_print'
      and actor_user_id in ('21500000-0000-4000-8000-000000000002', '21500000-0000-4000-8000-000000000006')),
  0, 'as recusas não deixam rastro de emissão'
);
select is(
  (select count(*)::int from app.audit_log
    where metadata ->> 'event' = 'finance.receipt_print'
      and actor_user_id = '21500000-0000-4000-8000-000000000007'
      and entity_id <> pg_temp.id('b2')::text),
  0, 'B só emitiu o recibo do que é dele'
);

-- ===========================================================================
-- sale_summary
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('01');
select results_eq(
  $$ select s ->> 'patient_name', s ->> 'service_name', s ->> 'kind', (s ->> 'quantity')::int,
            (s ->> 'total_cents')::bigint, s ->> 'payment_mode'
       from (select public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1') as s) x $$,
  $$ values ('Ana Alves'::text, 'Fisioterapia'::text, 'package'::text, 5, 65000::bigint, 'installments'::text) $$,
  'resumo da venda: paciente, serviço, tipo, quantidade, total e modo'
);
select ok(
  (public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1') ->> 'sold_on') is not null,
  'e a data da venda'
);
select results_eq(
  $$ select (b ->> 'quantity')::int, (b ->> 'consumed')::int, (b ->> 'scheduled')::int,
            (b ->> 'remaining')::int, (b ->> 'unscheduled')::int
       from (select public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1') -> 'balance' as b) x $$,
  $$ values (5, 0, 0, 5, 5) $$,
  'saldo da venda'
);
select results_eq(
  $$ select (i ->> 'n')::int, (i ->> 'count')::int, i ->> 'state', (i ->> 'amount_cents')::bigint,
            i ->> 'due_date'
       from jsonb_array_elements(
         public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1') -> 'installments') i $$,
  $$ values (1, 3, 'paid'::text, 21666::bigint, '2020-04-01'::text),
            (2, 3, 'overdue'::text, 21666::bigint, '2020-05-01'::text),
            (3, 3, 'upcoming'::text, 21668::bigint, '2099-06-01'::text) $$,
  'com finance.view: parcelas com valor e vencimento, paga, vencida e a vencer'
);
select pg_temp.act_as('06');
select results_eq(
  $$ select (i ->> 'n')::int, (i ->> 'count')::int, i ->> 'state', jsonb_exists(i, 'amount_cents'), jsonb_exists(i, 'due_date')
       from jsonb_array_elements(
         public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1') -> 'installments') i $$,
  $$ values (1, 3, 'paid'::text, false, false),
            (2, 3, 'overdue'::text, false, false),
            (3, 3, 'upcoming'::text, false, false) $$,
  'sem finance.view: parcelas sem valor nem data'
);
-- Vê a venda; o nome do paciente só sai no alcance de patients.view (1.32-J3, coberto no 390).
select is(
  public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1') ->> 'sale_id',
  '5a215000-0000-4000-8000-0000000000a1',
  'sales.view enxerga a venda'
);
select pg_temp.act_as('08');
select is(
  jsonb_array_length(public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1') -> 'installments'),
  3, 'patients.packages_view também enxerga a venda'
);
select pg_temp.act_as('03');
select is(
  public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1'), null::jsonb,
  'sem sales.view e sem patients.packages_view (só ficha financeira): vazio'
);
select pg_temp.act_as('05');
select is(
  public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1'), null::jsonb,
  'só finance.view, sem vendas: vazio'
);
select pg_temp.act_as('07');
select is(
  public.sale_summary(pg_temp.org('a'), '5a215000-0000-4000-8000-0000000000a1'), null::jsonb,
  'admin de B pedindo a venda de A: vazio'
);
select is(
  public.sale_summary(pg_temp.org('b'), '5a215000-0000-4000-8000-0000000000a1'), null::jsonb,
  'admin de B com a venda de A na clínica B: vazio'
);
select is(
  public.sale_summary(pg_temp.org('b'), '5a215000-0000-4000-8000-0000000000b1') ->> 'service_name', 'Serviço de B',
  'B lê a própria venda'
);
select is(
  public.sale_summary(pg_temp.org('b'), '5a215000-0000-4000-8000-0000000000ff'), null::jsonb,
  'venda que não existe: vazio'
);
reset role;

select * from finish();
rollback;
