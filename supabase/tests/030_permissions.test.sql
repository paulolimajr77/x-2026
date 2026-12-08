-- Matriz de permissões e perfis de acesso (roles, role_permissions, permission_catalog).
-- Permissão vale no banco: funções app.has_permission/permission_scope/permission_level,
-- gatilhos de dependência, de permissão restrita e de perfil protegido, e RLS por clínica.
-- Dados próprios (UUIDs fixos deste teste), tudo dentro de begin/rollback.
begin;
select plan(119);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres, sem usuário agindo)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a3000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-030-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b3000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-030-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('c3000000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-030-c', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo');

-- Perfis padrão. Chamado duas vezes em A para provar que é idempotente.
select app.seed_default_roles('a3000000-0000-4000-8000-00000000000a');
select app.seed_default_roles('a3000000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b3000000-0000-4000-8000-00000000000b');
select app.seed_default_roles('c3000000-0000-4000-8000-00000000000c');

-- Perfis próprios (UUIDs fixos):
--   Gestor (A): ver e editar perfis (restrita), sem system.audit_view. Não é administrador:
--   desde a 1.7 não escreve em perfis.
--   Externo (B): perfil de B, alvo das tentativas de escrita cruzada.
insert into public.roles (id, organization_id, name) values
  ('3a000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a', 'Gestor'),
  ('3b000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-00000000000b', 'Externo');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('3a000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view'),
  ('3a000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a', 'clinic_settings.roles_edit'),
  ('3b000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-00000000000b', 'leads.view');

-- Usuários:
--   u1 Administrador(a) de A · u2 Profissional de A · u3 Administrador(a) de B
--   u4 Administrador(a) de A com vínculo INATIVO · u5 Gestor de A
--   u6 Profissional em A e Administrador(a) em B · u8 membro ativo de A sem perfil
insert into auth.users (id, email) values
  ('30000000-0000-4000-8000-000000000001', 'u1@teste030.local'),
  ('30000000-0000-4000-8000-000000000002', 'u2@teste030.local'),
  ('30000000-0000-4000-8000-000000000003', 'u3@teste030.local'),
  ('30000000-0000-4000-8000-000000000004', 'u4@teste030.local'),
  ('30000000-0000-4000-8000-000000000005', 'u5@teste030.local'),
  ('30000000-0000-4000-8000-000000000006', 'u6@teste030.local'),
  ('30000000-0000-4000-8000-000000000008', 'u8@teste030.local');

update public.organizations set max_users = 50; -- limite do plano (1.6): este teste usa mais pessoas que o padrão
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'active',   'Administrador(a)'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '30000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'active',   'Profissional'),
    ('b3000000-0000-4000-8000-00000000000b'::uuid, '30000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'active',   'Administrador(a)'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '30000000-0000-4000-8000-000000000004'::uuid, 'administrative',      'inactive', 'Administrador(a)'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '30000000-0000-4000-8000-000000000005'::uuid, 'administrative',      'active',   'Gestor'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '30000000-0000-4000-8000-000000000006'::uuid, 'health_professional', 'active',   'Profissional'),
    ('b3000000-0000-4000-8000-00000000000b'::uuid, '30000000-0000-4000-8000-000000000006'::uuid, 'administrative',      'active',   'Administrador(a)'),
    ('a3000000-0000-4000-8000-00000000000a'::uuid, '30000000-0000-4000-8000-000000000008'::uuid, 'administrative',      'active',   null)
  ) as v(org, usr, ctype, status, role_name);

-- ===========================================================================
-- Estrutura e catálogo
-- ===========================================================================
select has_table('public', 'permission_catalog', 'permission_catalog existe');
select has_table('public', 'roles', 'roles existe');
select has_table('public', 'role_permissions', 'role_permissions existe');

select is(
  (select count(distinct area)::int from public.permission_catalog),
  12,
  'o catálogo tem 12 áreas'
);
select results_eq(
  $$ select distinct area from public.permission_catalog order by area $$,
  $$ values ('agenda'), ('ai_channels'), ('automations'), ('clinic_settings'), ('files'), ('finance'),
            ('leads'), ('patients'), ('reports'), ('sales'), ('system'), ('templates') $$,
  'as 12 áreas são as do desenho (ai_channels e files no lugar dos módulos pagos)'
);
select is_empty(
  $$ select c.key || ' -> ' || d
       from public.permission_catalog c, unnest(c.depends_on) d
      where not exists (select 1 from public.permission_catalog x where x.key = d) $$,
  'toda dependência aponta para uma chave do catálogo'
);
select is_empty(
  $$ select c.key || ' -> ' || d
       from public.permission_catalog c, unnest(c.depends_on) d
      where split_part(d, '.', 1) <> c.area $$,
  'dependências ficam dentro da mesma área'
);
select is_empty(
  $$ select key from public.permission_catalog
      where label_key <> 'permissions.' || key or split_part(key, '.', 1) <> area $$,
  'label_key = permissions.<chave> e a chave começa pela área'
);
select results_eq(
  $$ select key from public.permission_catalog where restricted order by key $$,
  $$ values ('ai_channels.channels_disconnect'), ('automations.batch_send'), ('automations.settings_edit'),
            ('automations.whatsapp_disconnect'), ('clinic_settings.invoice_settings_edit'),
            ('clinic_settings.roles_edit'), ('clinic_settings.team_manage'), ('system.audit_view'),
            ('system.import'), ('system.subscription_manage') $$,
  'as permissões restritas são exatamente as 10 esperadas'
);
select results_eq(
  $$ select key from public.permission_catalog where has_scope order by key $$,
  $$ values ('agenda.blocks_create'), ('agenda.blocks_delete'), ('agenda.blocks_edit'), ('agenda.change_status'),
            ('agenda.create'), ('agenda.delete'), ('agenda.edit'), ('agenda.view'),
            ('finance.commissions_create'), ('finance.commissions_view'), ('patients.records_view'), ('patients.view') $$,
  'as permissões com alcance (só os meus | toda a equipe) são as 12 esperadas'
);
select is(
  (select levels from public.permission_catalog where key = 'agenda.change_status'),
  array['none', 'via_record', 'free'],
  'agenda.change_status tem os níveis none, via_record, free'
);
select is_empty(
  $$ select key from public.permission_catalog where levels is not null and key <> 'agenda.change_status' $$,
  'só agenda.change_status tem níveis'
);
select ok(
  (select bool_and(key = any(array['system.audit_view', 'files.view_usage', 'patients.finance_view',
                                   'patients.finance_edit', 'finance.view', 'agenda.view']))
     from (select key from public.permission_catalog
            where key in ('system.audit_view', 'files.view_usage', 'patients.finance_view',
                          'patients.finance_edit', 'finance.view', 'agenda.view')) s)
  and (select count(*) from public.permission_catalog
        where key in ('system.audit_view', 'files.view_usage', 'patients.finance_view',
                      'patients.finance_edit', 'finance.view', 'agenda.view')) = 6,
  'chaves citadas no desenho existem no catálogo'
);

-- ===========================================================================
-- Perfis padrão (app.seed_default_roles)
-- ===========================================================================
select results_eq(
  $$ select name, is_protected from public.roles
      where organization_id = 'a3000000-0000-4000-8000-00000000000a' and name <> 'Gestor' order by name $$,
  $$ values ('Administrador(a)'::text, true), ('Profissional'::text, false) $$,
  'seed_default_roles cria Administrador(a) protegido e Profissional (e é idempotente)'
);
select is(
  (select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.organization_id = 'a3000000-0000-4000-8000-00000000000a' and r.is_protected),
  0,
  'o perfil protegido não tem linhas: tem tudo implicitamente'
);
select is(
  (select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.organization_id = 'a3000000-0000-4000-8000-00000000000a' and r.name = 'Profissional'),
  24,
  'Profissional nasce com as 24 permissões do exemplo (com a cortesia, 1.32; não duplicou na segunda chamada)'
);
select results_eq(
  $$ select distinct split_part(rp.permission_key, '.', 1) from public.role_permissions rp
       join public.roles r on r.id = rp.role_id
      where r.organization_id = 'a3000000-0000-4000-8000-00000000000a' and r.name = 'Profissional'
      order by 1 $$,
  $$ values ('agenda'), ('finance'), ('patients'), ('sales') $$,
  'Profissional cobre 4 das 12 áreas'
);
select is(
  (select rp.scope || '|' || rp.level from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.organization_id = 'a3000000-0000-4000-8000-00000000000a' and r.name = 'Profissional'
      and rp.permission_key = 'agenda.change_status'),
  'own|free',
  'Profissional altera status livremente, só nos próprios atendimentos'
);
select throws_ok(
  $$ select app.seed_default_roles('d3000000-0000-4000-8000-00000000000d') $$,
  '22023', 'organization_not_found',
  'seed_default_roles recusa clínica inexistente'
);
select ok(
  not has_function_privilege('authenticated', 'app.seed_default_roles(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.seed_default_roles(uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'app.seed_default_roles(uuid)', 'EXECUTE'),
  'seed_default_roles: só service_role (e o dono) executam'
);

-- ===========================================================================
-- Privilégios das funções
-- ===========================================================================
select ok(
  not has_function_privilege('anon', 'public.has_permission(uuid, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.permission_scope(uuid, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.permission_level(uuid, text)', 'EXECUTE'),
  'anon não executa os wrappers públicos'
);
select ok(
  has_function_privilege('authenticated', 'public.has_permission(uuid, text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.permission_scope(uuid, text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.permission_level(uuid, text)', 'EXECUTE'),
  'authenticated executa os wrappers públicos'
);
select ok(
  not has_function_privilege('anon', 'app.has_permission(uuid, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.permission_scope(uuid, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.permission_level(uuid, text)', 'EXECUTE'),
  'anon não executa as funções de app'
);
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
      where p.oid in ('app.has_permission(uuid, text)'::regprocedure,
                      'app.permission_scope(uuid, text)'::regprocedure,
                      'app.permission_level(uuid, text)'::regprocedure)
        and not (p.prosecdef and p.proconfig @> array['search_path=""']) $$,
  'funções de permissão de app são security definer com search_path vazio'
);
select ok(
  not has_table_privilege('authenticated', 'public.permission_catalog', 'INSERT')
  and not has_table_privilege('authenticated', 'public.permission_catalog', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.permission_catalog', 'DELETE')
  and not has_table_privilege('service_role', 'public.permission_catalog', 'INSERT')
  and not has_table_privilege('service_role', 'public.permission_catalog', 'UPDATE')
  and not has_table_privilege('service_role', 'public.permission_catalog', 'DELETE')
  and has_table_privilege('authenticated', 'public.permission_catalog', 'SELECT'),
  'catálogo: authenticated só lê; ninguém do app escreve'
);

-- ===========================================================================
-- Avaliação: Administrador(a) de A (u1)
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok(app.has_permission('a3000000-0000-4000-8000-00000000000a', 'finance.view'),
  'Administrador(a) de A tem finance.view em A');
select ok(not app.has_permission('b3000000-0000-4000-8000-00000000000b', 'finance.view'),
  'Administrador(a) de A NÃO tem finance.view em B');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'agenda.view'), 'team',
  'perfil protegido: alcance team');
select is(app.permission_level('a3000000-0000-4000-8000-00000000000a', 'agenda.change_status'), 'free',
  'perfil protegido: maior nível (free)');
select ok(app.has_permission('a3000000-0000-4000-8000-00000000000a', 'system.audit_view'),
  'perfil protegido tem também as restritas');
select ok(not app.has_permission('a3000000-0000-4000-8000-00000000000a', 'nao.existe'),
  'chave fora do catálogo: false (até para o perfil protegido)');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'nao.existe'), null,
  'chave fora do catálogo: alcance nulo');
select ok(not app.has_permission(null, 'finance.view'), 'clínica nula: false');
select ok(public.has_permission('a3000000-0000-4000-8000-00000000000a', 'finance.view'),
  'wrapper public.has_permission devolve o mesmo');
select is(public.permission_scope('a3000000-0000-4000-8000-00000000000a', 'agenda.view'), 'team',
  'wrapper public.permission_scope devolve o mesmo');
select is(public.permission_level('a3000000-0000-4000-8000-00000000000a', 'agenda.change_status'), 'free',
  'wrapper public.permission_level devolve o mesmo');
reset role;
set local request.jwt.claims = '';

-- ===========================================================================
-- Avaliação: Profissional de A (u2)
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'agenda.view'), 'own',
  'Profissional: agenda.view com alcance own');
select ok(not app.has_permission('a3000000-0000-4000-8000-00000000000a', 'patients.finance_view'),
  'Profissional NÃO vê o financeiro do paciente');
select ok(app.has_permission('a3000000-0000-4000-8000-00000000000a', 'patients.packages_view'),
  'Profissional vê pacotes e planos do paciente');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'patients.packages_view'), 'team',
  'permissão sem alcance e sem pai com alcance: team (sem restrição)');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'patients.records_edit'), 'own',
  'patients.records_edit herda own de patients.records_view');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'patients.records_create'), 'own',
  'patients.records_create herda own de patients.records_view');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'patients.finance_view'), null,
  'sem a permissão: alcance nulo');
select is(app.permission_level('a3000000-0000-4000-8000-00000000000a', 'agenda.change_status'), 'free',
  'Profissional: nível free em agenda.change_status');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'finance.commissions_view'), 'own',
  'Profissional: comissões só as próprias');
select ok(not app.has_permission('a3000000-0000-4000-8000-00000000000a', 'finance.view'),
  'Profissional NÃO vê o financeiro geral');
select ok(not app.has_permission('b3000000-0000-4000-8000-00000000000b', 'agenda.view'),
  'Profissional de A não tem nada em B');
reset role;
set local request.jwt.claims = '';

-- Herança de alcance: finance.commissions_edit (sem alcance) segue finance.commissions_view.
insert into public.role_permissions (role_id, organization_id, permission_key)
select r.id, r.organization_id, 'finance.commissions_edit' from public.roles r
 where r.organization_id = 'a3000000-0000-4000-8000-00000000000a' and r.name = 'Profissional';
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'finance.commissions_edit'), 'own',
  'commissions_edit com commissions_view own: own');
reset role;
set local request.jwt.claims = '';
update public.role_permissions set scope = 'team'
 where permission_key = 'finance.commissions_view'
   and role_id = (select r.id from public.roles r
                   where r.organization_id = 'a3000000-0000-4000-8000-00000000000a' and r.name = 'Profissional');
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'finance.commissions_edit'), 'team',
  'commissions_edit com commissions_view team: team');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'finance.commissions_create'), 'own',
  'commissions_create continua own (o próprio alcance é o mais estreito)');
reset role;
set local request.jwt.claims = '';

-- ===========================================================================
-- Avaliação por clínica: u6 é Profissional em A e Administrador(a) em B
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000006","role":"authenticated"}';
select ok(not app.has_permission('a3000000-0000-4000-8000-00000000000a', 'finance.view'),
  'multi: em A (Profissional) não tem finance.view');
select ok(app.has_permission('b3000000-0000-4000-8000-00000000000b', 'finance.view'),
  'multi: em B (Administrador(a)) tem finance.view');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'agenda.view'), 'own',
  'multi: alcance own em A');
select is(app.permission_scope('b3000000-0000-4000-8000-00000000000b', 'agenda.view'), 'team',
  'multi: alcance team em B');
reset role;
set local request.jwt.claims = '';

-- Vínculo inativo e vínculo sem perfil: nada.
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000004","role":"authenticated"}';
select ok(not app.has_permission('a3000000-0000-4000-8000-00000000000a', 'finance.view'),
  'vínculo inativo (mesmo com Administrador(a)) não tem permissão');
select is(app.permission_scope('a3000000-0000-4000-8000-00000000000a', 'agenda.view'), null,
  'vínculo inativo: alcance nulo');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000008","role":"authenticated"}';
select ok(not app.has_permission('a3000000-0000-4000-8000-00000000000a', 'agenda.view'),
  'membro ativo sem perfil não tem permissão');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select ok(not app.has_permission('a3000000-0000-4000-8000-00000000000a', 'agenda.view'),
  'sem usuário (sem sub): false');
reset role;
set local request.jwt.claims = '';

-- anon não executa os wrappers.
set local role anon;
select throws_ok(
  $$ select public.has_permission('a3000000-0000-4000-8000-00000000000a', 'agenda.view') $$,
  '42501', null, 'anon não executa public.has_permission'
);
select throws_ok(
  $$ select public.permission_scope('a3000000-0000-4000-8000-00000000000a', 'agenda.view') $$,
  '42501', null, 'anon não executa public.permission_scope'
);
reset role;

-- ===========================================================================
-- Isolamento de leitura: perfis de A invisíveis para B
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is_empty(
  $$ select 1 from public.roles where organization_id = 'a3000000-0000-4000-8000-00000000000a' $$,
  'Administrador(a) de B não vê perfis de A'
);
select is_empty(
  $$ select 1 from public.role_permissions where organization_id = 'a3000000-0000-4000-8000-00000000000a' $$,
  'Administrador(a) de B não vê permissões de perfis de A'
);
select is(
  (select count(*)::int from public.roles),
  3,
  'Administrador(a) de B vê só os 3 perfis de B'
);
reset role;
set local request.jwt.claims = '';

set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}';
select results_eq(
  $$ select name from public.roles order by name $$,
  $$ values ('Administrador(a)'), ('Gestor'), ('Profissional') $$,
  'membro de A (mesmo sem gerir perfis) lê os perfis de A e só eles'
);
-- Escrita de quem não é administrador: recusada.
select throws_ok(
  $$ insert into public.roles (organization_id, name)
     values ('a3000000-0000-4000-8000-00000000000a', 'Sem permissão') $$,
  '42501', null,
  'Profissional (sem roles_edit) não cria perfil'
);
update public.roles set name = 'Renomeado' where name = 'Profissional';
delete from public.role_permissions where permission_key = 'sales.create';
reset role;
set local request.jwt.claims = '';
select is(
  (select count(*)::int from public.roles
    where organization_id = 'a3000000-0000-4000-8000-00000000000a' and name = 'Profissional'),
  1,
  'Profissional (sem roles_edit) não renomeia perfil'
);
select is(
  (select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.organization_id = 'a3000000-0000-4000-8000-00000000000a' and r.name = 'Profissional'
      and rp.permission_key = 'sales.create'),
  1,
  'Profissional (sem roles_edit) não apaga permissão de perfil'
);

-- ===========================================================================
-- Escrita pelo Administrador(a) de A (u1): cruzada, dependências, alcance, nível
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ insert into public.roles (organization_id, name)
     values ('b3000000-0000-4000-8000-00000000000b', 'Invasor') $$,
  '42501', null,
  'Administrador(a) de A não cria perfil em B'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3b000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a', 'leads.create') $$,
  '23503', null,
  'perfil de B com organization_id de A: recusado pela FK composta'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3b000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-00000000000b', 'leads.create') $$,
  '42501', null,
  'Administrador(a) de A não concede permissão em perfil de B'
);
select is(
  (select count(*)::int from public.roles where id = '3b000000-0000-4000-8000-000000000001'),
  0,
  'Administrador(a) de A nem enxerga o perfil de B'
);

select lives_ok(
  $$ insert into public.roles (id, organization_id, name, description)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a',
             'Recepção', 'Atende o balcão') $$,
  'Administrador(a) de A cria perfil em A'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'patients.finance_edit') $$,
  'P0L05', 'permission_dependency',
  'patients.finance_edit sem patients.finance_view: permission_dependency'
);
select lives_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'patients.finance_edit'),
            ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'patients.finance_view') $$,
  'dependente e dependência no mesmo comando: aceito (checagem no fim do comando)'
);
select throws_ok(
  $$ delete from public.role_permissions
      where role_id = '3a000000-0000-4000-8000-000000000003' and permission_key = 'patients.finance_view' $$,
  'P0L05', 'permission_dependency',
  'tirar patients.finance_view com patients.finance_edit ativo: permission_dependency'
);
select lives_ok(
  $$ delete from public.role_permissions
      where role_id = '3a000000-0000-4000-8000-000000000003'
        and permission_key in ('patients.finance_view', 'patients.finance_edit') $$,
  'tirar dependente e dependência juntos: aceito'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'agenda.view', 'own'),
            ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'agenda.create', 'team') $$,
  'P0L05', 'permission_dependency',
  'agenda.create team com agenda.view own: permission_dependency (alcance maior que a dependência)'
);
select lives_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'agenda.view', 'team'),
            ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'agenda.create', 'team') $$,
  'agenda.view team + agenda.create team: aceito'
);
select throws_ok(
  $$ update public.role_permissions set scope = 'own'
      where role_id = '3a000000-0000-4000-8000-000000000003' and permission_key = 'agenda.view' $$,
  'P0L05', 'permission_dependency',
  'reduzir agenda.view para own com agenda.create team: permission_dependency'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'agenda.edit') $$,
  '22023', 'invalid_scope',
  'permissão com alcance exige scope'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'leads.view', 'own') $$,
  '22023', 'invalid_scope',
  'permissão sem alcance não aceita scope'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'bogus') $$,
  '22023', 'invalid_level',
  'nível fora da lista: invalid_level'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'none') $$,
  '22023', 'invalid_level',
  'nível none não vira linha (sem linha = sem acesso)'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team') $$,
  '22023', 'invalid_level',
  'permissão com níveis exige level'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key, level)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'leads.view', 'free') $$,
  '22023', 'invalid_level',
  'permissão sem níveis não aceita level'
);
-- Restrita: o perfil protegido tem tudo, então pode conceder.
select lives_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'system.audit_view') $$,
  'Administrador(a) concede system.audit_view (ele tem)'
);
select throws_ok(
  $$ update public.role_permissions set permission_key = 'system.import'
      where role_id = '3a000000-0000-4000-8000-000000000003' and permission_key = 'system.audit_view' $$,
  'P0L02', 'immutable_key',
  'permission_key de uma concessão é imutável'
);
select throws_ok(
  $$ update public.roles set organization_id = 'b3000000-0000-4000-8000-00000000000b'
      where id = '3a000000-0000-4000-8000-000000000003' $$,
  'P0L02', 'immutable_key',
  'perfil não muda de clínica'
);

-- Perfil protegido: nada muda, nem para o Administrador(a).
select throws_ok(
  $$ update public.roles set name = 'Dono' where is_protected $$,
  'P0L07', 'protected_role',
  'Administrador(a) não renomeia o perfil protegido'
);
select throws_ok(
  $$ update public.roles set description = 'x' where is_protected $$,
  'P0L07', 'protected_role',
  'Administrador(a) não altera a descrição do perfil protegido'
);
select throws_ok(
  $$ delete from public.roles where is_protected $$,
  'P0L07', 'protected_role',
  'Administrador(a) não apaga o perfil protegido'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     select id, organization_id, 'leads.view' from public.roles where is_protected $$,
  'P0L07', 'protected_role',
  'Administrador(a) não concede linha ao perfil protegido'
);
select throws_ok(
  $$ update public.roles set is_protected = true where id = '3a000000-0000-4000-8000-000000000003' $$,
  'P0L07', 'protected_role',
  'Administrador(a) não transforma perfil comum em protegido'
);
select throws_ok(
  $$ insert into public.roles (organization_id, name, is_protected)
     values ('a3000000-0000-4000-8000-00000000000a', 'Outro dono', true) $$,
  'P0L07', 'protected_role',
  'Administrador(a) não cria um segundo perfil protegido'
);
-- Apagar perfil comum leva as permissões junto (cascata não esbarra na dependência).
select lives_ok(
  $$ delete from public.roles where id = '3a000000-0000-4000-8000-000000000003' $$,
  'Administrador(a) apaga perfil comum com permissões dependentes'
);
reset role;
set local request.jwt.claims = '';
select is(
  (select count(*)::int from public.role_permissions where role_id = '3a000000-0000-4000-8000-000000000003'),
  0,
  'as permissões do perfil apagado foram junto'
);

-- ===========================================================================
-- Gestor (u5) tem roles_edit mas não é administrador (1.7): não escreve em perfis. A trava
-- das restritas (gatilho, antes da política) continua respondendo a quem não as tem.
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok(
  $$ insert into public.roles (id, organization_id, name)
     values ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'Recepção 2') $$,
  '42501', null,
  'Gestor (com roles_edit, sem ser administrador) não cria perfil'
);
reset role;
set local request.jwt.claims = '';
insert into public.roles (id, organization_id, name)
  values ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'Recepção 2');
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'system.audit_view') $$,
  'P0L06', 'restricted_permission',
  'Gestor sem system.audit_view não a concede: restricted_permission'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a', 'system.audit_view') $$,
  'P0L06', 'restricted_permission',
  'Gestor não concede system.audit_view nem ao próprio perfil'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view'),
            ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'clinic_settings.roles_edit') $$,
  '42501', null,
  'Gestor não concede nem a restrita que ele tem (roles_edit): não é administrador'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'leads.view') $$,
  '42501', null,
  'Gestor não concede permissão comum'
);
reset role;
set local request.jwt.claims = '';
select is(
  (select count(*)::int from public.role_permissions where role_id = '3a000000-0000-4000-8000-000000000004'),
  0,
  'nada do que o Gestor tentou ficou gravado'
);
-- Concessões usadas pelas verificações seguintes (como dono).
insert into public.role_permissions (role_id, organization_id, permission_key)
  values ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'leads.view');

-- ===========================================================================
-- Como postgres (dono): perfil protegido continua intocável; vínculo não aponta para
-- perfil de outra clínica; apagar a clínica leva os perfis junto.
-- ===========================================================================
select throws_ok(
  $$ update public.roles set name = 'Dono'
      where organization_id = 'a3000000-0000-4000-8000-00000000000a' and is_protected $$,
  'P0L07', 'protected_role',
  'postgres não renomeia o perfil protegido'
);
select throws_ok(
  $$ delete from public.roles
      where organization_id = 'a3000000-0000-4000-8000-00000000000a' and is_protected $$,
  'P0L07', 'protected_role',
  'postgres não apaga o perfil protegido'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     select id, organization_id, 'leads.view' from public.roles
      where organization_id = 'a3000000-0000-4000-8000-00000000000a' and is_protected $$,
  'P0L07', 'protected_role',
  'postgres não concede linha ao perfil protegido'
);
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'leads.create'),
            ('3a000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-00000000000a', 'sales.edit') $$,
  'P0L05', 'permission_dependency',
  'postgres também respeita dependência (sales.edit sem sales.view)'
);
select throws_ok(
  $$ update public.role_permissions set role_id = '3a000000-0000-4000-8000-000000000001'
      where role_id = '3a000000-0000-4000-8000-000000000004' and permission_key = 'leads.view' $$,
  'P0L02', 'immutable_key',
  'concessão não muda para outro perfil da mesma clínica (role_id imutável)'
);
select throws_ok(
  $$ update public.memberships set role_id = '3b000000-0000-4000-8000-000000000001'
      where user_id = '30000000-0000-4000-8000-000000000008'
        and organization_id = 'a3000000-0000-4000-8000-00000000000a' $$,
  '23503', null,
  'vínculo de A não aponta para perfil de B (FK composta)'
);
select throws_ok(
  $$ delete from public.roles where organization_id = 'a3000000-0000-4000-8000-00000000000a' and name = 'Gestor' $$,
  '23503', null,
  'perfil em uso por um vínculo não é apagado'
);
select lives_ok(
  $$ delete from public.organizations where id = 'c3000000-0000-4000-8000-00000000000c' $$,
  'apagar a clínica C leva junto os perfis (inclusive o protegido)'
);
select is(
  (select count(*)::int from public.roles where organization_id = 'c3000000-0000-4000-8000-00000000000c'),
  0,
  'nenhum perfil sobra da clínica apagada'
);

-- ===========================================================================
-- Criação de clínica por usuário comum via função security definer (como a 0.10 fará):
-- a semeadura cria o perfil protegido mesmo com quem chama ainda não sendo membro.
-- A senha de semeadura não se forja por GUC nem por escrita direta.
-- ===========================================================================
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('e3000000-0000-4000-8000-00000000000e', 'Clínica E', 'teste-030-e', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo');
create function public.zz_test_030_create_clinic(p_org uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.seed_default_roles(p_org);
end;
$$;
grant execute on function public.zz_test_030_create_clinic(uuid) to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000008","role":"authenticated"}';
select lives_ok(
  $$ select public.zz_test_030_create_clinic('e3000000-0000-4000-8000-00000000000e') $$,
  'função security definer chamada por usuário comum, não membro, cria os perfis padrão'
);
reset role;
set local request.jwt.claims = '';
select results_eq(
  $$ select name, is_protected from public.roles
      where organization_id = 'e3000000-0000-4000-8000-00000000000e' order by name $$,
  $$ values ('Administrador(a)'::text, true), ('Profissional'::text, false) $$,
  'clínica E ganhou Administrador(a) protegido e Profissional'
);
select is_empty(
  $$ select 1 from app.role_seed_tokens $$,
  'a senha de semeadura foi fechada no fim'
);

-- Forjar: u1 (gere perfis em A) liga GUCs à mão e tenta criar perfil protegido.
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('app.seeding_roles', 'b3000000-0000-4000-8000-00000000000b', true);
select throws_ok(
  $$ insert into public.roles (organization_id, name, is_protected)
     values ('b3000000-0000-4000-8000-00000000000b', 'Dono forjado', true) $$,
  '42501', null,
  'GUC forjado não deixa criar perfil protegido em outra clínica'
);
select set_config('app.seeding_roles', 'e3000000-0000-4000-8000-00000000000e', true);
select throws_ok(
  $$ insert into public.roles (organization_id, name, is_protected)
     values ('a3000000-0000-4000-8000-00000000000a', 'Dono forjado', true) $$,
  'P0L07', 'protected_role',
  'GUC forjado não deixa criar perfil protegido nem na própria clínica'
);
select throws_ok(
  $$ insert into app.role_seed_tokens (organization_id, txid)
     values ('a3000000-0000-4000-8000-00000000000a', txid_current()) $$,
  '42501', null,
  'usuário do app não grava a senha de semeadura'
);
select throws_ok(
  $$ select app.is_seeding_roles('a3000000-0000-4000-8000-00000000000a') $$,
  '42501', null,
  'usuário do app não executa app.is_seeding_roles'
);
reset role;
set local request.jwt.claims = '';
select set_config('app.seeding_roles', '', true);

-- Registro de atividades nos perfis.
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.roles' and organization_id = 'a3000000-0000-4000-8000-00000000000a'
             and action = 'insert')
  and exists (select 1 from app.audit_log
               where entity = 'public.role_permissions'
                 and organization_id = 'a3000000-0000-4000-8000-00000000000a' and action = 'delete'),
  'criação de perfil e retirada de permissão vão para o registro de atividades'
);

select * from finish();
rollback;
