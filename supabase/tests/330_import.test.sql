-- Importar pacientes (tarefa 1.23): permissão (system.import, patients.create e patients.view
-- "toda a equipe": a conferência de duplicados responderia sobre pacientes que a pessoa não vê),
-- duplicados conferidos no banco, isolamento A x B de import_jobs e dos pacientes.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(27);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3300000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-330-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b3300000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-330-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20);

select app.seed_default_roles('a3300000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b3300000-0000-4000-8000-00000000000b');

insert into auth.users (id, email)
select ('33000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste330.local'
  from unnest(array['1','2','3','4','5','6']) as n;

insert into public.roles (id, organization_id, name) values
  ('c3300000-0000-4000-8000-000000000003', 'a3300000-0000-4000-8000-00000000000a', 'Cadastra sem importar'),
  ('c3300000-0000-4000-8000-000000000004', 'a3300000-0000-4000-8000-00000000000a', 'Importa sem cadastrar'),
  ('c3300000-0000-4000-8000-000000000005', 'a3300000-0000-4000-8000-00000000000a', 'Importa só os meus'),
  ('c3300000-0000-4000-8000-000000000006', 'a3300000-0000-4000-8000-00000000000a', 'Importa toda a equipe');

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c3300000-0000-4000-8000-00000000000' || v.n)::uuid, 'a3300000-0000-4000-8000-00000000000a',
       v.key, v.scope, null
  from (values
    ('3', 'patients.view', 'team'), ('3', 'patients.create', null),
    ('4', 'system.import', null),
    ('5', 'patients.view', 'own'), ('5', 'patients.create', null), ('5', 'system.import', null),
    ('6', 'patients.view', 'team'), ('6', 'patients.create', null), ('6', 'system.import', null)
  ) as v(n, key, scope);

-- 1 admin A · 2 admin B · 3 cadastra sem importar · 4 importa sem cadastrar · 5 importa "só os meus"
-- 6 importa vendo toda a equipe (4 também não tem patients.view)
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('33000000-0000-4000-8000-00000000000' || v.n)::uuid, 'administrative', 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3300000-0000-4000-8000-00000000000a'::uuid, '1', 'Administrador(a)'),
    ('b3300000-0000-4000-8000-00000000000b'::uuid, '2', 'Administrador(a)'),
    ('a3300000-0000-4000-8000-00000000000a'::uuid, '3', 'Cadastra sem importar'),
    ('a3300000-0000-4000-8000-00000000000a'::uuid, '4', 'Importa sem cadastrar'),
    ('a3300000-0000-4000-8000-00000000000a'::uuid, '5', 'Importa só os meus'),
    ('a3300000-0000-4000-8000-00000000000a'::uuid, '6', 'Importa toda a equipe')
  ) as v(org, n, role_name);

-- Já no banco: Maria (A, arquivada não), João arquivado (A) e Zélia (só B).
insert into public.patients (organization_id, full_name, phone_e164, tax_id, archived_at) values
  ('a3300000-0000-4000-8000-00000000000a', 'María  da Conceição', '+351912000001', null, null),
  ('a3300000-0000-4000-8000-00000000000a', 'João Antigo', '+351912000002', '123456789', now()),
  ('b3300000-0000-4000-8000-00000000000b', 'Zélia Outra', '+351912000003', '501964843', null);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '33000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3300000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3300000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.job(p_total int, p_skipped int default 0, p_error int default 0)
returns jsonb language sql immutable as $$
  select jsonb_build_object('file_name', 'pacientes.csv', 'rows_total', p_total,
    'rows_skipped', p_skipped, 'rows_error', p_error)
$$;
create function pg_temp.row(p_name text, p_phone text, p_tax text default null, p_extra jsonb default '{}')
returns jsonb language sql immutable as $$
  select jsonb_build_object('full_name', p_name, 'phone_e164', p_phone, 'tax_id', p_tax,
    'gender', 'undisclosed', 'active', true) || p_extra
$$;

grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(),
  pg_temp.job(int, int, int), pg_temp.row(text, text, text, jsonb) to authenticated;

set local role authenticated;

-- Sem system.import, ou sem patients.create: nada.
select pg_temp.act_as('3');
select throws_ok(
  $$ select public.import_patients(pg_temp.a(), pg_temp.job(1),
       jsonb_build_array(pg_temp.row('Nova', '+351912000009'))) $$,
  '42501', 'forbidden', 'sem system.import não importa');
select throws_ok(
  $$ select public.import_existing_patients(pg_temp.a(),
       jsonb_build_array(pg_temp.row('María da Conceição', '+351912000001'))) $$,
  '42501', 'forbidden', 'sem system.import não consulta duplicados');
select throws_ok(
  $$ insert into public.import_jobs (organization_id, file_name, rows_total, rows_imported, rows_skipped, rows_error)
     values (pg_temp.a(), 'x.csv', 1, 1, 0, 0) $$,
  '42501', null, 'sem system.import não grava import_jobs');
select pg_temp.act_as('4');
select throws_ok(
  $$ select public.import_patients(pg_temp.a(), pg_temp.job(1),
       jsonb_build_array(pg_temp.row('Nova', '+351912000009'))) $$,
  '42501', 'forbidden', 'sem patients.create não importa');

-- Outra clínica: o admin de B não importa nem consulta em A.
select pg_temp.act_as('2');
select throws_ok(
  $$ select public.import_patients(pg_temp.a(), pg_temp.job(1),
       jsonb_build_array(pg_temp.row('Invasor', '+351912000009'))) $$,
  '42501', 'forbidden', 'admin de B não importa em A');
select throws_ok(
  $$ select public.import_existing_patients(pg_temp.a(), '[]'::jsonb) $$,
  '42501', 'forbidden', 'admin de B não consulta duplicados de A');
select is(
  public.import_existing_patients(pg_temp.b(), jsonb_build_array(
    pg_temp.row('María da Conceição', '+351912000001', '123456789'))),
  '[]'::jsonb, 'em B os pacientes de A não contam como duplicados');

-- "Só os meus", ou sem patients.view: a conferência de duplicados seria um oráculo sobre
-- pacientes que a pessoa não vê. Recusa nas duas funções.
select pg_temp.act_as('5');
select throws_ok(
  $$ select public.import_existing_patients(pg_temp.a(),
       jsonb_build_array(pg_temp.row('María da Conceição', '+351912000001'))) $$,
  '42501', 'forbidden', '"só os meus" não consulta duplicados');
select throws_ok(
  $$ select public.import_patients(pg_temp.a(), pg_temp.job(1),
       jsonb_build_array(pg_temp.row('Nova', '+351912000009'))) $$,
  '42501', 'forbidden', '"só os meus" não importa');
select pg_temp.act_as('4');
select throws_ok(
  $$ select public.import_existing_patients(pg_temp.a(),
       jsonb_build_array(pg_temp.row('María da Conceição', '+351912000001'))) $$,
  '42501', 'forbidden', 'sem patients.view não consulta duplicados');

-- Quem vê toda a equipe: duplicados reconhecidos, inclusive arquivados.
select pg_temp.act_as('6');
select throws_ok(
  $$ select public.import_existing_patients(pg_temp.b(), '[]'::jsonb) $$,
  '42501', 'forbidden', '"toda a equipe" de A não vale em B');
select is(
  public.import_existing_patients(pg_temp.a(), jsonb_build_array(
    pg_temp.row('  maria DA conceicao ', '+351912000001'),
    pg_temp.row('Outro Nome', '+351912000099', '123.456-789'),
    pg_temp.row('Zélia Outra', '+351912000003', '501964843'),
    pg_temp.row('María da Conceição', '+351912000077'))),
  '[{"i": 0, "tax": false, "pair": true}, {"i": 1, "tax": true, "pair": false}]'::jsonb,
  'duplicado por nome+telefone (sem acento nem maiúscula) e por documento; só posição e motivo');

select lives_ok(
  $$ select public.import_patients(pg_temp.a(), pg_temp.job(6, 0, 1), jsonb_build_array(
       pg_temp.row('Maria da Conceicao', '+351912000001'),
       pg_temp.row('Nova Pessoa', '+351912000010', '999999990',
         jsonb_build_object('birth_date', '1988-03-25', 'active', false,
           'organization_id', pg_temp.b(), 'archived_at', now())),
       pg_temp.row('Nova Repetida', '+351912000011', '999999990'),
       pg_temp.row('Nova Pessoa', '+351912000010'),
       pg_temp.row('Outra Nova', '+351912000012'))) $$,
  'quem vê toda a equipe e tem system.import importa');
select is(
  (select string_agg(full_name, ',' order by full_name) from public.patients
    where created_by = '33000000-0000-4000-8000-000000000006'),
  'Nova Pessoa,Outra Nova', 'entram só os novos, com a autoria de quem importou');
select results_eq(
  $$ select rows_total, rows_imported, rows_skipped, rows_error, created_by from public.import_jobs $$,
  $$ values (6, 2, 3, 1, '33000000-0000-4000-8000-000000000006'::uuid) $$,
  'o registro conta importados, pulados e com erro, e quem fez');

reset role;
select results_eq(
  $$ select organization_id, status, birth_date, archived_at, created_by
       from public.patients where full_name = 'Nova Pessoa' $$,
  $$ values (pg_temp.a(), 'inactive'::text, date '1988-03-25', null::timestamptz,
             '33000000-0000-4000-8000-000000000006'::uuid) $$,
  'a clínica vem do parâmetro, nunca da linha; coluna fora da lista é ignorada');
set local role authenticated;

-- Origem de outra clínica: recusada pela chave composta, nada é gravado.
reset role;
insert into public.lead_channels (id, organization_id, name)
values ('d3300000-0000-4000-8000-00000000000b', pg_temp.b(), 'Canal de B');
set local role authenticated;
select pg_temp.act_as('1');
select throws_ok(
  $$ select public.import_patients(pg_temp.a(), pg_temp.job(2), jsonb_build_array(
       pg_temp.row('Primeira', '+351912000020'),
       pg_temp.row('Com origem alheia', '+351912000021', null,
         jsonb_build_object('origin_channel_id', 'd3300000-0000-4000-8000-00000000000b')))) $$,
  '23503', null, 'origem de outra clínica é recusada');
select is((select count(*) from public.patients where full_name = 'Primeira'), 0::bigint,
  'a importação é uma transação: nada fica pela metade');
select throws_ok(
  $$ select public.import_patients(pg_temp.a(), pg_temp.job(3000),
       (select jsonb_agg(pg_temp.row('P' || g, '+35191' || lpad(g::text, 7, '0')))
          from generate_series(1, 3001) g)) $$,
  '22023', 'too_many_rows', 'mais de 3000 é recusado');
select throws_ok(
  $$ select public.import_patients(pg_temp.a(), pg_temp.job(1), '{}'::jsonb) $$,
  '22023', 'invalid_rows', 'p_rows precisa ser uma lista');

-- import_jobs: isolamento e somente acréscimo.
select is((select count(*) from public.import_jobs), 1::bigint, 'admin de A vê o registro de A');
select pg_temp.act_as('2');
select is((select count(*) from public.import_jobs), 0::bigint, 'admin de B não vê o registro de A');
select throws_ok(
  $$ insert into public.import_jobs (organization_id, file_name, rows_total, rows_imported, rows_skipped, rows_error)
     values (pg_temp.a(), 'x.csv', 1, 1, 0, 0) $$,
  '42501', null, 'admin de B não grava registro em A');
select pg_temp.act_as('3');
select is((select count(*) from public.import_jobs), 0::bigint, 'sem system.import não lê');
reset role;
select ok(
  not has_table_privilege('authenticated', 'public.import_jobs', 'UPDATE, DELETE'),
  'ninguém do app altera ou apaga import_jobs');
select ok(
  not has_function_privilege('anon', 'public.import_patients(uuid, jsonb, jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.import_existing_patients(uuid, jsonb)', 'EXECUTE'),
  'anon não executa as funções');
select ok(
  exists (select 1 from app.audit_log l
           where l.organization_id = pg_temp.a() and l.entity = 'public.import_jobs'),
  'a importação fica no registro de auditoria');

select * from finish();
rollback;
