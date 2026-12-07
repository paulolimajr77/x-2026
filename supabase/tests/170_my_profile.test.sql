-- Meu perfil (1.8): dados da pessoa, cor na agenda, diretório da clínica e sessões ativas.
-- Isolamento A x B, "só o próprio", registro de atividades e funções que mexem em auth.sessions.
-- Tudo em begin/rollback; UUIDs fixos deste teste.
begin;
select no_plan();

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a1700000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-170-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20),
  ('b1700000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-170-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20);
select app.seed_default_roles('a1700000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1700000-0000-4000-8000-00000000000b');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('17000000-0000-4000-8000-000000000001', 'admin.a@teste170.local', now(), '{}'),
  ('17000000-0000-4000-8000-000000000002', 'prof1.a@teste170.local', now(), '{"full_name":"Meta Um"}'),
  ('17000000-0000-4000-8000-000000000003', 'prof2.a@teste170.local', now(), '{"full_name":"  ","name":"Meta Nome"}'),
  ('17000000-0000-4000-8000-000000000004', 'so.b@teste170.local', now(), '{}'),
  ('17000000-0000-4000-8000-000000000005', 'gestor.a@teste170.local', now(), '{}'),
  ('17000000-0000-4000-8000-000000000006', 'convidado@teste170.local', now(), '{"full_name":"Meta Convidado"}');

insert into public.roles (id, organization_id, name)
  values ('c1700000-0000-4000-8000-000000000001', 'a1700000-0000-4000-8000-00000000000a', 'Gestor');
insert into public.role_permissions (role_id, organization_id, permission_key)
  values ('c1700000-0000-4000-8000-000000000001', 'a1700000-0000-4000-8000-00000000000a', 'clinic_settings.team_view'),
         ('c1700000-0000-4000-8000-000000000001', 'a1700000-0000-4000-8000-00000000000a', 'clinic_settings.team_manage');

-- Um comando por vínculo, na ordem de chegada.
create function pg_temp.add_member(p_n int, p_org text, p_role text, p_status text default 'active')
returns void language sql as $f$
  insert into public.memberships (id, organization_id, user_id, collaborator_type, status, role_id)
  select ('d1700000-0000-4000-8000-00000000000' || p_n)::uuid, r.organization_id,
         ('17000000-0000-4000-8000-00000000000' || p_n)::uuid, 'health_professional', p_status, r.id
    from public.roles r join public.organizations o on o.id = r.organization_id
   where o.slug = p_org and r.name = p_role;
$f$;
select pg_temp.add_member(1, 'teste-170-a', 'Administrador(a)');
select pg_temp.add_member(2, 'teste-170-a', 'Profissional');
select pg_temp.add_member(3, 'teste-170-a', 'Profissional');
select pg_temp.add_member(4, 'teste-170-b', 'Administrador(a)');
select pg_temp.add_member(5, 'teste-170-a', 'Gestor');

-- ===========================================================================
-- Estrutura e privilégios
-- ===========================================================================
select has_table('public', 'user_profiles', 'user_profiles existe');
select hasnt_column('public', 'user_profiles', 'organization_id', 'user_profiles é da pessoa, sem clínica');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.user_profiles'::regclass),
  'user_profiles tem RLS');
select ok(
  not has_table_privilege('anon', 'public.user_profiles', 'SELECT')
  and has_table_privilege('authenticated', 'public.user_profiles', 'SELECT, INSERT, UPDATE')
  and not has_table_privilege('authenticated', 'public.user_profiles', 'DELETE'),
  'user_profiles: authenticated lê e grava (a RLS decide), não apaga; anon nada');
select ok(
  not has_function_privilege('anon', 'public.set_my_membership_prefs(uuid,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.team_set_professional_info(uuid,uuid,text,text,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.org_directory(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.my_sessions()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.end_my_session(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.my_sessions()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.end_my_session(uuid)', 'EXECUTE'),
  'funções novas: authenticated executa, anon não');
select ok(
  not has_function_privilege('authenticated', 'app.next_agenda_color(uuid)', 'EXECUTE'),
  'app.next_agenda_color não é chamada pelo app');

-- ===========================================================================
-- Cor na agenda
-- ===========================================================================
select results_eq(
  $$ select agenda_color from public.memberships
      where organization_id = 'a1700000-0000-4000-8000-00000000000a' order by id $$,
  $$ values ('petrol'), ('blue'), ('terracotta'), ('wine') $$,
  'cada vínculo novo ganha a cor menos usada; o 2º profissional difere do 1º');
select is(
  (select agenda_color from public.memberships where id = 'd1700000-0000-4000-8000-000000000004'),
  'petrol', 'a cor vale por clínica: B começa do início');
select is(
  (select agenda_default_view from public.memberships where id = 'd1700000-0000-4000-8000-000000000001'),
  'auto', 'visão inicial padrão: auto');
select throws_ok(
  $$ update public.memberships set agenda_color = 'violet' where id = 'd1700000-0000-4000-8000-000000000002' $$,
  '23514', null, 'violet viola o check (reservado à IA)');
select throws_ok(
  $$ update public.memberships set agenda_default_view = 'year' where id = 'd1700000-0000-4000-8000-000000000002' $$,
  '23514', null, 'visão desconhecida viola o check');
select throws_ok(
  $$ update public.memberships set council = repeat('x', 41) where id = 'd1700000-0000-4000-8000-000000000002' $$,
  '23514', null, 'conselho com mais de 40 recusado');
select lives_ok(
  $$ update public.memberships set agenda_color = 'petrol' where id = 'd1700000-0000-4000-8000-000000000002' $$,
  'repetir cor é aceito');
-- em uso agora: petrol 2, terracotta 1, wine 1: a primeira livre é blue
select is(app.next_agenda_color('a1700000-0000-4000-8000-00000000000a'), 'blue',
  'next_agenda_color: a menos usada, na ordem da lista');
update public.memberships set status = 'inactive' where id = 'd1700000-0000-4000-8000-000000000003';
update public.memberships set agenda_color = 'blue' where id = 'd1700000-0000-4000-8000-000000000005';
select is(app.next_agenda_color('a1700000-0000-4000-8000-00000000000a'), 'terracotta',
  'vínculo inativo não conta para a cor');
update public.memberships set status = 'active' where id = 'd1700000-0000-4000-8000-000000000003';

-- ===========================================================================
-- user_profiles: só o próprio
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select lives_ok(
  $$ insert into public.user_profiles (user_id, full_name, preferred_name, tax_id, phone_e164)
     values ('17000000-0000-4000-8000-000000000002', 'Joana Silva', 'Jô', '123456789', '+351912345678') $$,
  'a pessoa cria o próprio perfil');
select lives_ok(
  $$ update public.user_profiles set city = 'Lisboa' where user_id = '17000000-0000-4000-8000-000000000002' $$,
  'e altera o próprio perfil');
select throws_ok(
  $$ insert into public.user_profiles (user_id, full_name) values ('17000000-0000-4000-8000-000000000003', 'Forjado') $$,
  '42501', null, 'não cria perfil em nome de outra pessoa');
select throws_ok(
  $$ update public.user_profiles set full_name = '' where user_id = '17000000-0000-4000-8000-000000000002' $$,
  '23514', null, 'nome completo vazio recusado');
select throws_ok(
  $$ update public.user_profiles set user_id = '17000000-0000-4000-8000-000000000003'
      where user_id = '17000000-0000-4000-8000-000000000002' $$,
  'P0L02', 'immutable_key', 'não troca o dono da linha');
select throws_ok(
  $$ delete from public.user_profiles where user_id = '17000000-0000-4000-8000-000000000002' $$,
  '42501', null, 'perfil não se apaga pela API');

-- Y (administrador da MESMA clínica) não lê nem altera o perfil de X
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is_empty(
  $$ select user_id from public.user_profiles where user_id = '17000000-0000-4000-8000-000000000002' $$,
  'outro usuário da mesma clínica não lê o perfil');
select is_empty(
  $$ update public.user_profiles set full_name = 'Invadido'
      where user_id = '17000000-0000-4000-8000-000000000002' returning user_id $$,
  'nem altera');
select is_empty(
  $$ select id from app.audit_log where entity = 'public.user_profiles' $$,
  'o registro do perfil da pessoa não aparece para nenhuma clínica');
reset role;

select is(
  (select count(*)::int from app.audit_log
    where entity = 'public.user_profiles' and action = 'insert'
      and organization_id is null
      and entity_id = '17000000-0000-4000-8000-000000000002'
      and actor_user_id = '17000000-0000-4000-8000-000000000002'),
  1, 'criar o perfil gera registro: sem clínica, entidade = a pessoa, ator = ela');
select is(
  (select count(*)::int from app.audit_log
    where entity = 'public.user_profiles' and action = 'update'
      and organization_id is null
      and entity_id = '17000000-0000-4000-8000-000000000002'
      and 'city' = any (changed_fields)),
  1, 'alterar o perfil gera registro com o campo mudado');
select is(
  (select full_name from public.user_profiles where user_id = '17000000-0000-4000-8000-000000000002'),
  'Joana Silva', 'o perfil continua como a pessoa deixou');

-- ===========================================================================
-- org_directory
-- ===========================================================================
-- textos vazios, e um convidado que já tem perfil próprio
insert into public.user_profiles (user_id, full_name, preferred_name) values
  ('17000000-0000-4000-8000-000000000005', 'Gestora Completa', ''),
  ('17000000-0000-4000-8000-000000000006', 'Nome Particular', 'Apelido');
select pg_temp.add_member(6, 'teste-170-a', 'Profissional', 'invited');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select throws_ok(
  $$ select * from public.org_directory('a1700000-0000-4000-8000-00000000000a') $$,
  '42501', 'not_member', 'membro só de B não lê o diretório de A');
select throws_ok(
  $$ select * from public.org_directory(null) $$,
  '42501', 'not_member', 'diretório sem clínica recusado');
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000006","role":"authenticated"}', true);
select throws_ok(
  $$ select * from public.org_directory('a1700000-0000-4000-8000-00000000000a') $$,
  '42501', 'not_member', 'convidado que não aceitou ainda não é membro ativo');
-- Quem tem "Ver equipe" (o Administrador) vê todos, inclusive o convite.
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select results_eq(
  $$ select user_id::text, display_name from public.org_directory('a1700000-0000-4000-8000-00000000000a') order by 1 $$,
  $$ values
    ('17000000-0000-4000-8000-000000000001', 'admin.a'),
    ('17000000-0000-4000-8000-000000000002', 'Jô'),
    ('17000000-0000-4000-8000-000000000003', 'Meta Nome'),
    ('17000000-0000-4000-8000-000000000005', 'Gestora Completa'),
    ('17000000-0000-4000-8000-000000000006', 'convidado') $$,
  'nome: preferido, completo, metadado, e-mail; de convidado, só a parte do e-mail');
-- Sem "Ver equipe" (1.32-J2): nada de parte do e-mail nem convite pendente.
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select results_eq(
  $$ select user_id::text, display_name from public.org_directory('a1700000-0000-4000-8000-00000000000a') order by 1 $$,
  $$ values
    ('17000000-0000-4000-8000-000000000001', null::text),
    ('17000000-0000-4000-8000-000000000002', 'Jô'),
    ('17000000-0000-4000-8000-000000000003', 'Meta Nome'),
    ('17000000-0000-4000-8000-000000000005', 'Gestora Completa') $$,
  'sem Ver equipe: colega sem nome fica sem nome (não sai o e-mail) e o convite não aparece');
select is(
  (select agenda_color from public.org_directory('a1700000-0000-4000-8000-00000000000a')
    where user_id = '17000000-0000-4000-8000-000000000002'),
  'petrol', 'o diretório traz a cor');

-- ===========================================================================
-- team_list prefere user_profiles.full_name
-- ===========================================================================
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  (select full_name from public.team_list('a1700000-0000-4000-8000-00000000000a')
    where user_id = '17000000-0000-4000-8000-000000000002'),
  'Joana Silva', 'team_list prefere o nome do perfil ao metadado');
select is(
  (select full_name from public.team_list('a1700000-0000-4000-8000-00000000000a')
    where user_id = '17000000-0000-4000-8000-000000000003'),
  null, 'sem perfil nem metadado full_name, continua nulo');
select is(
  (select full_name from public.team_list('a1700000-0000-4000-8000-00000000000a')
    where user_id = '17000000-0000-4000-8000-000000000006'),
  'Meta Convidado', 'team_list não mostra o perfil de quem só foi convidado');

-- ===========================================================================
-- set_my_membership_prefs: só o próprio vínculo
-- ===========================================================================
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select lives_ok(
  $$ select public.set_my_membership_prefs('a1700000-0000-4000-8000-00000000000a', 'green', null) $$,
  'muda a própria cor');
select lives_ok(
  $$ select public.set_my_membership_prefs('a1700000-0000-4000-8000-00000000000a', null, 'week') $$,
  'muda a própria visão sem mexer na cor');
select results_eq(
  $$ select id::text, agenda_color, agenda_default_view from public.memberships
      where organization_id = 'a1700000-0000-4000-8000-00000000000a'
        and (agenda_color = 'green' or agenda_default_view <> 'auto') $$,
  $$ values ('d1700000-0000-4000-8000-000000000002', 'green', 'week') $$,
  'só o próprio vínculo mudou');
select throws_ok(
  $$ select public.set_my_membership_prefs('a1700000-0000-4000-8000-00000000000a', 'violet', null) $$,
  '22023', 'invalid_value', 'cor inválida recusada');
select throws_ok(
  $$ select public.set_my_membership_prefs('a1700000-0000-4000-8000-00000000000a', null, 'year') $$,
  '22023', 'invalid_value', 'visão inválida recusada');
select throws_ok(
  $$ select public.set_my_membership_prefs('b1700000-0000-4000-8000-00000000000b', 'green', null) $$,
  '42501', 'not_member', 'não mexe em clínica onde não está');

-- ===========================================================================
-- team_set_professional_info
-- ===========================================================================
select throws_ok(
  $$ select public.team_set_professional_info('a1700000-0000-4000-8000-00000000000a',
       'd1700000-0000-4000-8000-000000000002', 'CRP', '1', 'x', 'blue') $$,
  '42501', 'forbidden', 'sem ser Administrador não define dados profissionais (nem os próprios)');
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
select throws_ok(
  $$ select public.team_set_professional_info('a1700000-0000-4000-8000-00000000000a',
       'd1700000-0000-4000-8000-000000000001', 'CRP', '1', 'x', 'blue') $$,
  '42501', 'forbidden', 'gestor (team_manage) não edita o administrador: só o Administrador gerencia');
select throws_ok(
  $$ select public.team_set_professional_info('a1700000-0000-4000-8000-00000000000a',
       'd1700000-0000-4000-8000-000000000002', 'CRP', '1', 'x', 'blue') $$,
  '42501', 'forbidden', 'gestor (team_manage) não edita dados profissionais de ninguém');
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$ select public.team_set_professional_info('a1700000-0000-4000-8000-00000000000a',
       'd1700000-0000-4000-8000-000000000004', 'CRP', '1', 'x', 'blue') $$,
  '22023', 'not_found', 'vínculo de outra clínica não é encontrado');
select throws_ok(
  $$ select public.team_set_professional_info('b1700000-0000-4000-8000-00000000000b',
       'd1700000-0000-4000-8000-000000000004', 'CRP', '1', 'x', 'blue') $$,
  '42501', 'forbidden', 'administrador de A não manda em B');
select lives_ok(
  $$ select public.team_set_professional_info('a1700000-0000-4000-8000-00000000000a',
       'd1700000-0000-4000-8000-000000000002', '  CRP ', '06/123', 'Psicologia', 'blue') $$,
  'administrador define os dados profissionais');
select results_eq(
  $$ select council, council_number, specialty, agenda_color from public.memberships
      where id = 'd1700000-0000-4000-8000-000000000002' $$,
  $$ values ('CRP', '06/123', 'Psicologia', 'blue') $$,
  'dados gravados e aparados');
select lives_ok(
  $$ select public.team_set_professional_info('a1700000-0000-4000-8000-00000000000a',
       'd1700000-0000-4000-8000-000000000002', ' ', null, null, null) $$,
  'vazio apaga os textos e cor nula mantém');
select results_eq(
  $$ select council, council_number, specialty, agenda_color from public.memberships
      where id = 'd1700000-0000-4000-8000-000000000002' $$,
  $$ values (null::text, null::text, null::text, 'blue') $$,
  'textos nulos, cor mantida');
select throws_ok(
  $$ select public.team_set_professional_info('a1700000-0000-4000-8000-00000000000a',
       'd1700000-0000-4000-8000-000000000002', repeat('x', 41), null, null, null) $$,
  '22023', 'invalid_value', 'conselho longo recusado');
select throws_ok(
  $$ select public.team_set_professional_info('a1700000-0000-4000-8000-00000000000a',
       'd1700000-0000-4000-8000-000000000002', null, null, null, 'violet') $$,
  '22023', 'invalid_value', 'cor inválida recusada');
reset role;
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.memberships' and action = 'update'
             and organization_id = 'a1700000-0000-4000-8000-00000000000a'
             and entity_id = 'd1700000-0000-4000-8000-000000000002'
             and 'council' = any (changed_fields)),
  'mudança dos dados profissionais fica no registro da clínica');

-- ===========================================================================
-- Sessões ativas
-- ===========================================================================
insert into auth.sessions (id, user_id, created_at, updated_at, user_agent, ip) values
  ('e1700000-0000-4000-8000-000000000001', '17000000-0000-4000-8000-000000000002', now() - interval '1 day', now(), 'UA atual', '10.0.0.1'),
  ('e1700000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-000000000002', now() - interval '2 day', now() - interval '1 day', 'UA outro', '10.0.0.2'),
  ('e1700000-0000-4000-8000-000000000004', '17000000-0000-4000-8000-000000000004', now(), now(), 'UA de B', '10.0.0.4');
insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
  values ('e1700000-0000-4000-8000-000000000003', '17000000-0000-4000-8000-000000000002',
          now() - interval '1 day', now(), now() - interval '1 minute');
-- parada há mais de 168 h (05) e criada há muito mas renovada agora (06)
insert into auth.sessions (id, user_id, created_at, updated_at)
  values ('e1700000-0000-4000-8000-000000000005', '17000000-0000-4000-8000-000000000002',
          now() - interval '20 day', now() - interval '169 hours');
insert into auth.sessions (id, user_id, created_at, updated_at, refreshed_at, user_agent, ip)
  values ('e1700000-0000-4000-8000-000000000006', '17000000-0000-4000-8000-000000000002',
          now() - interval '30 day', now() - interval '30 day',
          (now() - interval '3 day') at time zone 'UTC', 'UA renovada', '10.0.0.6');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"17000000-0000-4000-8000-000000000002","role":"authenticated","session_id":"e1700000-0000-4000-8000-000000000001"}', true);
select results_eq(
  $$ select id::text, user_agent, ip, is_current from public.my_sessions() $$,
  $$ values
    ('e1700000-0000-4000-8000-000000000001', 'UA atual', '10.0.0.1', true),
    ('e1700000-0000-4000-8000-000000000002', 'UA outro', '10.0.0.2', false),
    ('e1700000-0000-4000-8000-000000000006', 'UA renovada', '10.0.0.6', false) $$,
  'my_sessions: só as próprias, não vencidas nem paradas há mais de 168 h; a atual primeiro');
select lives_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000004') $$,
  'pedir para encerrar sessão de outra pessoa não dá erro nem revela nada');
select throws_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000001') $$,
  '22023', 'cannot_end_current', 'a sessão atual não se encerra por aqui');
select lives_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000002') $$,
  'encerra outra sessão própria');
reset role;
select is(
  (select count(*)::int from auth.sessions where id = 'e1700000-0000-4000-8000-000000000004'),
  1, 'a sessão da outra pessoa continua lá');
select is(
  (select count(*)::int from auth.sessions where id = 'e1700000-0000-4000-8000-000000000001'),
  1, 'a sessão atual continua lá');
select is(
  (select count(*)::int from auth.sessions where id = 'e1700000-0000-4000-8000-000000000002'),
  0, 'a sessão encerrada saiu');
select results_eq(
  $$ select organization_id::text, actor_user_id::text from app.audit_log
      where action = 'session_ended' $$,
  $$ values ('a1700000-0000-4000-8000-00000000000a', '17000000-0000-4000-8000-000000000002') $$,
  'session_ended registrado uma vez (só o que encerrou de fato), na clínica da pessoa');

-- ---------------------------------------------------------------------------
-- O token de uma sessão que já não vale não lista nem encerra nada.
-- ---------------------------------------------------------------------------
create function pg_temp.claims(p_user int, p_session text, p_aal text default 'aal1')
returns text language sql as $f$
  select set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', '17000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', p_aal,
    'session_id', 'e1700000-0000-4000-8000-00000000000' || p_session))::text, true);
$f$;
grant execute on function pg_temp.claims(int, text, text) to authenticated;
set local role authenticated;
select pg_temp.claims(4, '4');
select results_eq(
  $$ select id::text, is_current from public.my_sessions() $$,
  $$ values ('e1700000-0000-4000-8000-000000000004', true) $$,
  'outra pessoa vê só a dela');
select pg_temp.claims(2, null);
select throws_ok($$ select * from public.my_sessions() $$,
  '42501', 'session_not_active', 'sem session_id no token: recusado');
select throws_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000006') $$,
  '42501', 'session_not_active', 'sem session_id não encerra');
select pg_temp.claims(2, '2');
select throws_ok($$ select * from public.my_sessions() $$,
  '42501', 'session_not_active', 'sessão já encerrada não lista');
select throws_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000001') $$,
  '42501', 'session_not_active', 'sessão já encerrada não derruba as outras');
select pg_temp.claims(2, '4');
select throws_ok($$ select * from public.my_sessions() $$,
  '42501', 'session_not_active', 'session_id de outra pessoa não vale');
select pg_temp.claims(2, '3');
select throws_ok($$ select * from public.my_sessions() $$,
  '42501', 'session_not_active', 'sessão vencida não vale');
select pg_temp.claims(2, '5');
select throws_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000006') $$,
  '42501', 'session_not_active', 'sessão parada há mais de 168 h não vale');
reset role;
select is(
  (select count(*)::int from auth.sessions
    where id in ('e1700000-0000-4000-8000-000000000001', 'e1700000-0000-4000-8000-000000000006')),
  2, 'nada foi encerrado pelas recusas');

-- Quem tem segundo fator verificado só encerra com a sessão em aal2.
insert into auth.mfa_factors (id, user_id, factor_type, status, friendly_name, created_at, updated_at, secret)
  values (gen_random_uuid(), '17000000-0000-4000-8000-000000000002', 'totp', 'verified', 't', now(), now(), 'x');
set local role authenticated;
select pg_temp.claims(2, '1');
select throws_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000006') $$,
  '42501', 'mfa_required', 'com fator verificado, aal1 não encerra');
select pg_temp.claims(2, '1', 'aal2');
select lives_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000006') $$,
  'em aal2 encerra');
reset role;
select is(
  (select count(*)::int from auth.sessions where id = 'e1700000-0000-4000-8000-000000000006'),
  0, 'a sessão saiu');
set local role authenticated;
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$ select * from public.my_sessions() $$, '42501', 'not_authenticated', 'sem usuário: recusado');
select throws_ok(
  $$ select public.end_my_session('e1700000-0000-4000-8000-000000000004') $$,
  '42501', 'not_authenticated', 'sem usuário não encerra nada');
reset role;
select lives_ok(
  $$ select public.log_auth_event('session_ended', null, '{}'::jsonb, '17000000-0000-4000-8000-000000000002') $$,
  'log_auth_event aceita session_ended');

-- Limite de tentativas da troca de senha: o mesmo mecanismo dos pedidos de e-mail, 5 por hora.
select is(
  (select count(*) filter (where ok)::int
     from (select public.allow_email_request(repeat('7', 64), 'password_check') as ok
             from generate_series(1, 7)) t),
  5, 'password_check: 5 tentativas por hora');
select is(
  (select count(*) filter (where ok)::int
     from (select public.allow_email_request(repeat('8', 64), 'recovery') as ok
             from generate_series(1, 7)) t),
  3, 'os pedidos de e-mail continuam em 3 por hora');

-- Apagar a conta leva o perfil junto.
delete from public.memberships where user_id = '17000000-0000-4000-8000-000000000006';
delete from auth.users where id = '17000000-0000-4000-8000-000000000006';
select is(
  (select count(*)::int from public.user_profiles where user_id = '17000000-0000-4000-8000-000000000006'),
  0, 'perfil sai junto com a conta');

select * from finish();
rollback;
