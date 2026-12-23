-- Tarefas 2.6 e 2.6c: a chave de IA da própria clínica. Tabelas ai_credentials e ai_point_models
-- (+ app.ai_credential_secrets, ai_key_tests) e as funções. Cobre: isolamento entre duas clínicas,
-- quem lê e quem define, ninguém grava direto, o texto cifrado não sai nem vai ao registro,
-- endereço próprio, chave em uso, ai_config_for_call e limite de testes de chave.
-- Nomes repetidos, padrão da clínica, ordem e IA incluída pela plataforma: teste 515.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(112);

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
-- Id da chave pelo nome (nos testes o nome é o provedor); null se não existir.
create function pg_temp.cid(p_org uuid, p_label text) returns uuid
language plpgsql security definer as $$
declare
  v uuid;
begin
  execute 'select id from public.ai_credentials where organization_id = $1 and label = $2'
    into v using p_org, p_label;
  return v;
exception when others then
  return null;
end;
$$;
-- Cria (ou altera, se o nome já existe) a chave com o nome igual ao provedor.
create function pg_temp.save(p_org uuid, p_provider text, p_cipher text, p_last4 text,
  p_url text default null, p_ack boolean default true) returns text language sql as $$
  select pg_temp.code(format('select public.save_ai_credential(%L, %L, %L, %L, %L, %L, %L, %L)',
    p_org, pg_temp.cid(p_org, p_provider), p_provider, p_provider, p_cipher, p_last4, p_url, p_ack))
$$;
create function pg_temp.point(p_org uuid, p_point text, p_provider text, p_model text,
  p_cred_org uuid default null) returns text language sql as $$
  select pg_temp.code(format('select public.set_ai_point_model(%L, %L, %L, %L)', p_org, p_point,
    pg_temp.cid(coalesce(p_cred_org, p_org), p_provider), p_model))
$$;
-- Candidatos: status|source|origin|provider|model|base_url|cifrado|enabled|validated, por ';'.
create function pg_temp.cfg(p_org uuid, p_point text) returns text language sql as $$
  select pg_temp.val(format($q$
    select string_agg(concat_ws('|', status, coalesce(source, '-'), coalesce(origin, '-'),
             coalesce(provider, '-'), coalesce(model, '-'), coalesce(base_url, '-'),
             coalesce(api_key_ciphertext, '-'), enabled, validated), ';' order by source, origin)
      from public.ai_config_for_call(%L, %L) $q$, p_org, p_point))
$$;
-- Linha única de erro: status|cifrado.
create function pg_temp.cfg_status(p_org uuid, p_point text) returns text language sql as $$
  select pg_temp.val(format($q$
    select string_agg(status || '|' || coalesce(api_key_ciphertext, '-'), ';')
      from public.ai_config_for_call(%L, %L) $q$, p_org, p_point))
$$;
grant execute on function pg_temp.act_as(text, text), pg_temp.svc(), pg_temp.a(), pg_temp.b(),
  pg_temp.val(text), pg_temp.code(text), pg_temp.cid(uuid, text),
  pg_temp.save(uuid, text, text, text, text, boolean),
  pg_temp.point(uuid, text, text, text, uuid), pg_temp.cfg(uuid, text), pg_temp.cfg_status(uuid, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Esquema, travas e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_class
    where oid in (to_regclass('public.ai_credentials'), to_regclass('public.ai_point_models'),
                  to_regclass('app.ai_credential_secrets'), to_regclass('app.ai_key_tests'))
      and relrowsecurity $$), '4', 'as 4 tabelas existem com RLS ligada');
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
    from unnest(array['app.ai_credential_secrets', 'app.ai_key_tests']) t
    cross join unnest(array['anon', 'authenticated', 'service_role']) r
   where has_table_privilege(r, t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  '0', 'ninguém do app tem privilégio nas tabelas app de IA');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.save_ai_credential(uuid,uuid,text,text,text,text,text,boolean)',
      'public.set_ai_credential_enabled(uuid,uuid,boolean)',
      'public.delete_ai_credential(uuid,uuid)',
      'public.set_ai_point_model(uuid,text,uuid,text)',
      'public.reset_ai_point_model(uuid,text)',
      'public.ai_point_overview(uuid)',
      'public.allow_ai_key_test(uuid)',
      'public.record_ai_credential_test(uuid,uuid,text,text[])']) f
   where has_function_privilege('authenticated', f, 'EXECUTE')
     and not has_function_privilege('anon', f, 'EXECUTE') $$),
  '8', 'funções de tela: authenticated executa, anon não');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.ai_credential_secret(uuid,uuid)',
      'public.ai_config_for_call(uuid,text)',
      'public.platform_ai_credential_secret(uuid,uuid)']) f
   where has_function_privilege('service_role', f, 'EXECUTE')
     and not has_function_privilege('authenticated', f, 'EXECUTE')
     and not has_function_privilege('anon', f, 'EXECUTE') $$),
  '3', 'funções que devolvem texto cifrado: só service_role');

-- ---------------------------------------------------------------------------
-- Chave da clínica: gravar
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('05');
select is(pg_temp.save(pg_temp.b(), 'openai', 'v1.aaa.bbb.CIFRADO-B', 'bbbb'), 'ok', 'admin B grava a chave de B');
select is(pg_temp.save(pg_temp.b(), 'anthropic', 'v1.aaa.bbb.CIFRADO-BANT', 'bant'), 'ok',
  'admin B grava um provedor que só B tem');
select is(pg_temp.point(pg_temp.b(), 'agent_turn', 'openai', 'modelo-b'), 'ok', 'admin B aponta um ponto de B');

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
select is(pg_temp.code($$ select public.record_ai_credential_test(pg_temp.a(),
    pg_temp.cid(pg_temp.a(), 'openai'), 'ok', array['modelo-a']) $$), 'ok',
  'admin registra o resultado do teste');
select is(pg_temp.save(pg_temp.a(), 'openai', null, null, null, false), 'ok',
  'linha existente sem chave nova e sem novo aceite: mantém');
select is(pg_temp.val($$ select concat_ws('|', key_last4, validated_at is not null,
    array_to_string(models_available, ',')) from public.ai_credentials $$),
  'aaaa|t|modelo-a', 'manter a chave mantém o final e o resultado do teste');
select is(pg_temp.save(pg_temp.a(), 'openai', 'v1.aaa.bbb.CIFRADO-A2', 'aaa2', null, false), 'ok', 'troca a chave');
select is(pg_temp.val($$ select concat_ws('|', key_last4, validated_at is null, validation_error is null)
    from public.ai_credentials $$),
  'aaa2|t|t', 'chave nova zera o resultado do teste');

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
    ('save_ai_credential', $$ select public.save_ai_credential(pg_temp.b(), null, 'x', 'openai', 'v1.aaa.bbb.INVASOR', 'xxxx', null, true) $$),
    ('set_ai_credential_enabled', $$ select public.set_ai_credential_enabled(pg_temp.b(), pg_temp.cid(pg_temp.b(), 'anthropic'), false) $$),
    ('delete_ai_credential', $$ select public.delete_ai_credential(pg_temp.b(), pg_temp.cid(pg_temp.b(), 'anthropic')) $$),
    ('set_ai_point_model', $$ select public.set_ai_point_model(pg_temp.b(), 'agent_turn', pg_temp.cid(pg_temp.b(), 'openai'), 'invasor') $$),
    ('reset_ai_point_model', $$ select public.reset_ai_point_model(pg_temp.b(), 'agent_turn') $$),
    ('ai_point_overview', $$ select * from public.ai_point_overview(pg_temp.b()) $$),
    ('allow_ai_key_test', $$ select public.allow_ai_key_test(pg_temp.b()) $$),
    ('record_ai_credential_test', $$ select public.record_ai_credential_test(pg_temp.b(), pg_temp.cid(pg_temp.b(), 'openai'), 'blocked', '{}') $$)
  ) as v(label, c);
-- Passando a própria clínica com o id da chave de B.
select is(substr(pg_temp.code(c), 7), 'credential_not_found', 'chave de B com p_org de A: ' || label)
  from (values
    ('save_ai_credential', $$ select public.save_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.b(), 'openai'), 'x', 'openai', 'v1.aaa.bbb.INVASOR', 'xxxx', null, true) $$),
    ('set_ai_credential_enabled', $$ select public.set_ai_credential_enabled(pg_temp.a(), pg_temp.cid(pg_temp.b(), 'openai'), false) $$),
    ('delete_ai_credential', $$ select public.delete_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.b(), 'openai')) $$),
    ('record_ai_credential_test', $$ select public.record_ai_credential_test(pg_temp.a(), pg_temp.cid(pg_temp.b(), 'openai'), 'blocked', '{}') $$)
  ) as v(label, c);
reset role;
select is(pg_temp.val($$ select string_agg(concat_ws('|', c.provider, c.key_last4, c.enabled,
      coalesce(c.validation_error, '-'), s.api_key_ciphertext), ';' order by c.provider)
    from public.ai_credentials c join app.ai_credential_secrets s on s.credential_id = c.id
   where c.organization_id = pg_temp.b() $$)
  || '#' || pg_temp.val($$ select string_agg(point || '|' || model, ';') from public.ai_point_models
   where organization_id = pg_temp.b() $$),
  'anthropic|bant|t|-|v1.aaa.bbb.CIFRADO-BANT;openai|bbbb|t|-|v1.aaa.bbb.CIFRADO-B#agent_turn|modelo-b',
  'B continua igual depois das tentativas de A');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Modelo por ponto e permissões
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select is(pg_temp.point(pg_temp.a(), 'agent_turn', 'anthropic', 'modelo-a', pg_temp.b()),
  '22023 credential_not_found', 'chave que é de B: credential_not_found');
reset role;
select is(left(pg_temp.code($$ insert into public.ai_point_models (organization_id, point, provider, model, credential_id)
    values (pg_temp.a(), 'followup_turn', 'anthropic', 'modelo-a', pg_temp.cid(pg_temp.b(), 'anthropic')) $$), 5),
  '23503', 'ponto de A apontando para chave de B: chave estrangeira recusa');
set local role authenticated;

select pg_temp.act_as('03');
select is(pg_temp.val($$ select count(*)::text from public.ai_credentials $$), '0',
  'quem tem só agents_edit não lê as chaves');
select is(left(pg_temp.save(pg_temp.a(), 'google', 'v1.aaa.bbb.CIFRADO-AG', 'gggg'), 5), '42501',
  'quem tem só agents_edit não salva chave');
select is(pg_temp.point(pg_temp.a(), 'agent_turn', 'openai', 'modelo-a'), 'ok',
  'quem tem agents_edit define o modelo');
select ok(left(pg_temp.point(pg_temp.a(), 'followup_turn', 'openai', 'modelo com espaço'), 5) in ('22023', '23514'),
  'modelo fora do formato é recusado');
select is(substr(pg_temp.point(pg_temp.a(), 'assistant', 'openai', 'modelo-a'), 7), 'module_off',
  'ponto de módulo desligado: module_off');

select pg_temp.act_as('02');
select is(pg_temp.val($$ select string_agg(point || '|' || provider || '|' || model, ';') from public.ai_point_models $$),
  'agent_turn|openai|modelo-a', 'quem tem só agents_view lê os pontos da própria clínica');
select is(pg_temp.val($$ select count(*)::text from public.ai_credentials $$), '0',
  'quem tem só agents_view não lê as chaves');
select is(left(pg_temp.point(pg_temp.a(), 'followup_turn', 'openai', 'modelo-a'), 5), '42501',
  'quem tem só agents_view não define');
select is(left(pg_temp.code($$ select public.reset_ai_point_model(pg_temp.a(), 'agent_turn') $$), 5), '42501',
  'quem tem só agents_view não volta ao padrão');
select is(pg_temp.val($$ select string_agg(point, ',' order by point) from
    (select distinct point from public.ai_point_overview(pg_temp.a())) t $$),
  'agent_preview,agent_turn,assistant,audio_transcribe,conversation_classify,followup_turn,image_describe,improve_distill,improve_judge,jailbreak_detect,kb_index,kb_search,memory_summarize,promise_semantic,records_draft,records_transcribe',
  'overview: os 16 usos');
select is(pg_temp.val($$ select concat_ws('|', module_on, source, origin, provider, model, enabled, validated)
    from public.ai_point_overview(pg_temp.a()) where point = 'agent_turn' $$),
  't|own|point|openai|modelo-a|t|f', 'overview: o candidato do uso com chave própria');
select is(pg_temp.val($$ select concat_ws('|', module_on, coalesce(source, '-'))
    from public.ai_point_overview(pg_temp.a()) where point = 'followup_turn' $$),
  't|-', 'overview: uso sem candidato sai sem fonte');
select is(pg_temp.val($$ select module_on::text from public.ai_point_overview(pg_temp.a())
    where point = 'assistant' limit 1 $$), 'false', 'overview: módulo desligado');

select pg_temp.act_as('04');
select is(pg_temp.val($$ select (select count(*) from public.ai_credentials) || '|'
      || (select count(*) from public.ai_point_models) $$), '0|0', 'sem permissão: não lê nada');
select is(left(pg_temp.code($$ select * from public.ai_point_overview(pg_temp.a()) $$), 5), '42501',
  'sem permissão: overview recusado');
select is(left(pg_temp.point(pg_temp.a(), 'followup_turn', 'openai', 'modelo-a'), 5), '42501',
  'sem permissão: não define');

-- ---------------------------------------------------------------------------
-- Ninguém grava direto nem lê o texto cifrado
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select is(left(pg_temp.code(c), 5), '42501', 'authenticated não faz direto: ' || label)
  from (values
    ('insert em ai_credentials', $$ insert into public.ai_credentials (organization_id, label, provider, key_last4, terms_ack_at)
       values (pg_temp.a(), 'x', 'deepseek', 'dddd', now()) $$),
    ('update em ai_credentials', $$ update public.ai_credentials set enabled = false $$),
    ('delete em ai_credentials', $$ delete from public.ai_credentials $$),
    ('insert em ai_point_models', $$ insert into public.ai_point_models (organization_id, point, provider, model, credential_id)
       values (pg_temp.a(), 'followup_turn', 'openai', 'm', pg_temp.cid(pg_temp.a(), 'openai')) $$),
    ('update em ai_point_models', $$ update public.ai_point_models set model = 'm' $$),
    ('delete em ai_point_models', $$ delete from public.ai_point_models $$),
    ('ler app.ai_credential_secrets', $$ select * from app.ai_credential_secrets $$),
    ('ai_credential_secret', $$ select * from public.ai_credential_secret(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'openai')) $$),
    ('ai_config_for_call', $$ select * from public.ai_config_for_call(pg_temp.a(), 'agent_turn') $$),
    ('platform_ai_credential_secret', $$ select * from public.platform_ai_credential_secret(pg_temp.a(), gen_random_uuid()) $$)
  ) as v(label, c);

-- ---------------------------------------------------------------------------
-- Degraus da chamada (service_role)
-- ---------------------------------------------------------------------------
set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select concat_ws('|', api_key_ciphertext, coalesce(base_url, '-'), provider)
    from public.ai_credential_secret(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'custom')) $$),
  'v1.aaa.bbb.CIFRADO-AC|https://llm.exemplo.com/v1|custom',
  'service_role lê o cifrado, o endereço e o provedor da clínica');
select is(pg_temp.val($$ select count(*)::text
    from public.ai_credential_secret(pg_temp.a(), pg_temp.cid(pg_temp.b(), 'openai')) $$),
  '0', 'o cifrado de B não sai pedindo pela clínica A');
select is(pg_temp.cfg(pg_temp.a(), 'agent_turn'),
  'ok|own|point|openai|modelo-a|-|-|t|f', 'candidato próprio do uso; chave sem validação não entrega o cifrado');
select is(pg_temp.val($$ select string_agg(distinct module_key || '|' || allowance_usd_cents, ';')
    from public.ai_config_for_call(pg_temp.a(), 'agent_turn') $$),
  'ai_agent|1234', 'módulo do uso e cota da clínica, em centavos');
select is(pg_temp.cfg_status(pg_temp.a(), 'followup_turn'), 'not_configured|-', 'sem candidato: not_configured');
select is(pg_temp.cfg_status(pg_temp.a(), 'assistant'), 'module_off|-',
  'módulo desligado: só module_off, sem cifrado');

reset role;
update public.organizations set status = 'suspended' where id = pg_temp.a();
set local role service_role;
select is(pg_temp.cfg_status(pg_temp.a(), 'agent_turn'), 'org_inactive|-',
  'clínica suspensa: só org_inactive, sem cifrado');
reset role;
update public.organizations set status = 'closed' where id = pg_temp.a();
set local role service_role;
select is(pg_temp.cfg_status(pg_temp.a(), 'agent_turn'), 'org_inactive|-', 'clínica encerrada: org_inactive');
reset role;
update public.organizations set status = 'active' where id = pg_temp.a();

-- Desligada à força (a função recusaria, porque há uso apontando).
do $do$ begin perform pg_temp.code($$ update public.ai_credentials set enabled = false
  where organization_id = pg_temp.a() and provider = 'openai' $$); end $do$;
set local role service_role;
select is(pg_temp.cfg(pg_temp.a(), 'agent_turn'),
  'ok|own|point|openai|modelo-a|-|-|f|f', 'chave desligada: o candidato sai sem cifrado');
set local role authenticated;
select pg_temp.act_as('01');
select is(substr(pg_temp.point(pg_temp.a(), 'followup_turn', 'openai', 'modelo-a'), 7), 'credential_disabled',
  'apontar para chave desligada: credential_disabled');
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
select is(substr(pg_temp.code($$ select public.set_ai_credential_enabled(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'openai'), false) $$), 7),
  'credential_in_use', 'desligar chave em uso');
select is(substr(pg_temp.code($$ select public.delete_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'openai')) $$), 7),
  'credential_in_use', 'excluir chave em uso');
select pg_temp.act_as('03');
select is(left(pg_temp.code($$ select public.set_ai_credential_enabled(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'custom'), false) $$), 5),
  '42501', 'quem tem só agents_edit não desliga chave');
select is(left(pg_temp.code($$ select public.delete_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'custom')) $$), 5),
  '42501', 'quem tem só agents_edit não exclui chave');
select is(pg_temp.code($$ select public.reset_ai_point_model(pg_temp.a(), 'agent_turn') $$), 'ok',
  'quem tem agents_edit volta o uso ao padrão');
select is(pg_temp.val($$ select count(*)::text from public.ai_point_models $$), '0', 'a linha do uso saiu');
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_ai_credential_enabled(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'openai'), false) $$), 'ok',
  'sem uso apontando, desliga');
select is(pg_temp.val($$ select enabled::text from public.ai_selectable_credentials(pg_temp.a())
    where label = 'openai' $$), 'false', 'a lista de escolha marca a chave desligada');
select is(pg_temp.code($$ select public.delete_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'openai')) $$), 'ok', 'e exclui');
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

-- ---------------------------------------------------------------------------
-- Limite de testes de chave
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('03');
select is(left(pg_temp.code($$ select public.allow_ai_key_test(pg_temp.a()) $$), 5), '42501',
  'quem não é admin não pede teste de chave');
select is(left(pg_temp.code($$ select public.record_ai_credential_test(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'custom'), 'ok', '{}') $$), 5),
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
  $$insert into public.ai_point_models (organization_id, point, provider, model, credential_id)
    values (pg_temp.a(), 'kb_index', 'anthropic', 'm', pg_temp.cid(pg_temp.a(), 'custom'))$$,
  '23514', null, 'clinica: kb_index recusa provedor sem embeddings');
select has_trigger('app', 'ai_key_tests', 'zz_guard_immutable_keys', 'ai_key_tests com a guarda');

select * from finish();
rollback;
