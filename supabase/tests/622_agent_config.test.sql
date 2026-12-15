-- Tarefa 2.10a: configuração do agente (banco e validação). Colunas novas da versão com faixas e
-- padrões, trigger_config validado, chaves do administrador (lei 5), cópia ao duplicar e voltar,
-- lista de candidatos do número. Duas clínicas, A e B. Tudo dentro de begin/rollback.
begin;
select plan(157);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('a6220000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-622-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active'),
  ('b6220000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-622-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30, 'active');
select app.seed_default_roles(id) from public.organizations where slug like 'teste-622-%';
insert into public.org_modules (organization_id, module_key, enabled) values
  ('a6220000-0000-4000-8000-00000000000a', 'ai_agent', true),
  ('b6220000-0000-4000-8000-00000000000b', 'ai_agent', true);

-- 01 admin A · 02 segundo admin A · 03 gestor A (roles_edit + publicar, sem ser admin) ·
-- 04 só edita agentes A · 05 sem nada A · 06 admin B.
insert into auth.users (id, email)
select ('62200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste622.local'
  from unnest(array['01','02','03','04','05','06']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6220000-0000-4000-8000-000000000003', 'a6220000-0000-4000-8000-00000000000a', 'Gestor de teste'),
  ('c6220000-0000-4000-8000-000000000004', 'a6220000-0000-4000-8000-00000000000a', 'Edita agentes'),
  ('c6220000-0000-4000-8000-000000000005', 'a6220000-0000-4000-8000-00000000000a', 'Sem');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c6220000-0000-4000-8000-000000000003', 'a6220000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c6220000-0000-4000-8000-000000000003', 'a6220000-0000-4000-8000-00000000000a', 'ai_channels.agents_edit', null, null),
  ('c6220000-0000-4000-8000-000000000003', 'a6220000-0000-4000-8000-00000000000a', 'ai_channels.agents_publish', null, null),
  ('c6220000-0000-4000-8000-000000000003', 'a6220000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view', null, null),
  ('c6220000-0000-4000-8000-000000000003', 'a6220000-0000-4000-8000-00000000000a', 'clinic_settings.roles_edit', null, null),
  ('c6220000-0000-4000-8000-000000000004', 'a6220000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c6220000-0000-4000-8000-000000000004', 'a6220000-0000-4000-8000-00000000000a', 'ai_channels.agents_edit', null, null),
  ('c6220000-0000-4000-8000-000000000005', 'a6220000-0000-4000-8000-00000000000a', 'patients.view', 'team', null);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org::uuid, ('62200000-0000-4000-8000-0000000000' || v.u)::uuid, 'administrative', 'active', r.id
  from (values
    ('a6220000-0000-4000-8000-00000000000a', '01', null),
    ('a6220000-0000-4000-8000-00000000000a', '02', null),
    ('a6220000-0000-4000-8000-00000000000a', '03', 'Gestor de teste'),
    ('a6220000-0000-4000-8000-00000000000a', '04', 'Edita agentes'),
    ('a6220000-0000-4000-8000-00000000000a', '05', 'Sem'),
    ('b6220000-0000-4000-8000-00000000000b', '06', null)
  ) as v(org, u, role)
  join public.roles r on r.organization_id = v.org::uuid
   and case when v.role is null then r.is_protected else r.name = v.role end;

insert into public.ai_credentials
  (id, organization_id, provider, label, key_last4, terms_ack_at, validated_at, enabled) values
  ('e6220000-0000-4000-8000-000000000001', 'a6220000-0000-4000-8000-00000000000a', 'openai', 'Boa', 'abcd', now(), now(), true),
  ('e6220000-0000-4000-8000-000000000009', 'b6220000-0000-4000-8000-00000000000b', 'openai', 'De B', 'abcd', now(), now(), true);
delete from app.ai_model_catalog;
insert into app.ai_model_catalog (provider, model_id, display_name, supports_tools, supports_vision, source, deprecated_at)
values ('openai', 'modelo-a', 'A', true, false, 'models.dev', null);

-- Canais: A tem 1 e 2 conectados; B tem o 9.
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash)
select ('f6220000-0000-4000-8000-00000000000' || v.n)::uuid, v.org::uuid, 'whatsapp_waha',
       'Canal ' || v.n, 'connected', encode(sha256(('teste-622-' || v.n)::bytea), 'hex')
  from (values
    (1, 'a6220000-0000-4000-8000-00000000000a'),
    (2, 'a6220000-0000-4000-8000-00000000000a'),
    (9, 'b6220000-0000-4000-8000-00000000000b')
  ) as v(n, org);
-- Canais de origem: 1 e 2 de A, 9 de B.
insert into public.lead_channels (id, organization_id, name) values
  ('d6220000-0000-4000-8000-000000000001', 'a6220000-0000-4000-8000-00000000000a', 'Origem 1'),
  ('d6220000-0000-4000-8000-000000000002', 'a6220000-0000-4000-8000-00000000000a', 'Origem 2'),
  ('d6220000-0000-4000-8000-000000000009', 'b6220000-0000-4000-8000-00000000000b', 'Origem 9');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '62200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$ select 'a6220000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$ select 'b6220000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.ch(p_n int) returns uuid language sql immutable as $$
  select ('f6220000-0000-4000-8000-00000000000' || p_n)::uuid
$$;
create function pg_temp.lc(p_n int) returns uuid language sql immutable as $$
  select ('d6220000-0000-4000-8000-00000000000' || p_n)::uuid
$$;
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
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create function pg_temp.aid(p_org uuid, p_name text) returns uuid
language plpgsql security definer as $$
declare
  v uuid;
begin
  execute 'select id from public.ai_agents where organization_id = $1 and name = $2' into v using p_org, p_name;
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
-- Atalhos: agente "Recepção" de A e a versão n dele.
create function pg_temp.ag() returns uuid language sql as $$ select pg_temp.aid(pg_temp.a(), 'Recepção') $$;
create function pg_temp.v(p_n int) returns uuid language sql as $$ select pg_temp.vid(pg_temp.a(), 'Recepção', p_n) $$;
create function pg_temp.cag() returns uuid language sql as $$ select pg_temp.aid(pg_temp.a(), 'Cobrança') $$;
create function pg_temp.cv(p_n int) returns uuid language sql as $$ select pg_temp.vid(pg_temp.a(), 'Cobrança', p_n) $$;
create function pg_temp.mk(p_org uuid, p_name text) returns text language sql as $$
  select pg_temp.code(format('select public.create_ai_agent(%L, %L, %L, %L, %L, %L)',
    p_org, p_name, 'reception', 'Ana', 'Atenda com educação os pacientes.', '{ferramenta_a}'))
$$;
create function pg_temp.save(p_org uuid, p_agent uuid, p_version uuid, p_config jsonb,
  p_channels uuid[] default null) returns text language sql as $$
  select pg_temp.code(format('select * from public.save_ai_agent_draft(%L, %L, %L, %L, %L)',
    p_org, p_agent, p_version, p_config, p_channels))
$$;
create function pg_temp.pub(p_org uuid, p_agent uuid, p_version uuid) returns text language sql as $$
  select pg_temp.code(format('select public.publish_ai_agent_version(%L, %L, %L, null)', p_org, p_agent, p_version))
$$;
create function pg_temp.rev(p_org uuid, p_agent uuid, p_version uuid) returns text language sql as $$
  select pg_temp.code(format('select * from public.revert_ai_agent_version(%L, %L, %L, null)', p_org, p_agent, p_version))
$$;
create function pg_temp.dup(p_org uuid, p_agent uuid, p_name text) returns text language sql as $$
  select pg_temp.code(format('select public.duplicate_ai_agent(%L, %L, %L)', p_org, p_agent, p_name))
$$;
create function pg_temp.key(p_org uuid, p_agent uuid, p_key text, p_on boolean) returns text language sql as $$
  select pg_temp.code(format('select public.set_agent_clinic_key(%L, %L, %L, %L)', p_org, p_agent, p_key, p_on))
$$;
-- Chave e modelo válidos + canal, e publicar: deixa o agente "no ar" com a v1.
create function pg_temp.ready(p_name text, p_channel int, p_extra jsonb default '{}') returns text language sql as $$
  select concat_ws(' / ', pg_temp.mk(pg_temp.a(), p_name),
    pg_temp.save(pg_temp.a(), pg_temp.aid(pg_temp.a(), p_name), pg_temp.vid(pg_temp.a(), p_name, 1),
      jsonb_build_object('credential_id', 'e6220000-0000-4000-8000-000000000001', 'provider', 'openai',
                         'model', 'modelo-a') || p_extra,
      array[pg_temp.ch(p_channel)]),
    pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), p_name), pg_temp.vid(pg_temp.a(), p_name, 1)))
$$;
-- Linha da versão sem identidade nem ciclo de vida, menos as colunas em p_skip.
create function pg_temp.content(p_version uuid, p_skip text[] default '{}') returns text language sql as $$
  select pg_temp.val(format(
    'select (to_jsonb(v) - array[''id'', ''agent_id'', ''version_number'', ''status'', ''note'', ''published_at'',
       ''published_by'', ''superseded_at'', ''created_at'', ''created_by'', ''updated_at''] - %L::text[])::text
       from public.ai_agent_versions v where v.id = %L', p_skip, p_version))
$$;
-- Atualiza uma coluna da versão (como dono do banco); devolve ok ou o código do erro.
create function pg_temp.setv(p_version uuid, p_col text, p_val text) returns text language sql as $$
  select pg_temp.code(format('update public.ai_agent_versions set %I = %L where id = %L', p_col, p_val, p_version))
$$;
-- Um valor de uma coluna da versão.
create function pg_temp.colv(p_version uuid, p_col text) returns text language sql as $$
  select pg_temp.val(format('select coalesce(%I::text, %L) from public.ai_agent_versions where id = %L', p_col, '-', p_version))
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role, anon;

-- As colunas de administrador, que nenhuma cópia por duplicar leva ligadas.
create function pg_temp.adm() returns text[] language sql immutable as $$
  select array['charge_on_booking', 'charge_on_booking_by', 'charge_on_booking_at',
               'register_dependent', 'register_dependent_by', 'register_dependent_at']
$$;
grant execute on function pg_temp.adm() to authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- Esquema e privilégios das funções novas
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from information_schema.columns
    where table_schema = 'public' and table_name = 'ai_agent_versions'
      and column_name = any (array['typing_indicator', 'split_max_messages', 'reply_rest_ms',
        'audio_transcription_enabled', 'handoff_sentiment_enabled', 'handoff_notice', 'team_pause_minutes',
        'phone_commands_enabled', 'auto_return_enabled', 'resume_after_return', 'ignored_phone_phrases',
        'send_intake_form', 'send_intake_form_when', 'send_payment_details', 'send_payment_details_when',
        'charge_on_booking', 'charge_on_booking_by', 'charge_on_booking_at', 'register_dependent',
        'register_dependent_by', 'register_dependent_at', 'max_actions', 'max_reply_chars',
        'reply_cap_count', 'reply_cap_minutes', 'reply_cap_pause_minutes', 'greeting']) $$),
  '27', 'as 27 colunas novas existem na versão');
select ok(coalesce((select p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
    from pg_proc p where p.oid = to_regprocedure('public.set_agent_clinic_key(uuid,uuid,text,boolean)')), false),
  'set_agent_clinic_key: security definer, execute só para authenticated');
select ok(coalesce((select p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
    from pg_proc p where p.oid = to_regprocedure('public.set_ai_agent_priority(uuid,uuid,integer)')), false),
  'set_ai_agent_priority: security definer, execute só para authenticated');
select ok(coalesce((select p.prosecdef
      and has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
    from pg_proc p where p.oid = to_regprocedure('public.ai_agent_candidates_for_channel(uuid,uuid)')), false),
  'ai_agent_candidates_for_channel: security definer, execute só para service_role');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'app.ai_trigger_config_valid(jsonb)', 'app.ai_trigger_config_channels_ok(uuid,jsonb)',
      'app.ai_phrases_valid(text[])']) f
   where to_regprocedure(f) is null
      or has_function_privilege('authenticated', to_regprocedure(f), 'EXECUTE')
      or has_function_privilege('anon', to_regprocedure(f), 'EXECUTE')
      or has_function_privilege('service_role', to_regprocedure(f), 'EXECUTE') $$),
  null, 'as funções internas existem e nenhum papel de API as executa');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.set_agent_clinic_key(uuid,uuid,text,boolean)', 'public.set_ai_agent_priority(uuid,uuid,integer)',
      'public.ai_agent_candidates_for_channel(uuid,uuid)', 'public.save_ai_agent_draft(uuid,uuid,uuid,jsonb,uuid[],timestamptz)',
      'app.ai_trigger_config_valid(jsonb)', 'app.ai_trigger_config_channels_ok(uuid,jsonb)']) f
   where not coalesce(array_to_string((select p.proconfig from pg_proc p where p.oid = to_regprocedure(f)), ',')
                      like '%search_path=""%', false) $$),
  null, 'toda função nova (e a save reescrita) fixa search_path vazio');

-- ---------------------------------------------------------------------------
-- Padrões de fábrica
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.mk(pg_temp.a(), 'Padrão'), 'ok', 'preparação: agente Padrão');
reset role;
select is(pg_temp.val($$ select concat_ws('|', typing_indicator, split_max_messages, reply_rest_ms,
      audio_transcription_enabled, handoff_sentiment_enabled, coalesce(handoff_notice, '-'), team_pause_minutes,
      phone_commands_enabled, auto_return_enabled, resume_after_return, ignored_phone_phrases,
      send_intake_form, send_intake_form_when, send_payment_details, send_payment_details_when,
      charge_on_booking, coalesce(charge_on_booking_by::text, '-'), coalesce(charge_on_booking_at::text, '-'),
      register_dependent, coalesce(register_dependent_by::text, '-'), coalesce(register_dependent_at::text, '-'),
      max_actions, max_reply_chars, reply_cap_count, reply_cap_minutes, reply_cap_pause_minutes,
      coalesce(greeting, '-'))
    from public.ai_agent_versions where id = pg_temp.vid(pg_temp.a(), 'Padrão', 1) $$),
  't|3|0|t|t|-|60|f|f|t|{}|t|first_visit|f|first_visit|f|-|-|f|-|-|10|800|10|10|60|-',
  'versão nova nasce com os padrões do contrato (nenhuma chave de administrador ligada)');

-- ---------------------------------------------------------------------------
-- Salvar rascunho com os campos novos
-- ---------------------------------------------------------------------------
-- Cada campo novo, com valor diferente do padrão, volta igual (o Deskcomm já perdeu chave em silêncio
-- ao salvar: #3877). Campo que o salvar não conhece seria ignorado sem erro.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.save(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Padrão'), pg_temp.vid(pg_temp.a(), 'Padrão', 1), $j$ {
  "typing_indicator": false, "split_max_messages": 5, "reply_rest_ms": 1234, "audio_transcription_enabled": false,
  "handoff_sentiment_enabled": false, "handoff_notice": "Um instante.", "team_pause_minutes": 90,
  "phone_commands_enabled": true, "auto_return_enabled": true, "resume_after_return": false,
  "ignored_phone_phrases": ["ok", "valeu"], "send_intake_form": false, "send_intake_form_when": "always",
  "send_payment_details": true, "send_payment_details_when": "always", "max_actions": 7,
  "max_reply_chars": 1500, "reply_cap_count": 20, "reply_cap_minutes": 30, "reply_cap_pause_minutes": 120,
  "greeting": "Olá!", "trigger_config": {"audience": "unknown", "use_holidays": false} } $j$::jsonb), 'ok',
  'guardar todos os campos novos de uma vez');
reset role;
select is(pg_temp.val($$ select string_agg(e.key, ',') from jsonb_each($j$ {
  "typing_indicator": false, "split_max_messages": 5, "reply_rest_ms": 1234, "audio_transcription_enabled": false,
  "handoff_sentiment_enabled": false, "handoff_notice": "Um instante.", "team_pause_minutes": 90,
  "phone_commands_enabled": true, "auto_return_enabled": true, "resume_after_return": false,
  "ignored_phone_phrases": ["ok", "valeu"], "send_intake_form": false, "send_intake_form_when": "always",
  "send_payment_details": true, "send_payment_details_when": "always", "max_actions": 7,
  "max_reply_chars": 1500, "reply_cap_count": 20, "reply_cap_minutes": 30, "reply_cap_pause_minutes": 120,
  "greeting": "Olá!", "trigger_config": {"audience": "unknown", "use_holidays": false} } $j$::jsonb) e
   where (select to_jsonb(v) -> e.key from public.ai_agent_versions v
           where v.id = pg_temp.vid(pg_temp.a(), 'Padrão', 1)) is distinct from e.value $$),
  null, 'cada um dos 22 campos voltou igual ao que foi guardado');

set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.ready('Recepção', 2, jsonb_build_object(
    'split_max_messages', 4, 'greeting', '  Olá, sou a Ana.  ', 'handoff_notice', 'Vou chamar uma pessoa.',
    'ignored_phone_phrases', jsonb_build_array('ok', 'valeu'), 'team_pause_minutes', 30,
    'trigger_config', jsonb_build_object('audience', 'patients', 'business_hours_only', true,
      'use_holidays', false, 'after_hours', 'notice', 'after_hours_notice', 'Voltamos às 9h.',
      'origin_channel_ids', jsonb_build_array(pg_temp.lc(1))))),
  'ok / ok / ok', 'preparação: v1 com campos novos guardada e publicada');
reset role;
select is(pg_temp.val($$ select concat_ws('|', split_max_messages, greeting, handoff_notice,
      ignored_phone_phrases, team_pause_minutes, trigger_config ->> 'after_hours_notice')
    from public.ai_agent_versions where id = pg_temp.v(1) $$),
  '4|Olá, sou a Ana.|Vou chamar uma pessoa.|{ok,valeu}|30|Voltamos às 9h.',
  'os campos novos foram gravados (apresentação sem as pontas em branco)');

-- Versão publicada continua imutável com cada coluna nova.
select is(pg_temp.val($$ select string_agg(t.c, ',') from (values
      ('typing_indicator', 'false'), ('split_max_messages', '2'), ('reply_rest_ms', '1'),
      ('audio_transcription_enabled', 'false'), ('handoff_sentiment_enabled', 'false'),
      ('handoff_notice', 'novo'), ('team_pause_minutes', '31'), ('phone_commands_enabled', 'true'),
      ('auto_return_enabled', 'true'), ('resume_after_return', 'false'), ('ignored_phone_phrases', '{x}'),
      ('send_intake_form', 'false'), ('send_intake_form_when', 'always'), ('send_payment_details', 'true'),
      ('send_payment_details_when', 'always'), ('charge_on_booking', 'true'), ('register_dependent', 'true'),
      ('max_actions', '11'), ('max_reply_chars', '801'), ('reply_cap_count', '11'), ('reply_cap_minutes', '11'),
      ('reply_cap_pause_minutes', '61'), ('greeting', 'novo')) t(c, v)
   where pg_temp.setv(pg_temp.v(1), t.c, t.v) <> 'P0001 version_immutable' $$),
  null, 'versão publicada recusa mudar qualquer coluna nova (version_immutable)');

-- Migration com versão publicada já existente: alter table add column default não esbarra no gatilho.
select is(pg_temp.code($$ alter table public.ai_agent_versions add column zz_sonda integer not null default 7 $$),
  'ok', 'acrescentar coluna com padrão passa pelo gatilho de imutabilidade');
select is(pg_temp.colv(pg_temp.v(1), 'zz_sonda'), '7', 'a versão publicada antes da coluna lê o padrão');
select is(pg_temp.code($$ alter table public.ai_agent_versions drop column zz_sonda $$), 'ok', 'sonda removida');

-- Rascunho a partir da publicada leva tudo (inclusive os campos novos).
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), null, '{"display_name":"Ana 2"}'), 'ok', 'rascunho v2');
reset role;
select is(pg_temp.content(pg_temp.v(2), array['display_name']), pg_temp.content(pg_temp.v(1), array['display_name']),
  'o rascunho v2 copiou cada campo da v1');

-- Faixas: aceita os extremos, recusa um passo fora (check do banco, na linha do rascunho).
select is(pg_temp.val($$ select string_agg(r.c, ',') from (values
      ('split_max_messages', 1, 5), ('reply_rest_ms', 0, 600000), ('team_pause_minutes', 5, 1440),
      ('max_actions', 1, 25), ('max_reply_chars', 200, 2000), ('reply_cap_count', 3, 50),
      ('reply_cap_minutes', 1, 1440), ('reply_cap_pause_minutes', 5, 1440)) r(c, lo, hi)
   where not (pg_temp.setv(pg_temp.v(2), r.c, r.lo::text) = 'ok'
          and pg_temp.setv(pg_temp.v(2), r.c, r.hi::text) = 'ok'
          and left(pg_temp.setv(pg_temp.v(2), r.c, (r.lo - 1)::text), 5) = '23514'
          and left(pg_temp.setv(pg_temp.v(2), r.c, (r.hi + 1)::text), 5) = '23514') $$),
  null, 'cada faixa numérica aceita os dois extremos e recusa o passo de fora (23514)');
select is(pg_temp.setv(pg_temp.v(2), 'handoff_notice', repeat('a', 500)), 'ok', 'aviso de 500 caracteres passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'handoff_notice', repeat('a', 501)), 5), '23514', 'aviso de 501 não passa');
select is(pg_temp.setv(pg_temp.v(2), 'greeting', repeat('a', 300)), 'ok', 'apresentação de 300 passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'greeting', repeat('a', 301)), 5), '23514', 'apresentação de 301 não passa');
select is(pg_temp.setv(pg_temp.v(2), 'send_intake_form_when', 'always'), 'ok', 'formulário: always passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'send_intake_form_when', 'nunca'), 5), '23514', 'formulário: valor fora da lista');
select is(pg_temp.setv(pg_temp.v(2), 'send_payment_details_when', 'always'), 'ok', 'pagamento: always passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'send_payment_details_when', 'nunca'), 5), '23514', 'pagamento: valor fora da lista');
select is(pg_temp.setv(pg_temp.v(2), 'ignored_phone_phrases',
    '{' || (select string_agg('f' || n, ',') from generate_series(1, 20) n) || '}'), 'ok', '20 frases a ignorar passam');
select is(left(pg_temp.setv(pg_temp.v(2), 'ignored_phone_phrases',
    '{' || (select string_agg('f' || n, ',') from generate_series(1, 21) n) || '}'), 5), '23514', '21 frases não passam');
select is(pg_temp.setv(pg_temp.v(2), 'ignored_phone_phrases', '{' || repeat('a', 100) || '}'), 'ok', 'frase de 100 passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'ignored_phone_phrases', '{' || repeat('a', 101) || '}'), 5), '23514', 'frase de 101 não passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'ignored_phone_phrases', '{"  "}'), 5), '23514', 'frase só com espaços não passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'ignored_phone_phrases', '{a,NULL}'), 5), '23514', 'frase nula não passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'trigger_config', '{"audience":"todos"}'), 5), '23514',
  'a forma de trigger_config também é conferida na linha');
select is(pg_temp.setv(pg_temp.v(2), 'trigger_config', '{}'), 'ok', 'trigger_config {} vale (todos, 24 h)');
-- Chave de administrador ligada tem de ter quem e quando (e desligada não pode ter).
select is(left(pg_temp.setv(pg_temp.v(2), 'charge_on_booking', 'true'), 5), '23514', 'ligada sem quem e quando não passa');
select is(left(pg_temp.setv(pg_temp.v(2), 'register_dependent_by', '62200000-0000-4000-8000-000000000001'), 5), '23514',
  'quem sem ligar não passa');

-- ---------------------------------------------------------------------------
-- trigger_config pelo salvar
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.val($$ select string_agg(t.n, ' ; ') from (values
      ('chave desconhecida', '{"keyword_regex":"oi"}'),
      ('público fora da lista', '{"audience":"todos"}'),
      ('público não é texto', '{"audience":1}'),
      ('horário não é booleano', '{"business_hours_only":"sim"}'),
      ('feriados não é booleano', '{"use_holidays":1}'),
      ('fora do horário fora da lista', '{"after_hours":"responder"}'),
      ('aviso não é texto', '{"after_hours_notice":5}'),
      ('aviso com 501', '{"after_hours_notice":"@501"}'),
      ('canais de origem não é lista', '{"origin_channel_ids":"x"}'),
      ('canal de origem não é uuid', '{"origin_channel_ids":["x"]}'),
      ('mais de 50 canais', '{"origin_channel_ids":"@50"}'),
      ('canal de origem de outra clínica', '{"origin_channel_ids":["d6220000-0000-4000-8000-000000000009"]}'),
      ('canal de origem que não existe', '{"origin_channel_ids":["d6220000-0000-4000-8000-0000000000ff"]}')) t(n, cfg)
   where pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), jsonb_build_object('trigger_config',
        case t.cfg when '{"after_hours_notice":"@501"}' then jsonb_build_object('after_hours_notice', repeat('a', 501))
                   when '{"origin_channel_ids":"@50"}' then jsonb_build_object('origin_channel_ids',
                     (select jsonb_agg(gen_random_uuid()) from generate_series(1, 51)))
                   else t.cfg::jsonb end))
        <> 'P0001 invalid_trigger_config' $$),
  null, 'trigger_config torto, de outra clínica ou com chave desconhecida: invalid_trigger_config');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"trigger_config":null}'),
  'P0001 invalid_trigger_config', 'trigger_config nulo não vale');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"trigger_config":[]}'),
  'P0001 invalid_trigger_config', 'trigger_config que é lista não vale');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), jsonb_build_object('trigger_config',
    jsonb_build_object('audience', 'unknown', 'origin_channel_ids', jsonb_build_array(pg_temp.lc(1), pg_temp.lc(2)),
      'after_hours', 'silent', 'business_hours_only', true, 'use_holidays', true))), 'ok',
  'trigger_config completo e da própria clínica passa');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), jsonb_build_object('trigger_config',
    jsonb_build_object('after_hours', 'notice', 'after_hours_notice', '   '))), 'ok', 'aviso fora do horário só com espaços aceito');
select is(pg_temp.val($$ select coalesce(trigger_config ->> 'after_hours_notice', '-') || '|' ||
      (trigger_config ? 'after_hours_notice')::text from public.ai_agent_versions where id = pg_temp.v(2) $$),
  '-|false', 'e vira ausente (nulo), não texto em branco');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"trigger_config":{}}'), 'ok', 'trigger_config {} passa');

-- Campos novos pelo salvar: em branco vira nulo, 21 frases e faixa fora recusam, nada de parcial.
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2),
    '{"handoff_notice":"   ","greeting":"  ","team_pause_minutes":10,"typing_indicator":false}'), 'ok', 'avisos em branco aceitos');
select is(pg_temp.val($$ select concat_ws('|', coalesce(handoff_notice, '-'), coalesce(greeting, '-'),
      team_pause_minutes, typing_indicator) from public.ai_agent_versions where id = pg_temp.v(2) $$),
  '-|-|10|f', 'aviso e apresentação em branco viram nulo; o resto grava');
select is(left(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"max_actions":26}'), 5), '23514',
  'número fora da faixa não grava');
select is(pg_temp.colv(pg_temp.v(2), 'max_actions'), '25', 'e a coluna ficou como estava (25, o último extremo do teste de faixas)');
select is(left(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), jsonb_build_object('ignored_phone_phrases',
    (select jsonb_agg('f' || n) from generate_series(1, 21) n))), 5), '23514', '21 frases a ignorar recusadas');

-- Salvar duas vezes o mesmo rascunho não cria versão nova.
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"max_reply_chars":900}'), 'ok', 'salvar 1');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"max_reply_chars":900}'), 'ok', 'salvar 2 (igual)');
reset role;
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_versions where agent_id = pg_temp.ag() $$), '2',
  'duas gravações do mesmo rascunho deixam só duas versões');

-- Tela velha: o rascunho mudou desde a leitura (campos novos também) e não grava nada.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code(format('select * from public.save_ai_agent_draft(%L, %L, %L, %L, null, %L)', pg_temp.a(), pg_temp.ag(),
    pg_temp.v(2), '{"greeting":"Velha"}', now() - interval '1 hour')), 'P0001 version_changed',
  'tela velha recusada também para os campos novos');
select is(pg_temp.colv(pg_temp.v(2), 'greeting'), '-', 'e o campo novo não foi escrito');
-- Rascunho já superado pela versão que outra pessoa publicou.
select is(pg_temp.ready('Corrida', 2), 'ok / ok / ok', 'preparação: agente Corrida no ar');
select is(pg_temp.save(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Corrida'), null, '{"greeting":"Rascunho"}'), 'ok',
  'rascunho v2 da Corrida');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Corrida'), pg_temp.vid(pg_temp.a(), 'Corrida', 2)), 'ok',
  'outra pessoa publica a v2');
select is(pg_temp.save(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Corrida'), pg_temp.vid(pg_temp.a(), 'Corrida', 1),
    '{"greeting":"Tarde"}'), 'P0001 version_invalid_state', 'salvar sobre versão que já foi publicada é recusado');

-- ---------------------------------------------------------------------------
-- Permissão e módulo do salvar
-- ---------------------------------------------------------------------------
select pg_temp.act_as('05');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"greeting":"x"}'), '42501 forbidden', 'sem permissão não salva');
select pg_temp.act_as('06');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"greeting":"x"}'), '42501 forbidden', 'admin de B não salva em A');
select pg_temp.act_as('01');

-- ---------------------------------------------------------------------------
-- Chaves do administrador: o salvar recusa; só set_agent_clinic_key mexe
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select string_agg(k, ',') from unnest(pg_temp.adm()) k
   where pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), jsonb_build_object(k, case when k like '%\_by' then
        '62200000-0000-4000-8000-000000000001' when k like '%\_at' then to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        else 'true' end)) <> 'P0001 admin_key_forbidden' $$),
  null, 'salvar rascunho com qualquer chave de administrador (ou o quem e quando) → admin_key_forbidden');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"charge_on_booking":false}'), 'P0001 admin_key_forbidden',
  'mesmo desligando: a chave não passa pelo salvar');
select is(pg_temp.colv(pg_temp.v(2), 'charge_on_booking'), 'false', 'e nada mudou');

select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', true), 'ok', 'admin 01 liga "lançar a cobrança"');
reset role;
select is(pg_temp.val($$ select concat_ws('|', charge_on_booking, charge_on_booking_by = '62200000-0000-4000-8000-000000000001',
      charge_on_booking_at is not null, register_dependent) from public.ai_agent_versions where id = pg_temp.v(2) $$),
  't|t|t|f', 'ligada no rascunho existente, com quem e quando; a outra chave intacta');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_versions where agent_id = pg_temp.ag() $$), '2',
  'não criou versão (já havia rascunho)');
select is(pg_temp.colv(pg_temp.v(1), 'charge_on_booking'), 'false', 'a versão publicada continua desligada');
select is(pg_temp.val($$ select count(*)::text from app.audit_log where organization_id = pg_temp.a()
    and entity = 'public.ai_agent_versions' and entity_id = pg_temp.v(2)::text and action = 'update'
    and after ->> 'charge_on_booking' = 'true' and actor_user_id = '62200000-0000-4000-8000-000000000001' $$), '1',
  'a auditoria registra quem ligou');

-- Duas vezes e ao mesmo tempo (a trava do agente serializa; fica o último gesto).
create temp table first_key as
  select charge_on_booking_by as by, charge_on_booking_at as at
    from public.ai_agent_versions where id = pg_temp.v(2);
grant select on first_key to authenticated;
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', true), 'ok', 'outro admin liga a mesma chave');
reset role;
select is(pg_temp.val($$ select (v.charge_on_booking_by = f.by and v.charge_on_booking_at = f.at)::text
    from public.ai_agent_versions v, first_key f where v.id = pg_temp.v(2) $$), 'true',
  'ligar de novo não troca o quem e o quando da primeira vez');
select ok(pg_get_functiondef(to_regprocedure('public.set_agent_clinic_key(uuid,uuid,text,boolean)')) ~ 'ai_agent_lock',
  'set_agent_clinic_key serializa pela trava do agente (ai_agent_lock)');
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', false), 'ok', 'desligar');
reset role;
select is(pg_temp.val($$ select concat_ws('|', charge_on_booking, coalesce(charge_on_booking_by::text, '-'),
      coalesce(charge_on_booking_at::text, '-')) from public.ai_agent_versions where id = pg_temp.v(2) $$),
  'f|-|-', 'desligar limpa quem e quando');
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', true), 'ok', 'o outro admin liga');
reset role;
select is(pg_temp.colv(pg_temp.v(2), 'charge_on_booking_by'), '62200000-0000-4000-8000-000000000002',
  'fica o último gesto, com o nome de quem o fez');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'register_dependent', true), 'ok', 'a outra chave liga sozinha');
reset role;
select is(pg_temp.val($$ select concat_ws('|', charge_on_booking, register_dependent,
      register_dependent_by = '62200000-0000-4000-8000-000000000001') from public.ai_agent_versions where id = pg_temp.v(2) $$),
  't|t|t', 'as duas chaves coexistem');

-- Sem permissão, sem módulo, chave ou agente errados.
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', true), '42501 forbidden',
  'gestor com roles_edit e publicar, sem ser administrador, não liga');
select pg_temp.act_as('04');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', true), '42501 forbidden', 'quem só edita agentes não liga');
select pg_temp.act_as('05');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', true), '42501 forbidden', 'sem permissão não liga');
select pg_temp.act_as('06');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', true), '42501 forbidden', 'admin de B não liga em A');
select is(pg_temp.key(pg_temp.b(), pg_temp.ag(), 'charge_on_booking', true), 'P0001 agent_not_found',
  'agente de A pelo caminho de B: não existe');
select pg_temp.act_as('01');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'outra_chave', true), 'P0001 invalid_key', 'chave desconhecida');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking_by', true), 'P0001 invalid_key', 'o campo do "quem" não é chave');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', null), 'P0001 invalid_key',
  'ligado/desligado nulo não vale');
select is(pg_temp.key(pg_temp.a(), 'a6220000-0000-4000-8000-0000000000ff', 'charge_on_booking', true), 'P0001 agent_not_found',
  'agente que não existe');
reset role;
update public.org_modules set enabled = false
 where organization_id = 'a6220000-0000-4000-8000-00000000000a' and module_key = 'ai_agent';
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.key(pg_temp.a(), pg_temp.ag(), 'charge_on_booking', true), '22023 module_off', 'sem o módulo de IA: module_off');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), '{"greeting":"x"}'), '22023 module_off', 'o salvar também');
reset role;
update public.org_modules set enabled = true
 where organization_id = 'a6220000-0000-4000-8000-00000000000a' and module_key = 'ai_agent';

-- Agente sem rascunho: ligar a chave cria o rascunho a partir da publicada.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.ready('Cobrança', 2, '{"greeting":"Cobrança aqui","max_actions":7}'), 'ok / ok / ok', 'preparação: agente Cobrança no ar');
select is(pg_temp.key(pg_temp.a(), pg_temp.cag(), 'charge_on_booking', true), 'ok', 'ligar sem rascunho cria um');
reset role;
select is(pg_temp.val($$ select string_agg(version_number || ':' || status, ',' order by version_number)
    from public.ai_agent_versions where agent_id = pg_temp.cag() $$), '1:published,2:draft',
  'a v1 segue no ar e nasceu o rascunho v2');
select is(pg_temp.content(pg_temp.cv(2), pg_temp.adm()), pg_temp.content(pg_temp.cv(1), pg_temp.adm()),
  'o rascunho novo é cópia da publicada, menos a chave');
select is(pg_temp.colv(pg_temp.cv(2), 'charge_on_booking'), 'true', 'com a chave ligada no rascunho');
select is(pg_temp.colv(pg_temp.cv(1), 'charge_on_booking'), 'false', 'e desligada na publicada');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.pub(pg_temp.a(), pg_temp.cag(), pg_temp.cv(2)), 'ok', 'publicar a v2 (chave ligada)');

-- ---------------------------------------------------------------------------
-- Cópia: duplicar zera as chaves; rascunho e voltar mantêm
-- ---------------------------------------------------------------------------
select is(pg_temp.dup(pg_temp.a(), pg_temp.cag(), 'Cobrança (cópia)'), 'ok', 'duplicar o agente com a chave ligada');
reset role;
select is(pg_temp.content(pg_temp.vid(pg_temp.a(), 'Cobrança (cópia)', 1), pg_temp.adm()),
  pg_temp.content(pg_temp.cv(2), pg_temp.adm()), 'a cópia leva todos os campos novos');
select is(pg_temp.val($$ select concat_ws('|', charge_on_booking, coalesce(charge_on_booking_by::text, '-'),
      coalesce(charge_on_booking_at::text, '-'), register_dependent, coalesce(register_dependent_by::text, '-'),
      coalesce(register_dependent_at::text, '-')) from public.ai_agent_versions
    where id = pg_temp.vid(pg_temp.a(), 'Cobrança (cópia)', 1) $$),
  'f|-|-|f|-|-', 'e nasce com as chaves do administrador desligadas');
select is(pg_temp.colv(pg_temp.cv(2), 'charge_on_booking'), 'true', 'a original continua ligada');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.save(pg_temp.a(), pg_temp.cag(), null, '{"greeting":"Terceira"}'), 'ok',
  'rascunho novo a partir da publicada (v3)');
reset role;
select is(pg_temp.val($$ select concat_ws('|', charge_on_booking, charge_on_booking_by = '62200000-0000-4000-8000-000000000001',
      greeting) from public.ai_agent_versions where id = pg_temp.cv(3) $$), 't|t|Terceira',
  'o rascunho mantém a chave ligada (e o texto novo)');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.rev(pg_temp.a(), pg_temp.cag(), pg_temp.cv(2)), 'ok', 'voltar para a v2 cria a v4');
reset role;
select is(pg_temp.content(pg_temp.cv(4)), pg_temp.content(pg_temp.cv(2)),
  'voltar copia cada campo, as chaves do administrador também');

-- ---------------------------------------------------------------------------
-- Voltar e publicar versão aposentada: quem não é administrador não religa as chaves dele
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.ready('Volta', 2), 'ok / ok / ok', 'preparação: agente Volta no ar (v1, chave desligada)');
select is(pg_temp.key(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), 'charge_on_booking', true), 'ok', 'admin liga a chave (rascunho v2)');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 2)), 'ok', 'v2 no ar com a chave');
select is(pg_temp.key(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), 'charge_on_booking', false), 'ok', 'admin desliga (rascunho v3)');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 3)), 'ok', 'v3 no ar sem a chave; v2 aposentada com ela');
select pg_temp.act_as('03');
select is(pg_temp.rev(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 2)),
  'P0001 admin_key_forbidden', 'gestor (não administrador) não volta para versão com a chave que o admin desligou');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 2)),
  'P0001 admin_key_forbidden', 'nem publica essa versão aposentada direto');
select is(pg_temp.rev(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 1)), 'ok',
  'o gestor volta para versão sem a chave (v4)');
select pg_temp.act_as('01');
select is(pg_temp.rev(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 2)), 'ok',
  'o administrador volta para a versão com a chave (v5)');
select is(pg_temp.key(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), 'register_dependent', true), 'ok', 'admin liga a outra chave no rascunho');
select pg_temp.act_as('03');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 6)), 'P0001 admin_key_forbidden',
  'o gestor não publica rascunho que liga uma chave que o ar não tem (dependente)');
select pg_temp.act_as('01');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 6)), 'ok',
  'o administrador publica esse rascunho');
select pg_temp.act_as('03');
select is(pg_temp.rev(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta'), pg_temp.vid(pg_temp.a(), 'Volta', 5)), 'ok',
  'e volta para versão cuja chave já está ligada no ar (nada novo é ligado)');
reset role;
select is(pg_temp.val($$ select concat_ws('|', charge_on_booking, register_dependent) from public.ai_agent_versions
    where id = pg_temp.vid(pg_temp.a(), 'Volta', 7) $$), 't|f', 'a v7 no ar: cobrança ligada, dependente desligado (voltou para a v5)');
-- Rascunho clonado com a chave ligada não vira caminho de volta depois que o administrador republica versão sem ela.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.ready('Volta2', 2), 'ok / ok / ok', 'preparação: Volta2 no ar');
select is(pg_temp.key(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta2'), 'charge_on_booking', true), 'ok', 'admin liga (v2 rascunho)');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta2'), pg_temp.vid(pg_temp.a(), 'Volta2', 2)), 'ok', 'v2 no ar com a chave');
select pg_temp.act_as('03');
select is(pg_temp.save(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta2'), null, '{"greeting":"x"}'), 'ok',
  'o gestor guarda um rascunho (v3), clonado da versão no ar com a chave');
select pg_temp.act_as('01');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta2'), pg_temp.vid(pg_temp.a(), 'Volta2', 1)), 'ok',
  'o administrador republica a v1 (sem a chave): a v3 não fica obsoleta');
select pg_temp.act_as('03');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta2'), pg_temp.vid(pg_temp.a(), 'Volta2', 3)), 'P0001 admin_key_forbidden',
  'o gestor não publica o rascunho v3 que religaria a chave');
select pg_temp.act_as('01');
select is(pg_temp.pub(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Volta2'), pg_temp.vid(pg_temp.a(), 'Volta2', 3)), 'ok',
  'o administrador publica a v3 (a decisão é dele)');
reset role;
-- UUID do canal de origem em maiúsculas também vale.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.save(pg_temp.a(), pg_temp.ag(), pg_temp.v(2), jsonb_build_object('trigger_config',
    jsonb_build_object('origin_channel_ids', jsonb_build_array(upper(pg_temp.lc(2)::text))))), 'ok',
  'canal de origem com o id em maiúsculas');
reset role;

-- ---------------------------------------------------------------------------
-- Prioridade do agente
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code(format('select public.set_ai_agent_priority(%L, %L, 5)', pg_temp.a(), pg_temp.ag())), 'ok', 'prioridade 5');
select is(pg_temp.code(format('select public.set_ai_agent_priority(%L, %L, 1001)', pg_temp.a(), pg_temp.ag())),
  'P0001 invalid_priority', 'prioridade fora da faixa');
select is(pg_temp.code(format('select public.set_ai_agent_priority(%L, %L, -1)', pg_temp.a(), pg_temp.ag())),
  'P0001 invalid_priority', 'prioridade negativa');
select pg_temp.act_as('05');
select is(pg_temp.code(format('select public.set_ai_agent_priority(%L, %L, 2)', pg_temp.a(), pg_temp.ag())), '42501 forbidden',
  'sem permissão não muda a prioridade');
select pg_temp.act_as('06');
select is(pg_temp.code(format('select public.set_ai_agent_priority(%L, %L, 2)', pg_temp.a(), pg_temp.ag())), '42501 forbidden',
  'admin de B não muda a de A');
reset role;
select is(pg_temp.val($$ select priority::text from public.ai_agents where id = pg_temp.ag() $$), '5', 'a prioridade gravada é a do admin');

-- ---------------------------------------------------------------------------
-- Candidatos do número
-- ---------------------------------------------------------------------------
-- Alfa (prioridade 5), Beta e Gama (1; Beta mais velho), Pausado (0, pausado), Rascunho (só rascunho),
-- Arquivado, OutroCanal (canal 2). B tem um agente no seu canal 9.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.ready('Alfa', 1), 'ok / ok / ok', 'preparação: Alfa');
select is(pg_temp.ready('Beta', 1), 'ok / ok / ok', 'preparação: Beta');
select is(pg_temp.ready('Gama', 1), 'ok / ok / ok', 'preparação: Gama');
select is(pg_temp.ready('Pausado', 1), 'ok / ok / ok', 'preparação: Pausado');
select is(pg_temp.ready('Arquivado', 1), 'ok / ok / ok', 'preparação: Arquivado');
select is(pg_temp.ready('OutroCanal', 2), 'ok / ok / ok', 'preparação: OutroCanal');
select is(pg_temp.mk(pg_temp.a(), 'Rascunho'), 'ok', 'preparação: Rascunho (sem publicar)');
select is(pg_temp.save(pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Rascunho'), pg_temp.vid(pg_temp.a(), 'Rascunho', 1), '{}',
    array[pg_temp.ch(1)]), 'ok', 'o rascunho aponta para o canal 1');
select is(pg_temp.code(format('select public.set_ai_agent_priority(%L, %L, 5)', pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Alfa'))), 'ok', 'Alfa 5');
select is(pg_temp.code(format('select public.set_ai_agent_priority(%L, %L, 1)', pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Beta'))), 'ok', 'Beta 1');
select is(pg_temp.code(format('select public.set_ai_agent_priority(%L, %L, 1)', pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Gama'))), 'ok', 'Gama 1');
select is(pg_temp.code(format('select public.update_ai_agent(%L, %L, null, null, true, null)', pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Pausado'))), 'ok', 'Pausado pausa');
select is(pg_temp.code(format('select public.update_ai_agent(%L, %L, null, null, null, true)', pg_temp.a(), pg_temp.aid(pg_temp.a(), 'Arquivado'))), 'ok', 'Arquivado arquiva');
reset role;
-- Ordem de criação (a data de criação é fixada no teste: a transação inteira tem o mesmo now()).
alter table public.ai_agents disable trigger zz_guard_immutable_keys;
update public.ai_agents set created_at = now() - interval '10 minutes' where id = pg_temp.aid(pg_temp.a(), 'Beta');
update public.ai_agents set created_at = now() - interval '5 minutes' where id = pg_temp.aid(pg_temp.a(), 'Gama');
alter table public.ai_agents enable trigger zz_guard_immutable_keys;

-- Agente de B pelo canal 9 (preparado como dono do banco: B não tem usuário com permissão de publicar aqui).
insert into public.ai_agents (id, organization_id, name) values
  ('a6220000-0000-4000-8000-0000000000b1', 'b6220000-0000-4000-8000-00000000000b', 'Beta');
insert into public.ai_agent_versions (id, organization_id, agent_id, version_number, status, display_name, system_prompt)
values ('a6220000-0000-4000-8000-0000000000b2', 'b6220000-0000-4000-8000-00000000000b',
        'a6220000-0000-4000-8000-0000000000b1', 1, 'draft', 'Bia', 'Atenda com educação os pacientes.');
insert into public.ai_agent_version_channels (organization_id, agent_version_id, channel_id)
values ('b6220000-0000-4000-8000-00000000000b', 'a6220000-0000-4000-8000-0000000000b2', pg_temp.ch(9));
update public.ai_agent_versions set status = 'published', published_at = now()
 where id = 'a6220000-0000-4000-8000-0000000000b2';
update public.ai_agents set published_version_id = 'a6220000-0000-4000-8000-0000000000b2'
 where id = 'a6220000-0000-4000-8000-0000000000b1';

set local role service_role;
select is(pg_temp.val($$ select string_agg(g.name, ',' order by c.ord) from (
      select c.*, row_number() over () as ord
        from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(1)) c) c
    join public.ai_agents g on g.id = c.agent_id $$),
  'Beta,Gama,Alfa,Pausado',
  'canal 1 de A: menor prioridade primeiro, depois a data; pausado por último; sem rascunho, arquivado nem outro canal');
select is(pg_temp.val($$ select string_agg(g.name, ',' order by g.name) from
      public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(2)) c
    join public.ai_agents g on g.id = c.agent_id $$), 'Cobrança,Corrida,OutroCanal,Recepção,Volta,Volta2', 'canal 2 de A');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(9)) $$), '0',
  'A pergunta pelo canal de B: nada');
select is(pg_temp.val($$ select string_agg(g.name, ',') from public.ai_agent_candidates_for_channel(pg_temp.b(), pg_temp.ch(9)) c
    join public.ai_agents g on g.id = c.agent_id $$), 'Beta', 'B vê só o seu agente (mesmo nome, outro id)');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.b(), pg_temp.ch(1)) $$), '0',
  'B pergunta pelo canal de A: nada');
select is(pg_temp.val($$ select concat_ws('|', c.paused, c.priority, coalesce(c.trigger_config ->> 'audience', '-'))
    from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(1)) c
   where c.agent_id = pg_temp.aid(pg_temp.a(), 'Alfa') $$), 'f|5|-', 'devolve pausa, prioridade e a configuração da versão publicada (Alfa: padrão {})');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(1)) c
   where c.version_id <> (select published_version_id from public.ai_agents where id = c.agent_id) $$), '0',
  'sempre a versão publicada, nunca o rascunho');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.a(), null) $$), '0',
  'canal nulo: nada');
-- Módulo de IA desligado ou clínica suspensa: ninguém responde.
reset role;
update public.org_modules set enabled = false
 where organization_id = 'a6220000-0000-4000-8000-00000000000a' and module_key = 'ai_agent';
set local role service_role;
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(1)) $$), '0',
  'módulo de IA desligado: nenhum candidato');
reset role;
update public.org_modules set enabled = true
 where organization_id = 'a6220000-0000-4000-8000-00000000000a' and module_key = 'ai_agent';
update public.organizations set status = 'suspended' where id = 'a6220000-0000-4000-8000-00000000000a';
set local role service_role;
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(1)) $$), '0',
  'clínica suspensa: nenhum candidato');
reset role;
update public.organizations set status = 'active' where id = 'a6220000-0000-4000-8000-00000000000a';
set local role service_role;
-- O canal de origem apagado depois de guardado não derruba a lista.
reset role;
delete from public.lead_channels where id = pg_temp.lc(1);
set local role service_role;
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(1)) $$), '4',
  'canal de origem apagado: a lista segue (o filtro é da 2.11a)');
-- Quem não é service_role não executa.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(1)) $$),
  'ERRO 42501: permission denied for function ai_agent_candidates_for_channel', 'authenticated não executa os candidatos');
set local role anon;
select is(left(pg_temp.val($$ select count(*)::text from public.ai_agent_candidates_for_channel(pg_temp.a(), pg_temp.ch(1)) $$), 15),
  'ERRO 42501: per', 'anon não executa os candidatos');
reset role;

select * from finish();
rollback;
