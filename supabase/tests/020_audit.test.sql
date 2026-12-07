-- Registro de atividades (app.audit_log): somente-acréscimo, contexto de origem,
-- assinatura do contexto enviado pelo servidor do app e isolamento entre clínicas.
-- Tudo dentro de begin/rollback; o segredo de teste vale só nesta transação.
begin;
select plan(73);

-- 1.32-C: public.log_event não é mais chamável pela API (provado no 390). Este teste usa o
-- wrapper como uma função do banco o usaria, para conferir o que ele grava; a permissão vale
-- só dentro desta transação (rollback no fim).
grant execute on function public.log_event(uuid, text, text, text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
-- Segredo FALSO, só deste teste (a transação é desfeita no fim).
insert into app.audit_secret (id, secret) values (true, 'segredo-falso-do-teste-020-0123456789')
  on conflict (id) do update set secret = excluded.secret;

-- Assina um contexto do mesmo jeito que lib/audit/context.ts:
-- base64url(JSON) + hex(HMAC-SHA256(base64url, segredo)).
create function pg_temp.b64url(p jsonb) returns text language sql as $$
  select rtrim(translate(replace(encode(convert_to(p::text, 'utf8'), 'base64'), E'\n', ''), '+/', '-_'), '=')
$$;
create function pg_temp.sig(p_ctx text, p_secret text) returns text language sql as $$
  select encode(extensions.hmac(p_ctx, p_secret, 'sha256'), 'hex')
$$;
create function pg_temp.signed_headers(p jsonb, p_secret text default 'segredo-falso-do-teste-020-0123456789')
returns text language sql as $$
  select json_build_object(
    'x-audit-context', pg_temp.b64url(p),
    'x-audit-signature', pg_temp.sig(pg_temp.b64url(p), p_secret),
    'x-forwarded-for', '203.0.113.9, 10.0.0.1',
    'user-agent', 'navegador-do-paciente'
  )::text
$$;
-- Marca de contexto recusado em metadata: 'rejected:<motivo>' ou '-'.
create function pg_temp.marker(m jsonb) returns text language sql as $$
  select coalesce((m ->> 'audit_context') || ':' || (m ->> 'audit_context_reason'), '-')
$$;
create function pg_temp.epoch(p_offset int) returns bigint language sql as $$
  select extract(epoch from now())::bigint + p_offset
$$;

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a2000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-020-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b2000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-020-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

insert into auth.users (id, email) values
  ('20000000-0000-4000-8000-000000000001', 'ua@teste020.local'),
  ('20000000-0000-4000-8000-000000000002', 'ub@teste020.local'),
  ('20000000-0000-4000-8000-000000000003', 'ux@teste020.local'),
  ('20000000-0000-4000-8000-000000000004', 'uy@teste020.local');

insert into public.memberships (id, organization_id, user_id, collaborator_type, status) values
  ('20100000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-00000000000a',
   '20000000-0000-4000-8000-000000000001', 'administrative', 'active'),
  ('20100000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-00000000000b',
   '20000000-0000-4000-8000-000000000002', 'administrative', 'active');

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('app', 'audit_log', 'app.audit_log existe');
select ok(
  (select relrowsecurity from pg_class where oid = 'app.audit_log'::regclass),
  'app.audit_log tem RLS ligado'
);
select has_trigger('public', 'organizations', 'audit_row_change', 'organizations tem o gatilho de registro');
select has_trigger('public', 'memberships', 'audit_row_change', 'memberships tem o gatilho de registro');
select ok(
  (select prosecdef and proconfig @> array['search_path=""']
     from pg_proc where oid = 'app.audit_row_change()'::regprocedure),
  'app.audit_row_change é security definer com search_path vazio'
);
select is_empty(
  $$ select t.tgname::text from pg_trigger t
      where t.tgfoid = 'app.audit_row_change()'::regprocedure
        and (t.tgname like 'zz\_%'
             or (t.tgtype & 2) <> 0          -- BEFORE
             or (t.tgtype & 1) = 0) $$,      -- não é FOR EACH ROW
  'gatilhos de registro são AFTER, FOR EACH ROW e não usam o prefixo zz_'
);
select has_trigger('app', 'audit_log', 'audit_log_immutable', 'audit_log tem o gatilho de somente-acréscimo');

-- ===========================================================================
-- Gatilho de linha: update de organizations.name (sem contexto => system)
-- ===========================================================================
update public.organizations set name = 'Clínica A2' where id = 'a2000000-0000-4000-8000-00000000000a';

select is(
  (select count(*)::int from app.audit_log
    where entity = 'public.organizations' and entity_id = 'a2000000-0000-4000-8000-00000000000a' and action = 'update'),
  1,
  'update de organizations.name gera 1 linha'
);
select is(
  (select changed_fields from app.audit_log
    where entity = 'public.organizations' and entity_id = 'a2000000-0000-4000-8000-00000000000a' and action = 'update'),
  array['name'],
  'changed_fields = {name}'
);
select is(
  (select before ->> 'name' || ' -> ' || (after ->> 'name') from app.audit_log
    where entity = 'public.organizations' and entity_id = 'a2000000-0000-4000-8000-00000000000a' and action = 'update'),
  'Clínica A -> Clínica A2',
  'before e after guardam o nome antigo e o novo'
);
select is(
  (select organization_id from app.audit_log
    where entity = 'public.organizations' and entity_id = 'a2000000-0000-4000-8000-00000000000a' and action = 'update'),
  'a2000000-0000-4000-8000-00000000000a'::uuid,
  'em organizations, organization_id é o id da própria linha'
);
select is(
  (select origin from app.audit_log
    where entity = 'public.organizations' and entity_id = 'a2000000-0000-4000-8000-00000000000a' and action = 'update'),
  'system',
  'sem contexto, a origem é system'
);
select is(
  (select coalesce(before::text, 'null') || '|' || (after ->> 'name') || '|' || origin
          || '|' || coalesce(array_to_string(changed_fields, ','), 'null')
     from app.audit_log
    where entity = 'public.organizations' and entity_id = 'a2000000-0000-4000-8000-00000000000a' and action = 'insert'),
  'null|Clínica A|system|null',
  'insert de organizations é registrado: before nulo, after presente, origem system'
);

-- Update que não muda nada não é registrado.
update public.organizations set name = name where id = 'a2000000-0000-4000-8000-00000000000a';
select is(
  (select count(*)::int from app.audit_log
    where entity = 'public.organizations' and entity_id = 'a2000000-0000-4000-8000-00000000000a' and action = 'update'),
  1,
  'update sem mudança não gera linha'
);

-- ===========================================================================
-- Contexto pelo caminho SQL (scripts, workers): app.set_audit_context
-- ===========================================================================
select app.set_audit_context(
  'assistant', '198.51.100.7', 'worker-teste',
  '20000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004'
);
update public.organizations set name = 'Clínica A3' where id = 'a2000000-0000-4000-8000-00000000000a';

select is(
  (select origin || '|' || requested_by || '|' || confirmed_by || '|' || host(request_ip) || '|' || user_agent
     from app.audit_log
    where entity = 'public.organizations' and after ->> 'name' = 'Clínica A3'),
  'assistant|20000000-0000-4000-8000-000000000003|20000000-0000-4000-8000-000000000004|198.51.100.7|worker-teste',
  'set_audit_context grava origin assistant, requested_by, confirmed_by, ip e user agent'
);
select throws_ok(
  $$ select app.set_audit_context('hacker', null, null) $$,
  '22023', null,
  'set_audit_context recusa origem fora da lista'
);
-- Limpa o contexto da transação.
select set_config('app.audit_origin', '', true), set_config('app.audit_ip', '', true),
       set_config('app.audit_user_agent', '', true), set_config('app.audit_requested_by', '', true),
       set_config('app.audit_confirmed_by', '', true);


-- ===========================================================================
-- memberships: insert, update, delete e coluna redigida (nos três)
-- ===========================================================================
-- Coluna redigida: o valor não vai para o registro, o nome da coluna vai.
insert into app.audit_redacted_columns (column_name) values ('job_title');

insert into public.memberships (id, organization_id, user_id, collaborator_type, job_title) values
  ('20100000-0000-4000-8000-000000000009', 'a2000000-0000-4000-8000-00000000000a',
   '20000000-0000-4000-8000-000000000003', 'health_professional', 'Fisioterapeuta');
select is(
  (select organization_id::text || '|' || coalesce(before::text, 'null') || '|' || (after ->> 'job_title')
          || '|' || (after ->> 'collaborator_type')
     from app.audit_log
    where entity = 'public.memberships' and entity_id = '20100000-0000-4000-8000-000000000009' and action = 'insert'),
  'a2000000-0000-4000-8000-00000000000a|null|[redigido]|health_professional',
  'insert de membership: clínica da linha, before nulo, after com a coluna redigida'
);

update public.memberships set job_title = 'Fisioterapeuta sênior'
 where id = '20100000-0000-4000-8000-000000000009';
select is(
  (select (before ->> 'job_title') || '|' || (after ->> 'job_title') || '|' || array_to_string(changed_fields, ',')
     from app.audit_log
    where entity = 'public.memberships' and entity_id = '20100000-0000-4000-8000-000000000009' and action = 'update'),
  '[redigido]|[redigido]|job_title',
  'update: coluna em audit_redacted_columns é gravada como [redigido]'
);

delete from public.memberships where id = '20100000-0000-4000-8000-000000000009';
select is(
  (select (before ->> 'user_id') || '|' || (before ->> 'job_title') || '|' || coalesce(after::text, 'null')
     from app.audit_log
    where entity = 'public.memberships' and entity_id = '20100000-0000-4000-8000-000000000009' and action = 'delete'),
  '20000000-0000-4000-8000-000000000003|[redigido]|null',
  'delete de membership: before com a coluna redigida e sem after'
);
select is_empty(
  $$ select 1 from app.audit_log
      where (before::text like '%Fisioterapeuta%' or after::text like '%Fisioterapeuta%')
        and entity_id = '20100000-0000-4000-8000-000000000009' $$,
  'o valor redigido não aparece em nenhuma linha (insert, update, delete)'
);
delete from app.audit_redacted_columns;

-- ===========================================================================
-- TRUNCATE em tabela auditada: bloqueado (não passaria pelo gatilho de linha)
-- ===========================================================================
select throws_ok(
  $$ truncate public.memberships $$,
  'P0L04', 'audit_truncate_blocked',
  'postgres não esvazia tabela auditada (truncate)'
);
set local role service_role;
select throws_ok($$ truncate public.memberships $$, '42501', null, 'service_role não esvazia tabela auditada');
reset role;
select has_trigger('public', 'memberships', 'audit_truncate_blocked', 'memberships tem o bloqueio de truncate');

-- ===========================================================================
-- Somente-acréscimo: postgres (dono) e service_role
-- ===========================================================================
select throws_ok(
  $$ delete from app.audit_log $$,
  'P0L03', 'audit_log_append_only',
  'postgres não apaga do registro'
);
select throws_ok(
  $$ update app.audit_log set origin = 'ui' $$,
  'P0L03', 'audit_log_append_only',
  'postgres não altera o registro'
);
select throws_ok(
  $$ truncate app.audit_log $$,
  'P0L03', 'audit_log_append_only',
  'postgres não esvazia o registro (truncate)'
);

set local role service_role;
select throws_ok($$ delete from app.audit_log $$, '42501', null, 'service_role não apaga do registro');
select throws_ok($$ update app.audit_log set origin = 'ui' $$, '42501', null, 'service_role não altera o registro');
select throws_ok(
  $$ insert into app.audit_log (origin, action, entity) values ('system', 'read', 'x') $$,
  '42501', null, 'service_role não insere direto no registro'
);
select throws_ok($$ truncate app.audit_log $$, '42501', null, 'service_role não esvazia o registro');
reset role;

-- ===========================================================================
-- authenticated: sem escrita e, sem system.audit_view, sem leitura (ver 031)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select throws_ok($$ update app.audit_log set origin = 'ui' $$, '42501', null, 'authenticated não altera o registro');
select throws_ok($$ delete from app.audit_log $$, '42501', null, 'authenticated não apaga do registro');
select throws_ok(
  $$ insert into app.audit_log (organization_id, origin, action, entity)
     values ('a2000000-0000-4000-8000-00000000000a', 'ui', 'read', 'x') $$,
  '42501', null, 'authenticated não insere direto no registro'
);
select throws_ok($$ truncate app.audit_log $$, '42501', null, 'authenticated não esvazia o registro');
select is_empty(
  $$ select 1 from app.audit_log $$,
  'uA (membro de A sem perfil, logo sem system.audit_view) não vê nenhuma linha, nem da própria clínica'
);
select throws_ok($$ select * from app.audit_secret $$, '42501', null, 'authenticated não lê o segredo');
select throws_ok($$ select * from app.audit_redacted_columns $$, '42501', null, 'authenticated não lê a lista de redação');
select throws_ok(
  $$ select app.set_audit_context('assistant', null, null) $$,
  '42501', null, 'authenticated não executa app.set_audit_context'
);
select throws_ok(
  $$ select app.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', null, null, '{}', null) $$,
  '42501', null, 'authenticated não executa app.log_event (só o wrapper public.log_event)'
);
reset role;

-- uB (membro só de B, sem perfil) não vê linhas de A (nem nenhuma).
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is_empty(
  $$ select 1 from app.audit_log where organization_id = 'a2000000-0000-4000-8000-00000000000a' $$,
  'uB não vê linhas de A'
);
select is_empty($$ select 1 from app.audit_log $$, 'uB sem system.audit_view não vê nenhuma linha');
reset role;

-- anon: nada.
set local role anon;
select throws_ok($$ select 1 from app.audit_log $$, '42501', null, 'anon não lê o registro');
select throws_ok(
  $$ select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', null, null, '{}') $$,
  '42501', null, 'anon não executa public.log_event'
);
reset role;

-- ===========================================================================
-- public.log_event (leitura sensível pelo app): vínculo exigido, ator = auth.uid()
-- ===========================================================================
-- 1.32-C: o paciente do registro tem de existir na clínica do registro.
insert into public.patients (id, organization_id, full_name)
values ('20900000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-00000000000a', 'Paciente do registro');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select lives_ok(
  $$ select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients',
       'p-001', '20900000-0000-4000-8000-000000000001', '{"tela":"ficha"}') $$,
  'uA registra leitura sensível na própria clínica'
);
select throws_ok(
  $$ select public.log_event('b2000000-0000-4000-8000-00000000000b', 'read', 'patients', 'p-002', null, '{}') $$,
  '42501', 'not_member',
  'uA não registra evento em B'
);
select throws_ok(
  $$ select public.log_event(null, 'read', 'patients', 'p-003', null, '{}') $$,
  '42501', 'not_member',
  'uA não registra evento da plataforma (clínica nula)'
);
select throws_ok(
  $$ select public.log_event('a2000000-0000-4000-8000-00000000000a', 'update', 'patients', 'p-004', null, '{}') $$,
  '22023', 'invalid_action',
  'pelo wrapper só vale read, export e print (não forja update)'
);
reset role;

select is(
  (select actor_user_id::text || '|' || organization_id || '|' || patient_id || '|' || origin || '|' || (metadata ->> 'tela')
     from app.audit_log where entity = 'public.patients' and entity_id = 'p-001'),
  '20000000-0000-4000-8000-000000000001|a2000000-0000-4000-8000-00000000000a|20900000-0000-4000-8000-000000000001|ui|ficha',
  'linha de leitura: ator = auth.uid(), clínica, paciente, origem ui e metadata'
);

-- Sem sessão (auth.uid() nulo): recusado.
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $$ select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'p-005', null, '{}') $$,
  '42501', 'not_member',
  'sem usuário na sessão, public.log_event recusa'
);
reset role;

-- app.log_event por service_role com ator explícito (falha de login, tarefa 0.7).
set local role service_role;
select lives_ok(
  $$ select app.log_event(null, 'login_failed', 'auth', null, null, '{"email":"x@y"}',
       '20000000-0000-4000-8000-000000000003') $$,
  'service_role grava evento da plataforma com ator explícito'
);
select throws_ok(
  $$ select app.log_event(null, 'apagar_tudo', 'auth', null, null, '{}', null) $$,
  '23514', null,
  'ação fora da lista é recusada'
);
reset role;
select is(
  (select coalesce(organization_id::text, 'null') || '|' || actor_user_id || '|' || origin
     from app.audit_log where action = 'login_failed' and actor_user_id = '20000000-0000-4000-8000-000000000003'),
  'null|20000000-0000-4000-8000-000000000003|system',
  'evento da plataforma: clínica nula, ator explícito, origem system'
);

-- ===========================================================================
-- Contexto assinado em cabeçalho (servidor do app -> PostgREST)
-- ===========================================================================
-- 1) authenticated SEM assinatura dizendo ser o assistente: vira ui, sem requested/confirmed.
select set_config('request.headers', json_build_object(
  'x-audit-context', pg_temp.b64url(jsonb_build_object(
    'origin', 'assistant', 'requestedBy', '20000000-0000-4000-8000-000000000003',
    'confirmedBy', '20000000-0000-4000-8000-000000000004', 'exp', pg_temp.epoch(60))),
  'x-forwarded-for', '203.0.113.9, 10.0.0.1',
  'user-agent', 'navegador-do-paciente')::text, true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-unsigned', null, '{}');
reset role;
select is(
  (select origin || '|' || coalesce(requested_by::text, 'null') || '|' || coalesce(confirmed_by::text, 'null')
          || '|' || coalesce(host(request_ip), 'null') || '|' || user_agent
          || '|' || (metadata ->> 'client_ip_unverified')
          || '|' || (metadata ->> 'audit_context') || '|' || (metadata ->> 'audit_context_reason')
     from app.audit_log where entity_id = 'h-unsigned'),
  'ui|null|null|null|navegador-do-paciente|203.0.113.9|rejected|missing_signature',
  'sem assinatura dizendo assistant: ui, IP só em metadata.client_ip_unverified, marca rejected'
);

-- 2) authenticated com contexto ASSINADO e válido: vale o contexto.
-- (desde a 0.7 o contexto leva sub = usuário da sessão; ver 050_auth_events)
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object(
  'origin', 'assistant', 'ip', '192.0.2.10', 'userAgent', 'servidor-app',
  'sub', '20000000-0000-4000-8000-000000000001',
  'requestedBy', '20000000-0000-4000-8000-000000000003',
  'confirmedBy', '20000000-0000-4000-8000-000000000004', 'exp', pg_temp.epoch(60))), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-signed', null, '{}');
reset role;
select is(
  (select origin || '|' || requested_by || '|' || confirmed_by || '|' || host(request_ip) || '|' || user_agent
          || '|' || actor_user_id || '|' || coalesce(metadata ->> 'audit_context', '-')
          || '|' || coalesce(metadata ->> 'client_ip_unverified', '-')
     from app.audit_log where entity_id = 'h-signed'),
  'assistant|20000000-0000-4000-8000-000000000003|20000000-0000-4000-8000-000000000004|192.0.2.10|servidor-app|20000000-0000-4000-8000-000000000001|-|-',
  'contexto assinado e válido: grava origin, requested_by, confirmed_by, ip e user agent do contexto'
);

-- 3) Contexto adulterado (assinatura de outro contexto).
select set_config('request.headers', json_build_object(
  'x-audit-context', pg_temp.b64url(jsonb_build_object('origin', 'assistant', 'exp', pg_temp.epoch(60),
                                                       'requestedBy', '20000000-0000-4000-8000-000000000003')),
  'x-audit-signature', pg_temp.sig(pg_temp.b64url(jsonb_build_object('origin', 'ui', 'exp', pg_temp.epoch(60))),
                                   'segredo-falso-do-teste-020-0123456789'))::text, true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-tampered', null, '{}');
reset role;
select is(
  (select origin || '|' || coalesce(requested_by::text, 'null') || '|' || pg_temp.marker(metadata)
     from app.audit_log where entity_id = 'h-tampered'),
  'ui|null|rejected:bad_signature',
  'contexto adulterado é ignorado (ui, sem requested_by)'
);

-- 4) Assinado com outro segredo.
select set_config('request.headers', pg_temp.signed_headers(
  jsonb_build_object('origin', 'assistant', 'exp', pg_temp.epoch(60)), 'segredo-errado'), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-wrongkey', null, '{}');
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata) from app.audit_log where entity_id = 'h-wrongkey'),
  'ui|rejected:bad_signature',
  'assinatura com outro segredo é ignorada'
);

-- 5) Expirado.
select set_config('request.headers', pg_temp.signed_headers(
  jsonb_build_object('origin', 'assistant', 'exp', pg_temp.epoch(-10))), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-expired', null, '{}');
reset role;
select is(
  (select origin || '|' || coalesce(requested_by::text, 'null') || '|' || pg_temp.marker(metadata)
     from app.audit_log where entity_id = 'h-expired'),
  'ui|null|rejected:expired',
  'contexto assinado mas expirado: ui, sem requested_by, marca rejected:expired'
);

-- 6) Validade longe demais no futuro (> 5 min).
select set_config('request.headers', pg_temp.signed_headers(
  jsonb_build_object('origin', 'assistant', 'exp', pg_temp.epoch(3600))), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-farexp', null, '{}');
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata) from app.audit_log where entity_id = 'h-farexp'),
  'ui|rejected:expired',
  'contexto com validade de mais de 5 minutos é ignorado'
);

-- 7) Sem exp.
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object('origin', 'assistant')), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-noexp', null, '{}');
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata) from app.audit_log where entity_id = 'h-noexp'),
  'ui|rejected:malformed',
  'contexto assinado sem exp é ignorado (malformed)'
);

-- 7b) Assinatura correta, mas o conteúdo não é JSON.
select set_config('request.headers', json_build_object(
  'x-audit-context', 'bm8tanNvbg',
  'x-audit-signature', pg_temp.sig('bm8tanNvbg', 'segredo-falso-do-teste-020-0123456789'))::text, true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-notjson', null, '{}');
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata) from app.audit_log where entity_id = 'h-notjson'),
  'ui|rejected:malformed',
  'contexto assinado que não é JSON: ui, marca rejected:malformed'
);

-- 8) Lixo no cabeçalho não derruba a escrita.
select set_config('request.headers', json_build_object(
  'x-audit-context', '%%%não-é-base64%%%', 'x-audit-signature', 'zz')::text, true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$ select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-garbage', null, '{}') $$,
  'cabeçalho malformado não derruba a escrita'
);
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata) from app.audit_log where entity_id = 'h-garbage'),
  'ui|rejected:bad_signature',
  'cabeçalho malformado vira ui'
);

-- 9) authenticated tentando o caminho SQL (set_config direto em app.audit_*): ignorado.
select set_config('request.headers', '{}', true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('app.audit_origin', 'assistant', true);
select set_config('app.audit_requested_by', '20000000-0000-4000-8000-000000000003', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-guc', null,
  '{"audit_context":"ok","audit_context_reason":"x","client_ip_unverified":"1.2.3.4","tela":"t"}');
reset role;
select is(
  (select origin || '|' || coalesce(requested_by::text, 'null') || '|' || metadata::text
     from app.audit_log where entity_id = 'h-guc'),
  'ui|null|{"tela": "t"}',
  'authenticated não forja a origem por set_config(app.audit_*) nem as marcas em metadata'
);
select set_config('app.audit_origin', '', true), set_config('app.audit_requested_by', '', true);

-- 10) Sem segredo configurado: nenhuma assinatura vale (falha fechada).
delete from app.audit_secret;
select set_config('request.headers', pg_temp.signed_headers(
  jsonb_build_object('origin', 'assistant', 'exp', pg_temp.epoch(60))), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-nosecret', null, '{}');
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata) from app.audit_log where entity_id = 'h-nosecret'),
  'ui|rejected:no_secret',
  'sem segredo no banco, contexto assinado é ignorado'
);
insert into app.audit_secret (id, secret) values (true, 'segredo-falso-do-teste-020-0123456789');

-- 11) service_role via PostgREST com contexto assinado: o gatilho de linha usa o contexto.
select set_config('request.headers', pg_temp.signed_headers(jsonb_build_object(
  'origin', 'automation', 'ip', '192.0.2.20', 'exp', pg_temp.epoch(60))), true);
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update public.organizations set name = 'Clínica A4' where id = 'a2000000-0000-4000-8000-00000000000a';
reset role;
select is(
  (select origin || '|' || host(request_ip) from app.audit_log
    where entity = 'public.organizations' and after ->> 'name' = 'Clínica A4'),
  'automation|192.0.2.20',
  'gatilho de linha usa o contexto assinado (service_role via API)'
);

-- 12) service_role sem assinatura e sem contexto SQL: system.
select set_config('request.headers', '{"x-audit-context":"lixo"}', true);
set local role service_role;
update public.organizations set name = 'Clínica A5' where id = 'a2000000-0000-4000-8000-00000000000a';
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata)
     from app.audit_log where entity = 'public.organizations' and after ->> 'name' = 'Clínica A5'),
  'system|rejected:missing_signature',
  'service_role sem assinatura válida cai no padrão system'
);

-- 13) Assinado com origem fora da lista: ignorado.
select set_config('request.headers', pg_temp.signed_headers(
  jsonb_build_object('origin', 'root', 'exp', pg_temp.epoch(60))), true);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$ select public.log_event('a2000000-0000-4000-8000-00000000000a', 'read', 'patients', 'h-badorigin', null, '{}') $$,
  'origem assinada fora da lista não derruba a escrita'
);
reset role;
select is(
  (select origin || '|' || pg_temp.marker(metadata) from app.audit_log where entity_id = 'h-badorigin'),
  'ui|rejected:invalid_origin',
  'origem assinada fora da lista é ignorada'
);
select set_config('request.headers', '', true);
select set_config('request.jwt.claims', '', true);

-- ===========================================================================
-- enable_audit
-- ===========================================================================
select lives_ok(
  $$ select app.enable_audit('public.organizations') $$,
  'enable_audit é idempotente'
);
select is(
  (select count(*)::int from pg_trigger
    where tgrelid = 'public.organizations'::regclass and tgfoid = 'app.audit_row_change()'::regprocedure),
  1,
  'enable_audit repetido não duplica o gatilho'
);
select throws_ok(
  $$ select app.enable_audit('app.audit_log') $$,
  '22023', null,
  'enable_audit recusa ligar o registro no próprio registro'
);
select ok(
  not has_function_privilege('authenticated', 'app.enable_audit(regclass)', 'EXECUTE')
  and not has_function_privilege('service_role', 'app.enable_audit(regclass)', 'EXECUTE'),
  'enable_audit só para o dono (migrations)'
);
select ok(
  has_function_privilege('authenticated', 'public.log_event(uuid, text, text, text, uuid, jsonb)', 'EXECUTE')
  and has_function_privilege('service_role', 'app.log_event(uuid, text, text, text, uuid, jsonb, uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'app.set_audit_context(text, inet, text, uuid, uuid)', 'EXECUTE'),
  'grants explícitos: public.log_event para authenticated; app.log_event e set_audit_context para service_role'
);

select * from finish();
rollback;
