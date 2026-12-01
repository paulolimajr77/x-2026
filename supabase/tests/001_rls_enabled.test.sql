-- Garantias globais de esquema (fato de SCHEMA, não de estado):
-- toda tabela do esquema public tem RLS ligado e o papel anon não tem privilégio em nenhuma.
begin;
select plan(9);

-- 1. Nenhuma tabela de public sem RLS.
select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and not c.relrowsecurity $$,
  'toda tabela de public tem RLS ligado'
);

-- 2. Pelo menos as tabelas desta tarefa existem (o teste 1 não passa "por vazio").
select tables_are(
  'public',
  array['organizations', 'memberships'],
  'public tem exatamente as tabelas esperadas'
);

-- 3. anon não tem nenhum privilégio em tabela de public.
select is_empty(
  $$ select table_name::text || ':' || privilege_type::text
       from information_schema.role_table_grants
      where table_schema = 'public'
        and grantee in ('anon', 'PUBLIC') $$,
  'anon e PUBLIC não têm privilégio em tabela de public'
);

-- 4. authenticated só tem SELECT nas tabelas de public.
select is_empty(
  $$ select table_name::text || ':' || privilege_type::text
       from information_schema.role_table_grants
      where table_schema = 'public'
        and grantee = 'authenticated'
        and privilege_type <> 'SELECT' $$,
  'authenticated só tem SELECT em public'
);

-- 5. Tabela nova em public não herda privilégio para anon/authenticated (default privileges).
create table public.zz_default_priv_probe (id int);
select ok(
  not has_table_privilege('anon', 'public.zz_default_priv_probe', 'SELECT')
  and not has_table_privilege('authenticated', 'public.zz_default_priv_probe', 'SELECT')
  and not has_table_privilege('authenticated', 'public.zz_default_priv_probe', 'INSERT'),
  'tabela nova em public nasce sem privilégio para anon e authenticated'
);

-- 6. Esquema app: anon não usa; authenticated usa.
select ok(
  not has_schema_privilege('anon', 'app', 'USAGE'),
  'anon não tem USAGE no esquema app'
);
select ok(
  has_schema_privilege('authenticated', 'app', 'USAGE'),
  'authenticated tem USAGE no esquema app'
);

-- 7. app.user_org_ids: anon não executa; authenticated executa.
select ok(
  not has_function_privilege('anon', 'app.user_org_ids()', 'EXECUTE'),
  'anon não executa app.user_org_ids()'
);
select ok(
  has_function_privilege('authenticated', 'app.user_org_ids()', 'EXECUTE'),
  'authenticated executa app.user_org_ids()'
);

select * from finish();
rollback;
