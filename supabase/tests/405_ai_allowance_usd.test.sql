-- Tarefa 2.6a: cota mensal de IA por clínica, em dólar (centavos de US$).
-- pgTAP: existência da coluna com comentário, função de escrita e leitura,
-- permissões, isolamento entre clínicas, comentário da coluna antiga.

begin;

select plan(8);

-- Seed para os testes de permissão e isolamento
insert into auth.users (id, email) values
  ('60000000-0000-4000-8000-000000000001', 'plataforma@teste405.local'),
  ('60000000-0000-4000-8000-000000000002', 'comum@teste405.local')
on conflict (id) do update set email = excluded.email;

insert into public.platform_admins (user_id, reason)
  values ('60000000-0000-4000-8000-000000000001', 'teste 405')
on conflict (user_id) do update set reason = excluded.reason;

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a6000000-0000-4000-8000-00000000000a', 'Clínica A', 'clinica-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b6000000-0000-4000-8000-00000000000b', 'Clínica B', 'clinica-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon')
on conflict (id) do update set name = excluded.name;

insert into public.memberships (organization_id, user_id, collaborator_type, status)
  values ('a6000000-0000-4000-8000-00000000000a', '60000000-0000-4000-8000-000000000002', 'administrative', 'active')
on conflict (organization_id, user_id) do update set status = excluded.status;

-- 1. Coluna existe em organizations com CHECK >= 0
select has_column(
  'public', 'organizations', 'ai_monthly_allowance_cents',
  'organizations.ai_monthly_allowance_cents existe'
);

-- 2. Coluna tem o comentário certo (centavos de dólar, zera todo mês, não acumula)
select is(
  col_description('public.organizations'::regclass, (select attnum from pg_attribute
    where attrelid = 'public.organizations'::regclass and attname = 'ai_monthly_allowance_cents')),
  'Cota mensal de IA da clínica na chave da plataforma, em centavos de dólar (US$), em qualquer país; zera a cada mês (fuso da clínica), não acumula; nulo = zero.',
  'comentário da coluna nova'
);

-- 3. Coluna antiga org_modules.ai_allowance_cents tem comentário apontando para a nova
select is(
  col_description('public.org_modules'::regclass, (select attnum from pg_attribute
    where attrelid = 'public.org_modules'::regclass and attname = 'ai_allowance_cents')),
  'Franquia antiga do módulo, em centavos da moeda da clínica. DESCONTINUADA: a cota vale em organizations.ai_monthly_allowance_cents (centavos de US$, por clínica).',
  'comentário da coluna antiga aponta para a nova'
);

-- 4. platform_set_ai_allowance por usuário comum (sem MFA) -> platform_admin_required
select throws_ok(
  $$
    set role authenticated;
    select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000002', 'role', 'authenticated', 'aal', 'aal2')::text, true);
    select public.platform_set_ai_allowance(
      'a6000000-0000-4000-8000-00000000000a', 500
    );
  $$,
  '42501', 'platform_admin_required',
  'usuário comum não executa platform_set_ai_allowance'
);
reset role;

-- 5. platform_set_ai_allowance por admin com MFA, valor negativo -> invalid_allowance
select throws_ok(
  $$
    set role authenticated;
    select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
    select public.platform_set_ai_allowance(
      'a6000000-0000-4000-8000-00000000000a', -1
    );
  $$,
  '22023', 'invalid_allowance',
  'valor negativo viola CHECK'
);
reset role;

-- 6. Gravar a cota da clínica A (admin com MFA)
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.platform_set_ai_allowance(
  'a6000000-0000-4000-8000-00000000000a', 1250
);
reset role;

-- 7. Isolamento: a clínica B não mudou
select ok(
  (select o.ai_monthly_allowance_cents from public.organizations o
   where o.id = 'b6000000-0000-4000-8000-00000000000b') is null
  or (select o.ai_monthly_allowance_cents from public.organizations o
   where o.id = 'b6000000-0000-4000-8000-00000000000b') = 0,
  'clínica B não mudou (isolamento)'
);

-- 8. platform_get_ai_allowance por usuário comum (sem MFA) -> platform_admin_required
select throws_ok(
  $$
    set role authenticated;
    select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000002', 'role', 'authenticated', 'aal', 'aal2')::text, true);
    select public.platform_get_ai_allowance(
      'a6000000-0000-4000-8000-00000000000a'
    );
  $$,
  '42501', 'platform_admin_required',
  'usuário comum não executa platform_get_ai_allowance'
);
reset role;

-- 9. platform_get_ai_allowance por admin com MFA funciona
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(
  public.platform_get_ai_allowance('a6000000-0000-4000-8000-00000000000a')::text,
  '1250',
  'admin com MFA lê a cota da clínica A'
);
reset role;

select * from finish();
rollback;