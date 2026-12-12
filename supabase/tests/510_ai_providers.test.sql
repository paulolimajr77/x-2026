-- Tarefa 2.6, Parte 1: provedores, chaves e modelo de IA por ponto. Tabelas ai_credentials e
-- ai_point_models (+ app.ai_credential_secrets, platform_ai_credentials, platform_ai_point_defaults,
-- ai_key_tests) e as funções. Cobre: isolamento entre duas clínicas, quem lê e quem define,
-- ninguém grava direto, o texto cifrado não sai nem vai ao registro, endereço próprio, chave em
-- uso, degraus de ai_config_for_call, funções da plataforma e limite de testes de chave.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(128);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('a5100000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-510-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active'),
  ('b5100000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-510-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30, 'active');
update public.organizations set ai_monthly_allowance_cents = 1234
 where id = 'a5100000-0000-4000-8000-00000000000a';
select app.seed_default_roles(id) from public.organizations where slug like 'teste-510-%';

-- A: ai_agent e ai_records ligados, internal_assistant desligado. B: ai_agent ligado.
insert into public.org_modules (organization_id, module_key, enabled) values
  ('a5100000-0000-4000-8000-00000000000a', 'ai_agent', true),
  ('a5100000-0000-4000-8000-00000000000a', 'ai_records', true),
  ('a5100000-0000-4000-8000-00000000000a', 'internal_assistant', false),
  ('b5100000-0000-4000-8000-00000000000b', 'ai_agent', true);

-- 01 admin A · 02 só agents_view A · 03 agents_edit A · 04 sem nada A · 05 admin B · 06 plataforma.
insert into auth.users (id, email)
select ('51000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste510.local'
  from unnest(array['01','02','03','04','05','06']) as n;
insert into public.platform_admins (user_id, reason)
  values ('51000000-0000-4000-8000-000000000006', 'teste 510');
insert into public.roles (id, organization_id, name) values
  ('c5100000-0000-4000-8000-000000000002', 'a5100000-0000-4000-8000-00000000000a', 'Vê agentes'),
  ('c5100000-0000-4000-8000-000000000003', 'a5100000-0000-4000-8000-00000000000a', 'Edita agentes'),
  ('c5100000-0000-4000-8000-000000000004', 'a5100000-0000-4000-8000-00000000000a', 'Sem');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c5100000-0000-4000-8000-000000000002', 'a5100000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c5100000-0000-4000-8000-000000000003', 'a5100000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c5100000-0000-4000-8000-000000000003', 'a5100000-0000-4000-8000-00000000000a', 'ai_channels.agents_edit', null, null),
  ('c5100000-0000-4000-8000-000000000004', 'a5100000-0000-4000-8000-00000000000a', 'patients.view', 'team', null);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org::uuid, ('51000000-0000-4000-8000-0000000000' || v.u)::uuid, 'administrative', 'active', r.id
  from (values
    ('a5100000-0000-4000-8000-00000000000a', '01', null),
    ('a5100000-0000-4000-8000-00000000000a', '02', 'Vê agentes'),
    ('a5100000-0000-4000-8000-00000000000a', '03', 'Edita agentes'),
    ('a5100000-0000-4000-8000-00000000000a', '04', 'Sem'),
    ('b5100000-0000-4000-8000-00000000000b', '05', null)
  ) as v(org, u, role)
  join public.roles r on r.organization_id = v.org::uuid
   and case when v.role is null then r.is_protected else r.name = v.role end;

create function pg_temp.act_as(p_user text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '51000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', p_aal)::text, true)
$$;
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5100000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5100000-0000-4000-8000-00000000000b'::uuid
$$;
-- Uma célula de texto; erro vira texto (cada asserção falha sozinha em vez de abortar o arquivo).
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
-- 'ok' ou 'SQLSTATE mensagem'.
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create function pg_temp.save(p_org uuid, p_provider text, p_cipher text, p_last4 text,
  p_url text default null, p_ack boolean default true) returns text language sql as $$
  select pg_temp.code(format('select public.save_ai_credential(%L, %L, %L, %L, %L, %L)',
    p_org, p_provider, p_cipher, p_last4, p_url, p_ack))
$$;
create function pg_temp.point(p_org uuid, p_point text, p_provider text, p_model text)
returns text language sql as $$
  select pg_temp.code(format('select public.set_ai_point_model(%L, %L, %L, %L)',
    p_org, p_point, p_provider, p_model))
$$;
-- Degraus: rank|status|source|provider|model|base_url|cifrado, um por linha, separados por ';'.
create function pg_temp.cfg(p_org uuid, p_point text) returns text language sql as $$
  select pg_temp.val(format($q$
    select string_agg(concat_ws('|', t.rank, t.status, coalesce(t.source, '-'),
             coalesce(t.provider, '-'), coalesce(t.model, '-'), coalesce(t.base_url, '-'),
             coalesce(t.api_key_ciphertext, '-')), ';' order by t.ord)
      from public.ai_config_for_call(%L, %L) with ordinality
        as t(rank, status, source, provider, model, base_url, api_key_ciphertext, module_key,
             allowance_usd_cents, ord) $q$, p_org, p_point))
$$;
-- Linha única de erro: status|cifrado.
create function pg_temp.cfg_status(p_org uuid, p_point text) returns text language sql as $$
  select pg_temp.val(format($q$
    select string_agg(status || '|' || coalesce(api_key_ciphertext, '-'), ';')
      from public.ai_config_for_call(%L, %L) $q$, p_org, p_point))
$$;
grant execute on function pg_temp.act_as(text, text), pg_temp.svc(), pg_temp.a(), pg_temp.b(),
  pg_temp.val(text), pg_temp.code(text), pg_temp.save(uuid, text, text, text, text, boolean),
  pg_temp.point(uuid, text, text, text), pg_temp.cfg(uuid, text), pg_temp.cfg_status(uuid, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Esquema, travas e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_class
    where oid in (to_regclass('public.ai_credentials'), to_regclass('public.ai_point_models'),
                  to_regclass('app.ai_credential_secrets'), to_regclass('app.platform_ai_credentials'),
                  to_regclass('app.platform_ai_point_defaults'), to_regclass('app.ai_key_tests'))
      and relrowsecurity $$), '6', 'as 6 tabelas existem com RLS ligada');
select is(pg_temp.val($$ select count(*)::text from pg_trigger t
    where t.tgrelid in (to_regclass('public.ai_credentials'), to_regclass('public.ai_point_models'))
      and t.tgname = 'zz_guard_immutable_keys' $$), '2', 'as duas tabelas public têm zz_guard_immutable_keys');
select is(pg_temp.val($$ select count(*)::text from pg_trigger t
    where t.tgrelid in (to_regclass('public.ai_credentials'), to_regclass('public.ai_point_models'))
      and t.tgfoid = 'app.audit_row_change()'::regprocedure $$), '2', 'as duas tabelas public têm registro');
select is(pg_temp.val($$ select string_agg(t || ':' || r, ',')
    from unnest(array['public.ai_credentials', 'public.ai_point_models']) t
    cross join unnest(array['authenticated', 'service_role']) r
   where has_table_privilege(r, t, 'SELECT') and not has_table_privilege(r, t, 'INSERT, UPDATE, DELETE, TRUNCATE')
     and not has_table_privilege('anon', t, 'SELECT, INSERT, UPDATE, DELETE') $$),
  'public.ai_credentials:authenticated,public.ai_credentials:service_role,public.ai_point_models:authenticated,public.ai_point_models:service_role',
  'authenticated e service_role só têm SELECT; anon nada');
select is(pg_temp.val($$ select count(*)::text
    from unnest(array['app.ai_credential_secrets', 'app.platform_ai_credentials',
                      'app.platform_ai_point_defaults', 'app.ai_key_tests']) t
    cross join unnest(array['anon', 'authenticated', 'service_role']) r
   where has_table_privilege(r, t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  '0', 'ninguém do app tem privilégio nas tabelas app de IA');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.save_ai_credential(uuid,text,text,text,text,boolean)',
      'public.set_ai_credential_enabled(uuid,text,boolean)',
      'public.delete_ai_credential(uuid,text)',
      'public.set_ai_point_model(uuid,text,text,text)',
      'public.reset_ai_point_model(uuid,text)',
      'public.ai_point_overview(uuid)',
      'public.allow_ai_key_test(uuid)',
      'public.record_ai_credential_test(uuid,text,text)',
      'public.platform_get_ai_settings()',
      'public.platform_set_ai_credential(text,text,text,text)',
      'public.platform_delete_ai_credential(text)',
      'public.platform_get_ai_point_defaults()',
      'public.platform_set_ai_point_default(text,text,text)']) f
   where has_function_privilege('authenticated', f, 'EXECUTE')
     and not has_function_privilege('anon', f, 'EXECUTE') $$),
  '13', 'funções de tela: authenticated executa, anon não');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.ai_credential_secret(uuid,text)',
      'public.ai_config_for_call(uuid,text)',
      'public.platform_ai_credential_secret(text)']) f
   where has_function_privilege('service_role', f, 'EXECUTE')
     and not has_function_privilege('authenticated', f, 'EXECUTE')
     and not has_function_privilege('anon', f, 'EXECUTE') $$),
  '3', 'funções que devolvem texto cifrado: só service_role');

-- ---------------------------------------------------------------------------
-- Padrões da plataforma: só administrador da plataforma com MFA
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01', 'aal2');
select is(pg_temp.code($$ select * from public.platform_get_ai_settings() $$),
  '42501 platform_admin_required', 'admin de clínica não lê as chaves da plataforma');
select is(pg_temp.code($$ select public.platform_set_ai_credential('openai', 'v1.aaa.bbb.X', 'abcd', null) $$),
  '42501 platform_admin_required', 'admin de clínica não grava chave da plataforma');
select is(pg_temp.code($$ select public.platform_delete_ai_credential('openai') $$),
  '42501 platform_admin_required', 'admin de clínica não exclui chave da plataforma');
select is(pg_temp.code($$ select * from public.platform_get_ai_point_defaults() $$),
  '42501 platform_admin_required', 'admin de clínica não lê os padrões da plataforma');
select is(pg_temp.code($$ select public.platform_set_ai_point_default('attendance', 'openai', 'gpt-x') $$),
  '42501 platform_admin_required', 'admin de clínica não grava padrão da plataforma');
select pg_temp.act_as('06', 'aal1');
select is(pg_temp.code($$ select public.platform_set_ai_credential('openai', 'v1.aaa.bbb.X', 'abcd', null) $$),
  '42501 platform_admin_required', 'administrador da plataforma sem MFA não grava');

select pg_temp.act_as('06', 'aal2');
select is(pg_temp.code($$ select public.platform_set_ai_point_default('attendance', 'openai', 'modelo-plataforma') $$),
  'ok', 'plataforma define o modelo padrão de um ponto');
select is(pg_temp.code($$ select public.platform_set_ai_point_default('assistant', 'openai', 'modelo-plataforma') $$),
  'ok', 'plataforma define o padrão do assistente');

-- Sem chave da plataforma ainda: o degrau vem sem cifrado (o app usa a variável de ambiente).
set local role service_role;
select pg_temp.svc();
select is(pg_temp.cfg(pg_temp.a(), 'attendance'), '3|ok|platform|openai|modelo-plataforma|-|-',
  'só o padrão da plataforma: uma linha platform, sem cifrado quando não há chave guardada');
select is(pg_temp.cfg_status(pg_temp.a(), 'records'), 'not_configured|-',
  'sem padrão e sem chave: not_configured');

set local role authenticated;
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.code($$ select public.platform_set_ai_credential('openai', 'v1.aaa.bbb.CIFRADO-PLAT', 'plat', null) $$),
  'ok', 'plataforma grava a sua chave');
select is(pg_temp.code($$ select public.platform_set_ai_credential('custom', 'v1.aaa.bbb.CIFRADO-PCUSTOM', 'pcus', 'https://plat.exemplo.com/v1') $$),
  'ok', 'plataforma grava provedor próprio');
select is(pg_temp.code($$ select public.platform_set_ai_credential('custom', null, null, 'https://outra.exemplo.com/v1') $$),
  '22023 key_required', 'plataforma: mudar o endereço exige a chave de novo');
select ok(left(pg_temp.code($$ select public.platform_set_ai_credential('custom', 'v1.aaa.bbb.X', 'abcd', 'https://db.internal') $$), 5) = '23514',
  'plataforma: a mesma regra de endereço das chaves da clínica');
select is(pg_temp.code($$ select public.platform_delete_ai_credential('custom') $$), 'ok',
  'plataforma exclui uma chave');
select ok(pg_temp.val($$ select pg_get_function_result('public.platform_get_ai_settings()'::regprocedure) $$)
    ilike '%last4%'
  and pg_temp.val($$ select pg_get_function_result('public.platform_get_ai_settings()'::regprocedure) $$)
    not ilike '%cipher%',
  'platform_get_ai_settings mostra o final da chave e não tem coluna de texto cifrado');
select ok(pg_temp.val($$ select count(*)::text from public.platform_get_ai_point_defaults() $$) = '2',
  'plataforma lê os dois padrões gravados');

set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select api_key_ciphertext from public.platform_ai_credential_secret('openai') $$),
  'v1.aaa.bbb.CIFRADO-PLAT', 'service_role lê o cifrado da plataforma');

-- ---------------------------------------------------------------------------
-- Chave da clínica: gravar
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('05');
select is(pg_temp.save(pg_temp.b(), 'openai', 'v1.aaa.bbb.CIFRADO-B', 'bbbb'), 'ok', 'admin B grava a chave de B');
select is(pg_temp.save(pg_temp.b(), 'anthropic', 'v1.aaa.bbb.CIFRADO-BANT', 'bant'), 'ok',
  'admin B grava um provedor que só B tem');
select is(pg_temp.point(pg_temp.b(), 'attendance', 'openai', 'modelo-b'), 'ok', 'admin B aponta um ponto de B');

select pg_temp.act_as('01');
select is(pg_temp.save(pg_temp.a(), 'openai', 'v1.aaa.bbb.CIFRADO-A', 'aaaa', null, false),
  '22023 terms_required', 'linha nova sem o aceite: terms_required');
select is(pg_temp.save(pg_temp.a(), 'openai', null, null), '22023 key_required',
  'linha nova sem chave: key_required');
select is(pg_temp.save(pg_temp.a(), 'openai', 'v1.aaa.bbb.CIFRADO-A', 'aaaa'), 'ok', 'admin A grava a chave de A');
select is(pg_temp.val($$ select concat_ws('|', provider, key_last4, enabled, terms_ack_at is not null, terms_ack_by)
    from public.ai_credentials $$),
  'openai|aaaa|t|t|51000000-0000-4000-8000-000000000001',
  'admin A vê só a chave de A, com o final, ligada e com o aceite registrado');
select is(pg_temp.code($$ select public.record_ai_credential_test(pg_temp.a(), 'openai', 'ok') $$), 'ok',
  'admin registra o resultado do teste');
select is(pg_temp.save(pg_temp.a(), 'openai', null, null, null, false), 'ok',
  'linha existente sem chave nova e sem novo aceite: mantém');
select is(pg_temp.val($$ select key_last4 || '|' || last_test_status from public.ai_credentials $$),
  'aaaa|ok', 'manter a chave mantém o final e o resultado do teste');
select is(pg_temp.save(pg_temp.a(), 'openai', 'v1.aaa.bbb.CIFRADO-A2', 'aaa2', null, false), 'ok', 'troca a chave');
select is(pg_temp.val($$ select key_last4 || '|' || coalesce(last_test_status, '-') from public.ai_credentials $$),
  'aaa2|-', 'chave nova zera o resultado do teste');

-- Endereço próprio
select is(pg_temp.save(pg_temp.a(), 'custom', 'v1.aaa.bbb.CIFRADO-AC', 'acac', 'https://llm.exemplo.com/v1'),
  'ok', 'endereço https com nome público é aceito');
select is(pg_temp.save(pg_temp.a(), 'custom', null, null, 'https://outro.exemplo.com/v1'),
  '22023 key_required', 'mudar o endereço sem digitar a chave: key_required');
select is(pg_temp.val($$ select base_url from public.ai_credentials where provider = 'custom' $$),
  'https://llm.exemplo.com/v1', 'o endereço antigo ficou');
select ok(left(pg_temp.save(pg_temp.a(), 'custom', 'v1.aaa.bbb.CIFRADO-AC', 'acac', u), 5) in ('22023', '23514'),
    'base_url recusado: ' || label)
  from (values
    ('http', 'http://x.exemplo.com'),
    ('localhost', 'https://localhost'),
    ('IPv4 literal', 'https://127.0.0.1'),
    ('metadados da nuvem', 'https://169.254.169.254'),
    ('IPv6 literal', 'https://[::1]'),
    ('usuário e senha', 'https://u:p@x.exemplo.com'),
    ('porta 8080', 'https://x.exemplo.com:8080'),
    ('query', 'https://x.exemplo.com/v1?a=1'),
    ('fragmento', 'https://x.exemplo.com/v1#x'),
    ('.internal', 'https://db.internal'),
    ('.local', 'https://impressora.local'),
    ('.localhost', 'https://app.localhost'),
    ('host sem ponto', 'https://supabase-kong'),
    ('mais de 300 caracteres', 'https://x.exemplo.com/' || repeat('a', 300))
  ) as v(label, u);
select ok(left(pg_temp.save(pg_temp.a(), 'custom', 'v1.aaa.bbb.CIFRADO-AC', 'acac', null), 5) in ('22023', '23514'),
  'provedor próprio sem endereço é recusado');
select ok(left(pg_temp.save(pg_temp.a(), 'openai', 'v1.aaa.bbb.CIFRADO-A2', 'aaa2', 'https://x.exemplo.com'), 5)
  in ('22023', '23514'), 'provedor conhecido com endereço é recusado');

-- ---------------------------------------------------------------------------
-- Isolamento: admin de A não vê nem grava nada de B, nem passando o p_org de B
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select string_agg(distinct organization_id::text, ',') from public.ai_credentials $$),
  'a5100000-0000-4000-8000-00000000000a', 'admin A não vê as chaves de B');
select is(pg_temp.val($$ select count(*)::text from public.ai_point_models where organization_id = pg_temp.b() $$),
  '0', 'admin A não vê os pontos de B');
select is(left(pg_temp.code(c), 5), '42501', 'admin A com p_org de B é recusado: ' || label)
  from (values
    ('save_ai_credential', $$ select public.save_ai_credential(pg_temp.b(), 'openai', 'v1.aaa.bbb.INVASOR', 'xxxx', null, true) $$),
    ('set_ai_credential_enabled', $$ select public.set_ai_credential_enabled(pg_temp.b(), 'anthropic', false) $$),
    ('delete_ai_credential', $$ select public.delete_ai_credential(pg_temp.b(), 'anthropic') $$),
    ('set_ai_point_model', $$ select public.set_ai_point_model(pg_temp.b(), 'attendance', 'openai', 'invasor') $$),
    ('reset_ai_point_model', $$ select public.reset_ai_point_model(pg_temp.b(), 'attendance') $$),
    ('ai_point_overview', $$ select * from public.ai_point_overview(pg_temp.b()) $$),
    ('allow_ai_key_test', $$ select public.allow_ai_key_test(pg_temp.b()) $$),
    ('record_ai_credential_test', $$ select public.record_ai_credential_test(pg_temp.b(), 'openai', 'blocked') $$)
  ) as v(label, c);
reset role;
select is(pg_temp.val($$ select string_agg(concat_ws('|', c.provider, c.key_last4, c.enabled,
      coalesce(c.last_test_status, '-'), s.api_key_ciphertext), ';' order by c.provider)
    from public.ai_credentials c join app.ai_credential_secrets s on s.credential_id = c.id
   where c.organization_id = pg_temp.b() $$)
  || '#' || pg_temp.val($$ select string_agg(point || '|' || model, ';') from public.ai_point_models
   where organization_id = pg_temp.b() $$),
  'anthropic|bant|t|-|v1.aaa.bbb.CIFRADO-BANT;openai|bbbb|t|-|v1.aaa.bbb.CIFRADO-B#attendance|modelo-b',
  'B continua igual depois das tentativas de A');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Modelo por ponto e permissões
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select is(pg_temp.point(pg_temp.a(), 'attendance', 'anthropic', 'modelo-a'), '22023 credential_not_found',
  'provedor que só B cadastrou: credential_not_found');
reset role;
select is(left(pg_temp.code($$ insert into public.ai_point_models (organization_id, point, provider, model)
    values (pg_temp.a(), 'followup', 'anthropic', 'modelo-a') $$), 5), '23503',
  'ponto de A apontando para credencial só de B: chave estrangeira recusa');
set local role authenticated;

select pg_temp.act_as('03');
select is(pg_temp.val($$ select count(*)::text from public.ai_credentials $$), '0',
  'quem tem só agents_edit não lê as chaves');
select is(left(pg_temp.save(pg_temp.a(), 'google', 'v1.aaa.bbb.CIFRADO-AG', 'gggg'), 5), '42501',
  'quem tem só agents_edit não salva chave');
select is(pg_temp.point(pg_temp.a(), 'attendance', 'openai', 'modelo-a'), 'ok',
  'quem tem agents_edit define o modelo');
select ok(left(pg_temp.point(pg_temp.a(), 'followup', 'openai', 'modelo com espaço'), 5) in ('22023', '23514'),
  'modelo fora do formato é recusado');
select is(substr(pg_temp.point(pg_temp.a(), 'assistant', 'openai', 'modelo-a'), 7), 'module_off',
  'ponto de módulo desligado: module_off');

select pg_temp.act_as('02');
select is(pg_temp.val($$ select string_agg(point || '|' || provider || '|' || model, ';') from public.ai_point_models $$),
  'attendance|openai|modelo-a', 'quem tem só agents_view lê os pontos da própria clínica');
select is(pg_temp.val($$ select count(*)::text from public.ai_credentials $$), '0',
  'quem tem só agents_view não lê as chaves');
select is(left(pg_temp.point(pg_temp.a(), 'followup', 'openai', 'modelo-a'), 5), '42501',
  'quem tem só agents_view não define');
select is(left(pg_temp.code($$ select public.reset_ai_point_model(pg_temp.a(), 'attendance') $$), 5), '42501',
  'quem tem só agents_view não volta ao padrão');
select is(pg_temp.val($$ select string_agg(point, ',') from public.ai_point_overview(pg_temp.a()) $$),
  'attendance,followup,assistant,records,classifier,embeddings',
  'overview: os usos vêm sempre na mesma ordem');
select is(pg_temp.val($$ select concat_ws('|', module_on, own_provider, own_model, platform_provider,
      platform_ready, array_to_string(own_providers, ','))
    from public.ai_point_overview(pg_temp.a()) where point = 'attendance' $$),
  't|openai|modelo-a|openai|t|custom,openai', 'overview: ponto com chave própria e provedores ligados de A');
select is(pg_temp.val($$ select count(*)::text || '|' || count(*) filter (where point = 'assistant' and not module_on)
      || '|' || count(*) filter (where point = 'records' and not platform_ready)
    from public.ai_point_overview(pg_temp.a()) $$),
  '6|1|1', 'overview: os 6 pontos, módulo desligado e ponto sem padrão');

select pg_temp.act_as('04');
select is(pg_temp.val($$ select (select count(*) from public.ai_credentials) || '|'
      || (select count(*) from public.ai_point_models) $$), '0|0', 'sem permissão: não lê nada');
select is(left(pg_temp.code($$ select * from public.ai_point_overview(pg_temp.a()) $$), 5), '42501',
  'sem permissão: overview recusado');
select is(left(pg_temp.point(pg_temp.a(), 'followup', 'openai', 'modelo-a'), 5), '42501',
  'sem permissão: não define');

-- ---------------------------------------------------------------------------
-- Ninguém grava direto nem lê o texto cifrado
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select is(left(pg_temp.code(c), 5), '42501', 'authenticated não faz direto: ' || label)
  from (values
    ('insert em ai_credentials', $$ insert into public.ai_credentials (organization_id, provider, key_last4, terms_ack_at)
       values (pg_temp.a(), 'deepseek', 'dddd', now()) $$),
    ('update em ai_credentials', $$ update public.ai_credentials set enabled = false $$),
    ('delete em ai_credentials', $$ delete from public.ai_credentials $$),
    ('insert em ai_point_models', $$ insert into public.ai_point_models (organization_id, point, provider, model)
       values (pg_temp.a(), 'followup', 'openai', 'm') $$),
    ('update em ai_point_models', $$ update public.ai_point_models set model = 'm' $$),
    ('delete em ai_point_models', $$ delete from public.ai_point_models $$),
    ('ler app.ai_credential_secrets', $$ select * from app.ai_credential_secrets $$),
    ('ai_credential_secret', $$ select * from public.ai_credential_secret(pg_temp.a(), 'openai') $$),
    ('ai_config_for_call', $$ select * from public.ai_config_for_call(pg_temp.a(), 'attendance') $$),
    ('platform_ai_credential_secret', $$ select * from public.platform_ai_credential_secret('openai') $$)
  ) as v(label, c);

-- ---------------------------------------------------------------------------
-- Degraus da chamada (service_role)
-- ---------------------------------------------------------------------------
set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select api_key_ciphertext || '|' || coalesce(base_url, '-')
    from public.ai_credential_secret(pg_temp.a(), 'custom') $$),
  'v1.aaa.bbb.CIFRADO-AC|https://llm.exemplo.com/v1', 'service_role lê o cifrado e o endereço da clínica');
select is(pg_temp.cfg(pg_temp.a(), 'attendance'),
  '2|ok|own|openai|modelo-a|-|v1.aaa.bbb.CIFRADO-A2;3|ok|platform|openai|modelo-plataforma|-|v1.aaa.bbb.CIFRADO-PLAT',
  'com linha da clínica: own (cifrado de A) e platform abaixo');
select is(pg_temp.val($$ select string_agg(distinct module_key || '|' || allowance_usd_cents, ';')
    from public.ai_config_for_call(pg_temp.a(), 'attendance') $$),
  'ai_agent|1234', 'módulo do ponto e cota da clínica, em centavos');
select is(pg_temp.cfg_status(pg_temp.a(), 'assistant'), 'module_off|-',
  'módulo desligado: só module_off, sem cifrado');

-- A plataforma nunca vai ao endereço da clínica: própria = provedor custom, plataforma = openai.
reset role;
set local role authenticated;
select pg_temp.act_as('01');
do $do$ begin perform pg_temp.point(pg_temp.a(), 'attendance', 'custom', 'modelo-c'); end $do$;
set local role service_role;
select pg_temp.svc();
select is(pg_temp.cfg(pg_temp.a(), 'attendance'),
  '2|ok|own|custom|modelo-c|https://llm.exemplo.com/v1|v1.aaa.bbb.CIFRADO-AC;3|ok|platform|openai|modelo-plataforma|-|v1.aaa.bbb.CIFRADO-PLAT',
  'chave da plataforma não leva o endereço próprio da clínica');
reset role;
set local role authenticated;
select pg_temp.act_as('01');
do $do$ begin perform pg_temp.point(pg_temp.a(), 'attendance', 'openai', 'modelo-a'); end $do$;
set local role service_role;
select pg_temp.svc();

reset role;
update public.organizations set status = 'suspended' where id = pg_temp.a();
set local role service_role;
select is(pg_temp.cfg_status(pg_temp.a(), 'attendance'), 'org_inactive|-',
  'clínica suspensa: só org_inactive, sem cifrado');
reset role;
update public.organizations set status = 'closed' where id = pg_temp.a();
set local role service_role;
select is(pg_temp.cfg_status(pg_temp.a(), 'attendance'), 'org_inactive|-', 'clínica encerrada: org_inactive');
reset role;
update public.organizations set status = 'active' where id = pg_temp.a();

-- Desligada à força (a função recusaria, porque há ponto apontando).
do $do$ begin perform pg_temp.code($$ update public.ai_credentials set enabled = false
  where organization_id = pg_temp.a() and provider = 'openai' $$); end $do$;
set local role service_role;
select is(pg_temp.cfg(pg_temp.a(), 'attendance'),
  '2|own_key_disabled|own|openai|modelo-a|-|-;3|ok|platform|openai|modelo-plataforma|-|v1.aaa.bbb.CIFRADO-PLAT',
  'chave desligada: own_key_disabled sem cifrado e platform abaixo');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.point(pg_temp.a(), 'followup', 'openai', 'modelo-a'), 'P0L41 credential_disabled',
  'apontar para credencial desligada: P0L41');
reset role;
do $do$ begin perform pg_temp.code($$ update public.ai_credentials set enabled = true
  where organization_id = pg_temp.a() and provider = 'openai' $$); end $do$;
select is(left(pg_temp.code($$ update public.ai_credentials set provider = 'google'
    where organization_id = pg_temp.a() and provider = 'openai' $$), 2) <> 'ok'
  and pg_temp.val($$ select count(*)::text from public.ai_credentials
    where organization_id = pg_temp.a() and provider = 'openai' $$) = '1', true,
  'o provedor de uma credencial não muda, nem pelo dono do banco');

-- ---------------------------------------------------------------------------
-- Chave em uso, voltar ao padrão, desligar e excluir
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_ai_credential_enabled(pg_temp.a(), 'openai', false) $$),
  'P0L40 credential_in_use', 'desligar chave em uso: P0L40');
select is(pg_temp.code($$ select public.delete_ai_credential(pg_temp.a(), 'openai') $$),
  'P0L40 credential_in_use', 'excluir chave em uso: P0L40');
select pg_temp.act_as('03');
select is(left(pg_temp.code($$ select public.set_ai_credential_enabled(pg_temp.a(), 'custom', false) $$), 5),
  '42501', 'quem tem só agents_edit não desliga chave');
select is(left(pg_temp.code($$ select public.delete_ai_credential(pg_temp.a(), 'custom') $$), 5),
  '42501', 'quem tem só agents_edit não exclui chave');
select is(pg_temp.code($$ select public.reset_ai_point_model(pg_temp.a(), 'attendance') $$), 'ok',
  'quem tem agents_edit volta o ponto ao padrão');
select is(pg_temp.val($$ select count(*)::text from public.ai_point_models $$), '0', 'a linha do ponto saiu');
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_ai_credential_enabled(pg_temp.a(), 'openai', false) $$), 'ok',
  'sem ponto apontando, desliga');
select is(pg_temp.val($$ select array_to_string(own_providers, ',') from public.ai_point_overview(pg_temp.a())
    where point = 'attendance' $$), 'custom', 'overview não oferece provedor desligado');
select is(pg_temp.code($$ select public.delete_ai_credential(pg_temp.a(), 'openai') $$), 'ok', 'e exclui');
reset role;
select is(pg_temp.val($$ select string_agg(s.api_key_ciphertext, ';') from app.ai_credential_secrets s
    where s.organization_id = pg_temp.a() $$),
  'v1.aaa.bbb.CIFRADO-AC', 'excluir leva o segredo junto');

-- ---------------------------------------------------------------------------
-- Registro de atividades
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select (count(*) > 0)::text from app.audit_log
    where organization_id = pg_temp.a() and entity = 'public.ai_credentials' and action = 'insert' $$),
  'true', 'o insert da chave foi registrado');
select is(pg_temp.val($$ select count(*)::text from app.audit_log l where l::text like '%CIFRADO%' $$),
  '0', 'o texto cifrado não aparece no registro (antes, depois nem metadados)');
select is(pg_temp.val($$ select (count(*) > 0)::text from app.audit_log
    where organization_id is null and entity like 'app.platform_ai%' $$),
  'true', 'as mudanças da plataforma ficam registradas sem clínica');

-- ---------------------------------------------------------------------------
-- Remover padrão e limite de testes de chave
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.code($$ select public.platform_set_ai_point_default('assistant', null, null) $$), 'ok',
  'provedor nulo remove o padrão');
select is(pg_temp.val($$ select count(*)::text from public.platform_get_ai_point_defaults() $$), '1',
  'sobrou um padrão');

select pg_temp.act_as('03');
select is(left(pg_temp.code($$ select public.allow_ai_key_test(pg_temp.a()) $$), 5), '42501',
  'quem não é admin não pede teste de chave');
select is(left(pg_temp.code($$ select public.record_ai_credential_test(pg_temp.a(), 'custom', 'ok') $$), 5),
  '42501', 'quem não é admin não registra teste');
select pg_temp.act_as('01');
select is(pg_temp.val($$ select string_agg(public.allow_ai_key_test(pg_temp.a())::text, ',')
    from generate_series(1, 10) $$),
  'true,true,true,true,true,true,true,true,true,true', '10 testes por hora passam');
select is(pg_temp.val($$ select public.allow_ai_key_test(pg_temp.a())::text $$), 'false',
  'o 11º na mesma hora é negado');
select pg_temp.act_as('05');
select is(pg_temp.val($$ select public.allow_ai_key_test(pg_temp.b())::text $$), 'true',
  'o limite de A não afeta B');
reset role;
do $do$ begin perform pg_temp.code($$ update app.ai_key_tests set requested_at = now() - interval '2 hours'
  where organization_id = pg_temp.a() $$); end $do$;
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.val($$ select public.allow_ai_key_test(pg_temp.a())::text $$), 'true',
  'passada a hora, volta a permitir');

reset role;
-- A base de conhecimento só aceita provedor com embeddings, também no banco.
select throws_ok(
  $$insert into public.ai_point_models (organization_id, point, provider, model)
    values ((select id from public.organizations limit 1), 'embeddings', 'anthropic', 'm')$$,
  '23514', null, 'clinica: embeddings recusa provedor sem embeddings');
select throws_ok(
  $$insert into app.platform_ai_point_defaults (point, provider, model)
    values ('embeddings', 'deepseek', 'm')$$,
  '23514', null, 'plataforma: embeddings recusa provedor sem embeddings');
select has_trigger('app', 'ai_key_tests', 'zz_guard_immutable_keys', 'ai_key_tests com a guarda');

select * from finish();
rollback;
