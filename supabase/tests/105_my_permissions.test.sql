-- public.my_permissions: todas as permissões do usuário numa clínica, numa consulta só.
-- Tem de dar EXATAMENTE a mesma resposta de has_permission / permission_scope /
-- permission_level para cada chave do catálogo, em qualquer tipo de perfil.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(23);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a5000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-105-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b5000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-105-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a5000000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b5000000-0000-4000-8000-00000000000b');

-- Perfil "Recepção" (A): agenda de toda a equipe com status só pelo atendimento, pacientes e
-- vendas; sem alcance own e com nível via_record. Perfil "Misto" (A): agenda e
-- prontuário só os próprios, mais ver os dados da clínica.
insert into public.roles (id, organization_id, name) values
  ('5a000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'Recepção'),
  ('5a000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'Misto');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('5a000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('5a000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'agenda.create', 'team', null),
  ('5a000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'via_record'),
  ('5a000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'patients.view', 'team', null),
  ('5a000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'sales.view', null, null),
  ('5a000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'agenda.view', 'own', null),
  ('5a000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'agenda.edit', 'own', null),
  ('5a000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'patients.view', 'team', null),
  ('5a000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'patients.records_view', 'own', null),
  ('5a000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'patients.records_edit', null, null),
  ('5a000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'clinic_settings.profile_view', null, null);

insert into auth.users (id, email) values
  ('50000000-0000-4000-8000-000000000001', 'admin@teste105.local'),
  ('50000000-0000-4000-8000-000000000002', 'prof@teste105.local'),
  ('50000000-0000-4000-8000-000000000003', 'recep@teste105.local'),
  ('50000000-0000-4000-8000-000000000004', 'misto@teste105.local'),
  ('50000000-0000-4000-8000-000000000005', 'inativo@teste105.local'),
  ('50000000-0000-4000-8000-000000000006', 'semperfil@teste105.local'),
  ('50000000-0000-4000-8000-000000000007', 'adminb@teste105.local');

update public.organizations set max_users = 50; -- limite do plano (1.6): este teste usa mais pessoas que o padrão
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a5000000-0000-4000-8000-00000000000a'::uuid, '50000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'active',   'Administrador(a)'),
    ('a5000000-0000-4000-8000-00000000000a'::uuid, '50000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'active',   'Profissional'),
    ('a5000000-0000-4000-8000-00000000000a'::uuid, '50000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'active',   'Recepção'),
    ('a5000000-0000-4000-8000-00000000000a'::uuid, '50000000-0000-4000-8000-000000000004'::uuid, 'health_professional', 'active',   'Misto'),
    ('a5000000-0000-4000-8000-00000000000a'::uuid, '50000000-0000-4000-8000-000000000005'::uuid, 'administrative',      'inactive', 'Administrador(a)'),
    ('a5000000-0000-4000-8000-00000000000a'::uuid, '50000000-0000-4000-8000-000000000006'::uuid, 'administrative',      'active',   null),
    ('b5000000-0000-4000-8000-00000000000b'::uuid, '50000000-0000-4000-8000-000000000007'::uuid, 'administrative',      'active',   'Administrador(a)')
  ) as v(org, usr, ctype, status, role_name);

-- Estrutura e privilégios
select has_function('public', 'my_permissions', array['uuid'], 'my_permissions existe');
select ok(
  (select prosecdef and provolatile = 's' and proconfig @> array['search_path=""']
     from pg_proc where oid = 'public.my_permissions(uuid)'::regprocedure),
  'my_permissions é stable, security definer, com search_path vazio'
);
select ok(
  has_function_privilege('authenticated', 'public.my_permissions(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.my_permissions(uuid)', 'EXECUTE'),
  'authenticated executa; anon não'
);

-- Diferenças entre my_permissions(A) e as funções originais, chave por chave, para o
-- usuário da sessão. Vazio = idêntico.
create function pg_temp.diff_a() returns setof text language sql as $$
  select c.key
    from public.permission_catalog c
    left join public.my_permissions('a5000000-0000-4000-8000-00000000000a') m on m.permission_key = c.key
   where app.has_permission('a5000000-0000-4000-8000-00000000000a', c.key) is distinct from (m.permission_key is not null)
      or app.permission_scope('a5000000-0000-4000-8000-00000000000a', c.key) is distinct from m.scope
      or app.permission_level('a5000000-0000-4000-8000-00000000000a', c.key) is distinct from m.level
$$;
grant execute on function pg_temp.diff_a() to authenticated;

-- Administrador de A: catálogo inteiro, 'team', maior nível
set local role authenticated;
set local request.jwt.claims = '{"sub":"50000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is_empty($$ select * from pg_temp.diff_a() $$, 'Administrador de A: sem diferença para as funções originais');
select is(
  (select count(*)::int from public.my_permissions('a5000000-0000-4000-8000-00000000000a')),
  (select count(*)::int from public.permission_catalog),
  'Administrador de A: o catálogo inteiro'
);
select is(
  (select level from public.my_permissions('a5000000-0000-4000-8000-00000000000a') where permission_key = 'agenda.change_status'),
  'free',
  'Administrador de A: maior nível em agenda.change_status'
);
select is(
  (select count(*)::int from public.my_permissions('a5000000-0000-4000-8000-00000000000a') where scope <> 'team'),
  0,
  'Administrador de A: alcance team em tudo'
);
reset role;

-- Profissional do seed (alcance own, nível free, cadeia own em records_edit)
set local role authenticated;
set local request.jwt.claims = '{"sub":"50000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is_empty($$ select * from pg_temp.diff_a() $$, 'Profissional: sem diferença para as funções originais');
select is(
  (select scope from public.my_permissions('a5000000-0000-4000-8000-00000000000a') where permission_key = 'patients.records_edit'),
  'own',
  'Profissional: patients.records_edit herda o alcance own de records_view'
);
select is(
  (select count(*)::int from public.my_permissions('a5000000-0000-4000-8000-00000000000a') where permission_key = 'finance.view'),
  0,
  'Profissional: sem finance.view'
);
reset role;

-- Recepção (alcance team, nível via_record)
set local role authenticated;
set local request.jwt.claims = '{"sub":"50000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is_empty($$ select * from pg_temp.diff_a() $$, 'Recepção: sem diferença para as funções originais');
select is(
  (select level from public.my_permissions('a5000000-0000-4000-8000-00000000000a') where permission_key = 'agenda.change_status'),
  'via_record',
  'Recepção: nível via_record'
);
reset role;

-- Misto (own em agenda e prontuário)
set local role authenticated;
set local request.jwt.claims = '{"sub":"50000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is_empty($$ select * from pg_temp.diff_a() $$, 'Misto: sem diferença para as funções originais');
select is(
  (select scope from public.my_permissions('a5000000-0000-4000-8000-00000000000a') where permission_key = 'agenda.edit'),
  'own',
  'Misto: agenda.edit own'
);
select is(
  (select scope from public.my_permissions('a5000000-0000-4000-8000-00000000000a') where permission_key = 'clinic_settings.profile_view'),
  'team',
  'Misto: chave sem alcance e sem cadeia own fica team'
);
reset role;

-- Vínculo inativo e membro sem perfil: nada
set local role authenticated;
set local request.jwt.claims = '{"sub":"50000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is(
  (select count(*)::int from public.my_permissions('a5000000-0000-4000-8000-00000000000a')), 0,
  'vínculo inativo: zero linhas'
);
select is_empty($$ select * from pg_temp.diff_a() $$, 'vínculo inativo: igual às funções originais');
set local request.jwt.claims = '{"sub":"50000000-0000-4000-8000-000000000006","role":"authenticated"}';
select is(
  (select count(*)::int from public.my_permissions('a5000000-0000-4000-8000-00000000000a')), 0,
  'membro ativo sem perfil: zero linhas'
);
reset role;

-- Isolamento: Administrador de B olhando A
set local role authenticated;
set local request.jwt.claims = '{"sub":"50000000-0000-4000-8000-000000000007","role":"authenticated"}';
select is(
  (select count(*)::int from public.my_permissions('a5000000-0000-4000-8000-00000000000a')), 0,
  'usuário de B recebe 0 linhas para a clínica A'
);
select is_empty($$ select * from pg_temp.diff_a() $$, 'usuário de B olhando A: igual às funções originais (tudo negado)');
select is(
  (select count(*)::int from public.my_permissions('b5000000-0000-4000-8000-00000000000b')),
  (select count(*)::int from public.permission_catalog),
  'usuário de B recebe o catálogo inteiro na própria clínica'
);
select is(
  (select count(*)::int from public.my_permissions(null)), 0,
  'clínica nula: zero linhas'
);
reset role;

-- Sem sessão (auth.uid() nulo)
select is(
  (select count(*)::int from public.my_permissions('a5000000-0000-4000-8000-00000000000a')), 0,
  'sem usuário na sessão: zero linhas'
);

select * from finish();
rollback;
