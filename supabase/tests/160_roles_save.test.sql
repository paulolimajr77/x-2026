-- Perfis de acesso (1.7): save_role, delete_role e role_summaries. Só o Administrador(a) da
-- clínica escreve em perfis (nas funções e direto na API), mesmo que outro perfil tenha a
-- antiga clinic_settings.roles_edit. Dependências continuam valendo e há isolamento A x B.
-- Tudo em begin/rollback; UUIDs fixos deste teste.
begin;
select plan(78);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a1600000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-160-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20),
  ('b1600000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-160-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20);
select app.seed_default_roles('a1600000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1600000-0000-4000-8000-00000000000b');

insert into auth.users (id, email, email_confirmed_at) values
  ('16000000-0000-4000-8000-000000000001', 'admin.a@teste160.local', now()),
  ('16000000-0000-4000-8000-000000000002', 'admin.b@teste160.local', now()),
  ('16000000-0000-4000-8000-000000000003', 'gestor.a@teste160.local', now()),
  ('16000000-0000-4000-8000-000000000004', 'leitor.a@teste160.local', now()),
  ('16000000-0000-4000-8000-000000000005', 'dois@teste160.local', now()),
  ('16000000-0000-4000-8000-000000000006', 'prof.a@teste160.local', now()),
  ('16000000-0000-4000-8000-000000000007', 'alvo@teste160.local', now()),
  ('16000000-0000-4000-8000-000000000008', 'admin.a.gestor.b@teste160.local', now()),
  ('16000000-0000-4000-8000-000000000009', 'ex.admin.a@teste160.local', now());

-- Perfis fixos de A (Gestor: ver e editar perfis; Leitor: só ver) e um de B.
insert into public.roles (id, organization_id, name) values
  ('c1600000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-00000000000a', 'Gestor de perfis'),
  ('c1600000-0000-4000-8000-000000000002', 'a1600000-0000-4000-8000-00000000000a', 'Leitor de perfis'),
  ('c1600000-0000-4000-8000-000000000003', 'a1600000-0000-4000-8000-00000000000a', 'Com restrita'),
  ('c1600000-0000-4000-8000-00000000000b', 'b1600000-0000-4000-8000-00000000000b', 'Perfil de B'),
  ('c1600000-0000-4000-8000-00000000000c', 'b1600000-0000-4000-8000-00000000000b', 'Gestor de B');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c1600000-0000-4000-8000-00000000000b', 'b1600000-0000-4000-8000-00000000000b', 'patients.view', 'team');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c1600000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view'),
  ('c1600000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.roles_edit'),
  ('c1600000-0000-4000-8000-000000000002', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view'),
  ('c1600000-0000-4000-8000-000000000003', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.team_view'),
  ('c1600000-0000-4000-8000-000000000003', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.team_manage'),
  ('c1600000-0000-4000-8000-00000000000c', 'b1600000-0000-4000-8000-00000000000b', 'clinic_settings.roles_view'),
  ('c1600000-0000-4000-8000-00000000000c', 'b1600000-0000-4000-8000-00000000000b', 'clinic_settings.roles_edit');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr,
       case when v.role_name = 'Profissional' then 'health_professional' else 'administrative' end, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000001'::uuid, 'Administrador(a)'),
    ('b1600000-0000-4000-8000-00000000000b'::uuid, '16000000-0000-4000-8000-000000000002'::uuid, 'Administrador(a)'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000003'::uuid, 'Gestor de perfis'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000004'::uuid, 'Leitor de perfis'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000005'::uuid, 'Administrador(a)'),
    ('b1600000-0000-4000-8000-00000000000b'::uuid, '16000000-0000-4000-8000-000000000005'::uuid, 'Administrador(a)'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000006'::uuid, 'Profissional'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000008'::uuid, 'Administrador(a)'),
    ('b1600000-0000-4000-8000-00000000000b'::uuid, '16000000-0000-4000-8000-000000000008'::uuid, 'Gestor de B')
  ) as v(org, usr, role_name);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a1600000-0000-4000-8000-00000000000a', '16000000-0000-4000-8000-000000000009',
       'administrative', 'inactive', r.id
  from public.roles r where r.organization_id = 'a1600000-0000-4000-8000-00000000000a' and r.is_protected;

-- Ajudantes do teste: id por nome e retrato das concessões.
create function pg_temp.role_id(p_name text, p_org uuid default 'a1600000-0000-4000-8000-00000000000a')
returns uuid language sql as $$ select id from public.roles where organization_id = p_org and name = p_name $$;
create function pg_temp.grants_of(p_name text)
returns text language sql as $$
  select coalesce(string_agg(
           rp.permission_key || coalesce(':' || rp.scope, '') || coalesce(':' || rp.level, ''),
           ',' order by rp.permission_key), '')
    from public.role_permissions rp
   where rp.role_id = (select id from public.roles
                        where organization_id = 'a1600000-0000-4000-8000-00000000000a' and name = p_name)
$$;
create function pg_temp.save(p_name text, p_grants jsonb, p_new_name text default null)
returns uuid language sql as $$
  select public.save_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id(p_name),
                          coalesce(p_new_name, p_name), null, p_grants, 'both')
$$;
create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '16000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;

-- Função nova não nasce executável por PUBLIC (0.3): libera os ajudantes para o papel do teste.
grant execute on function pg_temp.role_id(text, uuid), pg_temp.grants_of(text),
  pg_temp.save(text, jsonb, text), pg_temp.act_as(text) to authenticated;

-- ===========================================================================
-- Estrutura e privilégios
-- ===========================================================================
select has_function('public', 'save_role', array['uuid','uuid','text','text','jsonb','text'], 'save_role existe');
select has_function('public', 'delete_role', array['uuid','uuid'], 'delete_role existe');
select has_function('public', 'role_summaries', array['uuid'], 'role_summaries existe');
select ok(
  not (select prosecdef from pg_proc where oid = 'public.save_role(uuid,uuid,text,text,jsonb,text)'::regprocedure),
  'save_role é security invoker (RLS e gatilhos valem para quem chama)');
select ok(
  not has_function_privilege('anon', 'public.save_role(uuid,uuid,text,text,jsonb,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.delete_role(uuid,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.role_summaries(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.save_role(uuid,uuid,text,text,jsonb,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.delete_role(uuid,uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.role_summaries(uuid)', 'EXECUTE'),
  'só authenticated executa');
select ok(
  (select count(*) = 2 and bool_and(p.proconfig @> array['search_path=""'])
     from pg_proc p where p.oid in ('app.is_clinic_admin(uuid)'::regprocedure,
                                    'public.is_clinic_admin(uuid)'::regprocedure))
  and (select prosecdef from pg_proc where oid = 'app.is_clinic_admin(uuid)'::regprocedure),
  'is_clinic_admin: security definer no esquema app, search_path vazio');
select ok(
  not has_function_privilege('anon', 'app.is_clinic_admin(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.is_clinic_admin(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'app.is_clinic_admin(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.is_clinic_admin(uuid)', 'EXECUTE'),
  'is_clinic_admin: sem anon');

-- ===========================================================================
-- Criar (administrador de A)
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('1');

select lives_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, '  Recepção ', '  Balcão  ',
       '[{"key":"patients.create"},{"key":"patients.view","scope":"team"},{"key":"agenda.view","scope":"team"}]', 'both') $$,
  'cria "Recepção" (a dependente pode vir antes da dependência)');
select is(pg_temp.grants_of('Recepção'), 'agenda.view:team,patients.create,patients.view:team', '3 linhas');
select results_eq(
  $$ select name, description, is_protected from public.roles
      where id = pg_temp.role_id('Recepção') $$,
  $$ values ('Recepção'::text, 'Balcão'::text, false) $$,
  'nome e descrição aparados');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Quebrado', null,
       '[{"key":"patients.finance_edit"}]', 'both') $$,
  'P0L05', 'permission_dependency', 'dependente sem a dependência');
select is(pg_temp.role_id('Quebrado'), null, 'nada fica pela metade');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Recepção', null, '[]', 'both') $$,
  '23505', 'role_name_taken', 'nome repetido ao criar');
select throws_ok(
  $$ select pg_temp.save('Recepção', '[]', 'Profissional') $$,
  '23505', 'role_name_taken', 'nome repetido ao renomear');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, '   ', null, '[]', 'both') $$,
  '22023', 'invalid_value', 'nome vazio');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, repeat('a', 81), null, '[]', 'both') $$,
  '22023', 'invalid_value', 'nome de 81 letras');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Longa', repeat('a', 281), '[]', 'both') $$,
  '22023', 'invalid_value', 'descrição de 281 letras');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'X', null, '{}', 'both') $$,
  '22023', 'invalid_grants', 'p_grants que não é lista');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'X', null, '[{"key":"nao.existe"}]', 'both') $$,
  '22023', 'invalid_grants', 'chave fora do catálogo');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'X', null,
       '[{"key":"patients.view"},{"key":"patients.view"}]', 'both') $$,
  '22023', 'invalid_grants', 'chave repetida');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'X', null, '[{"key":"agenda.view"}]', 'both') $$,
  '22023', 'invalid_scope', 'alcance obrigatório continua valendo');

-- ===========================================================================
-- Editar: trocas de alcance e nível em chaves dependentes (gatilho roda por comando)
-- ===========================================================================
select lives_ok($$ select pg_temp.save('Recepção', '[
  {"key":"agenda.view","scope":"team"},{"key":"agenda.create","scope":"team"},
  {"key":"agenda.change_status","scope":"team","level":"free"},
  {"key":"patients.records_view","scope":"team"},{"key":"patients.records_edit"},
  {"key":"finance.commissions_view","scope":"team"},{"key":"finance.commissions_create","scope":"team"}]') $$,
  'troca o conjunto inteiro');
select lives_ok($$ select pg_temp.save('Recepção', '[
  {"key":"agenda.view","scope":"own"},{"key":"agenda.create","scope":"own"},
  {"key":"agenda.change_status","scope":"own","level":"via_record"},
  {"key":"patients.records_view","scope":"own"},{"key":"patients.records_edit"},
  {"key":"finance.commissions_view","scope":"own"},{"key":"finance.commissions_create","scope":"own"}]') $$,
  'dependência e dependentes de equipe para próprios, juntas');
select is(pg_temp.grants_of('Recepção'),
  'agenda.change_status:own:via_record,agenda.create:own,agenda.view:own,finance.commissions_create:own,finance.commissions_view:own,patients.records_edit,patients.records_view:own',
  'alcances e nível gravados');
select lives_ok($$ select pg_temp.save('Recepção', '[
  {"key":"agenda.view","scope":"team"},{"key":"agenda.create","scope":"team"},
  {"key":"agenda.change_status","scope":"team","level":"free"},
  {"key":"patients.records_view","scope":"team"},{"key":"patients.records_edit"},
  {"key":"finance.commissions_view","scope":"team"},{"key":"finance.commissions_create","scope":"team"}]') $$,
  'e de volta para a equipe, juntas');
select lives_ok($$ select pg_temp.save('Recepção', '[
  {"key":"agenda.view","scope":"team"},{"key":"agenda.create","scope":"own"},
  {"key":"patients.records_view","scope":"own"},{"key":"patients.records_create"}]') $$,
  'só a dependente estreita; tira e põe no mesmo salvar');
select lives_ok($$ select pg_temp.save('Recepção', '[
  {"key":"agenda.view","scope":"own"},{"key":"agenda.create","scope":"own"},
  {"key":"agenda.edit","scope":"own"},
  {"key":"patients.records_view","scope":"team"},{"key":"patients.records_create"}]') $$,
  'dependência estreita com dependente nova');
select lives_ok($$ select pg_temp.save('Recepção', '[
  {"key":"agenda.view","scope":"team"},{"key":"agenda.create","scope":"own"},
  {"key":"agenda.edit","scope":"own"},
  {"key":"patients.records_view","scope":"team"},{"key":"patients.records_create"}]') $$,
  'só a dependência alarga');
select throws_ok($$ select pg_temp.save('Recepção', '[
  {"key":"agenda.view","scope":"own"},{"key":"agenda.create","scope":"team"}]') $$,
  'P0L05', 'permission_dependency', 'equipe não depende de "só os meus"');
select throws_ok($$ select pg_temp.save('Recepção', '[{"key":"agenda.create","scope":"own"}]') $$,
  'P0L05', 'permission_dependency', 'não se tira a dependência deixando a dependente');
select is(pg_temp.grants_of('Recepção'),
  'agenda.create:own,agenda.edit:own,agenda.view:team,patients.records_create,patients.records_view:team',
  'recusa não muda nada');
select lives_ok($$ select pg_temp.save('Recepção', '[{"key":"patients.view","scope":"team"}]', 'Balcão') $$,
  'tira dependências e dependentes juntas e renomeia');
select is(pg_temp.grants_of('Balcão'), 'patients.view:team', 'só o que ficou');
select lives_ok($$ select pg_temp.save('Balcão', '[]') $$, 'perfil sem nenhum acesso é permitido');

-- ===========================================================================
-- Perfil que já tinha chaves restritas continua salvável sem regravá-las
-- ===========================================================================
select lives_ok($$ select pg_temp.save('Com restrita',
  '[{"key":"clinic_settings.team_view"},{"key":"clinic_settings.team_manage"},{"key":"patients.view","scope":"team"}]') $$,
  'salva perfil que já tinha a restrita');
select is(pg_temp.grants_of('Com restrita'),
  'clinic_settings.team_manage,clinic_settings.team_view,patients.view:team', 'a restrita continua lá');

-- ===========================================================================
-- Só o Administrador(a): a antiga roles_edit não dá mais escrita
-- ===========================================================================
select is(public.is_clinic_admin('a1600000-0000-4000-8000-00000000000a'), true, 'admin de A é admin de A');
select is(public.is_clinic_admin('b1600000-0000-4000-8000-00000000000b'), false, 'admin de A não é admin de B');

select pg_temp.act_as('3'); -- Gestor de perfis: tem roles_view e roles_edit, não é admin
select is(public.is_clinic_admin('a1600000-0000-4000-8000-00000000000a'), false, 'roles_edit não faz administrador');
select throws_ok($$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Do gestor', null, '[]', 'both') $$,
  '42501', 'forbidden', 'com roles_edit não cria');
select throws_ok($$ select pg_temp.save('Balcão', '[{"key":"patients.view"}]') $$,
  '42501', 'forbidden', 'com roles_edit não edita');
select throws_ok($$ select pg_temp.save('Gestor de perfis', '[{"key":"clinic_settings.roles_view"},{"key":"finance.view"}]') $$,
  '42501', 'forbidden', 'nem o próprio perfil');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id('Balcão')) $$,
  '42501', 'forbidden', 'com roles_edit não exclui');
-- Escrita direta pela API.
select throws_ok(
  $$ insert into public.roles (organization_id, name) values ('a1600000-0000-4000-8000-00000000000a', 'Direto') $$,
  '42501', null, 'direto: não cria perfil');
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values (pg_temp.role_id('Gestor de perfis'), 'a1600000-0000-4000-8000-00000000000a', 'finance.view') $$,
  '42501', null, 'direto: não concede permissão a si mesmo');
update public.roles set name = 'Mudado direto' where id = pg_temp.role_id('Balcão');
delete from public.roles where id = pg_temp.role_id('Balcão');
delete from public.role_permissions where role_id = pg_temp.role_id('Gestor de perfis');
reset role;
select isnt(pg_temp.role_id('Balcão'), null, 'direto: não renomeia nem apaga perfil');
select is(pg_temp.grants_of('Gestor de perfis'),
  'clinic_settings.roles_edit,clinic_settings.roles_view', 'direto: não apaga permissão');
set local role authenticated;

select pg_temp.act_as('8'); -- Administrador(a) de A, Gestor (com roles_edit) em B
select throws_ok(
  $$ select public.save_role('b1600000-0000-4000-8000-00000000000b', null, 'Em B', null, '[]', 'both') $$,
  '42501', 'forbidden', 'admin de A sem ser admin de B não cria em B');
select throws_ok(
  $$ select public.delete_role('b1600000-0000-4000-8000-00000000000b', 'c1600000-0000-4000-8000-00000000000b') $$,
  '42501', 'forbidden', 'nem exclui em B');
select throws_ok(
  $$ insert into public.roles (organization_id, name) values ('b1600000-0000-4000-8000-00000000000b', 'Em B direto') $$,
  '42501', null, 'nem cria direto em B');
delete from public.roles where id = 'c1600000-0000-4000-8000-00000000000b';
select is(
  (select count(*)::int from public.roles where id = 'c1600000-0000-4000-8000-00000000000b'), 1,
  'nem apaga direto em B');
select lives_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Criado em A', null, '[]', 'both') $$,
  'mas cria em A, onde é administrador');

select pg_temp.act_as('9'); -- vínculo de administrador INATIVO
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Do ex', null, '[]', 'both') $$,
  '42501', 'forbidden', 'administrador inativo não escreve');

-- ===========================================================================
-- Protegido e exclusão
-- ===========================================================================
select pg_temp.act_as('1');
select throws_ok($$ select pg_temp.save('Administrador(a)', '[]', 'Outro nome') $$,
  'P0L07', 'protected_role', 'perfil protegido não se edita');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id('Administrador(a)')) $$,
  'P0L07', 'protected_role', 'perfil protegido não se exclui');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id('Profissional')) $$,
  'P0L30', 'role_in_use', 'perfil com pessoa ativa');

reset role;
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
values ('a1600000-0000-4000-8000-00000000000a', '16000000-0000-4000-8000-000000000007',
        'administrative', 'invited', pg_temp.role_id('Com restrita'));
set local role authenticated;
select pg_temp.act_as('1');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id('Com restrita')) $$,
  'P0L30', 'role_in_use', 'perfil com pessoa convidada');
reset role;
update public.memberships set status = 'inactive'
 where user_id = '16000000-0000-4000-8000-000000000007';
set local role authenticated;
select pg_temp.act_as('1');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id('Com restrita')) $$,
  'P0L30', 'role_in_use', 'perfil com pessoa inativa');
reset role;
delete from public.memberships where user_id = '16000000-0000-4000-8000-000000000007';
create temp table deleted_role as select pg_temp.role_id('Com restrita') as id;
grant select on deleted_role to authenticated;
set local role authenticated;
select pg_temp.act_as('1');
select lives_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', (select id from deleted_role)) $$,
  'sem vínculo, exclui');
select is(
  (select count(*)::int from public.role_permissions where role_id = (select id from deleted_role))
  + (select count(*)::int from public.roles where id = (select id from deleted_role)),
  0, 'perfil e permissões saíram juntos');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', (select id from deleted_role)) $$,
  '22023', 'role_not_found', 'excluir de novo');

-- ===========================================================================
-- Resumo dos perfis
-- ===========================================================================
select pg_temp.act_as('1');
select lives_ok($$ select pg_temp.save('Balcão',
  '[{"key":"agenda.view","scope":"team"},{"key":"agenda.create","scope":"team"},{"key":"patients.view","scope":"team"},{"key":"patients.create"}]') $$,
  'Balcão com Agenda e Pacientes');
select pg_temp.act_as('4'); -- só roles_view (chave sem efeito desde a 1.6-fix2)
select throws_ok(
  $$ select * from public.role_summaries('a1600000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'roles_view sozinho não vê mais o resumo: só o Administrador');
select pg_temp.act_as('1');
select results_eq(
  $$ select name, is_protected, members, areas_granted
       from public.role_summaries('a1600000-0000-4000-8000-00000000000a')
      where name in ('Administrador(a)', 'Balcão', 'Profissional') $$,
  $$ values ('Administrador(a)'::text, true, 3, 12),
            ('Balcão'::text, false, 0, 2),
            ('Profissional'::text, false, 1, 4) $$,
  'pessoas e áreas por perfil; o protegido vem primeiro e tem as 12');
select is(
  (select count(*)::int from public.role_summaries('a1600000-0000-4000-8000-00000000000a')),
  (select count(*)::int from public.roles where organization_id = 'a1600000-0000-4000-8000-00000000000a'),
  'só os perfis da clínica pedida');
select pg_temp.act_as('4');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Do leitor', null, '[]', 'both') $$,
  '42501', 'forbidden', 'só ver não cria');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id('Balcão')) $$,
  '42501', 'forbidden', 'só ver não exclui');
select pg_temp.act_as('6'); -- Profissional: sem acesso a perfis
select throws_ok(
  $$ select * from public.role_summaries('a1600000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'sem ser Administrador não vê o resumo');

-- ===========================================================================
-- Isolamento A x B
-- ===========================================================================
select pg_temp.act_as('2'); -- administrador de B
select throws_ok(
  $$ select * from public.role_summaries('a1600000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'B não vê o resumo de A');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Invasor', null, '[]', 'both') $$,
  '42501', 'forbidden', 'B não cria em A');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', 'c1600000-0000-4000-8000-000000000002') $$,
  '42501', 'forbidden', 'B não exclui em A');
select throws_ok(
  $$ select public.save_role('b1600000-0000-4000-8000-00000000000b', 'c1600000-0000-4000-8000-000000000002',
       'Tomado', null, '[]', 'both') $$,
  '22023', 'role_not_found', 'B não edita perfil de A passando a própria clínica');

select pg_temp.act_as('5'); -- administrador das duas
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', 'c1600000-0000-4000-8000-00000000000b',
       'Trocado', null, '[]', 'both') $$,
  '22023', 'role_not_found', 'membro de A e B: save_role(A, perfil de B) é recusado');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', 'c1600000-0000-4000-8000-00000000000b') $$,
  '22023', 'role_not_found', 'membro de A e B: delete_role(A, perfil de B) é recusado');
select throws_ok(
  $$ select public.save_role(null, null, 'Sem clínica', null, '[]', 'both') $$,
  '42501', 'forbidden', 'sem clínica');
select results_eq(
  $$ select r.name, rp.permission_key from public.roles r
       join public.role_permissions rp on rp.role_id = r.id
      where r.id = 'c1600000-0000-4000-8000-00000000000b' $$,
  $$ values ('Perfil de B'::text, 'patients.view'::text) $$,
  'o perfil de B ficou como estava');
reset role;
select is(
  (select count(*)::int from public.roles where name in ('Invasor', 'Do leitor', 'Tomado', 'Trocado', 'Do gestor', 'Direto', 'Mudado direto', 'Em B', 'Em B direto', 'Do ex')),
  0, 'nenhuma tentativa recusada deixou perfil');
select ok(
  exists (select 1 from app.audit_log
           where organization_id = 'a1600000-0000-4000-8000-00000000000a'
             and entity = 'public.roles' and actor_user_id = '16000000-0000-4000-8000-000000000001'),
  'as mudanças ficam no registro de atividades, com quem fez');

select * from finish();
rollback;
