-- Financeiro › Lançamentos (tarefa 1.21): public.finance_categories, public.finance_entries, a
-- trava da moeda e as funções create_finance_entries, mark_entry_paid e finance_month_summary.
-- Cobre: isolamento A x B, chaves estrangeiras compostas, formas de pagamento da clínica,
-- travas de valor e situação, quem lê / cria / edita / apaga (inclusive só pela ficha do
-- paciente), o que não muda depois de criado, o mês e o "vencido" no fuso da clínica.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(126);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil, C e D = fusos extremos
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2100000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-210-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2100000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-210-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30),
  ('c2100000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-210-c', 'PT', 'EUR', 'pt-PT', 'Pacific/Kiritimati', 30),
  ('d2100000-0000-4000-8000-00000000000d', 'Clínica D', 'teste-210-d', 'PT', 'EUR', 'pt-PT', 'Etc/GMT+12', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-210-%';

insert into auth.users (id, email)
select ('21000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste210.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;

insert into public.roles (id, organization_id, name)
select ('c2100000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2100000-0000-4000-8000-00000000000a', v.name
  from (values ('03', 'Ficha: vê'), ('04', 'Ficha: edita'), ('05', 'Cria'), ('06', 'Edita')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key)
select ('c2100000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2100000-0000-4000-8000-00000000000a', v.key
  from (values
    ('03', 'patients.finance_view'),
    ('04', 'patients.finance_view'), ('04', 'patients.finance_edit'),
    ('05', 'finance.view'), ('05', 'finance.create'),
    ('06', 'finance.view'), ('06', 'finance.edit')
  ) as v(n, key);

-- 01 admin A; 02 profissional A (sem financeiro); 03..06 perfis de teste em A; 07 admin de B, C e
-- D; 08 administrador inativo em A.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('21000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2100000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'active', 'Administrador(a)'),
    ('a2100000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'active', 'Profissional'),
    ('a2100000-0000-4000-8000-00000000000a'::uuid, '03', 'administrative', 'active', 'Ficha: vê'),
    ('a2100000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'active', 'Ficha: edita'),
    ('a2100000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'active', 'Cria'),
    ('a2100000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'active', 'Edita'),
    ('b2100000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'active', 'Administrador(a)'),
    ('c2100000-0000-4000-8000-00000000000c'::uuid, '07', 'administrative', 'active', 'Administrador(a)'),
    ('d2100000-0000-4000-8000-00000000000d'::uuid, '07', 'administrative', 'active', 'Administrador(a)'),
    ('a2100000-0000-4000-8000-00000000000a'::uuid, '08', 'administrative', 'inactive', 'Administrador(a)')
  ) as v(org, n, kind, status, role_name);

insert into public.patients (id, organization_id, full_name, phone_e164) values
  ('f2100000-0000-4000-8000-0000000000a1', 'a2100000-0000-4000-8000-00000000000a', 'Ana Alves', '+351912100001'),
  ('f2100000-0000-4000-8000-0000000000b1', 'b2100000-0000-4000-8000-00000000000b', 'Paciente de B', '+5511961210001');

insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e2100000-0000-4000-8000-0000000000a1', 'a2100000-0000-4000-8000-00000000000a', 'Fisioterapia', 30, true, 4000),
  ('e2100000-0000-4000-8000-0000000000b1', 'b2100000-0000-4000-8000-00000000000b', 'Serviço de B', 30, true, 4000);

insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind) values
  ('aa210000-0000-4000-8000-0000000000a1', 'a2100000-0000-4000-8000-00000000000a',
   'f2100000-0000-4000-8000-0000000000a1', 'e2100000-0000-4000-8000-0000000000a1',
   '21000000-0000-4000-8000-000000000002', '2027-03-10T09:00:00Z', 60, 'courtesy'),
  ('aa210000-0000-4000-8000-0000000000b1', 'b2100000-0000-4000-8000-00000000000b',
   'f2100000-0000-4000-8000-0000000000b1', 'e2100000-0000-4000-8000-0000000000b1',
   '21000000-0000-4000-8000-000000000007', '2027-03-10T09:00:00Z', 60, 'courtesy');

insert into public.org_payment_methods (organization_id, method_key, name) values
  ('a2100000-0000-4000-8000-00000000000a', 'custom_00000000000210a1', 'Cheque de A'),
  ('b2100000-0000-4000-8000-00000000000b', 'custom_00000000000210b1', 'Cheque de B');

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '21000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '2100000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('ee210000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.id(text) to authenticated;

create function pg_temp.cat(p_org uuid, p_key text) returns uuid language sql stable as $$
  select c.id from public.finance_categories c where c.organization_id = p_org and c.default_key = p_key
$$;
grant execute on function pg_temp.cat(uuid, text) to authenticated;

create temp table cats as
  select organization_id, default_key, id from public.finance_categories;
grant select on cats to authenticated;

-- Monta o INSERT de um lançamento. p_extra: "coluna=valor SQL" que acrescenta ou troca.
create function pg_temp.ins(
  p_id text, p_org text, p_kind text, p_extra jsonb default '{}')
returns text language plpgsql as $$
declare
  v_org uuid := pg_temp.org(p_org);
  v_row jsonb;
  v_cols text;
  v_vals text;
begin
  v_row := jsonb_build_object(
      'id', quote_literal(pg_temp.id(p_id)),
      'organization_id', quote_literal(v_org),
      'kind', quote_literal(p_kind),
      'description', quote_literal('Lançamento ' || p_id),
      'amount_cents', '1000',
      'due_date', quote_literal('2027-05-10'),
      'category_id', quote_literal((select c.id from cats c where c.organization_id = v_org
                       and c.default_key = case p_kind when 'income' then 'sales' else 'operational' end))
    ) || p_extra;
  select string_agg(key, ', ' order by key), string_agg(value, ', ' order by key)
    into v_cols, v_vals
    from jsonb_each_text(v_row);
  return format('insert into public.finance_entries (%s) values (%s)', v_cols, v_vals);
end;
$$;
grant execute on function pg_temp.ins(text, text, text, jsonb) to authenticated;

create function pg_temp.col(p_column text, p_value text) returns jsonb language sql immutable as $$
  select jsonb_build_object(p_column, quote_literal(p_value))
$$;
grant execute on function pg_temp.col(text, text) to authenticated;

-- ===========================================================================
-- Estrutura e categorias semeadas
-- ===========================================================================
select has_table('public', 'finance_categories', 'finance_categories existe');
select has_table('public', 'finance_entries', 'finance_entries existe');
select ok(
  (select bool_and(relrowsecurity) from pg_class
    where oid in ('public.finance_categories'::regclass, 'public.finance_entries'::regclass)),
  'RLS ligado nas duas'
);
select results_eq(
  $$ select organization_id, kind, default_key, name from public.finance_categories
      where organization_id in (pg_temp.org('a'), pg_temp.org('b'))
      order by organization_id, kind, default_key $$,
  $$ select o, v.kind, v.k, null::text
       from unnest(array[pg_temp.org('a'), pg_temp.org('b')]) as o
      cross join (values ('expense', 'marketing'), ('expense', 'operational'), ('expense', 'payroll'),
                         ('expense', 'rent'), ('expense', 'supplies'), ('expense', 'taxes'),
                         ('income', 'investments'), ('income', 'loans'), ('income', 'refund'),
                         ('income', 'sales')) as v(kind, k)
      order by o, v.kind, v.k $$,
  'clínica nova recebe as categorias padrão de receita e de despesa'
);
select throws_ok(
  $$ insert into public.finance_categories (organization_id, kind, default_key)
     values (pg_temp.org('a'), 'income', 'rent') $$,
  '23514', null, 'chave padrão de despesa não vale em receita'
);
select ok(
  not has_function_privilege('authenticated', 'app.lock_org_currency(uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'app.lock_org_currency(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.lock_org_currency(uuid)', 'EXECUTE'),
  'ninguém do app chama a trava da moeda direto'
);

-- ===========================================================================
-- Trava da moeda e autoria
-- ===========================================================================
select is(
  (select count(*)::int from public.organizations where slug like 'teste-210-%' and currency_locked_at is not null),
  0, 'sem lançamento, nenhuma clínica tem a moeda travada'
);

select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(pg_temp.ins('01', 'a', 'expense'), 'o administrador cria uma despesa');
reset role;
select results_eq(
  $$ select slug from public.organizations where slug like 'teste-210-%' and currency_locked_at is not null $$,
  $$ values ('teste-210-a'::text) $$,
  'o primeiro lançamento trava a moeda só da própria clínica'
);
select throws_ok(
  $$ update public.organizations set currency = 'BRL', country = 'BR' where id = pg_temp.org('a') $$,
  'P0L01', 'currency_locked', 'depois do primeiro lançamento a moeda não muda'
);
select results_eq(
  $$ select created_by, status, recurrence_kind from public.finance_entries where id = pg_temp.id('01') $$,
  $$ values ('21000000-0000-4000-8000-000000000001'::uuid, 'pending'::text, 'single'::text) $$,
  'autor vem da sessão; nasce pendente e sem repetição'
);

-- ===========================================================================
-- Formas de pagamento da clínica
-- ===========================================================================
set local role authenticated;
select throws_ok(
  pg_temp.ins('90', 'a', 'expense', pg_temp.col('planned_method', 'pix')),
  '22023', 'invalid_payment_method', 'clínica de Portugal não prevê Pix'
);
select throws_ok(
  pg_temp.ins('90', 'a', 'expense', '{"status": "''paid''", "paid_at": "now()", "paid_method": "''pix''"}'),
  '22023', 'invalid_payment_method', 'nem paga com Pix'
);
select throws_ok(
  pg_temp.ins('90', 'a', 'expense', pg_temp.col('planned_method', 'custom_00000000000210b1')),
  '22023', 'invalid_payment_method', 'forma própria de outra clínica é recusada'
);
select lives_ok(
  pg_temp.ins('02', 'a', 'expense', pg_temp.col('planned_method', 'mbway')),
  'forma do país é aceita'
);
select lives_ok(
  pg_temp.ins('03', 'a', 'expense', pg_temp.col('planned_method', 'custom_00000000000210a1')),
  'forma própria da clínica é aceita'
);
select throws_ok(
  $$ update public.finance_entries set planned_method = 'pix' where id = pg_temp.id('02') $$,
  '22023', 'invalid_payment_method', 'a edição também confere a forma'
);

-- ===========================================================================
-- Travas de valor, texto e situação
-- ===========================================================================
select throws_ok(pg_temp.ins('90', 'a', 'expense', '{"amount_cents": "0"}'), '23514', null, 'valor zero é recusado');
select throws_ok(pg_temp.ins('90', 'a', 'expense', '{"amount_cents": "-100"}'), '23514', null, 'valor negativo é recusado');
select throws_ok(pg_temp.ins('90', 'a', 'expense', pg_temp.col('status', 'paid')), '23514', null, 'pago sem data de pagamento é recusado');
select throws_ok(pg_temp.ins('90', 'a', 'expense', '{"paid_at": "now()"}'), '23514', null, 'pendente com data de pagamento é recusado');
select throws_ok(pg_temp.ins('90', 'a', 'expense', pg_temp.col('description', '   ')), '23514', null, 'descrição vazia é recusada');
select throws_ok(pg_temp.ins('90', 'a', 'expense', pg_temp.col('description', repeat('x', 121))), '23514', null, 'descrição de 121 caracteres é recusada');
select throws_ok(pg_temp.ins('90', 'a', 'expense', pg_temp.col('notes', repeat('x', 101))), '23514', null, 'observação de 101 caracteres é recusada');
select throws_ok(pg_temp.ins('90', 'a', 'income', pg_temp.col('supplier_name', 'Fornecedor')), '23514', null, 'receita não tem fornecedor');
select throws_ok(pg_temp.ins('90', 'a', 'expense', pg_temp.col('patient_id', 'f2100000-0000-4000-8000-0000000000a1')), '23514', null, 'despesa não tem paciente');
select throws_ok(pg_temp.ins('90', 'a', 'expense', pg_temp.col('recurrence_kind', 'fixed')), '23514', null, 'repetição fixa exige o intervalo');
select throws_ok(pg_temp.ins('90', 'a', 'expense', '{"installment_number": "4", "installment_count": "3"}'), '23514', null, 'parcela acima do total é recusada');

-- ===========================================================================
-- Ligações só dentro da clínica
-- ===========================================================================
select throws_ok(
  pg_temp.ins('90', 'a', 'expense', jsonb_build_object('category_id',
    quote_literal((select id from cats where organization_id = pg_temp.org('b') and default_key = 'rent')))),
  '23503', null, 'categoria de outra clínica é recusada'
);
select throws_ok(
  pg_temp.ins('90', 'a', 'expense', jsonb_build_object('category_id',
    quote_literal((select id from cats where organization_id = pg_temp.org('a') and default_key = 'sales')))),
  '23503', null, 'categoria de receita não serve a uma despesa'
);
select throws_ok(
  pg_temp.ins('90', 'a', 'income', pg_temp.col('patient_id', 'f2100000-0000-4000-8000-0000000000b1')),
  '23503', null, 'paciente de outra clínica é recusado'
);
select throws_ok(
  pg_temp.ins('90', 'a', 'income', pg_temp.col('appointment_id', 'aa210000-0000-4000-8000-0000000000a1')),
  '42501', null, 'sessão do app não liga lançamento a atendimento'
);
reset role;
select set_config('request.jwt.claims', '', true);
select throws_ok(
  pg_temp.ins('90', 'a', 'income', pg_temp.col('appointment_id', 'aa210000-0000-4000-8000-0000000000b1')),
  '23503', null, 'atendimento de outra clínica é recusado pelo banco'
);
select lives_ok(
  pg_temp.ins('04', 'a', 'income', pg_temp.col('appointment_id', 'aa210000-0000-4000-8000-0000000000a1')
    || pg_temp.col('patient_id', 'f2100000-0000-4000-8000-0000000000a1')),
  'o banco liga o lançamento a um atendimento da própria clínica'
);
select throws_ok(
  pg_temp.ins('90', 'a', 'income', pg_temp.col('appointment_id', 'aa210000-0000-4000-8000-0000000000a1')),
  '23505', null, 'um atendimento tem no máximo um lançamento'
);
select throws_ok(
  pg_temp.ins('90', 'a', 'income', pg_temp.col('sale_id', 'aa210000-0000-4000-8000-0000000000a1')),
  '23503', null, 'sale_id aponta para venda que existe na clínica (chave composta, 1.19)'
);

-- Um lançamento de B (alvo do isolamento), com paciente.
select lives_ok(
  pg_temp.ins('b1', 'b', 'income', pg_temp.col('patient_id', 'f2100000-0000-4000-8000-0000000000b1')),
  'preparação: receita de B'
);

-- ===========================================================================
-- Quem lê
-- ===========================================================================
select pg_temp.act_as('02');
set local role authenticated;
select is((select count(*)::int from public.finance_entries), 0, 'profissional sem financeiro não lê lançamento');
select is((select count(*)::int from public.finance_categories), 0, 'nem categoria');
select pg_temp.act_as('03');
select results_eq(
  $$ select id from public.finance_entries order by id $$,
  $$ values (pg_temp.id('04')) $$,
  'quem só vê o financeiro na ficha lê só os lançamentos com paciente, da própria clínica'
);
select is((select count(*)::int from public.finance_categories), 10, 'e as categorias da própria clínica');
select pg_temp.act_as('01');
select is((select count(*)::int from public.finance_entries), 4, 'o administrador de A lê os quatro de A');
select is(
  (select count(*)::int from public.finance_entries where organization_id <> pg_temp.org('a')),
  0, 'e nenhum de outra clínica'
);
select pg_temp.act_as('07');
select results_eq(
  $$ select id from public.finance_entries order by id $$,
  $$ values (pg_temp.id('b1')) $$,
  'o administrador de B lê só o de B'
);
select is(
  (select count(*)::int from public.finance_categories where organization_id = pg_temp.org('a')),
  0, 'e nenhuma categoria de A'
);
select pg_temp.act_as('08');
select is((select count(*)::int from public.finance_entries), 0, 'vínculo inativo não lê');
reset role;
set local role anon;
select throws_ok($$ select count(*) from public.finance_entries $$, '42501', null, 'anon não lê');
reset role;

-- ===========================================================================
-- Quem cria
-- ===========================================================================
select pg_temp.act_as('02');
set local role authenticated;
select throws_ok(pg_temp.ins('90', 'a', 'income'), '42501', null, 'sem financeiro não cria');
select pg_temp.act_as('03');
select throws_ok(
  pg_temp.ins('90', 'a', 'income', pg_temp.col('patient_id', 'f2100000-0000-4000-8000-0000000000a1')),
  '42501', null, 'ver na ficha não deixa criar'
);
select pg_temp.act_as('04');
select lives_ok(
  pg_temp.ins('05', 'a', 'income', pg_temp.col('patient_id', 'f2100000-0000-4000-8000-0000000000a1')),
  'editar na ficha deixa criar receita com paciente'
);
select throws_ok(pg_temp.ins('90', 'a', 'income'), '42501', null, 'mas não receita sem paciente');
select throws_ok(pg_temp.ins('90', 'a', 'expense'), '42501', null, 'nem despesa');
select pg_temp.act_as('05');
select lives_ok(pg_temp.ins('06', 'a', 'income'), 'finance.create cria');
select pg_temp.act_as('01');
select throws_ok(pg_temp.ins('90', 'b', 'income'), '42501', null, 'o administrador de A não cria em B');

-- ===========================================================================
-- Quem edita e quem apaga; o que não muda
-- ===========================================================================
select pg_temp.act_as('05');
update public.finance_entries set description = 'mexido' where id = pg_temp.id('06');
select pg_temp.act_as('04');
update public.finance_entries set description = 'mexido' where id = pg_temp.id('06');
update public.finance_entries set description = 'pela ficha' where id = pg_temp.id('05');
select throws_ok(
  $$ update public.finance_entries set patient_id = null where id = pg_temp.id('05') $$,
  '42501', null, 'pela ficha não se tira o paciente do lançamento'
);
delete from public.finance_entries where id = pg_temp.id('05');
select pg_temp.act_as('06');
delete from public.finance_entries where id = pg_temp.id('06');
reset role;
select results_eq(
  $$ select id, description from public.finance_entries where id in (pg_temp.id('05'), pg_temp.id('06')) order by id $$,
  $$ values (pg_temp.id('05'), 'pela ficha'::text), (pg_temp.id('06'), 'Lançamento 06') $$,
  'só criar não edita; a ficha edita só o de paciente; sem finance.delete nada é apagado'
);
set local role authenticated;
select pg_temp.act_as('06');
select lives_ok(
  $$ update public.finance_entries set amount_cents = 2000 where id = pg_temp.id('06') $$,
  'finance.edit edita'
);
select throws_ok(
  $$ update public.finance_entries set recurrence_kind = 'installments' where id = pg_temp.id('06') $$,
  'P0L02', 'immutable_key', 'a repetição não muda depois de criada'
);
select throws_ok(
  $$ update public.finance_entries set kind = 'expense',
       category_id = pg_temp.cat(pg_temp.org('a'), 'operational') where id = pg_temp.id('06') $$,
  'P0L02', 'immutable_key', 'receita não vira despesa'
);
select throws_ok(
  $$ update public.finance_entries set organization_id = pg_temp.org('b') where id = pg_temp.id('06') $$,
  'P0L02', 'immutable_key', 'lançamento não muda de clínica'
);
select pg_temp.act_as('01');
select is_empty(
  $$ update public.finance_entries set description = 'invadido', amount_cents = 1
      where id = pg_temp.id('b1') returning id $$,
  'o administrador de A não altera lançamento de B'
);
reset role;
select set_config('request.jwt.claims', '', true);
select results_eq(
  $$ select description, amount_cents from public.finance_entries where id = pg_temp.id('b1') $$,
  $$ values ('Lançamento b1'::text, 1000::bigint) $$,
  'o lançamento de B continua igual'
);
set local role authenticated;
select pg_temp.act_as('01');
delete from public.finance_entries where id = pg_temp.id('b1');
delete from public.finance_entries where id = pg_temp.id('06');
reset role;
select results_eq(
  $$ select id from public.finance_entries where id in (pg_temp.id('06'), pg_temp.id('b1')) $$,
  $$ values (pg_temp.id('b1')) $$,
  'o administrador apaga o da própria clínica e não o de B'
);

-- ===========================================================================
-- Categorias: gerenciar exige finance.edit
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('05');
select throws_ok(
  $$ insert into public.finance_categories (organization_id, kind, name) values (pg_temp.org('a'), 'income', 'Aulas') $$,
  '42501', null, 'sem finance.edit não cria categoria'
);
select pg_temp.act_as('06');
select lives_ok(
  $$ insert into public.finance_categories (organization_id, kind, name) values (pg_temp.org('a'), 'income', 'Aulas') $$,
  'finance.edit cria categoria'
);
select throws_ok(
  $$ insert into public.finance_categories (organization_id, kind, name) values (pg_temp.org('a'), 'income', 'AULAS') $$,
  '23505', null, 'nome de categoria não se repete na clínica'
);
select throws_ok(
  $$ insert into public.finance_categories (organization_id, kind, name) values (pg_temp.org('b'), 'income', 'Intrusa') $$,
  '42501', null, 'não cria categoria em outra clínica'
);
select throws_ok(
  $$ insert into public.finance_categories (organization_id, kind, default_key, name)
     values (pg_temp.org('a'), 'income', 'sales', 'Falsa') $$,
  '42501', null, 'o app não cria categoria padrão'
);
select throws_ok(
  $$ update public.finance_categories set default_key = null, name = 'x' where id = pg_temp.cat(pg_temp.org('a'), 'sales') $$,
  'P0L02', 'immutable_key', 'a chave padrão não muda'
);
select lives_ok(
  $$ update public.finance_categories set name = 'Vendas da casa', archived_at = now()
      where id = pg_temp.cat(pg_temp.org('a'), 'loans') $$,
  'finance.edit renomeia e arquiva'
);
select throws_ok(
  $$ delete from public.finance_categories where organization_id = pg_temp.org('a') $$,
  '42501', null, 'categoria não se apaga'
);
update public.finance_categories set name = 'invadida' where organization_id = pg_temp.org('b');
reset role;
select is(
  (select count(*)::int from public.finance_categories where organization_id = pg_temp.org('b') and name is not null),
  0, 'nem se altera categoria de outra clínica'
);

-- ===========================================================================
-- create_finance_entries e mark_entry_paid
-- ===========================================================================
create function pg_temp.batch(p_n int, p_org text default 'a', p_bad int default 0)
returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'organization_id', pg_temp.org('b'),
    'kind', 'expense', 'description', 'Lote ' || i,
    'amount_cents', case when i = p_bad then 0 else 100 + i end,
    'due_date', ('2027-08-01'::date + i)::text,
    'category_id', (select id from cats where organization_id = pg_temp.org(p_org) and default_key = 'rent'),
    'recurrence_group_id', '99210000-0000-4000-8000-000000000001',
    'recurrence_kind', 'installments', 'installment_number', i, 'installment_count', p_n
  ) order by i), '[]')
  from generate_series(1, p_n) as i
$$;
grant execute on function pg_temp.batch(int, text, int) to authenticated;

set local role authenticated;
select pg_temp.act_as('05');
select is(
  (select count(*)::int from public.create_finance_entries(pg_temp.org('a'), pg_temp.batch(3), '77210000-0000-4000-8000-000000000001')),
  3, 'grava as três ocorrências e devolve os ids'
);
select throws_ok(
  $$ select public.create_finance_entries(pg_temp.org('a'), pg_temp.batch(61), '77210000-0000-4000-8000-000000000002') $$,
  '22023', 'invalid_entries', 'mais de 60 é recusado'
);
select throws_ok(
  $$ select public.create_finance_entries(pg_temp.org('a'), '[]', '77210000-0000-4000-8000-000000000003') $$,
  '22023', 'invalid_entries', 'lista vazia é recusada'
);
select throws_ok(
  $$ select public.create_finance_entries(pg_temp.org('a'), '{}', '77210000-0000-4000-8000-000000000004') $$,
  '22023', 'invalid_entries', 'o que não é lista é recusado'
);
select throws_ok(
  $$ select public.create_finance_entries(pg_temp.org('a'), pg_temp.batch(3, 'a', 3), '77210000-0000-4000-8000-000000000005') $$,
  '23514', null, 'uma ocorrência inválida recusa o lote'
);
select throws_ok(
  $$ select public.create_finance_entries(pg_temp.org('b'), pg_temp.batch(1, 'b'), '77210000-0000-4000-8000-000000000006') $$,
  '42501', null, 'não grava lote em outra clínica'
);
reset role;
select results_eq(
  $$ select organization_id, count(*)::int, min(amount_cents)::int, max(amount_cents)::int
       from public.finance_entries where description like 'Lote %' group by 1 $$,
  $$ values (pg_temp.org('a'), 3, 101, 103) $$,
  'só o lote válido ficou, na clínica pedida (a do JSON é ignorada)'
);

-- ---------------------------------------------------------------------------
-- Reenvio do mesmo pedido não grava de novo (lote ou lançamento único)
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('05');
select results_eq(
  $$ select * from public.create_finance_entries(pg_temp.org('a'), pg_temp.batch(3), '77210000-0000-4000-8000-000000000001') $$,
  $$ select id from public.finance_entries where description like 'Lote %' order by request_seq $$,
  'reenviar o lote devolve os mesmos três, na ordem'
);
select is(
  (select count(*)::int from public.create_finance_entries(pg_temp.org('a'), pg_temp.batch(1), '77210000-0000-4000-8000-000000000007')),
  1, 'um lançamento único também leva o identificador'
);
select is(
  (select count(*)::int from public.create_finance_entries(pg_temp.org('a'), pg_temp.batch(2), '77210000-0000-4000-8000-000000000007')),
  1, 'o mesmo identificador com outro conteúdo não cria nada'
);
select throws_ok(
  $$ select public.create_finance_entries(pg_temp.org('a'), pg_temp.batch(1), null) $$,
  '22023', 'invalid_entries', 'sem identificador do pedido não grava'
);
select throws_ok(
  pg_temp.ins('90', 'a', 'expense', pg_temp.col('client_request_id', '77210000-0000-4000-8000-000000000007') || '{"request_seq": "1"}'),
  '23505', null, 'o banco não aceita o mesmo pedido duas vezes na clínica'
);
select pg_temp.act_as('06');
select throws_ok(
  $$ update public.finance_entries set client_request_id = gen_random_uuid() where client_request_id = '77210000-0000-4000-8000-000000000007' $$,
  'P0L02', 'immutable_key', 'o identificador do pedido não muda'
);
select pg_temp.act_as('07');
select is(
  (select count(*)::int from public.create_finance_entries(pg_temp.org('b'), pg_temp.batch(1, 'b'), '77210000-0000-4000-8000-000000000007')),
  1, 'o identificador vale por clínica: outra clínica não é afetada'
);
reset role;
select is(
  (select count(*)::int from public.finance_entries where organization_id = pg_temp.org('a') and description like 'Lote %'),
  4, 'nada além dos três do lote e do único'
);

set local role authenticated;
select pg_temp.act_as('05');
select throws_ok(
  $$ select public.mark_entry_paid(pg_temp.org('a'), pg_temp.id('01'), now(), 'cash') $$,
  '22023', 'entry_not_found', 'sem finance.edit não marca como pago'
);
select pg_temp.act_as('06');
select throws_ok(
  $$ select public.mark_entry_paid(pg_temp.org('a'), pg_temp.id('b1'), now(), 'cash') $$,
  '22023', 'entry_not_found', 'lançamento de B não é marcado pela clínica A'
);
select throws_ok(
  $$ select public.mark_entry_paid(pg_temp.org('b'), pg_temp.id('b1'), now(), 'pix') $$,
  '22023', 'entry_not_found', 'nem pedindo a clínica B'
);
select throws_ok(
  $$ select public.mark_entry_paid(pg_temp.org('a'), pg_temp.id('01'), now(), 'pix') $$,
  '22023', 'invalid_payment_method', 'a forma do pagamento é conferida'
);
select throws_ok(
  $$ select public.mark_entry_paid(pg_temp.org('a'), pg_temp.id('01'), null, 'cash') $$,
  '23514', null, 'sem data não marca'
);
select lives_ok(
  $$ select public.mark_entry_paid(pg_temp.org('a'), pg_temp.id('01'), '2027-05-09T12:00:00Z', 'cash') $$,
  'finance.edit marca como pago'
);
select throws_ok(
  $$ select public.mark_entry_paid(pg_temp.org('a'), pg_temp.id('01'), now(), 'cash') $$,
  '22023', 'entry_already_paid', 'marcar de novo é recusado'
);
select pg_temp.act_as('04');
select lives_ok(
  $$ select public.mark_entry_paid(pg_temp.org('a'), pg_temp.id('05'), now(), null) $$,
  'pela ficha, marca a receita do paciente'
);
reset role;
select results_eq(
  $$ select status, paid_at, paid_method from public.finance_entries where id = pg_temp.id('01') $$,
  $$ values ('paid'::text, '2027-05-09T12:00:00Z'::timestamptz, 'cash'::text) $$,
  'ficam a situação, a data e a forma'
);

-- ===========================================================================
-- Todo update muda updated_at (a tela usa o valor para não gravar por cima de outra mudança)
-- ===========================================================================
select pg_temp.act_as('06');
create temp table seen as select id, updated_at from public.finance_entries where id = pg_temp.id('02');
grant select, update on seen to authenticated;
set local role authenticated;
update public.finance_entries set description = 'primeira' where id = pg_temp.id('02');
select ok(
  (select e.updated_at > s.updated_at from public.finance_entries e join seen s using (id)),
  'editar avança updated_at, mesmo dentro da mesma transação'
);
update seen set updated_at = (select updated_at from public.finance_entries where id = pg_temp.id('02'));
select public.mark_entry_paid(pg_temp.org('a'), pg_temp.id('02'), now(), 'cash');
select ok(
  (select e.updated_at > s.updated_at from public.finance_entries e join seen s using (id)),
  'marcar como pago também'
);
select is_empty(
  $$ update public.finance_entries set description = 'por cima'
      where id = pg_temp.id('02') and updated_at = (select updated_at from seen) returning id $$,
  'quem ainda tem o instante antigo não grava nada'
);
reset role;

-- ===========================================================================
-- Resumo do mês, pelo vencimento; "vencido" no fuso da clínica
-- ===========================================================================
select set_config('request.jwt.claims', '', true);
create function pg_temp.add(p_id text, p_org text, p_kind text, p_due date, p_cents int,
    p_paid boolean default false, p_patient text default null)
returns void language plpgsql as $$
begin
  execute pg_temp.ins(p_id, p_org, p_kind, jsonb_build_object(
      'due_date', quote_literal(p_due), 'amount_cents', p_cents::text)
    || case when p_paid then '{"status": "''paid''", "paid_at": "now()"}'::jsonb else '{}'::jsonb end
    || case when p_patient is null then '{}'::jsonb else pg_temp.col('patient_id', p_patient) end);
end;
$$;

select pg_temp.add('11', 'a', 'income', '2027-09-01', 1000, false, 'f2100000-0000-4000-8000-0000000000a1');
select pg_temp.add('12', 'a', 'income', '2027-09-30', 500, true);
select pg_temp.add('13', 'a', 'expense', '2027-09-15', 300);
select pg_temp.add('14', 'a', 'expense', '2027-09-15', 200, true);
-- Fora do mês.
select pg_temp.add('15', 'a', 'income', '2027-10-01', 7777);
select pg_temp.add('16', 'a', 'income', '2027-08-31', 8888);
-- Vencidos (passado) e um pago no passado.
select pg_temp.add('17', 'a', 'income', '2020-05-02', 10);
select pg_temp.add('18', 'a', 'expense', '2020-05-03', 20);
select pg_temp.add('19', 'a', 'expense', '2020-05-04', 40, true);
-- O mesmo dia civil: ontem (ou antes) em Kiritimati, hoje em UTC-12.
select pg_temp.add('c1', 'c', 'income', (now() at time zone 'Etc/GMT+12')::date, 100);
select pg_temp.add('d1', 'd', 'income', (now() at time zone 'Etc/GMT+12')::date, 100);

set local role authenticated;
select pg_temp.act_as('01');
select results_eq(
  $$ select receivable_cents, payable_cents, result_cents, overdue_count
       from public.finance_month_summary(pg_temp.org('a'), '2027-09-20') $$,
  $$ values (1000::bigint, 300::bigint, 1000::bigint, 0) $$,
  'mês: a receber e a pagar só o pendente; o resultado previsto conta tudo'
);
select results_eq(
  $$ select receivable_cents, payable_cents, result_cents, overdue_count
       from public.finance_month_summary(pg_temp.org('a'), '2020-05-01') $$,
  $$ values (10::bigint, 20::bigint, -50::bigint, 2) $$,
  'vencidos são os pendentes de antes de hoje'
);
select results_eq(
  $$ select receivable_cents, payable_cents, result_cents, overdue_count
       from public.finance_month_summary(pg_temp.org('a'), '2031-01-01') $$,
  $$ values (0::bigint, 0::bigint, 0::bigint, 0) $$,
  'mês vazio devolve zeros'
);
select pg_temp.act_as('03');
select results_eq(
  $$ select receivable_cents, payable_cents, result_cents, overdue_count
       from public.finance_month_summary(pg_temp.org('a'), '2027-09-01') $$,
  $$ values (1000::bigint, 0::bigint, 1000::bigint, 0) $$,
  'pela ficha, o resumo só soma o que a pessoa lê'
);
select pg_temp.act_as('02');
select results_eq(
  $$ select receivable_cents, payable_cents, result_cents, overdue_count
       from public.finance_month_summary(pg_temp.org('a'), '2027-09-01') $$,
  $$ values (0::bigint, 0::bigint, 0::bigint, 0) $$,
  'sem financeiro, zeros'
);
select pg_temp.act_as('07');
select results_eq(
  $$ select receivable_cents, payable_cents, result_cents, overdue_count
       from public.finance_month_summary(pg_temp.org('a'), '2027-09-01') $$,
  $$ values (0::bigint, 0::bigint, 0::bigint, 0) $$,
  'outra clínica não soma nada de A'
);
select is(
  (select overdue_count from public.finance_month_summary(pg_temp.org('c'), (now() at time zone 'Etc/GMT+12')::date)),
  1, 'em Pacific/Kiritimati esse dia já passou'
);
select is(
  (select overdue_count from public.finance_month_summary(pg_temp.org('d'), (now() at time zone 'Etc/GMT+12')::date)),
  0, 'em UTC-12 esse dia é hoje: não está vencido'
);
reset role;

-- ===========================================================================
-- Vencidos de meses anteriores ao mostrado: pendentes de antes do mês e antes de hoje
-- ===========================================================================
select set_config('request.jwt.claims', '', true);
select pg_temp.add('1a', 'a', 'income', '2020-04-15', 5, false, 'f2100000-0000-4000-8000-0000000000a1');
set local role authenticated;
select pg_temp.act_as('01');
select results_eq(
  $$ select * from public.finance_earlier_overdue(pg_temp.org('a'), '2027-09-20') order by kind $$,
  $$ values ('expense'::text, 1, 20::bigint, '2020-05-03'::date),
            ('income'::text, 2, 15::bigint, '2020-04-15'::date) $$,
  'por tipo: quantos, quanto e o vencimento mais antigo; pagos e futuros ficam de fora'
);
select results_eq(
  $$ select * from public.finance_earlier_overdue(pg_temp.org('a'), '2020-05-20') $$,
  $$ values ('income'::text, 1, 5::bigint, '2020-04-15'::date) $$,
  'os do próprio mês mostrado não são "anteriores"'
);
select pg_temp.act_as('03');
select results_eq(
  $$ select * from public.finance_earlier_overdue(pg_temp.org('a'), '2027-09-01') $$,
  $$ values ('income'::text, 1, 5::bigint, '2020-04-15'::date) $$,
  'pela ficha, só os lançamentos com paciente'
);
select pg_temp.act_as('02');
select is_empty(
  $$ select * from public.finance_earlier_overdue(pg_temp.org('a'), '2027-09-01') $$,
  'sem financeiro, nada'
);
select pg_temp.act_as('07');
select is_empty(
  $$ select * from public.finance_earlier_overdue(pg_temp.org('a'), '2027-09-01') $$,
  'outra clínica não recebe nada de A'
);
select is(
  (select overdue_count from public.finance_earlier_overdue(pg_temp.org('c'), '2099-01-01')),
  1, 'em Pacific/Kiritimati esse dia já passou'
);
select is_empty(
  $$ select * from public.finance_earlier_overdue(pg_temp.org('d'), '2099-01-01') $$,
  'em UTC-12 é hoje: não entra, mesmo anterior ao mês mostrado'
);
reset role;

-- ===========================================================================
-- Nome do paciente para quem tem o financeiro e não lê o cadastro
-- ===========================================================================
insert into public.patients (id, organization_id, full_name, phone_e164) values
  ('f2100000-0000-4000-8000-0000000000a2', 'a2100000-0000-4000-8000-00000000000a', 'Sem Lançamento', '+351912100002');
create temp table pids as select array[
  'f2100000-0000-4000-8000-0000000000a1', 'f2100000-0000-4000-8000-0000000000a2',
  'f2100000-0000-4000-8000-0000000000b1']::uuid[] as ids;
grant select on pids to authenticated;

set local role authenticated;
select pg_temp.act_as('05');
select is((select count(*)::int from public.patients), 0, 'quem só tem o financeiro não lê o cadastro');
select results_eq(
  $$ select * from public.finance_patient_labels(pg_temp.org('a'), (select ids from pids)) $$,
  $$ values ('f2100000-0000-4000-8000-0000000000a1'::uuid, 'Ana Alves'::text) $$,
  'recebe só o nome de quem tem lançamento na própria clínica'
);
select throws_ok(
  $$ select * from public.finance_patient_labels(pg_temp.org('b'), (select ids from pids)) $$,
  '42501', 'forbidden', 'não pede nomes de outra clínica'
);
select pg_temp.act_as('02');
select throws_ok(
  $$ select * from public.finance_patient_labels(pg_temp.org('a'), (select ids from pids)) $$,
  '42501', 'forbidden', 'sem finance.view não recebe nomes'
);
select pg_temp.act_as('07');
select throws_ok(
  $$ select * from public.finance_patient_labels(pg_temp.org('a'), (select ids from pids)) $$,
  '42501', 'forbidden', 'o administrador de B não pede nomes de A'
);
reset role;

-- ===========================================================================
-- Categoria arquivada não recebe lançamento novo nem troca para ela
-- ===========================================================================
select set_config('request.jwt.claims', '', true);
update public.finance_categories set archived_at = now()
 where organization_id = pg_temp.org('a') and default_key in ('marketing', 'operational');
set local role authenticated;
select pg_temp.act_as('05');
select throws_ok(
  pg_temp.ins('91', 'a', 'expense', jsonb_build_object('category_id',
    quote_literal(pg_temp.cat(pg_temp.org('a'), 'marketing')))),
  '23514', 'category_archived', 'não cria em categoria arquivada'
);
select throws_ok(
  $$ select public.create_finance_entries(pg_temp.org('a'), jsonb_build_array(jsonb_build_object(
       'kind', 'expense', 'description', 'x', 'amount_cents', 1, 'due_date', '2027-08-01',
       'category_id', pg_temp.cat(pg_temp.org('a'), 'marketing'))), gen_random_uuid()) $$,
  '23514', 'category_archived', 'nem em lote'
);
select pg_temp.act_as('06');
select throws_ok(
  $$ update public.finance_entries set category_id = pg_temp.cat(pg_temp.org('a'), 'marketing')
      where id = pg_temp.id('02') $$,
  '23514', 'category_archived', 'não troca para categoria arquivada'
);
select lives_ok(
  $$ update public.finance_entries
        set description = 'mantém a categoria', category_id = category_id
      where id = pg_temp.id('02') $$,
  'quem já está numa categoria arquivada continua editável'
);
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok(
  pg_temp.ins('92', 'a', 'expense', jsonb_build_object('category_id',
    quote_literal(pg_temp.cat(pg_temp.org('a'), 'marketing')))),
  'lançamento criado pelo próprio banco (atendimento, venda) não é barrado'
);
update public.finance_categories set archived_at = null
 where organization_id = pg_temp.org('a') and default_key in ('marketing', 'operational');

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.finance_entries' and action = 'insert'
             and organization_id = pg_temp.org('a')
             and after ->> 'id' = pg_temp.id('01')::text),
  'o lançamento aparece em app.audit_log'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.finance_categories' and action = 'update'
             and organization_id = pg_temp.org('a')),
  'a mudança de categoria também'
);

select * from finish();
rollback;
