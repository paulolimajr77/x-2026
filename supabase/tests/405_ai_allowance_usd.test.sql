-- Tarefa 2.6a: cota mensal de IA por clínica, em dólar (centavos de US$).
-- Coluna e comentários, quem pode gravar e ler (só administrador da plataforma com MFA; nem o
-- administrador da clínica), isolamento entre duas clínicas e registro de atividades.

begin;

select plan(22);

insert into auth.users (id, email) values
  ('40500000-0000-4000-8000-000000000001', 'plataforma@teste405.local'),
  ('40500000-0000-4000-8000-000000000002', 'admin.a@teste405.local'),
  ('40500000-0000-4000-8000-000000000003', 'admin.b@teste405.local');

insert into public.platform_admins (user_id, reason)
  values ('40500000-0000-4000-8000-000000000001', 'teste 405');

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('40500000-0000-4000-8000-00000000000a', 'Clínica 405 A', 'clinica-405-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('40500000-0000-4000-8000-00000000000b', 'Clínica 405 B', 'clinica-405-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

-- Cada clínica com o seu Administrador(a) de verdade (perfil protegido).
select app.seed_default_roles('40500000-0000-4000-8000-00000000000a');
select app.seed_default_roles('40500000-0000-4000-8000-00000000000b');
insert into public.memberships (organization_id, user_id, role_id, collaborator_type, status)
select r.organization_id,
       case r.organization_id
         when '40500000-0000-4000-8000-00000000000a' then '40500000-0000-4000-8000-000000000002'::uuid
         else '40500000-0000-4000-8000-000000000003'::uuid
       end,
       r.id, 'administrative', 'active'
  from public.roles r
 where r.organization_id in ('40500000-0000-4000-8000-00000000000a', '40500000-0000-4000-8000-00000000000b')
   and r.is_protected;

create function pg_temp.login(p_sub text, p_aal text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true)::text;
$$;
grant execute on function pg_temp.login(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Esquema
-- ---------------------------------------------------------------------------
select col_type_is(
  'public', 'organizations', 'ai_monthly_allowance_cents', 'bigint',
  'a cota é um inteiro (centavos) na clínica'
);
select is(
  col_description('public.organizations'::regclass, (select attnum from pg_attribute
    where attrelid = 'public.organizations'::regclass and attname = 'ai_monthly_allowance_cents')),
  'Cota mensal de IA da clínica na chave da plataforma, em centavos de dólar (US$), em qualquer país; zera a cada mês (fuso da clínica), não acumula; nulo = zero.',
  'comentário da coluna nova'
);
select matches(
  col_description('public.org_modules'::regclass, (select attnum from pg_attribute
    where attrelid = 'public.org_modules'::regclass and attname = 'ai_allowance_cents')),
  'organizations\.ai_monthly_allowance_cents',
  'comentário da coluna antiga aponta para a nova'
);
select matches(
  obj_description('public.platform_set_module(uuid, text, boolean, bigint)'::regprocedure, 'pg_proc'),
  'organizations\.ai_monthly_allowance_cents',
  'comentário de platform_set_module explica onde a cota vale agora'
);
select throws_ok(
  $$ update public.organizations set ai_monthly_allowance_cents = -1
      where id = '40500000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'o próprio banco recusa cota negativa'
);
select ok(
  has_function_privilege('authenticated', 'public.platform_set_ai_allowance(uuid, bigint)', 'execute')
  and not has_function_privilege('anon', 'public.platform_set_ai_allowance(uuid, bigint)', 'execute')
  and not has_function_privilege('service_role', 'public.platform_set_ai_allowance(uuid, bigint)', 'execute'),
  'gravar a cota: execute só para authenticated'
);
select ok(
  has_function_privilege('authenticated', 'public.platform_get_ai_allowance(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.platform_get_ai_allowance(uuid)', 'execute')
  and not has_function_privilege('service_role', 'public.platform_get_ai_allowance(uuid)', 'execute'),
  'ler a cota pela função: execute só para authenticated'
);

-- ---------------------------------------------------------------------------
-- Administrador(a) da clínica A: não grava nem lê pela plataforma
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('40500000-0000-4000-8000-000000000002', 'aal2');
select throws_ok(
  $$ select public.platform_set_ai_allowance('40500000-0000-4000-8000-00000000000a', 500) $$,
  '42501', 'platform_admin_required', 'administrador da clínica não aumenta a própria cota'
);
select throws_ok(
  $$ select public.platform_set_ai_allowance('40500000-0000-4000-8000-00000000000b', 0) $$,
  '42501', 'platform_admin_required', 'administrador da clínica A não mexe na cota da B'
);
select throws_ok(
  $$ select public.platform_get_ai_allowance('40500000-0000-4000-8000-00000000000b') $$,
  '42501', 'platform_admin_required', 'administrador da clínica A não lê a cota da B pela função'
);
select throws_ok(
  $$ update public.organizations set ai_monthly_allowance_cents = 999999
      where id = '40500000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'administrador da clínica não grava a coluna direto na tabela'
);

-- ---------------------------------------------------------------------------
-- Administrador da plataforma SEM o segundo fator
-- ---------------------------------------------------------------------------
select pg_temp.login('40500000-0000-4000-8000-000000000001', 'aal1');
select throws_ok(
  $$ select public.platform_set_ai_allowance('40500000-0000-4000-8000-00000000000a', 500) $$,
  '42501', 'platform_admin_required', 'plataforma sem MFA não grava'
);
select throws_ok(
  $$ select public.platform_get_ai_allowance('40500000-0000-4000-8000-00000000000a') $$,
  '42501', 'platform_admin_required', 'plataforma sem MFA não lê'
);

reset role;
set local role anon;
select throws_ok(
  $$ select public.platform_set_ai_allowance('40500000-0000-4000-8000-00000000000a', 500) $$,
  '42501', null, 'sem sessão não executa'
);
reset role;

-- ---------------------------------------------------------------------------
-- Administrador da plataforma com MFA
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('40500000-0000-4000-8000-000000000001', 'aal2');
select public.platform_set_ai_allowance('40500000-0000-4000-8000-00000000000b', 700);
select public.platform_set_ai_allowance('40500000-0000-4000-8000-00000000000a', 1250);
select is(
  public.platform_get_ai_allowance('40500000-0000-4000-8000-00000000000a'), 1250::bigint,
  'plataforma com MFA grava e lê a cota da clínica A'
);
select is(
  public.platform_get_ai_allowance('40500000-0000-4000-8000-00000000000b'), 700::bigint,
  'isolamento: gravar a cota de A não mudou a de B'
);
select throws_ok(
  $$ select public.platform_set_ai_allowance('40500000-0000-4000-8000-00000000000a', -1) $$,
  '22023', 'invalid_allowance', 'valor negativo é recusado pela função'
);
select throws_ok(
  $$ select public.platform_set_ai_allowance('40500000-0000-4000-8000-0000000000ff', 1) $$,
  '22023', 'organization_not_found', 'clínica que não existe é recusada'
);

-- ---------------------------------------------------------------------------
-- Leitura pela tabela: cada clínica só vê a própria linha
-- ---------------------------------------------------------------------------
select pg_temp.login('40500000-0000-4000-8000-000000000003', 'aal1');
select results_eq(
  $$ select id::text, ai_monthly_allowance_cents from public.organizations $$,
  $$ values ('40500000-0000-4000-8000-00000000000b', 700::bigint) $$,
  'membro da B lê só a linha da B, nunca a cota da A'
);
reset role;

-- ---------------------------------------------------------------------------
-- Registro de atividades e limpeza da cota
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from app.audit_log l
    where l.organization_id = '40500000-0000-4000-8000-00000000000a'
      and l.entity = 'public.organizations' and l.action = 'update'
      and l.actor_user_id = '40500000-0000-4000-8000-000000000001'),
  1,
  'a gravação da cota fica no registro da clínica A, com quem gravou'
);

set local role authenticated;
select pg_temp.login('40500000-0000-4000-8000-000000000001', 'aal2');
select lives_ok(
  $$ select public.platform_set_ai_allowance('40500000-0000-4000-8000-00000000000a', null) $$,
  'cota vazia é aceita'
);
select is(
  public.platform_get_ai_allowance('40500000-0000-4000-8000-00000000000a'), null::bigint,
  'cota vazia fica nula (= zero), e não um valor antigo'
);
reset role;

select * from finish();
rollback;
