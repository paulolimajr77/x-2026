-- Eventos de sessão (login, logout, login_failed), contexto de auditoria preso ao usuário
-- (sub = auth.uid()) e convenção de entity em log_event. Tudo dentro de begin/rollback.
begin;
select plan(32);

-- 1.32-C: public.log_event não é mais chamável pela API (provado no 390). Este teste usa o
-- wrapper como uma função do banco o usaria, para conferir o que ele grava; a permissão vale
-- só dentro desta transação (rollback no fim).
grant execute on function public.log_event(uuid, text, text, text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
-- Segredo FALSO, só deste teste (a transação é desfeita no fim).
insert into app.audit_secret (id, secret) values (true, 'segredo-falso-do-teste-050-0123456789')
  on conflict (id) do update set secret = excluded.secret;

create function pg_temp.b64url(p jsonb) returns text language sql as $$
  select rtrim(translate(replace(encode(convert_to(p::text, 'utf8'), 'base64'), E'\n', ''), '+/', '-_'), '=')
$$;
create function pg_temp.signed_headers(p jsonb) returns text language sql as $$
  select json_build_object(
    'x-audit-context', pg_temp.b64url(p),
    'x-audit-signature', encode(extensions.hmac(pg_temp.b64url(p), 'segredo-falso-do-teste-050-0123456789', 'sha256'), 'hex')
  )::text
$$;
create function pg_temp.marker(m jsonb) returns text language sql as $$
  select coalesce((m ->> 'audit_context') || ':' || (m ->> 'audit_context_reason'), '-')
$$;
create function pg_temp.epoch(p_offset int) returns bigint language sql as $$
  select extract(epoch from now())::bigint + p_offset
$$;
create function pg_temp.sha(p text) returns text language sql as $$
  select encode(extensions.digest(lower(p), 'sha256'), 'hex')
$$;

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a5000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-050-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b5000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-050-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('c5000000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-050-c', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

insert into auth.users (id, email) values
  ('50000000-0000-4000-8000-000000000001', 'Duas.Clinicas@teste050.local'),
  ('50000000-0000-4000-8000-000000000002', 'sem.clinica@teste050.local'),
  ('50000000-0000-4000-8000-000000000003', 'ux@teste050.local');

-- Usuário 1: ativo em A e B, inativo em C. Usuário 3: ativo em A.
insert into public.memberships (organization_id, user_id, collaborator_type, status) values
  ('a5000000-0000-4000-8000-00000000000a', '50000000-0000-4000-8000-000000000001', 'administrative', 'active'),
  ('b5000000-0000-4000-8000-00000000000b', '50000000-0000-4000-8000-000000000001', 'administrative', 'active'),
  ('c5000000-0000-4000-8000-00000000000c', '50000000-0000-4000-8000-000000000001', 'administrative', 'inactive'),
  ('a5000000-0000-4000-8000-00000000000a', '50000000-0000-4000-8000-000000000003', 'administrative', 'active');

-- ===========================================================================
-- public.log_auth_event: estrutura e privilégios
-- ===========================================================================
select has_function('public', 'log_auth_event', array['text', 'text', 'jsonb', 'uuid'],
  'public.log_auth_event existe');
select ok(
  (select prosecdef from pg_proc where oid = 'public.log_auth_event(text, text, jsonb, uuid)'::regprocedure),
  'log_auth_event é security definer'
);
select ok(
  has_function_privilege('service_role', 'public.log_auth_event(text, text, jsonb, uuid)', 'EXECUTE'),
  'service_role executa log_auth_event'
);
select ok(
  not has_function_privilege('authenticated', 'public.log_auth_event(text, text, jsonb, uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.log_auth_event(text, text, jsonb, uuid)', 'EXECUTE')
  and not has_function_privilege('public', 'public.log_auth_event(text, text, jsonb, uuid)', 'EXECUTE'),
  'authenticated, anon e public não executam log_auth_event'
);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"50000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$ select public.log_auth_event('login', 'ux@teste050.local', '{}', null) $$,
  '42501', null, 'authenticated não forja evento de login'
);
reset role;
set local role anon;
select throws_ok(
  $$ select public.log_auth_event('login_failed', 'ux@teste050.local', '{}', null) $$,
  '42501', null, 'anon não forja evento de login'
);
reset role;
select set_config('request.jwt.claims', '', true);

-- ===========================================================================
-- Comportamento (como service_role, igual ao servidor do app)
-- ===========================================================================
set local role service_role;
select throws_ok(
  $$ select public.log_auth_event('read', 'ux@teste050.local', '{}', null) $$,
  '22023', 'invalid_action', 'só aceita login, logout e login_failed'
);
select throws_ok(
  $$ select public.log_auth_event(null, 'ux@teste050.local', '{}', null) $$,
  '22023', 'invalid_action', 'ação nula é recusada'
);

-- E-mail desconhecido: uma linha da plataforma, sem e-mail em claro.
select public.log_auth_event('login_failed', 'Ninguem@Teste050.local',
  '{"ip":"203.0.113.7","user_agent":"navegador-x","email":"vazou@x","qualquer":"coisa"}', null);
reset role;

select is(
  (select count(*)::int from app.audit_log
    where action = 'login_failed' and metadata ->> 'email_sha256' = pg_temp.sha('ninguem@teste050.local')),
  1,
  'e-mail desconhecido: uma linha só'
);
select is(
  (select coalesce(organization_id::text, 'null') || '|' || coalesce(actor_user_id::text, 'null') || '|'
          || origin || '|' || entity || '|' || coalesce(metadata ->> 'client_ip_unverified', '-') || '|'
          || coalesce(user_agent, '-')
     from app.audit_log
    where action = 'login_failed' and metadata ->> 'email_sha256' = pg_temp.sha('ninguem@teste050.local')),
  'null|null|ui|auth.session|203.0.113.7|navegador-x',
  'e-mail desconhecido: clínica nula, sem ator, origem ui, entity auth.session, IP não verificado e user agent'
);
select ok(
  (select metadata::text not ilike '%ninguem%' and metadata::text not ilike '%vazou%'
          and not (metadata ? 'email') and not (metadata ? 'qualquer') and not (metadata ? 'ip')
     from app.audit_log
    where action = 'login_failed' and metadata ->> 'email_sha256' = pg_temp.sha('ninguem@teste050.local')),
  'nenhum e-mail em claro e só chaves conhecidas em metadata'
);

-- E-mail conhecido (maiúsculas diferentes): uma linha por clínica ATIVA.
set local role service_role;
select public.log_auth_event('login_failed', 'duas.clinicas@TESTE050.local',
  '{"ip":"não-é-ip","user_agent":"navegador-y"}', null);
reset role;
select is(
  (select array_agg(organization_id::text order by organization_id::text) from app.audit_log
    where action = 'login_failed' and actor_user_id is null
      and metadata ->> 'target_user_id' = '50000000-0000-4000-8000-000000000001'),
  array['a5000000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-00000000000b'],
  'e-mail conhecido: uma linha por clínica com vínculo ativo (a inativa fica de fora)'
);
select ok(
  (select bool_and(origin = 'ui' and entity = 'auth.session' and not (metadata ? 'client_ip_unverified')
                   and metadata ->> 'email_sha256' = pg_temp.sha('duas.clinicas@teste050.local'))
     from app.audit_log
    where action = 'login_failed' and actor_user_id is null
      and metadata ->> 'target_user_id' = '50000000-0000-4000-8000-000000000001'),
  'e-mail conhecido: origem ui, hash do e-mail e IP inválido descartado'
);

-- Repetição colapsa: mesma clínica e mesmo e-mail em 5 minutos não gera outra linha.
set local role service_role;
select public.log_auth_event('login_failed', 'duas.clinicas@teste050.local', '{"user_agent":"navegador-y"}', null);
select public.log_auth_event('login_failed', 'Ninguem@Teste050.local', '{}', null);
reset role;
select is(
  (select count(*)::int from app.audit_log
    where action = 'login_failed' and metadata ->> 'target_user_id' = '50000000-0000-4000-8000-000000000001'),
  2,
  'login_failed repetido do mesmo e-mail colapsa (continua uma linha por clínica)'
);
select is(
  (select count(*)::int from app.audit_log
    where action = 'login_failed' and metadata ->> 'email_sha256' = pg_temp.sha('ninguem@teste050.local')),
  1,
  'login_failed repetido de e-mail desconhecido colapsa'
);
select is(
  (select count(*)::int from app.audit_log
    where action = 'login_failed' and actor_user_id is not null),
  0,
  'login_failed nunca grava ator'
);

-- login com o id do usuário da sessão.
set local role service_role;
select public.log_auth_event('login', null, '{"ip":"192.0.2.5","user_agent":"ua-login","provider":"password"}',
  '50000000-0000-4000-8000-000000000001');
reset role;
select is(
  (select count(*)::int from app.audit_log
    where action = 'login' and actor_user_id = '50000000-0000-4000-8000-000000000001'),
  2,
  'login com id: uma linha por clínica ativa'
);
select ok(
  (select bool_and(metadata ->> 'provider' = 'password' and metadata ->> 'client_ip_unverified' = '192.0.2.5'
                   and request_ip is null and origin = 'ui')
     from app.audit_log
    where action = 'login' and actor_user_id = '50000000-0000-4000-8000-000000000001'),
  'login: provider em metadata, IP só como não verificado (request_ip nulo)'
);

-- Usuário sem clínica: uma linha da plataforma com o ator.
set local role service_role;
select public.log_auth_event('logout', null, '{}', '50000000-0000-4000-8000-000000000002');
reset role;
select is(
  (select coalesce(organization_id::text, 'null') || '|' || actor_user_id || '|' || origin
     from app.audit_log where action = 'logout' and actor_user_id = '50000000-0000-4000-8000-000000000002'),
  'null|50000000-0000-4000-8000-000000000002|ui',
  'usuário sem clínica ativa: uma linha com clínica nula e o ator'
);

-- Id inexistente não vira ator (não cria ator fantasma).
set local role service_role;
select public.log_auth_event('logout', null, '{}', '5fffffff-0000-4000-8000-000000000999');
reset role;
select is(
  (select count(*)::int from app.audit_log where actor_user_id = '5fffffff-0000-4000-8000-000000000999'),
  0,
  'id de usuário inexistente não vira ator'
);
select throws_ok(
  $$ select public.log_auth_event('login', repeat('a', 400) || '@x.local', '{}', null) $$,
  '22023', 'invalid_event', 'e-mail gigante é recusado'
);

-- ===========================================================================
-- Contexto assinado preso ao usuário (sub = auth.uid())
-- ===========================================================================
-- 1) Assinatura emitida para X (ux) reaproveitada por Y (usuário 1): recusada, wrong_user.
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object(
  'origin', 'assistant', 'sub', '50000000-0000-4000-8000-000000000003',
  'requestedBy', '50000000-0000-4000-8000-000000000003',
  'confirmedBy', '50000000-0000-4000-8000-000000000003', 'exp', pg_temp.epoch(60))), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"50000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a5000000-0000-4000-8000-00000000000a', 'read', 'patients', 'w-replay', null, '{}');
reset role;
select is(
  (select origin || '|' || coalesce(requested_by::text, 'null') || '|' || actor_user_id || '|' || pg_temp.marker(metadata)
     from app.audit_log where entity_id = 'w-replay'),
  'ui|null|50000000-0000-4000-8000-000000000001|rejected:wrong_user',
  'assinatura de X usada por Y: origem ui, sem requested_by, marca rejected:wrong_user'
);

-- 2) A mesma assinatura usada pelo próprio X: vale.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"50000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select public.log_event('a5000000-0000-4000-8000-00000000000a', 'read', 'patients', 'w-own', null, '{}');
reset role;
select is(
  (select origin || '|' || requested_by || '|' || pg_temp.marker(metadata)
     from app.audit_log where entity_id = 'w-own'),
  'assistant|50000000-0000-4000-8000-000000000003|-',
  'assinatura usada pelo próprio usuário: contexto aceito'
);

-- 3) authenticated com contexto assinado SEM sub: recusado.
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object(
  'origin', 'ui', 'ip', '192.0.2.10', 'exp', pg_temp.epoch(60))), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"50000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select public.log_event('a5000000-0000-4000-8000-00000000000a', 'read', 'patients', 'w-nosub', null, '{}');
reset role;
select is(
  (select origin || '|' || coalesce(host(request_ip), 'null') || '|' || pg_temp.marker(metadata)
     from app.audit_log where entity_id = 'w-nosub'),
  'ui|null|rejected:wrong_user',
  'contexto assinado sem sub para usuário logado: recusado (wrong_user)'
);

-- 4) sub que não é UUID: malformed.
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object(
  'origin', 'ui', 'sub', 'nao-e-uuid', 'exp', pg_temp.epoch(60))), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"50000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select public.log_event('a5000000-0000-4000-8000-00000000000a', 'read', 'patients', 'w-badsub', null, '{}');
reset role;
select is(
  (select pg_temp.marker(metadata) from app.audit_log where entity_id = 'w-badsub'),
  'rejected:malformed',
  'sub que não é UUID: malformed'
);

-- 5) service_role com contexto assinado sem sub: continua aceito (worker, sem usuário).
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object(
  'origin', 'automation', 'exp', pg_temp.epoch(60))), true);
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select app.log_event('a5000000-0000-4000-8000-00000000000a', 'read', 'patients', 'w-service', null, '{}', null);
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata) from app.audit_log where entity_id = 'w-service'),
  'automation|-',
  'service_role com contexto assinado sem sub: aceito'
);
select set_config('request.headers', '', true);
select set_config('request.jwt.claims', '', true);

-- ===========================================================================
-- Convenção de entity: sem ponto, ganha o prefixo public.
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"50000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select public.log_event('a5000000-0000-4000-8000-00000000000a', 'read', 'patients', 'e-plain', null, '{}');
select public.log_event('a5000000-0000-4000-8000-00000000000a', 'export', 'public.patients', 'e-dotted', null, '{}');
reset role;
select set_config('request.jwt.claims', '', true);
set local role service_role;
select app.log_event(null, 'login', 'platform', 'e-platform', null, '{}', null);
select app.log_event(null, 'login', 'auth.session', 'e-auth', null, '{}', null);
reset role;
select is(
  (select entity from app.audit_log where entity_id = 'e-plain'),
  'public.patients',
  'public.log_event: entity sem ponto vira public.<entity>'
);
select is(
  (select entity from app.audit_log where entity_id = 'e-dotted'),
  'public.patients',
  'public.log_event: entity com esquema fica como está'
);
select is(
  (select entity from app.audit_log where entity_id = 'e-platform'),
  'public.platform',
  'app.log_event: entity sem ponto vira public.<entity>'
);
select is(
  (select entity from app.audit_log where entity_id = 'e-auth'),
  'auth.session',
  'app.log_event: auth.session fica como está'
);

-- ===========================================================================
-- Isolamento: membro de A não vê eventos de sessão de B.
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log where action = 'login'
           and organization_id = 'b5000000-0000-4000-8000-00000000000b'),
  'há evento de login em B (pré-condição)'
);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"50000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is_empty(
  $$ select 1 from app.audit_log where organization_id = 'b5000000-0000-4000-8000-00000000000b' $$,
  'membro só de A não vê eventos de sessão de B'
);
reset role;

select * from finish();
rollback;
