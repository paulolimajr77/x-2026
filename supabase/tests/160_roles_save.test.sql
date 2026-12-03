-- Perfis de acesso (1.7): save_role, delete_role e role_summaries. Dependências e restritas
-- continuam valendo (gatilhos da 0.5), isolamento A x B e ninguém tira o próprio acesso.
-- Tudo em begin/rollback; UUIDs fixos deste teste.
begin;
select plan(66);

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
  ('16000000-0000-4000-8000-000000000007', 'alvo@teste160.local', now());

-- Perfis fixos de A (Gestor: ver e editar perfis; Leitor: só ver) e um de B.
insert into public.roles (id, organization_id, name) values
  ('c1600000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-00000000000a', 'Gestor de perfis'),
  ('c1600000-0000-4000-8000-000000000002', 'a1600000-0000-4000-8000-00000000000a', 'Leitor de perfis'),
  ('c1600000-0000-4000-8000-000000000003', 'a1600000-0000-4000-8000-00000000000a', 'Com restrita'),
  ('c1600000-0000-4000-8000-00000000000b', 'b1600000-0000-4000-8000-00000000000b', 'Perfil de B');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c1600000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view'),
  ('c1600000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.roles_edit'),
  ('c1600000-0000-4000-8000-000000000002', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view'),
  ('c1600000-0000-4000-8000-000000000003', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.team_view'),
  ('c1600000-0000-4000-8000-000000000003', 'a1600000-0000-4000-8000-00000000000a', 'clinic_settings.team_manage'),
  ('c1600000-0000-4000-8000-00000000000b', 'b1600000-0000-4000-8000-00000000000b', 'patients.view');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, 'administrative', 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000001'::uuid, 'Administrador(a)'),
    ('b1600000-0000-4000-8000-00000000000b'::uuid, '16000000-0000-4000-8000-000000000002'::uuid, 'Administrador(a)'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000003'::uuid, 'Gestor de perfis'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000004'::uuid, 'Leitor de perfis'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000005'::uuid, 'Administrador(a)'),
    ('b1600000-0000-4000-8000-00000000000b'::uuid, '16000000-0000-4000-8000-000000000005'::uuid, 'Administrador(a)'),
    ('a1600000-0000-4000-8000-00000000000a'::uuid, '16000000-0000-4000-8000-000000000006'::uuid, 'Profissional')
  ) as v(org, usr, role_name);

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
                          coalesce(p_new_name, p_name), null, p_grants)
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
select has_function('public', 'save_role', array['uuid','uuid','text','text','jsonb'], 'save_role existe');
select has_function('public', 'delete_role', array['uuid','uuid'], 'delete_role existe');
select has_function('public', 'role_summaries', array['uuid'], 'role_summaries existe');
select ok(
  not (select prosecdef from pg_proc where oid = 'public.save_role(uuid,uuid,text,text,jsonb)'::regprocedure),
  'save_role é security invoker (RLS e gatilhos valem para quem chama)');
select ok(
  not has_function_privilege('anon', 'public.save_role(uuid,uuid,text,text,jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.delete_role(uuid,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.role_summaries(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.save_role(uuid,uuid,text,text,jsonb)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.delete_role(uuid,uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.role_summaries(uuid)', 'EXECUTE'),
  'só authenticated executa');

-- ===========================================================================
-- Criar (administrador de A)
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('1');

select lives_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, '  Recepção ', '  Balcão  ',
       '[{"key":"patients.create"},{"key":"patients.view"},{"key":"agenda.view","scope":"team"}]') $$,
  'cria "Recepção" (a dependente pode vir antes da dependência)');
select is(pg_temp.grants_of('Recepção'), 'agenda.view:team,patients.create,patients.view', '3 linhas');
select results_eq(
  $$ select name, description, is_protected from public.roles
      where id = pg_temp.role_id('Recepção') $$,
  $$ values ('Recepção'::text, 'Balcão'::text, false) $$,
  'nome e descrição aparados');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Quebrado', null,
       '[{"key":"patients.finance_edit"}]') $$,
  'P0L05', 'permission_dependency', 'dependente sem a dependência');
select is(pg_temp.role_id('Quebrado'), null, 'nada fica pela metade');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Recepção', null, '[]') $$,
  '23505', 'role_name_taken', 'nome repetido ao criar');
select throws_ok(
  $$ select pg_temp.save('Recepção', '[]', 'Profissional') $$,
  '23505', 'role_name_taken', 'nome repetido ao renomear');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, '   ', null, '[]') $$,
  '22023', 'invalid_value', 'nome vazio');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, repeat('a', 81), null, '[]') $$,
  '22023', 'invalid_value', 'nome de 81 letras');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Longa', repeat('a', 281), '[]') $$,
  '22023', 'invalid_value', 'descrição de 281 letras');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'X', null, '{}') $$,
  '22023', 'invalid_grants', 'p_grants que não é lista');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'X', null, '[{"key":"nao.existe"}]') $$,
  '22023', 'invalid_grants', 'chave fora do catálogo');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'X', null,
       '[{"key":"patients.view"},{"key":"patients.view"}]') $$,
  '22023', 'invalid_grants', 'chave repetida');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'X', null, '[{"key":"agenda.view"}]') $$,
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
select lives_ok($$ select pg_temp.save('Recepção', '[{"key":"patients.view"}]', 'Balcão') $$,
  'tira dependências e dependentes juntas e renomeia');
select is(pg_temp.grants_of('Balcão'), 'patients.view', 'só o que ficou');
select lives_ok($$ select pg_temp.save('Balcão', '[]') $$, 'perfil sem nenhum acesso é permitido');

-- ===========================================================================
-- Restritas: quem não tem não concede, mas salva o perfil que já tinha
-- ===========================================================================
select pg_temp.act_as('3'); -- Gestor de perfis: não tem team_manage

select throws_ok($$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Escalada', null,
  '[{"key":"clinic_settings.team_view"},{"key":"clinic_settings.team_manage"}]') $$,
  'P0L06', 'restricted_permission', 'quem não tem team_manage não a concede ao criar');
select throws_ok($$ select pg_temp.save('Balcão',
  '[{"key":"clinic_settings.team_view"},{"key":"clinic_settings.team_manage"}]') $$,
  'P0L06', 'restricted_permission', 'nem ao editar');
select lives_ok($$ select pg_temp.save('Com restrita',
  '[{"key":"clinic_settings.team_view"},{"key":"clinic_settings.team_manage"},{"key":"patients.view"}]') $$,
  'salva perfil que já tinha a restrita, sem mexer nela');
select is(pg_temp.grants_of('Com restrita'),
  'clinic_settings.team_manage,clinic_settings.team_view,patients.view', 'a restrita continua lá');
select lives_ok($$ select pg_temp.save('Com restrita', '[{"key":"clinic_settings.team_view"}]') $$,
  'tirar a restrita é permitido');
select throws_ok($$ select pg_temp.save('Com restrita',
  '[{"key":"clinic_settings.team_view"},{"key":"clinic_settings.team_manage"}]') $$,
  'P0L06', 'restricted_permission', 'e quem não a tem não a devolve');

-- ===========================================================================
-- Ninguém tira o próprio acesso aos perfis
-- ===========================================================================
select throws_ok($$ select pg_temp.save('Gestor de perfis', '[{"key":"clinic_settings.roles_view"}]') $$,
  'P0L31', 'cannot_remove_own_access', 'tirar roles_edit do próprio perfil');
select throws_ok($$ select pg_temp.save('Gestor de perfis', '[]') $$,
  'P0L31', 'cannot_remove_own_access', 'tirar roles_view e roles_edit do próprio perfil');
select lives_ok($$ select pg_temp.save('Gestor de perfis',
  '[{"key":"clinic_settings.roles_view"},{"key":"clinic_settings.roles_edit"},{"key":"patients.view"}]') $$,
  'mudar o resto do próprio perfil é permitido');
select is(pg_temp.grants_of('Gestor de perfis'),
  'clinic_settings.roles_edit,clinic_settings.roles_view,patients.view', 'próprio acesso mantido');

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
select pg_temp.act_as('3');
-- O Gestor de perfis não tem team_view: o vínculo conta mesmo assim.
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id('Com restrita')) $$,
  'P0L30', 'role_in_use', 'perfil com pessoa inativa');
reset role;
delete from public.memberships where user_id = '16000000-0000-4000-8000-000000000007';
create temp table deleted_role as select pg_temp.role_id('Com restrita') as id;
grant select on deleted_role to authenticated;
set local role authenticated;
select pg_temp.act_as('3');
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
  '[{"key":"agenda.view","scope":"team"},{"key":"agenda.create","scope":"team"},{"key":"patients.view"},{"key":"patients.create"}]') $$,
  'Balcão com Agenda e Pacientes');
select pg_temp.act_as('4'); -- só roles_view
select results_eq(
  $$ select name, is_protected, members, areas_granted
       from public.role_summaries('a1600000-0000-4000-8000-00000000000a')
      where name in ('Administrador(a)', 'Balcão', 'Profissional') $$,
  $$ values ('Administrador(a)'::text, true, 2, 12),
            ('Balcão'::text, false, 0, 2),
            ('Profissional'::text, false, 1, 4) $$,
  'pessoas e áreas por perfil; o protegido vem primeiro e tem as 12');
select is(
  (select count(*)::int from public.role_summaries('a1600000-0000-4000-8000-00000000000a')),
  (select count(*)::int from public.roles where organization_id = 'a1600000-0000-4000-8000-00000000000a'),
  'só os perfis da clínica pedida');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Do leitor', null, '[]') $$,
  '42501', 'forbidden', 'só ver não cria');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', pg_temp.role_id('Balcão')) $$,
  '42501', 'forbidden', 'só ver não exclui');
select pg_temp.act_as('6'); -- Profissional: sem acesso a perfis
select throws_ok(
  $$ select * from public.role_summaries('a1600000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'sem roles_view não vê o resumo');

-- ===========================================================================
-- Isolamento A x B
-- ===========================================================================
select pg_temp.act_as('2'); -- administrador de B
select throws_ok(
  $$ select * from public.role_summaries('a1600000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'B não vê o resumo de A');
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', null, 'Invasor', null, '[]') $$,
  '42501', 'forbidden', 'B não cria em A');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', 'c1600000-0000-4000-8000-000000000002') $$,
  '42501', 'forbidden', 'B não exclui em A');
select throws_ok(
  $$ select public.save_role('b1600000-0000-4000-8000-00000000000b', 'c1600000-0000-4000-8000-000000000002',
       'Tomado', null, '[]') $$,
  '22023', 'role_not_found', 'B não edita perfil de A passando a própria clínica');

select pg_temp.act_as('5'); -- administrador das duas
select throws_ok(
  $$ select public.save_role('a1600000-0000-4000-8000-00000000000a', 'c1600000-0000-4000-8000-00000000000b',
       'Trocado', null, '[]') $$,
  '22023', 'role_not_found', 'membro de A e B: save_role(A, perfil de B) é recusado');
select throws_ok(
  $$ select public.delete_role('a1600000-0000-4000-8000-00000000000a', 'c1600000-0000-4000-8000-00000000000b') $$,
  '22023', 'role_not_found', 'membro de A e B: delete_role(A, perfil de B) é recusado');
select throws_ok(
  $$ select public.save_role(null, null, 'Sem clínica', null, '[]') $$,
  '42501', 'forbidden', 'sem clínica');
select results_eq(
  $$ select r.name, rp.permission_key from public.roles r
       join public.role_permissions rp on rp.role_id = r.id
      where r.id = 'c1600000-0000-4000-8000-00000000000b' $$,
  $$ values ('Perfil de B'::text, 'patients.view'::text) $$,
  'o perfil de B ficou como estava');
reset role;
select is(
  (select count(*)::int from public.roles where name in ('Invasor', 'Do leitor', 'Tomado', 'Trocado', 'Escalada')),
  0, 'nenhuma tentativa recusada deixou perfil');
select ok(
  exists (select 1 from app.audit_log
           where organization_id = 'a1600000-0000-4000-8000-00000000000a'
             and actor_user_id = '16000000-0000-4000-8000-000000000003'),
  'as mudanças ficam no registro de atividades, com quem fez');

select * from finish();
rollback;
