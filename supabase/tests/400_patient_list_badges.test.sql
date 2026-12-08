-- Selos e indicadores da lista de pacientes (tarefa 1.37). Cobre: colunas needs_return e
-- has_overdue em patient_list (permissão patients.finance_view, isolamento entre duas clínicas,
-- cobrança paga, a vencer e removida pelo cancelamento da venda), o filtro 'upcoming'
-- (hoje até hoje+30, em dia civil da clínica), registered e with_upcoming em patient_indicators,
-- alcance "só os meus" e privilégios.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(44);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
-- O fuso é escolhido para o dia da clínica ser SEMPRE diferente do dia UTC na hora em que o teste
-- roda: quem calcular "hoje" em UTC cai nas bordas.
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users)
select v.id, v.name, v.slug, 'PT', 'EUR', 'pt-PT',
       case when extract(hour from (now() at time zone 'UTC')) >= 12
            then 'Etc/GMT-12' else 'Etc/GMT+12' end,
       20
  from (values
    ('a4000000-0000-4000-8000-00000000000a'::uuid, 'Clínica A', 'teste-400-a'),
    ('b4000000-0000-4000-8000-00000000000b'::uuid, 'Clínica B', 'teste-400-b')
  ) as v(id, name, slug);

select app.seed_default_roles('a4000000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b4000000-0000-4000-8000-00000000000b');

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '40000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a4000000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b4000000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.uid(p text) returns uuid language sql immutable as $$
  select ('40000000-0000-4000-8000-00000000000' || p)::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f4000000-0000-4000-8000-0000000000' || p)::uuid
$$;
-- Dia civil de hoje na clínica (as duas têm o mesmo fuso) e um instante relativo a ele.
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone o.timezone)::date from public.organizations o where o.id = pg_temp.a()
$$;
create function pg_temp.at_day(p_days int, p_time time) returns timestamptz language sql stable as $$
  select ((pg_temp.today() + p_days) + p_time) at time zone o.timezone
    from public.organizations o where o.id = pg_temp.a()
$$;
-- Uma célula de texto de uma consulta. Erro (coluna ou filtro que não existe) vira o próprio texto
-- do erro, para cada asserção falhar sozinha em vez de abortar o arquivo.
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
-- Coluna booleana de um paciente na lista: 'true', 'false', 'nulo' ou 'ausente'.
create function pg_temp.col(p_org uuid, p_filter text, p_col text, p_name text)
returns text language sql as $$
  select coalesce(pg_temp.val(format(
    'select coalesce(l.%I::text, ''nulo'') from public.patient_list(%L, %L, null, 100, 0) l
      where l.full_name = %L', p_col, p_org, p_filter, p_name)), 'ausente')
$$;
create function pg_temp.names(p_org uuid, p_filter text) returns text language sql as $$
  select pg_temp.val(format(
    'select string_agg(full_name, '', '' order by full_name)
       from public.patient_list(%L, %L, null, 100, 0)', p_org, p_filter))
$$;
create function pg_temp.indicator(p_org uuid, p_col text) returns text language sql as $$
  select pg_temp.val(format('select %I::text from public.patient_indicators(%L)', p_col, p_org))
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.uid(text),
  pg_temp.pid(text), pg_temp.val(text), pg_temp.col(uuid, text, text, text),
  pg_temp.names(uuid, text), pg_temp.indicator(uuid, text) to authenticated;

insert into auth.users (id, email)
select pg_temp.uid(n), 'u' || n || '@teste400.local'
  from unnest(array['1', '2', '3', '4', '5', '6', '7', '8']) as n;

insert into public.roles (id, organization_id, name) values
  ('c4000000-0000-4000-8000-000000000005', pg_temp.a(), 'Financeiro geral sem ficha'),
  ('c4000000-0000-4000-8000-000000000006', pg_temp.a(), 'Ficha com financeiro'),
  ('c4000000-0000-4000-8000-000000000007', pg_temp.a(), 'Só financeiro do paciente'),
  ('c4000000-0000-4000-8000-000000000008', pg_temp.a(), 'Só ver pacientes');

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  -- lê a linha do lançamento (finance.view), mas não tem patients.finance_view
  ('c4000000-0000-4000-8000-000000000005', pg_temp.a(), 'patients.view', 'team', null),
  ('c4000000-0000-4000-8000-000000000005', pg_temp.a(), 'finance.view', null, null),
  ('c4000000-0000-4000-8000-000000000006', pg_temp.a(), 'patients.view', 'team', null),
  ('c4000000-0000-4000-8000-000000000006', pg_temp.a(), 'patients.finance_view', null, null),
  ('c4000000-0000-4000-8000-000000000007', pg_temp.a(), 'patients.finance_view', null, null),
  ('c4000000-0000-4000-8000-000000000008', pg_temp.a(), 'patients.view', 'team', null);

-- 1 admin A · 2 e 3 profissionais A ("só os meus") · 4 admin B · 5, 6 e 7 perfis acima ·
-- 8 só vê pacientes em A e é administrador em B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, pg_temp.uid(v.n), v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    (pg_temp.a(), '1', 'administrative', 'Administrador(a)'),
    (pg_temp.a(), '2', 'health_professional', 'Profissional'),
    (pg_temp.a(), '3', 'health_professional', 'Profissional'),
    (pg_temp.b(), '4', 'health_professional', 'Administrador(a)'),
    (pg_temp.a(), '5', 'administrative', 'Financeiro geral sem ficha'),
    (pg_temp.a(), '6', 'administrative', 'Ficha com financeiro'),
    (pg_temp.a(), '7', 'administrative', 'Só financeiro do paciente'),
    (pg_temp.a(), '8', 'administrative', 'Só ver pacientes'),
    (pg_temp.b(), '8', 'administrative', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

-- F* = financeiro · R* = retorno · U* = próximos 30 dias · b1 = outra clínica.
insert into public.patients
  (id, organization_id, full_name, phone_e164, status, archived_at, created_by)
select pg_temp.pid(v.p), v.org, v.name, '+3519124000' || replace(v.p, 'b1', '91'),
       v.status, v.archived, v.author
  from (values
    ('01', pg_temp.a(), 'F1 Vencida', 'active', null::timestamptz, pg_temp.uid('2')),
    ('02', pg_temp.a(), 'F2 Vence Hoje', 'active', null, null),
    ('03', pg_temp.a(), 'F3 Vence Futuro', 'active', null, null),
    ('04', pg_temp.a(), 'F4 Paga', 'active', null, null),
    ('05', pg_temp.a(), 'F5 Venda Cancelada', 'active', null, null),
    ('06', pg_temp.a(), 'F6 Sem Lancamento', 'active', null, null),
    ('11', pg_temp.a(), 'R1 Retorno', 'active', null, null),
    ('12', pg_temp.a(), 'R2 Recente', 'active', null, null),
    ('13', pg_temp.a(), 'R3 Inativa', 'inactive', null, null),
    ('21', pg_temp.a(), 'U1 Ontem', 'active', null, null),
    ('22', pg_temp.a(), 'U2 Hoje', 'active', null, null),
    ('23', pg_temp.a(), 'U3 Dia Trinta', 'active', null, null),
    ('24', pg_temp.a(), 'U4 Dia Trinta e Um', 'active', null, null),
    ('25', pg_temp.a(), 'U5 Desmarcado', 'active', null, null),
    ('26', pg_temp.a(), 'U6 Realizado', 'active', null, null),
    ('27', pg_temp.a(), 'U7 Falta', 'active', null, null),
    ('28', pg_temp.a(), 'U8 Inativa Marcada', 'inactive', null, null),
    ('29', pg_temp.a(), 'U9 Arquivada', 'active', null, null),
    ('b1', pg_temp.b(), 'B1 Outra Clinica', 'active', null, null)
  ) as v(p, org, name, status, archived, author);

insert into public.services
  (id, organization_id, name, duration_min, sells_single, sells_package, sells_plan, single_price_cents, plan_sessions_per_week)
values
  ('e4000000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Pacote A', 30, true, true, false, 4000, null),
  ('e4000000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Serviço B', 30, true, true, false, 4000, null);

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
select pg_temp.a(), pg_temp.pid(v.p), 'e4000000-0000-4000-8000-0000000000a1', pg_temp.uid(v.prof),
       pg_temp.at_day(v.days, v.at), 30, 'courtesy', v.status
  from (values
    ('11', '3', -61, time '12:00', 'done'),
    ('12', '3', -59, time '12:00', 'done'),
    ('13', '3', -61, time '12:00', 'done'),
    ('21', '3', -1, time '23:30', 'scheduled'),
    ('22', '2', 0, time '00:10', 'scheduled'),
    ('23', '3', 30, time '23:50', 'scheduled'),
    ('24', '2', 31, time '00:10', 'scheduled'),
    ('25', '2', 5, time '12:00', 'cancelled'),
    ('26', '3', 3, time '12:00', 'done'),
    ('27', '3', 3, time '12:00', 'no_show'),
    ('28', '3', 5, time '12:00', 'scheduled'),
    ('29', '2', 5, time '12:00', 'scheduled')
  ) as v(p, prof, days, at, status);

-- Arquivada depois de marcada (paciente arquivado não aceita marcação nova).
update public.patients set archived_at = now() where id = pg_temp.pid('29');

insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
values (pg_temp.b(), pg_temp.pid('b1'), 'e4000000-0000-4000-8000-0000000000b1', pg_temp.uid('4'),
        pg_temp.at_day(5, '12:00'), 30, 'courtesy', 'scheduled');

insert into public.sales (
  id, organization_id, patient_id, service_id, kind, quantity, plan_months, period_start,
  period_end, full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
  sold_on, created_by, client_request_id)
values
  ('d4000000-0000-4000-8000-000000000105', pg_temp.a(), pg_temp.pid('05'),
   'e4000000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null, 5000, 0, 5000, 1000,
   'upfront', pg_temp.today() - 30, pg_temp.uid('1'), 'd4000000-0000-4000-8000-000000000115');

-- Receitas: situação e vencimento relativos ao dia da clínica.
insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
    status, paid_at, patient_id, sale_id, category_id)
select v.org, 'income', v.d, 1000, pg_temp.today() + v.days, v.status,
       case when v.status = 'paid' then now() end, pg_temp.pid(v.p), v.sale,
       (select c.id from public.finance_categories c
         where c.organization_id = v.org and c.kind = 'income' order by c.id limit 1)
  from (values
    (pg_temp.a(), '01', 'vencida ontem', -1, 'pending', null::uuid),
    (pg_temp.a(), '01', 'antiga paga', -30, 'paid', null),
    (pg_temp.a(), '02', 'vence hoje', 0, 'pending', null),
    (pg_temp.a(), '03', 'vence depois', 10, 'pending', null),
    (pg_temp.a(), '04', 'vencida e paga', -10, 'paid', null),
    (pg_temp.a(), '04', 'proxima parcela', 20, 'pending', null),
    (pg_temp.a(), '05', 'parcela da venda', -5, 'pending', 'd4000000-0000-4000-8000-000000000105'::uuid),
    (pg_temp.a(), '13', 'vencida de inativa', -2, 'pending', null),
    (pg_temp.b(), 'b1', 'vencida da clinica B', -1, 'pending', null)
  ) as v(org, p, d, days, status, sale);

-- Despesa vencida da clínica A (despesa não tem paciente: constraint abaixo).
insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
    status, category_id)
values (pg_temp.a(), 'expense', 'renda atrasada', 1000, pg_temp.today() - 3, 'pending',
        (select c.id from public.finance_categories c
          where c.organization_id = pg_temp.a() and c.kind = 'expense' order by c.id limit 1));

select throws_ok(
  $$ update public.finance_entries set patient_id = pg_temp.pid('06')
      where organization_id = pg_temp.a() and kind = 'expense' $$,
  '23514', null, 'despesa não pode ser presa a um paciente');

select ok(
  pg_get_function_result('public.patient_list(uuid, text, text, int, int)'::regprocedure)
    like '%plan_others integer, needs_return boolean, has_overdue boolean, total_count bigint)',
  'patient_list devolve needs_return e has_overdue antes de total_count');

set local role authenticated;

-- ===========================================================================
-- has_overdue (administrador de A)
-- ===========================================================================
select pg_temp.act_as('1');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F1 Vencida'), 'true',
  'receita pendente vencida ontem (dia da clínica) acende has_overdue');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F2 Vence Hoje'), 'false',
  'vencendo hoje não é vencido');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F3 Vence Futuro'), 'false',
  'vencendo no futuro não é vencido');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F4 Paga'), 'false',
  'receita vencida já paga não acende');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F6 Sem Lancamento'), 'false',
  'sem lançamento é false: a despesa vencida e as cobranças de outros não acendem');
select is(pg_temp.col(pg_temp.a(), 'inactive', 'has_overdue', 'R3 Inativa'), 'true',
  'paciente inativo com cobrança vencida também vem com has_overdue');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F5 Venda Cancelada'), 'true',
  'antes do cancelamento, a parcela vencida da venda acende');
-- Não há lançamento "cancelado": cancelar a venda apaga o que está pendente.
select lives_ok(
  $$ select public.cancel_sale(pg_temp.a(), 'd4000000-0000-4000-8000-000000000105', 'teste 400') $$,
  'administrador cancela a venda');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F5 Venda Cancelada'), 'false',
  'depois de cancelada a venda, a cobrança removida não acende');

-- ===========================================================================
-- needs_return
-- ===========================================================================
select is(pg_temp.col(pg_temp.a(), 'active', 'needs_return', 'R1 Retorno'), 'true',
  'ativo com última visita há 61 dias: needs_return');
select is(pg_temp.col(pg_temp.a(), 'active', 'needs_return', 'R2 Recente'), 'false',
  'última visita há 59 dias: não precisa de retorno');
select is(pg_temp.col(pg_temp.a(), 'inactive', 'needs_return', 'R3 Inativa'), 'false',
  'inativo não entra no retorno');
select is(
  pg_temp.val($$ select string_agg(full_name, ', ' order by full_name)
                   from public.patient_list(pg_temp.a(), 'active', null, 100, 0)
                  where needs_return $$),
  pg_temp.names(pg_temp.a(), 'need_return'),
  'a coluna needs_return marca os mesmos pacientes do filtro need_return');

-- ===========================================================================
-- Permissão: patients.finance_view
-- ===========================================================================
select pg_temp.act_as('5');
select is(
  (select count(*)::int from public.finance_entries
    where organization_id = pg_temp.a() and patient_id = pg_temp.pid('01') and status = 'pending'),
  1, 'o perfil com finance.view lê a linha do lançamento vencido');
select is(
  pg_temp.val($$ select count(*) filter (where has_overdue is not null) || ' de ' || count(*)
                   from public.patient_list(pg_temp.a(), 'active', null, 100, 0) $$),
  '0 de 15', 'sem patients.finance_view has_overdue é nulo em todas as linhas, mesmo com finance.view');

select pg_temp.act_as('6');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F1 Vencida'), 'true',
  'patients.finance_view basta (sem finance.view): vencido aparece');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F6 Sem Lancamento'), 'false',
  'patients.finance_view: sem cobrança é false, não nulo');

select pg_temp.act_as('2');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F1 Vencida'), 'nulo',
  'profissional sem patients.finance_view vê o paciente, mas has_overdue vem nulo');

select pg_temp.act_as('7');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'active', null, 100, 0) $$,
  '42501', 'forbidden', 'patients.finance_view sem patients.view não lista');

-- A permissão é a da clínica pedida: ser administrador em B não dá o financeiro de A.
select pg_temp.act_as('8');
select is(pg_temp.col(pg_temp.a(), 'active', 'has_overdue', 'F1 Vencida'), 'nulo',
  'administrador de B sem patients.finance_view em A recebe nulo em A');
select is(pg_temp.col(pg_temp.b(), 'active', 'has_overdue', 'B1 Outra Clinica'), 'true',
  'a mesma pessoa vê o vencido na clínica em que tem a permissão');

-- ===========================================================================
-- Isolamento entre as duas clínicas
-- ===========================================================================
select pg_temp.act_as('4');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'upcoming', null, 100, 0) $$,
  '42501', 'forbidden', 'administrador de B não lista A, nem no filtro novo');
select throws_ok(
  $$ select * from public.patient_indicators(pg_temp.a()) $$,
  '42501', 'forbidden', 'administrador de B não lê os indicadores de A');
select is(pg_temp.names(pg_temp.b(), 'upcoming'), 'B1 Outra Clinica',
  'o filtro upcoming de B traz só o paciente de B');
select is(pg_temp.indicator(pg_temp.b(), 'registered'), '1',
  'registered de B conta só os pacientes de B');
select is(pg_temp.indicator(pg_temp.b(), 'with_upcoming'), '1',
  'with_upcoming de B conta só os de B');

select pg_temp.act_as('1');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.b(), 'active', null, 100, 0) $$,
  '42501', 'forbidden', 'administrador de A não lista B passando o p_org dela');
select throws_ok(
  $$ select * from public.patient_indicators(pg_temp.b()) $$,
  '42501', 'forbidden', 'administrador de A não lê os indicadores de B');

-- ===========================================================================
-- Filtro 'upcoming' e indicadores novos
-- ===========================================================================
select is(pg_temp.names(pg_temp.a(), 'upcoming'),
  'U2 Hoje, U3 Dia Trinta, U8 Inativa Marcada',
  'upcoming: hoje e dia 30 dentro; ontem, dia 31, desmarcado, realizado, falta, arquivado e outra clínica fora');
select is(pg_temp.indicator(pg_temp.a(), 'with_upcoming'), '3',
  'with_upcoming conta os pacientes do filtro');
select is(
  pg_temp.val($$ select distinct total_count::text
                   from public.patient_list(pg_temp.a(), 'upcoming', null, 1, 0) $$),
  '3', 'o total_count do filtro upcoming bate com o indicador, mesmo paginado');
select is(pg_temp.indicator(pg_temp.a(), 'registered'), '17',
  'registered: ativos e inativos não arquivados, só da clínica');
select is(pg_temp.indicator(pg_temp.a(), 'active'), '15',
  'active continua contando só os ativos');

-- ===========================================================================
-- Profissional "só os meus"
-- ===========================================================================
select pg_temp.act_as('2');
select is(pg_temp.names(pg_temp.a(), 'upcoming'), 'U2 Hoje',
  'só os meus: o filtro upcoming não traz paciente de outro profissional');
select is(pg_temp.indicator(pg_temp.a(), 'with_upcoming'), '1',
  'só os meus: with_upcoming no mesmo alcance');
select is(pg_temp.indicator(pg_temp.a(), 'registered'), '4',
  'só os meus: registered conta os atendidos por ele ou cadastrados por ele, sem arquivados');

reset role;

-- ===========================================================================
-- Privilégios e guardas
-- ===========================================================================
select ok(
  has_function_privilege('authenticated', 'public.patient_list(uuid, text, text, int, int)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.patient_list(uuid, text, text, int, int)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.patient_list(uuid, text, text, int, int)', 'EXECUTE'),
  'patient_list recriada: só authenticated executa');
select ok(
  has_function_privilege('authenticated', 'public.patient_indicators(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.patient_indicators(uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.patient_indicators(uuid)', 'EXECUTE'),
  'patient_indicators recriada: só authenticated executa');
select ok(
  not has_function_privilege('authenticated', 'app.patient_list_rows(uuid, text, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.patient_list_rows(uuid, text, text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'app.patient_list_rows(uuid, text, text)', 'EXECUTE'),
  'app.patient_list_rows recriada continua sem grant');
select has_trigger('public', 'patients', 'zz_guard_immutable_keys', 'patients mantém a guarda de chaves');
select has_trigger('public', 'finance_entries', 'zz_guard_immutable_keys',
  'finance_entries mantém a guarda de chaves');
select has_trigger('public', 'appointments', 'zz_guard_immutable_keys',
  'appointments mantém a guarda de chaves');

select * from finish();
rollback;
