-- Equipe (1.6): limite de usuários no banco, tipo de colaborador, último administrador,
-- permissão na clínica certa, perfil de outra clínica, ninguém dá o que não tem e isolamento A x B.
-- Tudo em begin/rollback; UUIDs fixos deste teste.
-- A concorrência (dois convites na última vaga) é testada em tests/e2e/team.spec.ts, porque
-- precisa de duas transações de verdade.
begin;
select plan(94);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A (max_users 2) e B
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a1500000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-150-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b1500000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-150-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
select app.seed_default_roles('a1500000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1500000-0000-4000-8000-00000000000b');
-- 1.7b: este teste liga o "Profissional" a vínculos administrativos; o público é testado no 165.
update public.roles set audience = 'both'
 where name = 'Profissional'
   and organization_id in ('a1500000-0000-4000-8000-00000000000a', 'b1500000-0000-4000-8000-00000000000b');

insert into auth.users (id, email, email_confirmed_at) values
  ('15000000-0000-4000-8000-000000000001', 'admin.a@teste150.local', now()),
  ('15000000-0000-4000-8000-000000000002', 'prof.a@teste150.local', now()),
  ('15000000-0000-4000-8000-000000000003', 'admin.b@teste150.local', now()),
  ('15000000-0000-4000-8000-000000000004', 'admin2.a@teste150.local', now()),
  ('15000000-0000-4000-8000-000000000005', 'gestor.a@teste150.local', now()),
  ('15000000-0000-4000-8000-000000000006', 'novo.a@teste150.local', now()),
  ('15000000-0000-4000-8000-000000000007', 'pendente@teste150.local', null),
  ('15000000-0000-4000-8000-000000000008', 'plataforma@teste150.local', now()),
  ('15000000-0000-4000-8000-000000000009', 'gestorown@teste150.local', now()),
  ('15000000-0000-4000-8000-00000000000a', 'alvo@teste150.local', now());
insert into public.platform_admins (user_id, reason)
  values ('15000000-0000-4000-8000-000000000008', 'teste 150');

-- Perfil "Gestor" da clínica A: só equipe (ver e gerenciar).
insert into public.roles (id, organization_id, name)
  values ('c1500000-0000-4000-8000-000000000001', 'a1500000-0000-4000-8000-00000000000a', 'Gestor');
insert into public.role_permissions (role_id, organization_id, permission_key)
  values ('c1500000-0000-4000-8000-000000000001', 'a1500000-0000-4000-8000-00000000000a', 'clinic_settings.team_view'),
         ('c1500000-0000-4000-8000-000000000001', 'a1500000-0000-4000-8000-00000000000a', 'clinic_settings.team_manage');

-- A tem 2 vagas: administrador e profissional. (Cria o vínculo do gestor depois, com max 3.)
insert into public.memberships (id, organization_id, user_id, collaborator_type, status, role_id)
select v.id, v.org, v.usr, v.ctype, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('d1500000-0000-4000-8000-000000000001'::uuid, 'a1500000-0000-4000-8000-00000000000a'::uuid, '15000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'Administrador(a)'),
    ('d1500000-0000-4000-8000-000000000002'::uuid, 'a1500000-0000-4000-8000-00000000000a'::uuid, '15000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'Profissional'),
    ('d1500000-0000-4000-8000-000000000003'::uuid, 'b1500000-0000-4000-8000-00000000000b'::uuid, '15000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'Administrador(a)')
  ) as v(id, org, usr, ctype, role_name);

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select col_not_null('public', 'organizations', 'max_users', 'organizations.max_users é obrigatório');
select is((select max_users from public.organizations where slug = 'teste-150-a'), 2, 'padrão de max_users = 2');
select throws_ok(
  $$ update public.organizations set max_users = 0 where slug = 'teste-150-a' $$,
  '23514', null, 'max_users 0 recusado');
select throws_ok(
  $$ update public.organizations set max_users = 501 where slug = 'teste-150-a' $$,
  '23514', null, 'max_users 501 recusado');
select has_column('public', 'memberships', 'invited_at', 'memberships.invited_at existe');
select has_column('public', 'memberships', 'invited_by', 'memberships.invited_by existe');
select has_column('public', 'memberships', 'invite_message', 'memberships.invite_message existe');
select has_column('public', 'memberships', 'deactivated_at', 'memberships.deactivated_at existe');
select ok(
  (select count(*) = 2 from pg_trigger
    where tgrelid = 'public.memberships'::regclass
      and tgname in ('zz_guard_membership_limit', 'zz_guard_last_admin')),
  'os dois gatilhos de guarda estão em memberships'
);
select hasnt_function('public', 'team_add_invited', array['uuid','uuid','uuid','text','text','text'],
  'team_add_invited não aceita mais uuid de usuário vindo do cliente');
select has_function('public', 'team_add_invited', array['uuid','text','uuid','text','text','text'],
  'team_add_invited recebe o e-mail');
select ok(
  not has_function_privilege('anon', 'public.team_add_invited(uuid,text,uuid,text,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.team_add_invited(uuid,text,uuid,text,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.team_list(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.platform_set_max_users(uuid,integer)', 'EXECUTE'),
  'funções team_* e platform_set_max_users: sem anon'
);
select ok(
  not has_table_privilege('authenticated', 'public.memberships', 'INSERT, UPDATE, DELETE')
  and not has_table_privilege('authenticated', 'public.organizations', 'UPDATE'),
  'authenticated não escreve em memberships nem em organizations direto'
);

-- ===========================================================================
-- Limite: A tem 2 ativos e max_users 2
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);

select results_eq(
  $$ select used, max from public.team_usage('a1500000-0000-4000-8000-00000000000a') $$,
  $$ values (2, 2) $$,
  'team_usage: 2 de 2 em uso');
select throws_ok(
  $$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local') $$,
  'P0L20', 'user_limit_reached', 'team_check_invite: clínica cheia recusa');
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'health_professional', 'Fisio', null) $$,
  'P0L20', 'user_limit_reached', 'team_add_invited: com 2 ativos e max 2, recusa');

-- Inativar libera a vaga: vínculo inativo não conta.
select lives_ok(
  $$ select public.team_set_status('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000002', 'inactive') $$,
  'inativar o profissional');
select results_eq(
  $$ select used, max from public.team_usage('a1500000-0000-4000-8000-00000000000a') $$,
  $$ values (1, 2) $$,
  'inativo não conta: 1 de 2');
select is(
  (select deactivated_at is not null from public.memberships where id = 'd1500000-0000-4000-8000-000000000002'),
  true, 'inativar anota deactivated_at');

-- Convites: tipos de resposta
select is(public.team_check_invite('a1500000-0000-4000-8000-00000000000a', '  Novo.A@Teste150.local '),
  'existing_user', 'e-mail de quem já tem conta confirmada = existing_user (sem diferenciar caixa)');
select is(public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'ninguem@teste150.local'),
  'new_user', 'e-mail sem conta = new_user');
select is(public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'pendente@teste150.local'),
  'new_user', 'conta que nunca aceitou convite = new_user (novo link de convite)');
select throws_ok(
  $$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'prof.a@teste150.local') $$,
  '23505', 'already_member', 'quem já é da equipe (mesmo inativo) = already_member');
select throws_ok(
  $$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'isto nao e email') $$,
  '22023', 'invalid_email', 'e-mail inválido');

-- Limite de consultas (enumeração): 3 por e-mail por hora e 30 por clínica por hora
select lives_ok($$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'limite@teste150.local') $$, 'consulta 1 do mesmo e-mail');
select lives_ok($$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'limite@teste150.local') $$, 'consulta 2 do mesmo e-mail');
select lives_ok($$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'LIMITE@teste150.local') $$, 'consulta 3 do mesmo e-mail (sem diferenciar caixa)');
select throws_ok(
  $$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'limite@teste150.local') $$,
  'P0L22', 'rate_limited', 'a 4ª consulta do mesmo e-mail na hora = rate_limited');
select throws_ok(
  $$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'em.massa' || g || '@teste150.local')
       from generate_series(1, 60) g $$,
  'P0L22', 'rate_limited', 'varrer e-mails em laço estoura o teto da clínica = rate_limited');

-- Convite de verdade: ocupa a vaga
select lives_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'health_professional', ' Fisioterapeuta ', ' Bem-vinda! ') $$,
  'team_add_invited cria o vínculo');
select results_eq(
  $$ select status, collaborator_type, job_title, invite_message, invited_by, invited_at is not null
       from public.memberships where user_id = '15000000-0000-4000-8000-000000000006' $$,
  $$ values ('invited', 'health_professional', 'Fisioterapeuta', 'Bem-vinda!', '15000000-0000-4000-8000-000000000001'::uuid, true) $$,
  'vínculo nasce invited, com tipo, cargo, mensagem e quem convidou');
select results_eq(
  $$ select used, max from public.team_usage('a1500000-0000-4000-8000-00000000000a') $$,
  $$ values (2, 2) $$,
  'convidado ocupa vaga: 2 de 2');
select throws_ok(
  $$ select public.team_set_status('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000002', 'active') $$,
  'P0L20', 'user_limit_reached', 'reativar o inativo com a clínica cheia recusa');
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'health_professional', null, null) $$,
  'P0L20', 'user_limit_reached', 'clínica cheia: convidar de novo também recusa pelo limite');

-- Reenvio: só para vínculo 'invited'
select results_eq(
  $$ select email, kind, message from public.team_invite_target('a1500000-0000-4000-8000-00000000000a',
       (select id from public.memberships where user_id = '15000000-0000-4000-8000-000000000006')) $$,
  $$ values ('novo.a@teste150.local', 'existing_user', 'Bem-vinda!') $$,
  'team_invite_target devolve e-mail, tipo de link e mensagem do convite');
select throws_ok(
  $$ select * from public.team_invite_target('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000001') $$,
  '22023', 'not_invited', 'reenviar convite de quem já é ativo = not_invited');
select lives_ok(
  $$ select public.team_touch_invite('a1500000-0000-4000-8000-00000000000a',
       (select id from public.memberships where user_id = '15000000-0000-4000-8000-000000000006')) $$,
  'team_touch_invite atualiza invited_at');

-- Cancelar convite libera a vaga
select lives_ok(
  $$ select public.team_cancel_invite('a1500000-0000-4000-8000-00000000000a',
       (select id from public.memberships where user_id = '15000000-0000-4000-8000-000000000006')) $$,
  'cancelar convite');
select results_eq(
  $$ select used, max from public.team_usage('a1500000-0000-4000-8000-00000000000a') $$,
  $$ values (1, 2) $$,
  'cancelar libera a vaga: 1 de 2');
select throws_ok(
  $$ select public.team_cancel_invite('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000001') $$,
  '22023', 'not_invited', 'cancelar convite de quem é ativo = not_invited (não apaga ninguém)');

-- Validações de valor
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'dono', null, null) $$,
  '22023', 'invalid_value', 'tipo de colaborador desconhecido');
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null, repeat('x', 281)) $$,
  '22023', 'invalid_value', 'mensagem com mais de 280 caracteres');
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', repeat('x', 61), null) $$,
  '22023', 'invalid_value', 'cargo com mais de 60 caracteres');
select is(
  public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'inexistente@teste150.local',
    (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
    'administrative', null, null),
  null::uuid, 'e-mail sem conta = null (sem erro, para contar no limite)');

-- Perfil de outra clínica
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'b1500000-0000-4000-8000-00000000000b' and name = 'Profissional'),
       'administrative', null, null) $$,
  '22023', 'invalid_role', 'perfil da clínica B ao convidar para A = invalid_role');
select throws_ok(
  $$ select public.team_update_member('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000002',
       (select id from public.roles where organization_id = 'b1500000-0000-4000-8000-00000000000b' and name = 'Profissional'),
       'administrative', null) $$,
  '22023', 'invalid_role', 'trocar para perfil da clínica B = invalid_role');

-- A si mesmo
select throws_ok(
  $$ select public.team_set_status('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000001', 'inactive') $$,
  '22023', 'cannot_deactivate_self', 'inativar a si mesmo');

-- Lista
select results_eq(
  $$ select email, role_name, collaborator_type, status from public.team_list('a1500000-0000-4000-8000-00000000000a') $$,
  $$ values ('admin.a@teste150.local', 'Administrador(a)', 'administrative', 'active'),
            ('prof.a@teste150.local', 'Profissional', 'health_professional', 'inactive') $$,
  'team_list devolve só a equipe de A, ativos antes de inativos');

-- Editar
select lives_ok(
  $$ select public.team_update_member('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000002',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', 'Recepção') $$,
  'team_update_member');
select results_eq(
  $$ select collaborator_type, job_title from public.memberships where id = 'd1500000-0000-4000-8000-000000000002' $$,
  $$ values ('administrative', 'Recepção') $$,
  'tipo e cargo mudaram');

-- ===========================================================================
-- Quem não pode
-- ===========================================================================
-- Profissional (sem team_view nem team_manage), ativo de novo para o teste
reset role;
update public.organizations set max_users = 5 where slug = 'teste-150-a';
update public.memberships set status = 'active', deactivated_at = null where id = 'd1500000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000002', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null, null) $$,
  '42501', 'forbidden', 'Profissional: team_add_invited = forbidden');
select throws_ok(
  $$ select public.team_check_invite('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local') $$,
  '42501', 'forbidden', 'Profissional: team_check_invite = forbidden');
select throws_ok(
  $$ select * from public.team_list('a1500000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'Profissional: team_list = forbidden');
select throws_ok(
  $$ select public.team_set_status('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000001', 'inactive') $$,
  '42501', 'forbidden', 'Profissional: team_set_status = forbidden');
select throws_ok(
  $$ select public.team_update_member('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000002',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Administrador(a)'),
       'administrative', null) $$,
  '42501', 'forbidden', 'Profissional não se promove a administrador');
select throws_ok(
  $$ select public.platform_set_max_users('a1500000-0000-4000-8000-00000000000a', 500) $$,
  '42501', 'platform_admin_required', 'Profissional não muda o limite do plano');
select throws_ok(
  $$ insert into public.memberships (organization_id, user_id, collaborator_type, status)
       values ('a1500000-0000-4000-8000-00000000000a', '15000000-0000-4000-8000-000000000006', 'administrative', 'active') $$,
  '42501', null, 'Profissional não escreve em memberships direto');

-- Usuário de B x clínica A
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000003', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select * from public.team_list('a1500000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'administrador de B: team_list(A) = forbidden');
select throws_ok(
  $$ select * from public.team_usage('a1500000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'administrador de B: team_usage(A) = forbidden');
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null, null) $$,
  '42501', 'forbidden', 'administrador de B: team_add_invited(A) = forbidden');
select throws_ok(
  $$ select public.team_set_status('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000002', 'inactive') $$,
  '42501', 'forbidden', 'administrador de B: team_set_status(A) = forbidden');
-- Com a PRÓPRIA clínica no parâmetro, mas o id do vínculo de A: não acha, não mexe.
select throws_ok(
  $$ select public.team_set_status('b1500000-0000-4000-8000-00000000000b', 'd1500000-0000-4000-8000-000000000002', 'inactive') $$,
  '22023', 'not_found', 'vínculo de A com a clínica B no parâmetro = not_found');
select throws_ok(
  $$ select public.team_cancel_invite('b1500000-0000-4000-8000-00000000000b', 'd1500000-0000-4000-8000-000000000002') $$,
  '22023', 'not_invited', 'cancelar com id de A na clínica B não acha nada');
select throws_ok(
  $$ select public.team_update_member('b1500000-0000-4000-8000-00000000000b', 'd1500000-0000-4000-8000-000000000002',
       (select id from public.roles where organization_id = 'b1500000-0000-4000-8000-00000000000b' and name = 'Profissional'),
       'administrative', null) $$,
  '22023', 'not_found', 'editar vínculo de A pela clínica B = not_found');
reset role;
select is((select status from public.memberships where id = 'd1500000-0000-4000-8000-000000000002'),
  'active', 'o vínculo de A continua intacto depois das tentativas de B');

-- ===========================================================================
-- Ninguém dá o que não tem: Gestor (só equipe)
-- ===========================================================================
insert into public.memberships (id, organization_id, user_id, collaborator_type, status, role_id)
values ('d1500000-0000-4000-8000-000000000005', 'a1500000-0000-4000-8000-00000000000a',
        '15000000-0000-4000-8000-000000000005', 'administrative', 'active', 'c1500000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000005', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Administrador(a)'),
       'administrative', null, null) $$,
  '42501', 'forbidden', 'Gestor (team_manage) não convida: só o Administrador gerencia a equipe');
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null, null) $$,
  '42501', 'forbidden', 'Gestor (team_manage) não entrega perfil nenhum: forbidden');
select throws_ok(
  $$ select public.team_set_status('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000001', 'inactive') $$,
  '42501', 'forbidden', 'Gestor (team_manage) não inativa um administrador');
-- O convite do teste passa a ser feito pelo Administrador (antes era o Gestor).
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select lives_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'novo.a@teste150.local',
       'c1500000-0000-4000-8000-000000000001', 'administrative', null, null) $$,
  'Administrador convida para um perfil comum');
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'prof.a@teste150.local',
       'c1500000-0000-4000-8000-000000000001', 'administrative', null, null) $$,
  '23505', 'already_member', 'convidar quem já tem vínculo (mesmo inativo) = already_member');
reset role;

-- ===========================================================================
-- Último administrador (vale até para postgres: gatilho)
-- ===========================================================================
update public.organizations set max_users = 10 where slug = 'teste-150-a';
insert into public.memberships (id, organization_id, user_id, collaborator_type, status, role_id)
values ('d1500000-0000-4000-8000-000000000004', 'a1500000-0000-4000-8000-00000000000a',
        '15000000-0000-4000-8000-000000000004', 'administrative', 'active',
        (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and is_protected));

-- Com dois administradores, um pode sair.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000004', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select lives_ok(
  $$ select public.team_set_status('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000001', 'inactive') $$,
  'com 2 administradores, inativar um deles funciona');
reset role;
select throws_ok(
  $$ update public.memberships set status = 'inactive' where id = 'd1500000-0000-4000-8000-000000000004' $$,
  'P0L21', 'last_admin', 'inativar o último administrador ativo = last_admin');
select throws_ok(
  $$ update public.memberships set role_id = (select id from public.roles
       where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional')
     where id = 'd1500000-0000-4000-8000-000000000004' $$,
  'P0L21', 'last_admin', 'trocar o perfil do último administrador = last_admin');
select throws_ok(
  $$ update public.memberships set status = 'invited' where id = 'd1500000-0000-4000-8000-000000000004' $$,
  'P0L21', 'last_admin', 'voltar o último administrador a convidado = last_admin');
select lives_ok(
  $$ update public.memberships set job_title = 'Diretora' where id = 'd1500000-0000-4000-8000-000000000004' $$,
  'mudar o cargo do último administrador é permitido');

-- Reativar o primeiro e depois o segundo pode sair pelo perfil
update public.memberships set status = 'active' where id = 'd1500000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select lives_ok(
  $$ select public.team_update_member('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000004',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null) $$,
  'rebaixar o 2º administrador com outro ainda ativo funciona');

-- ===========================================================================
-- Convidado ativa o PRÓPRIO convite; o limite não o barra (a vaga já era dele)
-- ===========================================================================
reset role;
update public.organizations set max_users = 5 where slug = 'teste-150-a';
update public.memberships set status = 'inactive' where id in ('d1500000-0000-4000-8000-000000000004', 'd1500000-0000-4000-8000-000000000005');
select is((select count(*)::int from public.memberships
            where organization_id = 'a1500000-0000-4000-8000-00000000000a' and status in ('active', 'invited')),
  3, 'A tem 3 em uso (administrador, profissional e o convidado do Gestor)');
update public.organizations set max_users = 3 where slug = 'teste-150-a';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000006', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.activate_my_invitation('a1500000-0000-4000-8000-00000000000a'), 1, 'o convidado ativa o próprio vínculo com a clínica no limite');

-- ===========================================================================
-- Plataforma: máximo de usuários
-- ===========================================================================
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000008', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select public.platform_set_max_users('a1500000-0000-4000-8000-00000000000a', 10) $$,
  '42501', 'platform_admin_required', 'administrador da plataforma sem MFA (aal1) não muda o limite');
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000008', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(
  $$ select public.platform_set_max_users('a1500000-0000-4000-8000-00000000000a', 10) $$,
  'administrador da plataforma com MFA muda o limite');
select results_eq(
  $$ select used, max from public.platform_clinic_usage('a1500000-0000-4000-8000-00000000000a') $$,
  $$ values (3, 10) $$,
  'platform_clinic_usage');
select throws_ok(
  $$ select public.platform_set_max_users('a1500000-0000-4000-8000-00000000000a', 2) $$,
  '22023', 'below_current_usage', 'não baixa o limite abaixo de quem já está na equipe');
select throws_ok(
  $$ select public.platform_set_max_users('a1500000-0000-4000-8000-00000000000a', 0) $$,
  '22023', 'invalid_max_users', 'limite 0 recusado');
select throws_ok(
  $$ select public.platform_set_max_users('a1500000-0000-4000-8000-00000000000a', 501) $$,
  '22023', 'invalid_max_users', 'limite 501 recusado');
reset role;
select is((select max_users from public.organizations where slug = 'teste-150-a'), 10, 'max_users virou 10');

-- ===========================================================================
-- Escopo, nível e hierarquia (ninguém dá o que não tem, nem mais largo, nem mais alto)
-- ===========================================================================
reset role;
select set_config('request.jwt.claims', '', true); -- postgres sem sessão de usuário
update public.organizations set max_users = 20 where slug = 'teste-150-a';
insert into public.roles (id, organization_id, name) values
  ('c1500000-0000-4000-8000-000000000002', 'a1500000-0000-4000-8000-00000000000a', 'GestorOwn'),
  ('c1500000-0000-4000-8000-000000000003', 'a1500000-0000-4000-8000-00000000000a', 'AgendaTeam'),
  ('c1500000-0000-4000-8000-000000000004', 'a1500000-0000-4000-8000-00000000000a', 'AgendaOwn'),
  ('c1500000-0000-4000-8000-000000000005', 'a1500000-0000-4000-8000-00000000000a', 'AgendaFree');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c1500000-0000-4000-8000-000000000002', 'a1500000-0000-4000-8000-00000000000a', 'clinic_settings.team_view', null, null),
  ('c1500000-0000-4000-8000-000000000002', 'a1500000-0000-4000-8000-00000000000a', 'clinic_settings.team_manage', null, null),
  ('c1500000-0000-4000-8000-000000000002', 'a1500000-0000-4000-8000-00000000000a', 'agenda.view', 'own', null),
  ('c1500000-0000-4000-8000-000000000002', 'a1500000-0000-4000-8000-00000000000a', 'agenda.change_status', 'own', 'via_record'),
  ('c1500000-0000-4000-8000-000000000003', 'a1500000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c1500000-0000-4000-8000-000000000004', 'a1500000-0000-4000-8000-00000000000a', 'agenda.view', 'own', null),
  ('c1500000-0000-4000-8000-000000000005', 'a1500000-0000-4000-8000-00000000000a', 'agenda.view', 'own', null),
  ('c1500000-0000-4000-8000-000000000005', 'a1500000-0000-4000-8000-00000000000a', 'agenda.change_status', 'own', 'free');
insert into public.memberships (id, organization_id, user_id, collaborator_type, status, role_id) values
  ('d1500000-0000-4000-8000-000000000009', 'a1500000-0000-4000-8000-00000000000a', '15000000-0000-4000-8000-000000000009', 'administrative', 'active', 'c1500000-0000-4000-8000-000000000002');
-- Convite pendente de um ADMINISTRADOR (feito pelo postgres) e um administrador ativo
insert into public.memberships (id, organization_id, user_id, collaborator_type, status, role_id, invited_at)
values ('d1500000-0000-4000-8000-00000000000b', 'a1500000-0000-4000-8000-00000000000a',
        '15000000-0000-4000-8000-000000000007', 'administrative', 'invited',
        (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and is_protected), now());
update public.memberships set status = 'active' where id = 'd1500000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000009', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'alvo@teste150.local',
       'c1500000-0000-4000-8000-000000000003', 'administrative', null, null) $$,
  '42501', 'forbidden', 'Gestor (team_manage, escopo "own") não entrega perfil nenhum: forbidden');
select throws_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'alvo@teste150.local',
       'c1500000-0000-4000-8000-000000000005', 'administrative', null, null) $$,
  '42501', 'forbidden', 'Gestor (nível "via_record") não entrega perfil nenhum: forbidden');
select throws_ok(
  $$ select public.team_update_member('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-000000000001',
       (select id from public.roles where organization_id = 'a1500000-0000-4000-8000-00000000000a' and is_protected),
       'health_professional', 'Dono') $$,
  '42501', 'forbidden', 'Gestor (team_manage) não edita tipo/cargo de um Administrador');
select throws_ok(
  $$ select public.team_cancel_invite('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-00000000000b') $$,
  '42501', 'forbidden', 'Gestor (team_manage) não cancela convite de um Administrador');
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select lives_ok(
  $$ select public.team_add_invited('a1500000-0000-4000-8000-00000000000a', 'alvo@teste150.local',
       'c1500000-0000-4000-8000-000000000004', 'administrative', null, null) $$,
  'Administrador convida para perfil de escopo "own" e nível menor');

reset role;
select is((select status from public.memberships where id = 'd1500000-0000-4000-8000-00000000000b'), 'invited',
  'o convite do administrador continua lá');
select is((select job_title from public.memberships where id = 'd1500000-0000-4000-8000-000000000001'), null,
  'o cargo do administrador não mudou');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select lives_ok(
  $$ select public.team_cancel_invite('a1500000-0000-4000-8000-00000000000a', 'd1500000-0000-4000-8000-00000000000b') $$,
  'o próprio Administrador cancela esse convite');
select set_config('request.jwt.claims', json_build_object('sub', '15000000-0000-4000-8000-000000000003', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select public.team_cancel_invite('b1500000-0000-4000-8000-00000000000b', 'd1500000-0000-4000-8000-000000000009') $$,
  '22023', 'not_invited', 'administrador de B não cancela vínculo de A pela clínica B');
reset role;

select * from finish();
rollback;
