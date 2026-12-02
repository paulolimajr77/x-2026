-- E-mail da plataforma (1.5a): configuração do Resend só para administrador da plataforma com
-- MFA, segredo cifrado que nunca volta ao navegador, limite de pedidos por e-mail e os novos
-- eventos de acesso. Tudo em begin/rollback.
begin;
select plan(40);

insert into app.audit_secret (id, secret) values (true, 'segredo-falso-do-teste-145-0123456789')
  on conflict (id) do update set secret = excluded.secret;

create function pg_temp.b64url(p jsonb) returns text language sql as $$
  select rtrim(translate(replace(encode(convert_to(p::text, 'utf8'), 'base64'), E'\n', ''), '+/', '-_'), '=')
$$;
create function pg_temp.signed_headers(p jsonb) returns text language sql as $$
  select json_build_object(
    'x-audit-context', pg_temp.b64url(p),
    'x-audit-signature', encode(extensions.hmac(pg_temp.b64url(p), 'segredo-falso-do-teste-145-0123456789', 'sha256'), 'hex')
  )::text
$$;

insert into auth.users (id, email) values
  ('14500000-0000-4000-8000-000000000001', 'plataforma@teste145.local'),
  ('14500000-0000-4000-8000-000000000002', 'comum@teste145.local');
insert into public.platform_admins (user_id, reason)
  values ('14500000-0000-4000-8000-000000000001', 'teste 145');

-- ===========================================================================
-- Privilégios
-- ===========================================================================
select ok(
  not has_table_privilege('authenticated', 'app.platform_email_settings', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('anon', 'app.platform_email_settings', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('service_role', 'app.platform_email_settings', 'SELECT, INSERT, UPDATE, DELETE'),
  'ninguém do app lê nem escreve app.platform_email_settings direto'
);
select ok(
  not has_table_privilege('authenticated', 'app.email_requests', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('anon', 'app.email_requests', 'SELECT, INSERT, UPDATE, DELETE'),
  'ninguém do app lê nem escreve app.email_requests direto'
);
select ok(
  not has_function_privilege('authenticated', 'public.email_settings_for_send()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.email_settings_for_send()', 'EXECUTE')
  and has_function_privilege('service_role', 'public.email_settings_for_send()', 'EXECUTE'),
  'email_settings_for_send: só service_role executa'
);
select ok(
  not has_function_privilege('authenticated', 'public.allow_email_request(text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.allow_email_request(text,text)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.allow_email_request(text,text)', 'EXECUTE'),
  'allow_email_request: só service_role executa'
);
select ok(
  not has_function_privilege('anon', 'public.platform_get_email_settings()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.platform_get_email_settings()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.platform_set_email_settings(text,text,text,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.platform_set_email_settings(text,text,text,text,text)', 'EXECUTE'),
  'platform_get/set_email_settings: sem anon; authenticated confere por dentro'
);
select ok(
  pg_get_function_result('public.platform_get_email_settings()'::regprocedure) not ilike '%cipher%'
  and pg_get_function_result('public.platform_get_email_settings()'::regprocedure) ilike '%api_key_last4%',
  'platform_get_email_settings não tem coluna com o texto cifrado'
);

-- ===========================================================================
-- Quem não pode
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '14500000-0000-4000-8000-000000000002', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(
  $$ select * from public.platform_get_email_settings() $$,
  '42501', 'platform_admin_required', 'usuário comum (aal2) não lê a configuração'
);
select throws_ok(
  $$ select public.platform_set_email_settings('v1.a.b.c', 'abcd', 'a@teste145.local', 'X', null) $$,
  '42501', 'platform_admin_required', 'usuário comum não grava a configuração'
);
select set_config('request.jwt.claims', json_build_object('sub', '14500000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select * from public.platform_get_email_settings() $$,
  '42501', 'platform_admin_required', 'administrador com aal1 não lê a configuração'
);
select throws_ok(
  $$ select public.platform_set_email_settings('v1.a.b.c', 'abcd', 'a@teste145.local', 'X', null) $$,
  '42501', 'platform_admin_required', 'administrador com aal1 não grava a configuração'
);
select throws_ok(
  $$ select * from app.platform_email_settings $$,
  '42501', null, 'authenticated não lê a tabela direto'
);
select throws_ok(
  $$ select * from public.email_settings_for_send() $$,
  '42501', null, 'authenticated não executa email_settings_for_send'
);
select throws_ok(
  $$ select public.allow_email_request('00', 'recovery') $$,
  '42501', null, 'authenticated não executa allow_email_request'
);
reset role;

-- ===========================================================================
-- Administrador com MFA grava e lê
-- ===========================================================================
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object(
  'origin', 'support', 'sub', '14500000-0000-4000-8000-000000000001',
  'exp', extract(epoch from now())::bigint + 60)), true);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '14500000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);

select is((select count(*)::int from public.platform_get_email_settings()), 0,
  'sem configuração: a leitura não devolve linha');

select lives_ok(
  $$ select public.platform_set_email_settings('v1.aaa.bbb.SEGREDO', 'abcd', 'suporte@teste145.local', 'Clinic AI', 'resp@teste145.local') $$,
  'administrador com aal2 grava a configuração'
);
select is((select api_key_last4 from public.platform_get_email_settings()), 'abcd', 'a leitura devolve só o final da chave');
select is((select from_email from public.platform_get_email_settings()), 'suporte@teste145.local', 'a leitura devolve o remetente');
select is((select provider from public.platform_get_email_settings()), 'resend', 'provedor padrão resend');

-- Cifrado nulo mantém a chave atual e muda o resto.
select lives_ok(
  $$ select public.platform_set_email_settings(null, null, 'outro@teste145.local', 'Outro', null) $$,
  'texto cifrado nulo mantém a chave atual'
);
select is((select api_key_last4 from public.platform_get_email_settings()), 'abcd', 'o final da chave continua o mesmo');
select is((select from_email from public.platform_get_email_settings()), 'outro@teste145.local', 'o remetente mudou');

select throws_ok(
  $$ select public.platform_set_email_settings(null, null, 'sem-arroba', 'X', null) $$,
  '22023', 'invalid_email', 'remetente inválido é recusado'
);
select throws_ok(
  $$ select public.platform_set_email_settings('texto-puro-sem-formato', 'abcd', 'a@teste145.local', 'X', null) $$,
  '22023', 'invalid_key', 'chave que não vem cifrada (sem v1.) é recusada'
);
select throws_ok(
  $$ select public.platform_set_email_settings('v1.a.b.c', null, 'a@teste145.local', 'X', null) $$,
  '22023', 'invalid_key', 'chave nova sem o final é recusada'
);
reset role;

-- O registro de atividades: origem support, clínica nula, sem o segredo.
select is(
  (select count(*)::int from app.audit_log
    where entity = 'app.platform_email_settings' and action = 'update'
      and organization_id is null and origin = 'support'),
  2,
  'cada gravação foi registrada com origem support e clínica nula'
);
select is(
  (select count(*)::int from app.audit_log l where l::text like '%SEGREDO%'),
  0,
  'o texto cifrado nunca aparece no registro de atividades'
);

-- ===========================================================================
-- service_role lê o texto cifrado para enviar
-- ===========================================================================
set local role service_role;
select is((select api_key_ciphertext from public.email_settings_for_send()), 'v1.aaa.bbb.SEGREDO',
  'service_role recebe o texto cifrado para enviar');
select is((select from_email from public.email_settings_for_send()), 'outro@teste145.local',
  'e o remetente');

-- Limite: no máximo 3 por e-mail, por hora e por tipo.
select is(public.allow_email_request(repeat('a', 64), 'recovery'), true, '1ª solicitação passa');
select is(public.allow_email_request(repeat('a', 64), 'recovery'), true, '2ª solicitação passa');
select is(public.allow_email_request(repeat('a', 64), 'recovery'), true, '3ª solicitação passa');
select is(public.allow_email_request(repeat('a', 64), 'recovery'), false, '4ª solicitação na mesma hora é negada');
select is(public.allow_email_request(repeat('a', 64), 'invite'), true, 'outro tipo tem contagem própria');
select is(public.allow_email_request(repeat('b', 64), 'recovery'), true, 'outro e-mail tem contagem própria');
reset role;

update app.email_requests set requested_at = now() - interval '2 hours' where email_sha256 = repeat('a', 64);
set local role service_role;
select is(public.allow_email_request(repeat('a', 64), 'recovery'), true, 'passada a hora, volta a permitir');
select throws_ok(
  $$ select public.allow_email_request('nao-e-hash', 'recovery') $$,
  '22023', 'invalid_request', 'hash que não é sha256 em hexadecimal é recusado'
);

-- Novos eventos de acesso.
select lives_ok(
  $$ select public.log_auth_event('password_reset_requested', 'plataforma@teste145.local', '{}'::jsonb) $$,
  'log_auth_event aceita password_reset_requested'
);
select lives_ok(
  $$ select public.log_auth_event('password_changed', null, '{}'::jsonb, '14500000-0000-4000-8000-000000000001') $$,
  'log_auth_event aceita password_changed'
);
select lives_ok(
  $$ select public.log_auth_event('invite_accepted', null, '{}'::jsonb, '14500000-0000-4000-8000-000000000001') $$,
  'log_auth_event aceita invite_accepted'
);
select throws_ok(
  $$ select public.log_auth_event('qualquer_coisa', null, '{}'::jsonb) $$,
  '22023', 'invalid_action', 'ação desconhecida continua recusada'
);
reset role;

select * from finish();
rollback;
