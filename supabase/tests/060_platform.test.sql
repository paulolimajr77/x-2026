-- Administração da plataforma (0.10): quem pode, MFA (aal2), criação de clínica, convite do
-- primeiro administrador, módulos e leituras sem dado clínico. Tudo em begin/rollback.
begin;
select plan(48);

insert into app.audit_secret (id, secret) values (true, 'segredo-falso-do-teste-060-0123456789')
  on conflict (id) do update set secret = excluded.secret;

create function pg_temp.b64url(p jsonb) returns text language sql as $$
  select rtrim(translate(replace(encode(convert_to(p::text, 'utf8'), 'base64'), E'\n', ''), '+/', '-_'), '=')
$$;
create function pg_temp.signed_headers(p jsonb) returns text language sql as $$
  select json_build_object(
    'x-audit-context', pg_temp.b64url(p),
    'x-audit-signature', encode(extensions.hmac(pg_temp.b64url(p), 'segredo-falso-do-teste-060-0123456789', 'sha256'), 'hex')
  )::text
$$;

insert into auth.users (id, email) values
  ('60000000-0000-4000-8000-000000000001', 'plataforma@teste060.local'),
  ('60000000-0000-4000-8000-000000000002', 'comum@teste060.local'),
  ('60000000-0000-4000-8000-000000000003', 'novo.admin@teste060.local'),
  ('60000000-0000-4000-8000-000000000004', 'outro@teste060.local');

insert into public.platform_admins (user_id, reason)
  values ('60000000-0000-4000-8000-000000000001', 'teste 060');

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a6000000-0000-4000-8000-00000000000a', 'Clínica Existente', 'teste-060-existente', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo');
insert into public.memberships (organization_id, user_id, collaborator_type, status)
  values ('a6000000-0000-4000-8000-00000000000a', '60000000-0000-4000-8000-000000000002', 'administrative', 'active');

-- Sessão: papel authenticated com JWT (aal1 ou aal2).
-- ===========================================================================
-- Privilégios
-- ===========================================================================
select ok(
  not has_table_privilege('authenticated', 'public.platform_admins', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('anon', 'public.platform_admins', 'SELECT, INSERT, UPDATE, DELETE'),
  'ninguém do app lê nem escreve platform_admins'
);
select ok(
  not has_function_privilege('anon', 'public.platform_create_clinic(text,text,text,text,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.platform_create_clinic(text,text,text,text,text,text)', 'EXECUTE'),
  'anon não executa as funções da plataforma; authenticated sim (a função confere por dentro)'
);

select is(
  (select string_agg(p.proname, ',' order by p.proname)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'platform\_%'
      and (has_function_privilege('anon', p.oid, 'EXECUTE')
           -- exceção: devolve o texto cifrado, é só do servidor (service_role); ver 510
           or (p.proname <> 'platform_ai_credential_secret'
               and not has_function_privilege('authenticated', p.oid, 'EXECUTE'))
           or not p.prosecdef)),
  null,
  'toda função public.platform_* é security definer, sem anon e com authenticated'
);

-- ===========================================================================
-- Estado do administrador
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000002', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.platform_admin_status(), 'none', 'usuário comum: none, mesmo com aal2');
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.platform_admin_status(), 'needs_mfa', 'administrador com aal1: needs_mfa');
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.platform_admin_status(), 'ok', 'administrador com aal2: ok');
reset role;

-- ===========================================================================
-- Quem não pode
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000002', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(
  $$ select public.platform_create_clinic('X Clínica', 'x-clinica', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon') $$,
  '42501', 'platform_admin_required', 'usuário fora de platform_admins não cria clínica'
);
select throws_ok(
  $$ select * from public.platform_list_clinics() $$,
  '42501', 'platform_admin_required', 'usuário comum não lista clínicas'
);
select throws_ok(
  $$ select * from public.platform_list_members('a6000000-0000-4000-8000-00000000000a') $$,
  '42501', 'platform_admin_required', 'usuário comum não lê membros de clínica nenhuma'
);
select throws_ok(
  $$ select public.platform_invite_first_admin('a6000000-0000-4000-8000-00000000000a', 'x@teste060.local') $$,
  '42501', 'platform_admin_required', 'usuário comum não executa platform_invite_first_admin'
);
select throws_ok(
  $$ select public.platform_set_module('a6000000-0000-4000-8000-00000000000a', 'ai_agent', true, 1) $$,
  '42501', 'platform_admin_required', 'usuário comum não executa platform_set_module'
);
select throws_ok(
  $$ select * from public.platform_get_clinic('a6000000-0000-4000-8000-00000000000a') $$,
  '42501', 'platform_admin_required', 'usuário comum não executa platform_get_clinic'
);
select throws_ok(
  $$ select * from public.platform_list_modules('a6000000-0000-4000-8000-00000000000a') $$,
  '42501', 'platform_admin_required', 'usuário comum não executa platform_list_modules'
);
select throws_ok(
  $$ select * from public.platform_clinic_counts() $$,
  '42501', 'platform_admin_required', 'usuário comum não executa platform_clinic_counts'
);
select throws_ok(
  $$ select public.platform_check_invite('a6000000-0000-4000-8000-00000000000a') $$,
  '42501', 'platform_admin_required', 'usuário comum não executa platform_check_invite'
);
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select public.platform_create_clinic('X Clínica', 'x-clinica', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon') $$,
  '42501', 'platform_admin_required', 'administrador com aal1 (sem MFA) não cria clínica'
);
select throws_ok(
  $$ select public.platform_set_module('a6000000-0000-4000-8000-00000000000a', 'ai_agent', true, 2000) $$,
  '42501', 'platform_admin_required', 'administrador com aal1 não liga módulo'
);
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', '')::text, true);
select throws_ok(
  $$ select public.platform_clinic_counts() $$,
  '42501', 'platform_admin_required', 'sem aal no token, também recusa'
);
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok(
  $$ select public.platform_create_clinic('X', 'x-clinica', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon') $$,
  '42501', null, 'anon não executa'
);
reset role;

-- ===========================================================================
-- Administrador com MFA cria a clínica PT
-- ===========================================================================
create temp table t_new (id uuid);
grant all on t_new to authenticated;
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object(
  'origin', 'support', 'sub', '60000000-0000-4000-8000-000000000001',
  'exp', extract(epoch from now())::bigint + 60)), true);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
insert into t_new select public.platform_create_clinic('GO4 Teste', 'go4-teste', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
reset role;
select set_config('request.headers', '', true);

select is(
  (select currency || '|' || country || '|' || locale || '|' || status from public.organizations where slug = 'go4-teste'),
  'EUR|PT|pt-PT|trial',
  'a clínica PT nasce em EUR, PT, pt-PT e em teste'
);
select is(
  (select count(*)::int from public.roles r join t_new n on n.id = r.organization_id),
  2, 'nasce com 2 perfis (Administrador e Profissional)'
);
select is(
  (select count(*)::int from public.roles r join t_new n on n.id = r.organization_id where r.is_protected),
  1, 'um deles é o Administrador protegido'
);
select ok(
  exists (select 1 from public.org_modules om join t_new n on n.id = om.organization_id
           where om.module_key = 'base' and om.enabled),
  'o módulo base fica ligado'
);
select is(
  (select count(*)::int from public.org_modules om join t_new n on n.id = om.organization_id),
  1, 'só o módulo base (nada mais ligado)'
);
select ok(
  exists (select 1 from app.audit_log l join t_new n on n.id = l.organization_id
           where l.entity = 'public.organizations' and l.action = 'insert' and l.origin = 'support'
             and l.actor_user_id = '60000000-0000-4000-8000-000000000001'),
  'o registro da criação tem origem support e o autor'
);
select is(
  (select count(*)::int from public.memberships m join t_new n on n.id = m.organization_id),
  0, 'a clínica nasce sem membros (o convite vem depois)'
);

-- Validações
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(
  $$ select public.platform_create_clinic('Outra', 'go4-teste', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon') $$,
  '23505', 'slug_taken', 'slug repetido é recusado'
);
select throws_ok(
  $$ select public.platform_create_clinic('Outra', 'Slug Invalido', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon') $$,
  '22023', 'invalid_slug', 'slug inválido é recusado'
);
select throws_ok(
  $$ select public.platform_create_clinic('Outra', 'outra-clinica', 'PT', 'BRL', 'pt-PT', 'Europe/Lisbon') $$,
  '22023', 'invalid_country_currency', 'país e moeda precisam combinar'
);
select throws_ok(
  $$ select public.platform_create_clinic('Outra', 'outra-clinica', 'PT', 'EUR', 'pt-PT', 'Marte/Olimpo') $$,
  '22023', 'invalid_timezone', 'fuso inexistente é recusado'
);

-- ===========================================================================
-- Convite do primeiro administrador
-- ===========================================================================
select lives_ok(
  $$ select public.platform_check_invite((select id from t_new)) $$,
  'platform_check_invite aceita clínica sem membros'
);
select throws_ok(
  $$ select public.platform_invite_first_admin((select id from t_new), 'ninguem@teste060.local') $$,
  '22023', 'user_not_found', 'e-mail sem conta no Auth é recusado'
);
select throws_ok(
  $$ select public.platform_invite_first_admin('ffffffff-0000-4000-8000-000000000000', 'outro@teste060.local') $$,
  '22023', 'organization_not_found', 'clínica inexistente é recusada'
);
select is(
  (select count(*)::int from (select public.platform_invite_first_admin(
     (select id from t_new), 'Novo.Admin@Teste060.local')) x),
  1, 'convida o primeiro administrador (e-mail em qualquer caixa)'
);
select throws_ok(
  $$ select public.platform_invite_first_admin((select id from t_new), 'outro@teste060.local') $$,
  '23505', 'clinic_already_has_members', 'clínica que já tem equipe não aceita "primeiro administrador"'
);
select throws_ok(
  $$ select public.platform_check_invite((select id from t_new)) $$,
  '23505', 'clinic_already_has_members', 'platform_check_invite recusa clínica que já tem membro'
);
select throws_ok(
  $$ select public.platform_invite_first_admin('a6000000-0000-4000-8000-00000000000a', 'outro@teste060.local') $$,
  '23505', 'clinic_already_has_members', 'clínica existente com membros também não'
);
reset role;
select is(
  (select m.status || '|' || r.is_protected::text from public.memberships m
     join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
    where m.user_id = '60000000-0000-4000-8000-000000000003'),
  'invited|true', 'o vínculo nasce invited com o perfil Administrador protegido'
);

-- Quem foi convidado ativa SÓ o próprio convite.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000004', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.activate_my_invitation((select id from t_new)), 0, 'outro usuário não ativa convite de terceiros');
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000003', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.activate_my_invitation((select id from t_new)), 1, 'o convidado ativa o próprio convite');
reset role;
select is(
  (select status from public.memberships where user_id = '60000000-0000-4000-8000-000000000003'),
  'active', 'o vínculo fica active'
);

-- ===========================================================================
-- Módulos e leituras
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.platform_set_module((select id from t_new), 'ai_agent', true, 2000);
select throws_ok(
  $$ select public.platform_set_module((select id from t_new), 'base', false, null) $$,
  '22023', 'invalid_module', 'o módulo base não se desliga'
);
select throws_ok(
  $$ select public.platform_set_module((select id from t_new), 'ai_agent', true, -1) $$,
  '22023', 'invalid_module_value', 'franquia negativa é recusada'
);
reset role;
select is(
  (select enabled::text || '|' || ai_allowance_cents::text from public.org_modules om join t_new n on n.id = om.organization_id
    where om.module_key = 'ai_agent'),
  'true|2000', 'liga ai_agent com franquia de 2000 centavos'
);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '60000000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(
  (select string_agg(module_key || ':' || enabled::text, ',' order by module_key) from public.platform_list_modules((select id from t_new))
     where enabled),
  'ai_agent:true', 'platform_list_modules mostra só o que está ligado'
);
select is(
  (select count(*)::int from public.platform_list_clinics('go4') ), 1,
  'a busca por nome acha a clínica criada'
);
select is(
  (select count(*)::int from public.platform_list_clinics('%') ), 0,
  'a busca trata % como texto, não como curinga'
);
select is(
  (select email from public.platform_list_members((select id from t_new))),
  'novo.admin@teste060.local', 'platform_list_members mostra o e-mail do membro'
);
reset role;

select * from finish();
rollback;
