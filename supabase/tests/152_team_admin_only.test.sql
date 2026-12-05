-- Equipe e perfis só com o Administrador(a) (1.6-fix2): quem tem as chaves antigas team_manage e
-- roles_view (perfil "Recepção") só vê a lista da equipe; convidar, editar e inativar é do
-- Administrador; role_summaries e a leitura de role_permissions idem (cada pessoa ainda lê as
-- linhas do PRÓPRIO perfil); ninguém altera o próprio acesso. Isolamento A x B.
-- Tudo em begin/rollback; UUIDs fixos deste teste.
begin;
select plan(48);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a1520000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-152-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20),
  ('b1520000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-152-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20);
select app.seed_default_roles('a1520000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1520000-0000-4000-8000-00000000000b');
-- 1.7b: este teste liga o "Profissional" a vínculos administrativos; o público é testado no 165.
update public.roles set audience = 'both'
 where name = 'Profissional'
   and organization_id in ('a1520000-0000-4000-8000-00000000000a', 'b1520000-0000-4000-8000-00000000000b');

insert into auth.users (id, email, email_confirmed_at) values
  ('15200000-0000-4000-8000-000000000001', 'admin.a@teste152.local', now()),
  ('15200000-0000-4000-8000-000000000002', 'recepcao.a@teste152.local', now()),
  ('15200000-0000-4000-8000-000000000003', 'alvo.a@teste152.local', now()),
  ('15200000-0000-4000-8000-000000000004', 'admin.b@teste152.local', now()),
  ('15200000-0000-4000-8000-000000000005', 'admin2.a@teste152.local', now()),
  ('15200000-0000-4000-8000-000000000006', 'convidado.a@teste152.local', null),
  ('15200000-0000-4000-8000-000000000007', 'novo.a@teste152.local', now());

-- "Recepção": ver e gerenciar a equipe, ver e editar perfis (as chaves antigas), mais a agenda.
insert into public.roles (id, organization_id, name) values
  ('c1520000-0000-4000-8000-000000000001', 'a1520000-0000-4000-8000-00000000000a', 'Recepção'),
  ('c1520000-0000-4000-8000-00000000000b', 'b1520000-0000-4000-8000-00000000000b', 'Perfil de B');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c1520000-0000-4000-8000-000000000001', 'a1520000-0000-4000-8000-00000000000a', 'clinic_settings.team_view', null),
  ('c1520000-0000-4000-8000-000000000001', 'a1520000-0000-4000-8000-00000000000a', 'clinic_settings.team_manage', null),
  ('c1520000-0000-4000-8000-000000000001', 'a1520000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view', null),
  ('c1520000-0000-4000-8000-000000000001', 'a1520000-0000-4000-8000-00000000000a', 'clinic_settings.roles_edit', null),
  ('c1520000-0000-4000-8000-00000000000b', 'b1520000-0000-4000-8000-00000000000b', 'patients.view', 'team');

insert into public.memberships (id, organization_id, user_id, collaborator_type, status, role_id)
select v.id, v.org, v.usr, v.ctype, v.st,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('d1520000-0000-4000-8000-000000000001'::uuid, 'a1520000-0000-4000-8000-00000000000a'::uuid, '15200000-0000-4000-8000-000000000001'::uuid, 'administrative', 'active',  'Administrador(a)'),
    ('d1520000-0000-4000-8000-000000000002'::uuid, 'a1520000-0000-4000-8000-00000000000a'::uuid, '15200000-0000-4000-8000-000000000002'::uuid, 'administrative', 'active',  'Recepção'),
    ('d1520000-0000-4000-8000-000000000003'::uuid, 'a1520000-0000-4000-8000-00000000000a'::uuid, '15200000-0000-4000-8000-000000000003'::uuid, 'administrative', 'active',  'Profissional'),
    ('d1520000-0000-4000-8000-000000000004'::uuid, 'b1520000-0000-4000-8000-00000000000b'::uuid, '15200000-0000-4000-8000-000000000004'::uuid, 'administrative', 'active',  'Administrador(a)'),
    ('d1520000-0000-4000-8000-000000000005'::uuid, 'a1520000-0000-4000-8000-00000000000a'::uuid, '15200000-0000-4000-8000-000000000005'::uuid, 'administrative', 'active',  'Administrador(a)'),
    ('d1520000-0000-4000-8000-000000000006'::uuid, 'a1520000-0000-4000-8000-00000000000a'::uuid, '15200000-0000-4000-8000-000000000006'::uuid, 'administrative', 'invited', 'Profissional')
  ) as v(id, org, usr, ctype, st, role_name);

create function pg_temp.role_id(p_name text, p_org uuid default 'a1520000-0000-4000-8000-00000000000a')
returns uuid language sql as $$ select id from public.roles where organization_id = p_org and name = p_name $$;
create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '15200000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.role_id(text, uuid), pg_temp.act_as(text) to authenticated;

-- ===========================================================================
-- "Recepção" (team_view + team_manage + roles_view + roles_edit): só enxerga a lista
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('2');

select lives_ok($$ select * from public.team_list('a1520000-0000-4000-8000-00000000000a') $$,
  'Recepção vê a lista da equipe (team_view)');
select lives_ok($$ select * from public.team_usage('a1520000-0000-4000-8000-00000000000a') $$,
  'Recepção vê o uso das vagas (team_view)');
select throws_ok(
  $$ select public.team_update_member('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000003',
       pg_temp.role_id('Profissional'), 'health_professional', 'x') $$,
  '42501', 'forbidden', 'Recepção não edita outro membro');
select throws_ok(
  $$ select public.team_check_invite('a1520000-0000-4000-8000-00000000000a', 'novo.a@teste152.local') $$,
  '42501', 'forbidden', 'Recepção não confere convite');
select throws_ok(
  $$ select public.team_add_invited('a1520000-0000-4000-8000-00000000000a', 'novo.a@teste152.local',
       pg_temp.role_id('Profissional'), 'administrative', null, null) $$,
  '42501', 'forbidden', 'Recepção não convida');
select throws_ok(
  $$ select * from public.team_invite_target('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000006') $$,
  '42501', 'forbidden', 'Recepção não reenvia convite');
select throws_ok(
  $$ select public.team_touch_invite('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000006') $$,
  '42501', 'forbidden', 'Recepção não anota reenvio');
select throws_ok(
  $$ select public.team_cancel_invite('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000006') $$,
  '42501', 'forbidden', 'Recepção não cancela convite');
select throws_ok(
  $$ select public.team_set_status('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000003', 'inactive') $$,
  '42501', 'forbidden', 'Recepção não inativa');
select throws_ok(
  $$ select public.team_set_professional_info('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000003',
       'CRM', '1', 'Clínica', null) $$,
  '42501', 'forbidden', 'Recepção não altera dados profissionais de outro');
select throws_ok(
  $$ select public.team_update_member('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000002',
       pg_temp.role_id('Recepção'), 'health_professional', 'x') $$,
  '42501', 'forbidden', 'Recepção não muda nem o próprio tipo (não gerencia mais)');
select throws_ok(
  $$ select * from public.role_summaries('a1520000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'Recepção não vê o resumo dos perfis (roles_view não vale mais)');

-- role_permissions: só as linhas do PRÓPRIO perfil
select is(
  (select count(*)::int from public.role_permissions where organization_id = 'a1520000-0000-4000-8000-00000000000a'),
  4, 'Recepção lê só as 4 linhas do próprio perfil');
select is(
  (select count(*)::int from public.role_permissions where role_id <> 'c1520000-0000-4000-8000-000000000001'),
  0, 'nenhuma linha de outro perfil, nem de B');
select ok(
  (select count(*) > 0 from public.roles where organization_id = 'a1520000-0000-4000-8000-00000000000a'
      and name in ('Administrador(a)', 'Profissional', 'Recepção')),
  'o nome dos perfis continua legível por membros');
-- menu e avaliação continuam funcionando (security definer)
select is(
  (select count(*)::int from public.my_permissions('a1520000-0000-4000-8000-00000000000a')),
  4, 'my_permissions continua devolvendo as chaves do perfil');
select ok(public.permission_scope('a1520000-0000-4000-8000-00000000000a', 'clinic_settings.team_view') is not null,
  'permission_scope continua funcionando');
select ok(app.has_permission('a1520000-0000-4000-8000-00000000000a', 'clinic_settings.team_view'),
  'has_permission continua funcionando');
-- Escrita direta em role_permissions também não passa
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     values ('c1520000-0000-4000-8000-000000000001', 'a1520000-0000-4000-8000-00000000000a', 'agenda.view', 'team') $$,
  '42501', null, 'Recepção não se dá permissão por insert direto');

-- ===========================================================================
-- Administrador(a) de A
-- ===========================================================================
select pg_temp.act_as('1');

select lives_ok(
  $$ select public.team_check_invite('a1520000-0000-4000-8000-00000000000a', 'novo.a@teste152.local') $$,
  'Administrador confere o convite');
select lives_ok(
  $$ select public.team_add_invited('a1520000-0000-4000-8000-00000000000a', 'novo.a@teste152.local',
       pg_temp.role_id('Profissional'), 'administrative', 'Auxiliar', null) $$,
  'Administrador convida');
select lives_ok(
  $$ select * from public.team_invite_target('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000006') $$,
  'Administrador lê os dados do reenvio');
select lives_ok(
  $$ select public.team_touch_invite('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000006') $$,
  'Administrador anota o reenvio');
select lives_ok(
  $$ select public.team_cancel_invite('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000006') $$,
  'Administrador cancela o convite');
select lives_ok(
  $$ select public.team_update_member('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000003',
       pg_temp.role_id('Recepção'), 'health_professional', 'Dra.') $$,
  'Administrador edita outro membro (perfil e tipo)');
select results_eq(
  $$ select role_id, collaborator_type, job_title from public.memberships where id = 'd1520000-0000-4000-8000-000000000003' $$,
  $$ values (pg_temp.role_id('Recepção'), 'health_professional'::text, 'Dra.'::text) $$,
  'a edição gravou');
select lives_ok(
  $$ select public.team_set_status('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000003', 'inactive') $$,
  'Administrador inativa outro membro');
select lives_ok(
  $$ select public.team_set_status('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000003', 'active') $$,
  'Administrador reativa');
select lives_ok(
  $$ select public.team_set_professional_info('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000003',
       'CRM', '123', 'Clínica geral', null) $$,
  'Administrador grava dados profissionais');
select is(
  (select count(*)::int from public.role_summaries('a1520000-0000-4000-8000-00000000000a')),
  (select count(*)::int from public.roles where organization_id = 'a1520000-0000-4000-8000-00000000000a'),
  'Administrador lê o resumo dos perfis');
select ok(
  (select count(distinct role_id) > 1 from public.role_permissions where organization_id = 'a1520000-0000-4000-8000-00000000000a'),
  'Administrador lê role_permissions de todos os perfis da clínica');

-- Ninguém altera o próprio acesso
select throws_ok(
  $$ select public.team_update_member('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000001',
       pg_temp.role_id('Recepção'), 'administrative', 'x') $$,
  '42501', 'cannot_edit_own_access', 'Administrador não troca o próprio perfil');
select is(
  (select r.name from public.memberships m join public.roles r on r.id = m.role_id
    where m.id = 'd1520000-0000-4000-8000-000000000001'),
  'Administrador(a)', 'o perfil dele ficou como estava');
select lives_ok(
  $$ select public.team_update_member('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000001',
       pg_temp.role_id('Administrador(a)'), 'health_professional', 'Dono e médico') $$,
  'Administrador muda o próprio tipo e o cargo (mantendo o perfil)');
select results_eq(
  $$ select collaborator_type, job_title from public.memberships where id = 'd1520000-0000-4000-8000-000000000001' $$,
  $$ values ('health_professional'::text, 'Dono e médico'::text) $$,
  'o tipo do Administrador gravou');
select throws_ok(
  $$ select public.team_set_status('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000001', 'inactive') $$,
  '22023', 'cannot_deactivate_self', 'continua sem se inativar');
-- o outro Administrador pode ser rebaixado por este; o último não cai (gatilho)
select lives_ok(
  $$ select public.team_update_member('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000005',
       pg_temp.role_id('Profissional'), 'administrative', null) $$,
  'Administrador rebaixa o outro Administrador (sobra ele)');

-- ===========================================================================
-- Isolamento A x B
-- ===========================================================================
select throws_ok(
  $$ select public.team_update_member('b1520000-0000-4000-8000-00000000000b', 'd1520000-0000-4000-8000-000000000004',
       pg_temp.role_id('Perfil de B', 'b1520000-0000-4000-8000-00000000000b'), 'administrative', 'x') $$,
  '42501', 'forbidden', 'Administrador de A não edita membro de B');
select throws_ok(
  $$ select public.team_update_member('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000004',
       pg_temp.role_id('Profissional'), 'administrative', 'x') $$,
  '22023', 'not_found', 'nem pedindo A com o vínculo de B');
select throws_ok(
  $$ select * from public.role_summaries('b1520000-0000-4000-8000-00000000000b') $$,
  '42501', 'forbidden', 'não lê o resumo de B');
select is(
  (select count(*)::int from public.role_permissions where organization_id = 'b1520000-0000-4000-8000-00000000000b'),
  0, 'não lê role_permissions de B');
select throws_ok(
  $$ select public.team_add_invited('b1520000-0000-4000-8000-00000000000b', 'novo.a@teste152.local',
       pg_temp.role_id('Perfil de B', 'b1520000-0000-4000-8000-00000000000b'), 'administrative', null, null) $$,
  '42501', 'forbidden', 'não convida para B');

select pg_temp.act_as('4'); -- Administrador de B
select throws_ok(
  $$ select * from public.role_summaries('a1520000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'B não lê o resumo de A');
select is(
  (select count(*)::int from public.role_permissions where organization_id = 'a1520000-0000-4000-8000-00000000000a'),
  0, 'B não lê role_permissions de A');
select throws_ok(
  $$ select public.team_set_status('a1520000-0000-4000-8000-00000000000a', 'd1520000-0000-4000-8000-000000000003', 'inactive') $$,
  '42501', 'forbidden', 'Administrador de B não inativa membro de A');

-- ===========================================================================
-- Último administrador: a trava do banco continua
-- ===========================================================================
reset role;
select throws_ok(
  $$ update public.memberships set status = 'inactive' where id = 'd1520000-0000-4000-8000-000000000001' $$,
  'P0L21', 'last_admin', 'o último administrador ativo não se inativa');

-- ===========================================================================
-- Estrutura e privilégios mantidos
-- ===========================================================================
select ok(
  not has_function_privilege('anon', 'public.team_update_member(uuid,uuid,uuid,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.team_set_status(uuid,uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.team_add_invited(uuid,text,uuid,text,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.team_update_member(uuid,uuid,uuid,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.role_summaries(uuid)', 'EXECUTE'),
  'privilégios iguais: só authenticated executa');
select ok(
  (select bool_and(p.prosecdef) from pg_proc p
    where p.oid in ('public.team_update_member(uuid,uuid,uuid,text,text)'::regprocedure,
                    'public.team_set_status(uuid,uuid,text)'::regprocedure,
                    'public.role_summaries(uuid)'::regprocedure)),
  'continuam security definer');

select * from finish();
rollback;
