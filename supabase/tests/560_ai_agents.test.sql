-- Tarefa 2.9 (porte do DeskcommCRM): agentes de IA, versões (publicada é imutável), canais da
-- versão, publicar/voltar/duplicar/pausar. Duas clínicas, A e B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(183);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('a5600000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-560-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active'),
  ('b5600000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-560-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30, 'active');
select app.seed_default_roles(id) from public.organizations where slug like 'teste-560-%';
insert into public.org_modules (organization_id, module_key, enabled) values
  ('a5600000-0000-4000-8000-00000000000a', 'ai_agent', true),
  ('b5600000-0000-4000-8000-00000000000b', 'ai_agent', true);

-- 01 admin A · 02 só agents_view A · 03 agents_edit A (sem publish) · 04 sem nada A · 05 admin B.
insert into auth.users (id, email)
select ('56000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste560.local'
  from unnest(array['01','02','03','04','05']) as n;
insert into public.roles (id, organization_id, name) values
  ('c5600000-0000-4000-8000-000000000002', 'a5600000-0000-4000-8000-00000000000a', 'Vê agentes'),
  ('c5600000-0000-4000-8000-000000000003', 'a5600000-0000-4000-8000-00000000000a', 'Edita agentes'),
  ('c5600000-0000-4000-8000-000000000004', 'a5600000-0000-4000-8000-00000000000a', 'Sem');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c5600000-0000-4000-8000-000000000002', 'a5600000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c5600000-0000-4000-8000-000000000003', 'a5600000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c5600000-0000-4000-8000-000000000003', 'a5600000-0000-4000-8000-00000000000a', 'ai_channels.agents_edit', null, null),
  ('c5600000-0000-4000-8000-000000000004', 'a5600000-0000-4000-8000-00000000000a', 'patients.view', 'team', null);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org::uuid, ('56000000-0000-4000-8000-0000000000' || v.u)::uuid, 'administrative', 'active', r.id
  from (values
    ('a5600000-0000-4000-8000-00000000000a', '01', null),
    ('a5600000-0000-4000-8000-00000000000a', '02', 'Vê agentes'),
    ('a5600000-0000-4000-8000-00000000000a', '03', 'Edita agentes'),
    ('a5600000-0000-4000-8000-00000000000a', '04', 'Sem'),
    ('b5600000-0000-4000-8000-00000000000b', '05', null)
  ) as v(org, u, role)
  join public.roles r on r.organization_id = v.org::uuid
   and case when v.role is null then r.is_protected else r.name = v.role end;

-- Chaves de A: 1 boa, 2 desligada, 3 nunca testada, 4 anthropic (sem catálogo). De B: 9.
insert into public.ai_credentials
  (id, organization_id, provider, label, key_last4, terms_ack_at, validated_at, enabled)
select ('e5600000-0000-4000-8000-00000000000' || v.n)::uuid, v.org::uuid, v.provider, v.label, 'abcd',
       now(), case when v.validated then now() end, v.enabled
  from (values
    (1, 'a5600000-0000-4000-8000-00000000000a', 'openai', 'Boa', true, true),
    (2, 'a5600000-0000-4000-8000-00000000000a', 'openai', 'Desligada', true, false),
    (3, 'a5600000-0000-4000-8000-00000000000a', 'openai', 'Sem teste', false, true),
    (4, 'a5600000-0000-4000-8000-00000000000a', 'anthropic', 'Claude', true, true),
    (9, 'b5600000-0000-4000-8000-00000000000b', 'openai', 'De B', true, true)
  ) as v(n, org, provider, label, validated, enabled);

-- Catálogo controlado: openai tem um modelo vivo e um depreciado; anthropic não tem catálogo.
delete from app.ai_model_catalog;
insert into app.ai_model_catalog
  (provider, model_id, display_name, supports_tools, supports_vision, source, deprecated_at)
values ('openai', 'modelo-a', 'A', true, false, 'models.dev', null),
       ('openai', 'modelo-velho', 'Velho', true, false, 'models.dev', now());

-- Canais: A tem 1 e 3 conectados e 2 caído; B tem o 9 conectado.
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash)
select ('f5600000-0000-4000-8000-00000000000' || v.n)::uuid, v.org::uuid, 'whatsapp_waha',
       'Canal ' || v.n, v.status, encode(sha256(('teste-560-' || v.n)::bytea), 'hex')
  from (values
    (1, 'a5600000-0000-4000-8000-00000000000a', 'connected'),
    (2, 'a5600000-0000-4000-8000-00000000000a', 'disconnected'),
    (3, 'a5600000-0000-4000-8000-00000000000a', 'connected'),
    (9, 'b5600000-0000-4000-8000-00000000000b', 'connected')
  ) as v(n, org, status);

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '56000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5600000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5600000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.cred(p_n int) returns uuid language sql immutable as $$
  select ('e5600000-0000-4000-8000-00000000000' || p_n)::uuid
$$;
create function pg_temp.ch(p_n int) returns uuid language sql immutable as $$
  select ('f5600000-0000-4000-8000-00000000000' || p_n)::uuid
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
-- Ids (como dono, para achar a linha mesmo quando o usuário da vez não pode lê-la).
create function pg_temp.aid(p_org uuid, p_name text) returns uuid
language plpgsql security definer as $$
declare
  v uuid;
begin
  execute 'select id from public.ai_agents where organization_id = $1 and name = $2'
    into v using p_org, p_name;
  return v;
exception when others then
  return null;
end;
$$;
create function pg_temp.vid(p_org uuid, p_name text, p_n int) returns uuid
language plpgsql security definer as $$
declare
  v uuid;
begin
  execute 'select v.id from public.ai_agent_versions v join public.ai_agents g on g.id = v.agent_id
            where g.organization_id = $1 and g.name = $2 and v.version_number = $3'
    into v using p_org, p_name, p_n;
  return v;
exception when others then
  return null;
end;
$$;
-- Atalhos para o agente "Recepção" de A.
create function pg_temp.ag() returns uuid language sql as $$ select pg_temp.aid(pg_temp.a(), 'Recepção') $$;
create function pg_temp.v(p_n int) returns uuid language sql as $$
  select pg_temp.vid(pg_temp.a(), 'Recepção', p_n)
$$;
create function pg_temp.bag() returns uuid language sql as $$ select pg_temp.aid(pg_temp.b(), 'Recepção') $$;
create function pg_temp.bv() returns uuid language sql as $$
  select pg_temp.vid(pg_temp.b(), 'Recepção', 1)
$$;
create function pg_temp.mk(p_org uuid, p_name text) returns text language sql as $$
  select pg_temp.code(format('select public.create_ai_agent(%L, %L, %L, %L, %L, %L)',
    p_org, p_name, 'reception', 'Ana', 'Atenda com educação os pacientes.', '{ferramenta_a}'))
$$;
create function pg_temp.save(p_org uuid, p_agent uuid, p_version uuid, p_config jsonb,
  p_channels uuid[] default null) returns text language sql as $$
  select pg_temp.code(format('select * from public.save_ai_agent_draft(%L, %L, %L, %L, %L)',
    p_org, p_agent, p_version, p_config, p_channels))
$$;
create function pg_temp.pub(p_org uuid, p_agent uuid, p_version uuid, p_note text default null)
returns text language sql as $$
  select pg_temp.code(format('select public.publish_ai_agent_version(%L, %L, %L, %L)',
    p_org, p_agent, p_version, p_note))
$$;
create function pg_temp.rev(p_org uuid, p_agent uuid, p_version uuid, p_note text default null)
returns text language sql as $$
  select pg_temp.code(format('select * from public.revert_ai_agent_version(%L, %L, %L, %L)',
    p_org, p_agent, p_version, p_note))
$$;
create function pg_temp.dup(p_org uuid, p_agent uuid, p_name text) returns text language sql as $$
  select pg_temp.code(format('select public.duplicate_ai_agent(%L, %L, %L)', p_org, p_agent, p_name))
$$;
create function pg_temp.upd(p_org uuid, p_agent uuid, p_name text default null, p_mode text default null,
  p_paused boolean default null, p_archived boolean default null) returns text language sql as $$
  select pg_temp.code(format('select public.update_ai_agent(%L, %L, %L, %L, %L, %L)',
    p_org, p_agent, p_name, p_mode, p_paused, p_archived))
$$;
-- Canais de uma versão: finais dos ids, em ordem.
create function pg_temp.chans(p_version uuid) returns text language sql as $$
  select pg_temp.val(format(
    'select coalesce(string_agg(right(channel_id::text, 1), %L order by channel_id), %L)
       from public.ai_agent_version_channels where agent_version_id = %L', ',', '-', p_version))
$$;
-- Situação das versões do agente: '1:superseded,2:published'.
create function pg_temp.hist(p_agent uuid) returns text language sql as $$
  select pg_temp.val(format(
    'select string_agg(version_number || %L || status, %L order by version_number)
       from public.ai_agent_versions where agent_id = %L', ':', ',', p_agent))
$$;
-- Número da versão no ar ('-' = nenhuma).
create function pg_temp.live(p_agent uuid) returns text language sql as $$
  select pg_temp.val(format(
    'select coalesce(v.version_number::text, %L) from public.ai_agents g
       left join public.ai_agent_versions v on v.id = g.published_version_id where g.id = %L', '-', p_agent))
$$;
-- Conteúdo de uma versão, sem identidade nem ciclo de vida.
create function pg_temp.content(p_version uuid) returns text language sql as $$
  select pg_temp.val(format(
    'select (to_jsonb(v) - array[''id'', ''version_number'', ''status'', ''note'', ''published_at'',
       ''published_by'', ''superseded_at'', ''created_at'', ''created_by'', ''updated_at''])::text
       from public.ai_agent_versions v where v.id = %L', p_version))
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Esquema, travas e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_class
    where oid in (to_regclass('public.ai_agents'), to_regclass('public.ai_agent_versions'),
                  to_regclass('public.ai_agent_version_channels'))
      and relrowsecurity $$), '3', 'as 3 tabelas existem com RLS ligada');
select is(pg_temp.val($$ select count(*)::text from pg_trigger t
    where t.tgrelid in (to_regclass('public.ai_agents'), to_regclass('public.ai_agent_versions'),
                        to_regclass('public.ai_agent_version_channels'))
      and t.tgname = 'zz_guard_immutable_keys' $$), '3', 'as 3 tabelas têm zz_guard_immutable_keys');
select is(pg_temp.val($$ select string_agg(t, ',') from unnest(array['public.ai_agents',
      'public.ai_agent_versions', 'public.ai_agent_version_channels']) t
    cross join unnest(array['authenticated', 'service_role']) r
   where not coalesce(has_table_privilege(r, to_regclass(t), 'SELECT')
     and not has_table_privilege(r, to_regclass(t), 'INSERT, UPDATE, DELETE, TRUNCATE')
     and not has_table_privilege('anon', to_regclass(t), 'SELECT, INSERT, UPDATE, DELETE'), false) $$),
  null, 'GRANT: authenticated e service_role só SELECT; anon nada');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.create_ai_agent(uuid,text,text,text,text,text[])',
      'public.save_ai_agent_draft(uuid,uuid,uuid,jsonb,uuid[],timestamptz)',
      'public.publish_ai_agent_version(uuid,uuid,uuid,text,timestamptz)',
      'public.revert_ai_agent_version(uuid,uuid,uuid,text)',
      'public.duplicate_ai_agent(uuid,uuid,text)',
      'public.update_ai_agent(uuid,uuid,text,text,boolean,boolean)']) f
   where not coalesce((select p.prosecdef
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
           and not has_function_privilege('service_role', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções security definer, execute só para authenticated');
select ok(coalesce((select p.prosecdef
      and has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
    from pg_proc p where p.oid = to_regprocedure('public.ai_agent_candidate(uuid,uuid)')), false),
  'ai_agent_candidate: security definer, execute só para service_role');

-- ---------------------------------------------------------------------------
-- Criar
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.mk(pg_temp.a(), 'Recepção'), '42501 forbidden', 'só agents_view não cria');
select pg_temp.act_as('04');
select is(pg_temp.mk(pg_temp.a(), 'Recepção'), '42501 forbidden', 'sem permissão não cria');
select pg_temp.act_as('05');
select is(pg_temp.mk(pg_temp.a(), 'Invasor'), '42501 forbidden', 'admin de B não cria em A');
select is(pg_temp.mk(pg_temp.b(), 'Recepção'), 'ok', 'B cria o seu agente');
select pg_temp.act_as('03');
select is(pg_temp.mk(pg_temp.a(), 'Recepção'), 'ok', 'agents_edit cria; o nome de B não atrapalha');
select is(left(pg_temp.mk(pg_temp.a(), 'Recepção'), 5), '23505', 'nome repetido na clínica');
select is(pg_temp.val($$ select concat_ws('|', version_number, status, display_name, tool_ids, max_steps,
      coalesce(credential_id::text, '-')) from public.ai_agent_versions where agent_id = pg_temp.ag() $$),
  '1|draft|Ana|{ferramenta_a}|10|-', 'nasce com a v1 em rascunho, ferramentas e padrões');

-- ---------------------------------------------------------------------------
-- Salvar rascunho
-- ---------------------------------------------------------------------------
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1),
    '{"max_steps": 7, "inbound_debounce_ms": 5000}', array[pg_temp.ch(1)]), 'ok', 'salva o rascunho');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1),
    '{"system_prompt": "Texto novo do rascunho um."}'), 'ok', 'salva só uma coluna');
select is(pg_temp.val($$ select concat_ws('|', system_prompt, display_name, max_steps, inbound_debounce_ms,
      tool_ids) from public.ai_agent_versions where id = pg_temp.v(1) $$),
  'Texto novo do rascunho um.|Ana|7|5000|{ferramenta_a}', 'o que não foi enviado fica como estava');
select is(pg_temp.chans(pg_temp.v(1)), '1', 'p_channels nulo mantém os canais');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{"inbound_debounce_ms": null}',
    array[pg_temp.ch(2), pg_temp.ch(3)]), 'ok', 'null explícito e lista de canais nova');
select is(pg_temp.val($$ select coalesce(inbound_debounce_ms::text, '-') from public.ai_agent_versions
    where id = pg_temp.v(1) $$), '-', 'chave presente com null grava null');
select is(pg_temp.chans(pg_temp.v(1)), '2,3', 'a lista substitui os canais');
select is(substr(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{}', array[pg_temp.ch(9)]), 7),
  'channel_session_not_found', 'canal de B não entra em versão de A');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1),
    jsonb_build_object('credential_id', pg_temp.cred(c.n), 'provider', 'openai', 'model', 'modelo-a')),
  'P0001 credential_not_found', 'salvar recusa ' || c.label)
  from (values (9, 'chave de B'), (8, 'chave que não existe')) as c(n, label);
select ok(left(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{"model": "modelo-a"}'), 5)
    in ('23514', 'P0001', '22023'),
  'modelo sem chave e provedor é recusado (os três ou nenhum)');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1),
  jsonb_build_object('status', 'published', 'organization_id', pg_temp.b(), 'version_number', 50,
    'chave_inventada', 1)), 'ok', 'chave fora da lista em p_config é ignorada, sem erro');
select is(pg_temp.val($$ select concat_ws('|', status, organization_id = pg_temp.a(), version_number)
    from public.ai_agent_versions where id = pg_temp.v(1) $$), 'draft|t|1',
  'p_config não mexe em situação, clínica nem número');
select pg_temp.act_as('02');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{"max_steps": 3}'), '42501 forbidden',
  'só agents_view não salva');
select pg_temp.act_as('05');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{"max_steps": 3}'), '42501 forbidden',
  'admin de B com p_org de A não salva');
select is(substr(pg_temp.save(pg_temp.b(), pg_temp.ag(), pg_temp.v(1), '{"max_steps": 3}'), 7),
  'agent_not_found', 'admin de B com o p_org dele não alcança o agente de A');
select pg_temp.act_as('01');
select ok(substr(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.bv(), '{"max_steps": 3}'), 7)
    in ('version_invalid_state', 'version_not_found'), 'salvar no agente de A a versão de B é recusado');

-- ---------------------------------------------------------------------------
-- Publicar: recusas
-- ---------------------------------------------------------------------------
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{}', array[pg_temp.ch(1)]), 'ok', 'preparação 2');
select is(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), 'P0001 credential_missing',
  'sem chave na versão e sem fonte de IA na clínica');
reset role;
insert into public.ai_org_model_default (organization_id, credential_id, model)
  values (pg_temp.a(), pg_temp.cred(3), 'modelo-a');
set local role authenticated;
select is(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), 'P0001 credential_missing',
  'fonte de IA nunca testada não conta');
reset role;
update public.ai_org_model_default set credential_id = pg_temp.cred(1) where organization_id = pg_temp.a();
set local role authenticated;

select is(case when pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), jsonb_build_object(
    'credential_id', pg_temp.cred(c.n), 'provider', c.provider, 'model', c.model)) = 'ok'
  then pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)) end, 'P0001 ' || c.expected, 'recusa: ' || c.label)
  from (values
    (2, 'openai', 'modelo-a', 'credential_inactive', 'chave desligada'),
    (3, 'openai', 'modelo-a', 'credential_not_validated', 'chave nunca testada'),
    (1, 'anthropic', 'modelo-a', 'credential_provider_mismatch', 'provedor diferente do da chave'),
    (1, 'openai', 'modelo-x', 'model_not_found', 'modelo fora do catálogo'),
    (1, 'openai', 'modelo-velho', 'model_not_found', 'modelo depreciado')
  ) as c(n, provider, model, expected, label);

select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1),
  '{"credential_id": null, "provider": null, "model": null}', '{}'), 'ok', 'preparação 3');
select is(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), 'P0001 channel_session_not_found',
  'sem canal ligado');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{}', array[pg_temp.ch(2)]), 'ok', 'preparação 4');
select is(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), 'P0001 channel_session_offline',
  'só canal desconectado');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{}', array[pg_temp.ch(1), pg_temp.ch(2)]), 'ok', 'preparação 5');

select pg_temp.act_as('03');
select is(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), '42501 forbidden',
  'agents_edit (lê e edita) sem agents_publish não publica');
select pg_temp.act_as('02');
select is(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), '42501 forbidden', 'só agents_view não publica');
select pg_temp.act_as('05');
select is(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), '42501 forbidden',
  'admin de B com p_org de A não publica');
select is(substr(pg_temp.pub(pg_temp.b(), pg_temp.ag(), pg_temp.v(1)), 7), 'agent_not_found',
  'admin de B com o p_org dele não publica o agente de A');
select is(substr(pg_temp.pub(pg_temp.b(), pg_temp.bag(), pg_temp.v(1)), 7), 'version_not_found',
  'agente de B com versão de A é recusado');
select pg_temp.act_as('01');
select is(substr(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.bv()), 7), 'version_not_found',
  'agente de A com versão de B é recusado');
select is(pg_temp.hist(pg_temp.ag()) || ' ' || pg_temp.live(pg_temp.ag()), '1:draft -',
  'depois das recusas nada foi publicado');

-- ---------------------------------------------------------------------------
-- Publicar v1 e a versão imutável
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select public.publish_ai_agent_version(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), 'primeira') $$),
  null, 'publica a v1 (um canal conectado basta); não havia anterior');
select is(pg_temp.val($$ select concat_ws('|', status, published_at is not null, published_by, note)
    from public.ai_agent_versions where id = pg_temp.v(1) $$),
  'published|t|56000000-0000-4000-8000-000000000001|primeira', 'quem, quando e a nota');
select is(pg_temp.live(pg_temp.ag()), '1', 'o agente aponta para a v1');
select is(substr(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), '{"max_steps": 2}'), 7),
  'version_invalid_state', 'publicada não se salva como rascunho');

reset role;
select is(substr(pg_temp.code(c), 7), 'version_immutable', 'publicada é imutável, até para o dono: ' || label)
  from (values
    ('texto', $$ update public.ai_agent_versions set system_prompt = 'Outro texto qualquer.' where id = pg_temp.v(1) $$),
    ('ferramentas', $$ update public.ai_agent_versions set tool_ids = '{outra}' where id = pg_temp.v(1) $$),
    ('insert de canal', $$ insert into public.ai_agent_version_channels (organization_id, agent_version_id, channel_id)
       values (pg_temp.a(), pg_temp.v(1), pg_temp.ch(3)) $$),
    ('delete de canal', $$ delete from public.ai_agent_version_channels where agent_version_id = pg_temp.v(1) $$)
  ) as x(label, c);
select is(left(pg_temp.code($$ update public.ai_agents set published_version_id = pg_temp.bv()
    where id = pg_temp.ag() $$), 5), '23503', 'o ponteiro nunca aponta versão de outra clínica');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- v2: rascunho não muda o que está no ar; publicar aposenta a v1
-- ---------------------------------------------------------------------------
select pg_temp.act_as('03');
select is(pg_temp.val($$ select version_number::text from public.save_ai_agent_draft(pg_temp.a(), pg_temp.ag(),
    null, '{"system_prompt": "Texto da versão dois."}', null) $$), '2', 'p_version nula cria a v2');
select is(pg_temp.val($$ select concat_ws('|', status, system_prompt, display_name, max_steps, tool_ids)
    from public.ai_agent_versions where id = pg_temp.v(2) $$),
  'draft|Texto da versão dois.|Ana|7|{ferramenta_a}', 'a v2 copia a publicada e sobrepõe o enviado');
select is(pg_temp.chans(pg_temp.v(2)), '1,2', 'a v2 copia os canais');
-- A tela manda só o que mudou: p_config e p_channels omitidos não mexem em nada.
select is(pg_temp.val($$ select version_number::text from public.save_ai_agent_draft(
    p_org => pg_temp.a(), p_agent => pg_temp.ag(), p_version => pg_temp.v(2)) $$), '2',
  'sem p_config nem p_channels grava no mesmo rascunho');
select is(pg_temp.chans(pg_temp.v(2)) || '|' || pg_temp.val($$ select system_prompt
    from public.ai_agent_versions where id = pg_temp.v(2) $$), '1,2|Texto da versão dois.',
  'p_channels omitido mantém os canais e o texto');
select is(pg_temp.val($$ select concat_ws('|', v.version_number, v.system_prompt) from public.ai_agents g
    join public.ai_agent_versions v on v.id = g.published_version_id where g.id = pg_temp.ag() $$),
  '1|Texto novo do rascunho um.', 'salvar rascunho não muda o que está no ar');
select pg_temp.act_as('01');
select is(pg_temp.val($$ select public.publish_ai_agent_version(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), null)::text $$),
  pg_temp.v(1)::text, 'publicar a v2 devolve a anterior');
select is(pg_temp.hist(pg_temp.ag()) || ' ' || pg_temp.live(pg_temp.ag()), '1:superseded,2:published 2',
  'v1 aposentada, v2 no ar');
select is(pg_temp.val($$ select (superseded_at is not null)::text from public.ai_agent_versions
    where id = pg_temp.v(1) $$), 'true', 'superseded_at gravado');
select is(substr(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(2)), 7), 'version_invalid_state',
  'publicar a que já está no ar é recusado');

-- ---------------------------------------------------------------------------
-- Voltar versão
-- ---------------------------------------------------------------------------
select pg_temp.act_as('03');
select is(pg_temp.rev(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), '42501 forbidden', 'voltar exige agents_publish');
select pg_temp.act_as('05');
select is(pg_temp.rev(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), '42501 forbidden', 'admin de B não volta versão de A');
select is(substr(pg_temp.rev(pg_temp.b(), pg_temp.bag(), pg_temp.v(1)), 7), 'version_not_found',
  'B não copia versão de A para o agente dele');
reset role;
update public.channels set status = 'disconnected' where id = pg_temp.ch(1);
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.rev(pg_temp.a(), pg_temp.ag(), pg_temp.v(1)), 'P0001 channel_session_offline',
  'voltar segue as mesmas regras de publicar');
select is(pg_temp.hist(pg_temp.ag()) || ' ' || pg_temp.live(pg_temp.ag()), '1:superseded,2:published 2',
  'a falha no voltar não deixa versão nova nem muda o que está no ar');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_version_channels
    where organization_id = pg_temp.a() $$), '4', 'nem canais soltos');
reset role;
update public.channels set status = 'connected' where id = pg_temp.ch(1);
set local role authenticated;
select is(pg_temp.val($$ select version_number::text
    from public.revert_ai_agent_version(pg_temp.a(), pg_temp.ag(), pg_temp.v(1), 'voltei') $$),
  '3', 'voltar cria a v3');
select is(pg_temp.hist(pg_temp.ag()) || ' ' || pg_temp.live(pg_temp.ag()),
  '1:superseded,2:superseded,3:published 3', 'v3 no ar, nada apagado');
select ok(pg_temp.content(pg_temp.v(3)) = pg_temp.content(pg_temp.v(1)) and pg_temp.content(pg_temp.v(1)) like '{%',
  'a v3 tem o conteúdo da v1');
select is(pg_temp.chans(pg_temp.v(3)), '1,2', 'e os canais da v1');
select is(pg_temp.val($$ select note from public.ai_agent_versions where id = pg_temp.v(3) $$), 'voltei', 'com a nota');
select is(pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(2)), 'ok', 'versão aposentada pode ser publicada de novo');

-- Provedor sem catálogo aceita qualquer modelo.
select is(pg_temp.mk(pg_temp.a(), 'Cobrança'), 'ok', 'preparação 6');
select is(pg_temp.save(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Cobrança'), pg_temp.vid(pg_temp.a(), 'Cobrança', 1),
  jsonb_build_object('credential_id', pg_temp.cred(4), 'provider', 'anthropic', 'model', 'qualquer'),
  array[pg_temp.ch(3)]), 'ok', 'preparação 7');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Cobrança'), pg_temp.vid(pg_temp.a(), 'Cobrança', 1)),
  'ok', 'provedor sem catálogo passa');

-- ---------------------------------------------------------------------------
-- Duplicar (no ar: v2; a v3 é mais nova mas não é rascunho)
-- ---------------------------------------------------------------------------
reset role;
select is(pg_temp.code($$ update public.ai_agents set priority = 7, operation_mode = 'assisted', paused_at = now()
  where id = pg_temp.ag() $$), 'ok', 'preparação 8');
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.dup(pg_temp.a(), pg_temp.ag(), 'Cópia'), '42501 forbidden', 'só agents_view não duplica');
select pg_temp.act_as('05');
select is(pg_temp.dup(pg_temp.a(), pg_temp.ag(), 'Cópia'), '42501 forbidden', 'admin de B não duplica em A');
select is(substr(pg_temp.dup(pg_temp.b(), pg_temp.ag(), 'Cópia'), 7), 'agent_not_found',
  'B não copia agente de A');
select pg_temp.act_as('03');
select is(pg_temp.dup(pg_temp.a(), pg_temp.ag(), 'Cópia'), 'ok', 'agents_edit duplica');
select is(pg_temp.val($$ select concat_ws('|', purpose, priority, operation_mode,
      coalesce(published_version_id::text, '-'), coalesce(paused_at::text, '-'))
    from public.ai_agents where organization_id = pg_temp.a() and name = 'Cópia' $$),
  'reception|7|assisted|-|-', 'copia finalidade, prioridade e modo; nasce sem publicação nem pausa');
select is(pg_temp.hist(pg_temp.aid(pg_temp.a(), 'Cópia')), '1:draft', 'a cópia tem só a v1 em rascunho');
select is(pg_temp.val($$ select system_prompt from public.ai_agent_versions
    where id = pg_temp.vid(pg_temp.a(), 'Cópia', 1) $$), 'Texto da versão dois.',
  'sem rascunho mais novo, copia a publicada');
select is(pg_temp.chans(pg_temp.vid(pg_temp.a(), 'Cópia', 1)), '1,2', 'com os canais');
select is(left(pg_temp.dup(pg_temp.a(), pg_temp.ag(), 'Cópia'), 5), '23505', 'duplicar com nome repetido');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), null, '{"system_prompt": "Texto do rascunho quatro."}',
  array[pg_temp.ch(3)]), 'ok', 'preparação 9');
select is(pg_temp.dup(pg_temp.a(), pg_temp.ag(), 'Cópia 2'), 'ok', 'preparação 10');
select is(pg_temp.val($$ select system_prompt from public.ai_agent_versions
    where id = pg_temp.vid(pg_temp.a(), 'Cópia 2', 1) $$) || ' ' || pg_temp.chans(pg_temp.vid(pg_temp.a(), 'Cópia 2', 1)),
  'Texto do rascunho quatro. 3', 'com rascunho mais novo que a publicada, copia o rascunho');

-- ---------------------------------------------------------------------------
-- Isolamento e leitura (RLS)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('02');
select is(pg_temp.val($$ select concat_ws('|',
    (select count(*) from public.ai_agents),
    (select count(*) from public.ai_agent_versions where organization_id = pg_temp.a()) > 0,
    (select count(*) from public.ai_agent_version_channels where organization_id = pg_temp.a()) > 0,
    (select count(*) from public.ai_agent_versions where organization_id = pg_temp.b()),
    (select count(*) from public.ai_agents where organization_id = pg_temp.b())) $$),
  '4|t|t|0|0', 'quem vê agentes lê as três tabelas de A e nada de B');
select pg_temp.act_as('05');
select is(pg_temp.val($$ select concat_ws('|',
    (select count(*) from public.ai_agents),
    (select count(*) from public.ai_agent_versions),
    (select count(*) from public.ai_agent_version_channels)) $$),
  '1|1|0', 'B lê só o que é dele');
select pg_temp.act_as('04');
select is(pg_temp.val($$ select concat_ws('|',
    (select count(*) from public.ai_agents),
    (select count(*) from public.ai_agent_versions),
    (select count(*) from public.ai_agent_version_channels)) $$),
  '0|0|0', 'sem permissão não lê nada');
select pg_temp.act_as('01');
select is(left(pg_temp.code(c), 5), '42501', 'authenticated não grava direto: ' || label)
  from (values
    ('insert agente', $$ insert into public.ai_agents (organization_id, name) values (pg_temp.a(), 'Direto') $$),
    ('update agente', $$ update public.ai_agents set name = 'Direto' $$),
    ('delete agente', $$ delete from public.ai_agents $$),
    ('insert versão', $$ insert into public.ai_agent_versions (organization_id, agent_id, version_number,
       display_name, system_prompt) values (pg_temp.a(), pg_temp.ag(), 90, 'x', 'Texto direto qualquer.') $$),
    ('update versão', $$ update public.ai_agent_versions set max_steps = 2 $$),
    ('delete versão', $$ delete from public.ai_agent_versions $$),
    ('insert canal', $$ insert into public.ai_agent_version_channels (organization_id, agent_version_id, channel_id)
       values (pg_temp.a(), pg_temp.v(4), pg_temp.ch(1)) $$),
    ('update canal', $$ update public.ai_agent_version_channels set channel_id = pg_temp.ch(1) $$),
    ('delete canal', $$ delete from public.ai_agent_version_channels $$)
  ) as x(label, c);

-- ---------------------------------------------------------------------------
-- Módulo desligado
-- ---------------------------------------------------------------------------
reset role;
update public.org_modules set enabled = false where organization_id = pg_temp.a() and module_key = 'ai_agent';
set local role authenticated;
select is(x.result, '22023 module_off', 'módulo desligado: ' || x.label)
  from (values
    ('criar', pg_temp.mk(pg_temp.a(), 'Desligado')),
    ('salvar', pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(4), '{"max_steps": 2}')),
    ('publicar', pg_temp.pub(pg_temp.a(), pg_temp.ag(), pg_temp.v(4))),
    ('voltar', pg_temp.rev(pg_temp.a(), pg_temp.ag(), pg_temp.v(1))),
    ('duplicar', pg_temp.dup(pg_temp.a(), pg_temp.ag(), 'Desligado')),
    ('atualizar', pg_temp.upd(pg_temp.a(), pg_temp.ag(), p_paused => true))
  ) as x(label, result);
select is(pg_temp.val($$ select count(*)::text from public.ai_agents $$), '0', 'módulo desligado: não lê');
select pg_temp.act_as('04');
select is(pg_temp.mk(pg_temp.a(), 'Desligado'), '42501 forbidden', 'a permissão é conferida antes do módulo');
reset role;
update public.org_modules set enabled = true where organization_id = pg_temp.a() and module_key = 'ai_agent';
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Pausar, modo, arquivar
-- ---------------------------------------------------------------------------
select pg_temp.act_as('02');
select is(pg_temp.upd(pg_temp.a(), pg_temp.ag(), p_paused => true), '42501 forbidden', 'só agents_view não pausa');
select pg_temp.act_as('05');
select is(pg_temp.upd(pg_temp.a(), pg_temp.ag(), p_archived => true), '42501 forbidden',
  'admin de B não arquiva em A');
select is(substr(pg_temp.upd(pg_temp.b(), pg_temp.ag(), p_archived => true), 7), 'agent_not_found',
  'nem pelo p_org dele');
select pg_temp.act_as('03');
select is(pg_temp.upd(pg_temp.a(), pg_temp.ag(), p_paused => false), 'ok', 'despausa');
select is(pg_temp.val($$ select concat_ws('|', coalesce(paused_at::text, '-'), operation_mode, name)
    from public.ai_agents where id = pg_temp.ag() $$), '-|assisted|Recepção',
  'despausar limpa paused_at e não mexe no resto');
select is(pg_temp.upd(pg_temp.a(), pg_temp.ag(), p_mode => 'automatic', p_paused => true), 'ok', 'modo e pausa');
select is(pg_temp.upd(pg_temp.a(), pg_temp.ag(), p_name => 'Balcão'), 'ok', 'renomeia');
select is(pg_temp.val($$ select concat_ws('|', paused_at is not null, operation_mode, coalesce(archived_at::text, '-'))
    from public.ai_agents where organization_id = pg_temp.a() and name = 'Balcão' $$), 't|automatic|-',
  'null não mexe');
select ok(left(pg_temp.upd(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Balcão'), p_mode => 'outro'), 5)
    in ('23514', 'P0001', '22023'),
  'modo inválido é recusado');
select is(pg_temp.upd(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Balcão'), p_archived => true), 'ok', 'arquiva');
select pg_temp.act_as('01');
select is(substr(x.result, 7), 'agent_archived', 'arquivado recusa: ' || x.label)
  from (values
    ('salvar', pg_temp.save(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Balcão'), null, '{"max_steps": 2}')),
    ('publicar', pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Balcão'), pg_temp.vid(pg_temp.a(), 'Balcão', 4))),
    ('voltar', pg_temp.rev(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Balcão'), pg_temp.vid(pg_temp.a(), 'Balcão', 1))),
    ('duplicar', pg_temp.dup(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Balcão'), 'Do arquivo')),
    ('desarquivar', pg_temp.upd(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Balcão'), p_archived => false))
  ) as x(label, result);
select is(pg_temp.val($$ select (archived_at is not null)::text from public.ai_agents
    where organization_id = pg_temp.a() and name = 'Balcão' $$), 'true', 'arquivado não volta');

-- ---------------------------------------------------------------------------
-- Chave do agente: em uso só pela versão publicada; candidato do resolvedor
-- ---------------------------------------------------------------------------
reset role;
update public.organizations set ai_monthly_allowance_cents = 1234 where id = pg_temp.a();
-- 5 custom (com endereço), 6 e 7 openai. Nenhuma é padrão nem de outro uso.
insert into public.ai_credentials
  (id, organization_id, provider, label, base_url, key_last4, terms_ack_at, validated_at)
values (pg_temp.cred(5), pg_temp.a(), 'custom', 'Do agente', 'https://ia.exemplo.com/v1', 'abcd', now(), now()),
       (pg_temp.cred(6), pg_temp.a(), 'openai', 'Segunda', null, 'abcd', now(), now()),
       (pg_temp.cred(7), pg_temp.a(), 'openai', 'De rascunho', null, 'abcd', now(), now());
insert into app.ai_credential_secrets (credential_id, organization_id, api_key_ciphertext)
select pg_temp.cred(n), pg_temp.a(), 'v1.aaa.bbb.CIFRADO-' || n from unnest(array[5, 6, 7]) n;
create function pg_temp.k() returns uuid language sql as $$ select pg_temp.aid(pg_temp.a(), 'Chaveado') $$;
create function pg_temp.kv(p_n int) returns uuid language sql as $$
  select pg_temp.vid(pg_temp.a(), 'Chaveado', p_n)
$$;
create function pg_temp.key_cfg(p_cred int, p_provider text, p_model text) returns jsonb language sql as $$
  select jsonb_build_object('credential_id', pg_temp.cred(p_cred), 'provider', p_provider, 'model', p_model)
$$;
create function pg_temp.uses(p_cred int) returns text language sql as $$
  select pg_temp.val(format(
    'select coalesce(string_agg(use, %L order by use), %L) from public.ai_credential_uses(%L)
      where credential_id = %L', ',', '-', pg_temp.a(), pg_temp.cred(p_cred)))
$$;
create function pg_temp.off(p_cred int) returns text language sql as $$
  select pg_temp.code(format('select public.set_ai_credential_enabled(%L, %L, false)', pg_temp.a(), pg_temp.cred(p_cred)))
$$;
create function pg_temp.del(p_cred int) returns text language sql as $$
  select pg_temp.code(format('select public.delete_ai_credential(%L, %L)', pg_temp.a(), pg_temp.cred(p_cred)))
$$;
create function pg_temp.cand(p_org uuid, p_agent uuid) returns text language sql as $$
  select pg_temp.val(format($q$
    select coalesce(string_agg(concat_ws('|', status, source, origin, right(credential_id::text, 1), provider,
        model, coalesce(base_url, '-'), coalesce(api_key_ciphertext, '-'), enabled, validated, module_key,
        allowance_usd_cents, own_keys_first), ';'), 'nada')
      from public.ai_agent_candidate(%L, %L) $q$, p_org, p_agent))
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.mk(pg_temp.a(), 'Chaveado'), 'ok', 'agente com chave própria');
select is(pg_temp.save(pg_temp.a(), pg_temp.k(), pg_temp.kv(1), pg_temp.key_cfg(5, 'custom', 'modelo-p'),
  array[pg_temp.ch(3)]), 'ok', 'rascunho com a chave 5');
set local role service_role;
select is(pg_temp.cand(pg_temp.a(), pg_temp.k()), 'nada', 'sem publicação: nenhum candidato');
set local role authenticated;
select is(pg_temp.pub(pg_temp.a(), pg_temp.k(), pg_temp.kv(1)), 'ok', 'publica a v1 com a chave 5');

select is(pg_temp.uses(5), 'agent', 'a chave da versão publicada está em uso: agent');
select is(pg_temp.del(5), 'P0L40 credential_in_use', 'não exclui a chave do agente no ar');
select is(pg_temp.off(5), 'P0L40 credential_in_use', 'nem desativa');
select pg_temp.act_as('05');
select is(pg_temp.val($$ select count(*)::text from public.ai_credential_uses(pg_temp.b()) where use = 'agent' $$),
  '0', 'o uso do agente de A não aparece para B');
select is(left(pg_temp.code($$ select * from public.ai_agent_candidate(pg_temp.a(), pg_temp.k()) $$), 5), '42501',
  'authenticated não chama ai_agent_candidate');

set local role service_role;
select is(pg_temp.cand(pg_temp.a(), pg_temp.k()),
  'ok|own|agent|5|custom|modelo-p|https://ia.exemplo.com/v1|v1.aaa.bbb.CIFRADO-5|t|t|ai_agent|1234|f',
  'candidato da versão publicada');
select is(pg_temp.val($$ select string_agg(x, ',' order by x) from (
    select distinct jsonb_object_keys(to_jsonb(t)) x from public.ai_agent_candidate(pg_temp.a(), pg_temp.k()) t) y $$),
  'allowance_usd_cents,api_key_ciphertext,base_url,credential_id,enabled,model,module_key,origin,own_keys_first,'
  || 'provider,source,status,validated', 'as colunas do resolvedor');
select is(pg_temp.cand(pg_temp.b(), pg_temp.k()), 'nada', 'outra clínica: o agente de A não sai pelo p_org de B');
select is(pg_temp.cand(pg_temp.a(), pg_temp.ag()), 'nada', 'agente publicado sem credencial própria');
reset role;
update public.ai_credentials set validated_at = null where id = pg_temp.cred(5);
set local role service_role;
select is(pg_temp.cand(pg_temp.a(), pg_temp.k()), 'ok|own|agent|5|custom|modelo-p|-|-|t|f|ai_agent|1234|f',
  'chave não validada: sem endereço nem cifrado');
reset role;
update public.ai_credentials set validated_at = now(), enabled = false where id = pg_temp.cred(5);
set local role service_role;
select is(pg_temp.cand(pg_temp.a(), pg_temp.k()), 'ok|own|agent|5|custom|modelo-p|-|-|f|t|ai_agent|1234|f',
  'chave desativada: sem endereço nem cifrado');
reset role;
update public.ai_credentials set enabled = true where id = pg_temp.cred(5);
update public.org_modules set enabled = false where organization_id = pg_temp.a() and module_key = 'ai_agent';
set local role service_role;
select is(pg_temp.cand(pg_temp.a(), pg_temp.k()), 'nada', 'módulo desligado: nenhum candidato');
reset role;
update public.org_modules set enabled = true where organization_id = pg_temp.a() and module_key = 'ai_agent';

-- Rascunho não conta; ao publicar a v2 a chave da v1 fica livre.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.save(pg_temp.a(), pg_temp.k(), null, pg_temp.key_cfg(6, 'openai', 'modelo-a')), 'ok',
  'v2 em rascunho com a chave 6');
select is(pg_temp.uses(5) || '/' || pg_temp.uses(6), 'agent/-', 'chave só de rascunho não está em uso');
select is(pg_temp.pub(pg_temp.a(), pg_temp.k(), pg_temp.kv(2)), 'ok', 'publica a v2');
select is(pg_temp.uses(5) || '/' || pg_temp.uses(6), '-/agent', 'chave só de versão antiga não está em uso');
set local role service_role;
select is(pg_temp.cand(pg_temp.a(), pg_temp.k()),
  'ok|own|agent|6|openai|modelo-a|-|v1.aaa.bbb.CIFRADO-6|t|t|ai_agent|1234|f', 'o candidato segue a publicada');
set local role authenticated;
select is(pg_temp.off(5), 'ok', 'desativa a chave da versão antiga');
select is(pg_temp.del(5), 'ok', 'e exclui: a versão antiga não prende a chave');
select is(pg_temp.val($$ select (credential_id = pg_temp.cred(5))::text from public.ai_agent_versions
    where id = pg_temp.kv(1) $$), 'true', 'a versão antiga continua como era');
select is(pg_temp.pub(pg_temp.a(), pg_temp.k(), pg_temp.kv(1)), 'P0001 credential_not_found',
  'publicar versão de chave excluída é recusado');
select is(pg_temp.rev(pg_temp.a(), pg_temp.k(), pg_temp.kv(1)), 'P0001 credential_not_found',
  'voltar para ela também');
select is(pg_temp.hist(pg_temp.k()) || ' ' || pg_temp.live(pg_temp.k()), '1:superseded,2:published 2',
  'sem lixo e com a v2 no ar');
select is(pg_temp.save(pg_temp.a(), pg_temp.k(), null, pg_temp.key_cfg(7, 'openai', 'modelo-a')), 'ok',
  'v3 em rascunho com a chave 7');
select is(pg_temp.del(7), 'ok', 'exclui chave usada só por rascunho');
select is(pg_temp.pub(pg_temp.a(), pg_temp.k(), pg_temp.kv(3)), 'P0001 credential_not_found',
  'o rascunho de chave excluída não publica');

-- Arquivado solta a chave.
select is(pg_temp.upd(pg_temp.a(), pg_temp.k(), p_archived => true), 'ok', 'arquiva o agente');
select is(pg_temp.uses(6), '-', 'agente arquivado não prende a chave');
set local role service_role;
select is(pg_temp.cand(pg_temp.a(), pg_temp.k()), 'nada', 'agente arquivado: nenhum candidato');
set local role authenticated;
select is(pg_temp.del(6), 'ok', 'exclui a chave do agente arquivado');

-- ---------------------------------------------------------------------------
-- Rascunho superado, texto que mudou por baixo e números para quem só vê agentes
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.mk(pg_temp.a(), 'Corrida'), 'ok', 'preparação: agente Corrida');
create function pg_temp.co() returns uuid language sql as $$ select pg_temp.aid(pg_temp.a(), 'Corrida') $$;
create function pg_temp.cv(p_n int) returns uuid language sql as $$
  select pg_temp.vid(pg_temp.a(), 'Corrida', p_n)
$$;
create function pg_temp.seen(p_version uuid) returns timestamptz language sql security definer as $$
  select updated_at from public.ai_agent_versions where id = p_version
$$;
create function pg_temp.save_seen(p_version uuid, p_seen timestamptz) returns text language sql as $$
  select pg_temp.code(format(
    'select * from public.save_ai_agent_draft(%L, %L, %L, %L, null, %L)',
    pg_temp.a(), pg_temp.co(), p_version, '{"display_name":"Bia"}', p_seen))
$$;
create function pg_temp.pub_seen(p_version uuid, p_seen timestamptz) returns text language sql as $$
  select pg_temp.code(format('select public.publish_ai_agent_version(%L, %L, %L, null, %L)',
    pg_temp.a(), pg_temp.co(), p_version, p_seen))
$$;
grant execute on all functions in schema pg_temp to authenticated;
select is(pg_temp.save(pg_temp.a(), pg_temp.co(), pg_temp.cv(1), '{}', array[pg_temp.ch(1)]), 'ok',
  'preparação: canal no v1');
select is(pg_temp.save_seen(pg_temp.cv(1), now() - interval '1 hour'), 'P0001 version_changed',
  'guardar recusa quando o rascunho mudou desde a leitura');
select is(pg_temp.pub_seen(pg_temp.cv(1), now() - interval '1 hour'), 'P0001 version_changed',
  'publicar recusa o texto que quem publica não viu');
select is(pg_temp.save_seen(pg_temp.cv(1), pg_temp.seen(pg_temp.cv(1))), 'ok', 'guardar com a leitura em dia');
select is(pg_temp.pub_seen(pg_temp.cv(1), pg_temp.seen(pg_temp.cv(1))), 'ok', 'publicar com a leitura em dia');
select is(pg_temp.save(pg_temp.a(), pg_temp.co(), null, '{"display_name":"Rui"}'), 'ok', 'rascunho v2');
select is(pg_temp.rev(pg_temp.a(), pg_temp.co(), pg_temp.cv(1)), 'ok', 'voltar para a v1 cria a v3');
select is(pg_temp.save(pg_temp.a(), pg_temp.co(), pg_temp.cv(2), '{"display_name":"Eva"}'),
  'P0001 version_invalid_state', 'rascunho superado pela publicada não grava');
select is(pg_temp.pub(pg_temp.a(), pg_temp.co(), pg_temp.cv(2)), 'P0001 version_invalid_state',
  'rascunho superado pela publicada não vai ao ar');
select is(pg_temp.save(pg_temp.a(), pg_temp.co(), null, '{"display_name":"Lia"}'), 'ok',
  'sem rascunho vigente, guardar sem versão cria o rascunho v4');
select is(pg_temp.save(pg_temp.a(), pg_temp.co(), null, '{"display_name":"Zé"}'),
  'P0001 version_changed', 'com rascunho vigente, guardar sem versão recusa em vez de criar outro');

select pg_temp.act_as('02');
select is(pg_temp.val($$ select string_agg(name || ':' || status, ',' order by name)
    from public.ai_agent_channels(pg_temp.a()) $$),
  'Canal 1:connected,Canal 2:disconnected,Canal 3:connected',
  'quem só vê agentes lê nome e estado dos números da própria clínica');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_channels(pg_temp.b()) $$),
  'ERRO 42501: forbidden', 'e não os de outra clínica');
select pg_temp.act_as('04');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_channels(pg_temp.a()) $$),
  'ERRO 42501: forbidden', 'sem agents_view não lê os números');
reset role;

-- ---------------------------------------------------------------------------
-- Registro de atividades e exclusão em cascata
-- ---------------------------------------------------------------------------
reset role;
select is(pg_temp.val($$ select string_agg(distinct entity, ',' order by entity) from app.audit_log
    where organization_id = pg_temp.a() and entity like 'public.ai\_agent%' $$),
  'public.ai_agent_version_channels,public.ai_agent_versions,public.ai_agents', 'as três tabelas são auditadas');
select is(pg_temp.code($$ delete from public.ai_agents where id = pg_temp.aid(pg_temp.a(), 'Cobrança') $$), 'ok',
  'excluir o agente leva versões publicadas e seus canais (a trava não barra a cascata)');

select * from finish();
rollback;
