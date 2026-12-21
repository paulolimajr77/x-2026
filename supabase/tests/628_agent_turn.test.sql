-- Tarefa 2.11a: turno do agente. Traço (app.agent_turn_traces), funções do worker (só
-- service_role), contexto sem outra clínica nem campo clínico, resposta que respeita a equipe,
-- passagem e a espera de inbound_debounce_ms. Tudo em begin/rollback; UUIDs fixos (a628…/b628…).
begin;
select plan(59);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6280000-0000-4000-8000-00000000000a', 'Clínica A628', 'teste-628-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6280000-0000-4000-8000-00000000000b', 'Clínica B628', 'teste-628-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-628-%';

-- 01 vê conversas em A · 02 vê conversas em B · 03 membro de A sem conversas.
insert into auth.users (id, email)
select ('62800000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste628.local'
  from unnest(array['01', '02', '03']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6280000-0000-4000-8000-000000000001', 'a6280000-0000-4000-8000-00000000000a', 'Leitura'),
  ('c6280000-0000-4000-8000-000000000002', 'b6280000-0000-4000-8000-00000000000b', 'Leitura'),
  ('c6280000-0000-4000-8000-000000000003', 'a6280000-0000-4000-8000-00000000000a', 'Sem conversas');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6280000-0000-4000-8000-000000000001', 'a6280000-0000-4000-8000-00000000000a',
   'ai_channels.conversations_view'),
  ('c6280000-0000-4000-8000-000000000002', 'b6280000-0000-4000-8000-00000000000b',
   'ai_channels.conversations_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select r.organization_id, ('62800000-0000-4000-8000-0000000000' || right(r.id::text, 2))::uuid,
       'administrative', 'active', r.id
  from public.roles r where r.id::text like 'c6280000%';

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6280000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6280000-0000-4000-8000-00000000000b'::uuid $$;
-- Canais: 0a e 0c (A), 0b (B).
create function pg_temp.ch(p text) returns uuid language sql immutable as $$
  select ('d6280000-0000-4000-8000-0000000000' || p)::uuid $$;
-- Conversas: 01..03 (A), 0b (B).
create function pg_temp.cv(p text) returns uuid language sql immutable as $$
  select ('e6280000-0000-4000-8000-0000000000' || p)::uuid $$;
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare v text;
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
  return sqlstate;
end;
$$;
create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '62800000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.cv(text), pg_temp.val(text),
  pg_temp.code(text) to authenticated;

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  (pg_temp.ch('0a'), pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected', repeat('6', 63) || 'a'),
  (pg_temp.ch('0c'), pg_temp.a(), 'telegram', 'Telegram A', 'connected', repeat('6', 63) || 'c'),
  (pg_temp.ch('0b'), pg_temp.b(), 'whatsapp_waha', 'WhatsApp B', 'connected', repeat('6', 63) || 'b');
insert into public.contacts (id, organization_id, display_name, address_kind, address)
select ('f6280000-0000-4000-8000-0000000000' || n)::uuid, o::uuid, 'Contato ' || n, 'phone', t
  from (values
    ('01', 'a6280000-0000-4000-8000-00000000000a', '+351910000628'),
    ('02', 'a6280000-0000-4000-8000-00000000000a', '+351910000629'),
    ('03', 'a6280000-0000-4000-8000-00000000000a', '+351910000630'),
    ('0b', 'b6280000-0000-4000-8000-00000000000b', '+5511900000628')) x(n, o, t);
insert into public.conversations (id, organization_id, channel_id, contact_id)
select pg_temp.cv(n), o::uuid, pg_temp.ch(c), ('f6280000-0000-4000-8000-0000000000' || n)::uuid
  from (values
    ('01', 'a6280000-0000-4000-8000-00000000000a', '0a'),
    ('02', 'a6280000-0000-4000-8000-00000000000a', '0c'),
    ('03', 'a6280000-0000-4000-8000-00000000000a', '0c'),
    ('0b', 'b6280000-0000-4000-8000-00000000000b', '0b')) x(n, o, c);

insert into public.patients (organization_id, full_name, phone_e164, chief_complaint) values
  (pg_temp.a(), 'Rui Alves', '+351910000628', 'QUEIXA-CLINICA-628'),
  (pg_temp.b(), 'Bruno Outro', '+351910000628', 'QUEIXA-DE-B');
insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, status)
values (pg_temp.a(), 'Fisio A628', 50, true, 4000, 'active'),
       (pg_temp.a(), 'Desativado A628', 30, true, 100, 'inactive'),
       (pg_temp.b(), 'Servico B628', 60, true, 9000, 'active');

-- Entrada de um texto: o gatilho cria o job agent_turn.
create function pg_temp.msg_in(p_conv text, p_text text) returns void language sql as $$
  insert into public.messages (organization_id, conversation_id, direction, author_kind,
                               message_text, status)
  select organization_id, id, 'in', 'contact', p_text, 'received'
    from public.conversations where id = pg_temp.cv(p_conv) $$;
create function pg_temp.jid(p_conv text) returns bigint language sql as $$
  select max(id) from app.jobs
   where kind = 'agent_turn' and lane_key = 'conv:' || pg_temp.cv(p_conv) $$;
create function pg_temp.wait(p_conv text) returns text language sql as $$
  select round(extract(epoch from run_after - now()))::text from app.jobs where id = pg_temp.jid(p_conv) $$;

-- ---------------------------------------------------------------------------
-- Espera antes do turno: sem agente, 8 s
-- ---------------------------------------------------------------------------
select pg_temp.msg_in('03', 'antes dos agentes');
select is(pg_temp.wait('03'), '8', 'sem agente publicado: 8 s');
delete from app.jobs where id = pg_temp.jid('03');

-- Publica um agente: versão rascunho, números, depois publicada.
create function pg_temp.agent(p_n text, p_org uuid, p_channel text, p_priority int, p_debounce int,
  p_extra text default 'published') returns void language plpgsql as $$
declare
  v_agent uuid := ('a9280000-0000-4000-8000-0000000000' || p_n)::uuid;
  v_version uuid := ('b9280000-0000-4000-8000-0000000000' || p_n)::uuid;
begin
  insert into public.ai_agents (id, organization_id, name, priority, operation_mode, paused_at,
                                archived_at)
  values (v_agent, p_org, 'Agente ' || p_n, p_priority,
          case when p_extra = 'assisted' then 'assisted' else 'automatic' end,
          case when p_extra = 'paused' then now() end,
          case when p_extra = 'archived' then now() end);
  insert into public.ai_agent_versions (id, organization_id, agent_id, version_number, display_name,
                                        system_prompt, inbound_debounce_ms)
  values (v_version, p_org, v_agent, 1, 'Agente ' || p_n, 'PROMPT-AGENTE-' || p_n, p_debounce);
  if p_channel is not null then
    insert into public.ai_agent_version_channels (organization_id, agent_version_id, channel_id)
    values (p_org, v_version, pg_temp.ch(p_channel));
  end if;
  if p_extra <> 'draft' then
    update public.ai_agent_versions set status = 'published', published_at = now()
     where id = v_version;
    update public.ai_agents set published_version_id = v_version where id = v_agent;
  end if;
end;
$$;
-- A: 01 e 02 no número 0a, 03 genérico; 04 pausado, 05 arquivado, 06 assistido, 07 rascunho.
select pg_temp.agent('01', pg_temp.a(), '0a', 1, 3000);
select pg_temp.agent('02', pg_temp.a(), '0a', 5, 20000);
select pg_temp.agent('03', pg_temp.a(), null, 9, 30000);
select pg_temp.agent('04', pg_temp.a(), '0a', 50, 1000, 'paused');
select pg_temp.agent('05', pg_temp.a(), '0a', 50, 1000, 'archived');
select pg_temp.agent('06', pg_temp.a(), '0a', 50, 1000, 'assisted');
select pg_temp.agent('07', pg_temp.a(), '0a', 50, 1000, 'draft');
select pg_temp.agent('0b', pg_temp.b(), '0b', 1, 60000);

select pg_temp.msg_in('01', 'TEXTO-DE-A');
select pg_temp.msg_in('02', 'no telegram');
select pg_temp.msg_in('0b', 'TEXTO-DE-B');
select is(pg_temp.wait('01'), '20', 'o agente de maior prioridade ligado ao número');
select is(pg_temp.wait('02'), '30', 'número sem agente ligado: o genérico');
select is(pg_temp.wait('0b'), '45', 'teto de 45 s');

insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text,
                             status, created_at) values
  (pg_temp.a(), pg_temp.cv('01'), 'out', 'agent', 'RASCUNHO-628', 'draft', now() - interval '1 hour'),
  (pg_temp.a(), pg_temp.cv('01'), 'out', 'agent', 'FALHOU-628', 'failed', now() - interval '1 hour');

update app.jobs set run_after = now() - interval '1 minute'
 where kind = 'agent_turn' and organization_id in (pg_temp.a(), pg_temp.b());
do $do$ begin perform count(*) from public.claim_jobs('w628', array['agent_turn'], 100); end $do$;
select set_config('t.a', pg_temp.jid('01')::text, true), set_config('t.a2', pg_temp.jid('02')::text, true),
       set_config('t.b', pg_temp.jid('0b')::text, true);

create function pg_temp.begin_turn(p_job text, p_org uuid, p_conv text) returns text language sql as $$
  select pg_temp.val(format('select public.agent_turn_begin(%s, %L, %L, null, null)',
    current_setting(p_job), p_org, pg_temp.cv(p_conv))) $$;
create function pg_temp.ctx(p_expr text, p_job text default 't.a') returns text language sql as $$
  select pg_temp.val(format('select (%s)::text from public.agent_turn_context(%s, 20) c',
    p_expr, current_setting(p_job))) $$;
create function pg_temp.reply(p_job text, p_text text, p_index int, p_key text default null)
returns text language sql as $$
  select pg_temp.val(format(
    $q$ select case when r ->> 'ok' = 'true' then r ->> 'messageId' else r ->> 'reason' end
          from public.agent_queue_reply(%s, %L, %s, %L) r $q$,
    current_setting(p_job), p_text, p_index, p_key)) $$;

-- ---------------------------------------------------------------------------
-- Privilégios, esquema e começo do turno
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.agent_turn_begin(bigint, uuid, uuid, uuid, uuid)',
      'public.agent_turn_finish(bigint, text, text, integer, jsonb, jsonb, bigint, jsonb)',
      'public.agent_turn_context(bigint, integer)', 'public.agent_queue_reply(bigint, text, integer, text)',
      'public.agent_request_handoff(bigint, text)', 'public.agent_clinic_info(bigint)']) f
    join pg_proc p on p.oid = f::regprocedure
   where p.prosecdef and has_function_privilege('service_role', p.oid, 'EXECUTE')
     and not has_function_privilege('anon', p.oid, 'EXECUTE')
     and not has_function_privilege('authenticated', p.oid, 'EXECUTE') $$),
  '6', 'as 6 funções: security definer, só service_role');
select is(pg_temp.val($$ select count(*)::text from pg_trigger
    where tgrelid = 'app.agent_turn_traces'::regclass and tgname = 'zz_guard_immutable_keys' $$),
  '1', 'traço com zz_guard_immutable_keys');

select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.code($$ select public.agent_turn_begin(1, pg_temp.a(), pg_temp.cv('01'), null, null) $$),
  '42501', 'authenticated não chama agent_turn_begin');
select is(pg_temp.code($$ select public.agent_turn_finish(1, 'silent', null, 0, '[]', '[]', 0) $$),
  '42501', 'authenticated não chama agent_turn_finish');
select is(pg_temp.code($$ select public.agent_turn_context(1, 20) $$), '42501',
  'authenticated não chama agent_turn_context');
select is(pg_temp.code($$ select public.agent_queue_reply(1, 'x', 0, null) $$), '42501',
  'authenticated não chama agent_queue_reply');
select is(pg_temp.code($$ select public.agent_request_handoff(1, 'x') $$), '42501',
  'authenticated não chama agent_request_handoff');
select is(pg_temp.code($$ select public.agent_clinic_info(1) $$), '42501',
  'authenticated não chama agent_clinic_info');
reset role;

select matches(pg_temp.begin_turn('t.a', pg_temp.b(), '01'), '^ERRO (?!42883)', 'clínica diferente da do job: erro');
select matches(pg_temp.begin_turn('t.a', pg_temp.a(), '02'), '^ERRO (?!42883)', 'conversa diferente da do job: erro');
select is(pg_temp.begin_turn('t.a', pg_temp.a(), '01'), 'started', 'começa o turno de A');
select is(pg_temp.begin_turn('t.a', pg_temp.a(), '01'), 'started', 'ainda running: recomeça');
select is(pg_temp.begin_turn('t.b', pg_temp.b(), '0b'), 'started', 'começa o turno de B');

-- ---------------------------------------------------------------------------
-- Contexto e dados da clínica: nada de outra clínica nem de prontuário
-- ---------------------------------------------------------------------------
select is(pg_temp.ctx($$ concat_ws('|', c ->> 'conversationId' = pg_temp.cv('01')::text,
    c -> 'clinic' ->> 'name', c -> 'contact' -> 'candidates',
    jsonb_array_length(c -> 'messages'), c -> 'messages' -> 0 ->> 'from',
    c -> 'messages' -> 0 ->> 'text') $$),
  't|Clínica A628|["Rui"]|1|patient|TEXTO-DE-A', 'contexto de A, sem rascunho nem falhada');
select is(pg_temp.ctx($$ (select string_agg(right(x ->> 'agentId', 2), ',' order by x ->> 'agentId')
    from jsonb_array_elements(c -> 'agents') x) $$), '01,02,03',
  'só agentes publicados, ativos e automáticos da clínica');
select is(pg_temp.ctx($$ c::text !~ 'TEXTO-DE-B|QUEIXA|Bruno|AGENTE-0b|B628|Alves' $$), 'true',
  'nada de B, nem queixa, nem nome completo do paciente');
select is(pg_temp.val(format($q$ select concat_ws('|', r ->> 'name', r ->> 'currency',
    (select string_agg(s ->> 'name', ',') from jsonb_array_elements(r -> 'services') s))
    from public.agent_clinic_info(%s) r $q$, current_setting('t.a'))),
  'Clínica A628|EUR|Fisio A628', 'só serviços ativos da clínica do job');

-- ---------------------------------------------------------------------------
-- Resposta
-- ---------------------------------------------------------------------------
select set_config('t.m', pg_temp.reply('t.a', 'RESPOSTA-628', 0), true);
select is(pg_temp.val($$ select concat_ws('|', organization_id = pg_temp.a(), direction, author_kind, status,
    message_text) from public.messages where id::text = current_setting('t.m') $$),
  't|out|agent|queued|RESPOSTA-628', 'grava a mensagem do agente na fila');
select is(pg_temp.val($$ select count(*)::text from app.jobs where kind = 'send_message'
    and payload ->> 'messageId' = current_setting('t.m') $$), '1', 'o gatilho cria o envio');
select is(concat_ws('|', pg_temp.reply('t.a', 'RESPOSTA-628', 0) = current_setting('t.m'),
    (select count(*) from public.messages where message_text = 'RESPOSTA-628')), 't|1',
  'repetir o job e o índice não duplica');
select set_config('t.k', pg_temp.reply('t.a', 'aviso', 1, 'aviso-628'), true);
select is(concat_ws('|', pg_temp.reply('t.a', 'aviso', 2, 'aviso-628') = current_setting('t.k'),
    (select count(*) from public.messages where message_text = 'aviso')), 't|1',
  'a mesma chave devolve a mesma mensagem');

update public.conversations set handoff_at = now() where id = pg_temp.cv('01');
select is(pg_temp.reply('t.a', 'r', 3), 'human', 'pedido de pessoa em aberto: human');
update public.conversations set handoff_at = null, ai_paused_until = now() + interval '1 hour'
 where id = pg_temp.cv('01');
select is(pg_temp.reply('t.a', 'r', 3), 'human', 'IA pausada com prazo: human');
update public.conversations set ai_paused_until = null, ai_paused_indefinitely = true
 where id = pg_temp.cv('01');
select is(pg_temp.reply('t.a', 'r', 3), 'human', 'IA pausada até devolver: human');
update public.conversations set ai_paused_indefinitely = false,
       assigned_user_id = '62800000-0000-4000-8000-000000000001' where id = pg_temp.cv('01');
select is(pg_temp.reply('t.a', 'r', 3), 'human', 'conversa com responsável: human');
update public.conversations set assigned_user_id = null where id = pg_temp.cv('01');
select pg_temp.msg_in('01', 'chegou outra');
select is(pg_temp.reply('t.a', 'r', 3), 'superseded', 'texto novo com turno na fila: superseded');
select is(pg_temp.val($$ select count(*)::text from public.messages
    where conversation_id = pg_temp.cv('01') and message_text = 'r' $$), '0',
  'recusada não grava mensagem');

-- ---------------------------------------------------------------------------
-- Passagem para uma pessoa
-- ---------------------------------------------------------------------------
select set_config('t.ev', (select count(*)::text from public.conversation_events
  where conversation_id = pg_temp.cv('02')), true);
select is(pg_temp.code(format('select public.agent_request_handoff(%s, %L)',
  current_setting('t.a2'), 'no_reply')), 'ok', 'pede a passagem');
select set_config('t.repeat', pg_temp.code(format('select public.agent_request_handoff(%s, %L)',
  current_setting('t.a2'), 'no_reply')), true) is null as repetido \gset
select is((select concat_ws('|', v.handoff_at is not null,
    (select count(*) - current_setting('t.ev')::int from public.conversation_events e
      where e.conversation_id = v.id),
    (select count(*) from public.conversations x where x.handoff_at is not null
      and x.organization_id in (pg_temp.a(), pg_temp.b())))
    from public.conversations v where v.id = pg_temp.cv('02')), 't|1|1',
  'marca só a conversa do job e repetir não grava de novo');

-- ---------------------------------------------------------------------------
-- Fim do turno, tamanho do traço e isolamento
-- ---------------------------------------------------------------------------
create function pg_temp.finish(p_job text, p_tools jsonb, p_sends jsonb) returns text language sql as $$
  select pg_temp.code(format('select public.agent_turn_finish(%s, %L, null, 1, %L, %L, 100)',
    current_setting(p_job), 'replied', p_tools, p_sends)) $$;
-- Texto que não comprime, acima de 16000 bytes.
create function pg_temp.big() returns jsonb language sql as $$
  select jsonb_build_array(string_agg(md5(g::text), '')) from generate_series(1, 600) g $$;

select is(pg_temp.finish('t.a', pg_temp.big(), '[]'), '23514', 'tool_calls acima do limite');
select is(pg_temp.finish('t.a', '[]', pg_temp.big()), '23514', 'sends acima do limite');
select is(pg_temp.finish('t.a', '[{"name":"send_message","ok":true}]', '[]'), 'ok', 'termina o turno');
select is(pg_temp.val($$ select concat_ws('|', status, cost_micros, steps, finished_at is not null)
    from app.agent_turn_traces where job_id = current_setting('t.a')::bigint $$),
  'replied|100|1|t', 'o traço guarda o desfecho');
select is(pg_temp.begin_turn('t.a', pg_temp.a(), '01'), 'done', 'turno terminado não recomeça');
select is(pg_temp.code($$ insert into app.agent_turn_traces (organization_id, job_id, conversation_id, status)
    values (pg_temp.a(), -628, pg_temp.cv('0b'), 'running') $$), '23503',
  'FK composta: traço de A não aponta conversa de B');

-- Sabotagem: com a política do SELECT em using (true), as três leituras abaixo têm de cair.
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.val($$ select concat_ws('|', count(*), bool_and(organization_id = pg_temp.a()))
    from app.agent_turn_traces $$), '1|t', 'quem vê conversas em A só lê o traço de A');
select is(pg_temp.code($$ update app.agent_turn_traces set status = 'silent' $$), '42501',
  'sem escrita direta');
reset role;
select pg_temp.act_as('02');
set local role authenticated;
select is(pg_temp.val($$ select concat_ws('|', count(*), bool_and(organization_id = pg_temp.b()))
    from app.agent_turn_traces $$), '1|t', 'B só lê o traço de B');
reset role;
select pg_temp.act_as('03');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.agent_turn_traces $$), '0',
  'membro de A sem conversations_view não lê');
reset role;

-- ---------------------------------------------------------------------------
-- Aviso à plataforma (IA incluída sem saldo): quem lê os e-mails e um aviso por dia
-- ---------------------------------------------------------------------------
select is(
  (select concat_ws('|',
     has_function_privilege('anon', 'public.ai_dry_recipients()', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.ai_dry_recipients()', 'EXECUTE'),
     has_function_privilege('service_role', 'public.ai_dry_recipients()', 'EXECUTE'))),
  'f|f|t', 'ai_dry_recipients só para service_role');
select is(
  (select has_table_privilege('authenticated', 'app.ai_platform_dry', 'SELECT')
       or has_table_privilege('service_role', 'app.ai_platform_dry', 'SELECT')),
  false, 'app.ai_platform_dry sem acesso direto');
select is(pg_temp.val($$ select public.ai_note_fallback(pg_temp.a(), 'included', 'no_credit', null)
    ->> 'platform_first' $$), 'true', 'primeiro sem saldo incluído do dia avisa a plataforma');
select is(pg_temp.val($$ select public.ai_note_fallback(pg_temp.b(), 'included', 'no_credit', null)
    ->> 'platform_first' $$), 'false', 'o segundo do dia (outra clínica) não repete');
select is(pg_temp.val($$ select public.ai_note_fallback(pg_temp.a(), 'own', 'no_credit', null)
    ->> 'platform_first' $$), 'false', 'chave própria da clínica não avisa a plataforma');
update app.ai_fallback_notices set cleared_at = now()
 where organization_id = pg_temp.a() and source = 'included';
select is(pg_temp.val($$ select public.ai_note_fallback(pg_temp.b(), 'included', 'no_credit', null)
    ->> 'platform_first' $$), 'true', 'saldo voltou e faltou de novo: avisa outra vez');
select is((select count(*) from app.ai_platform_dry where cleared_at is null), 1::bigint,
  'um aviso aberto por dia');

-- ---------------------------------------------------------------------------
-- Job morto: o traço "running" vira "failed/job_dead"; o resto não muda
-- ---------------------------------------------------------------------------
select is(pg_temp.begin_turn('t.a2', pg_temp.a(), '02'), 'started', 'começa o turno do job que vai morrer');
select pg_temp.val(format($q$ select public.fail_job(%s, 'tentar de novo', 5, 'w628') $q$,
  current_setting('t.a2'))) is null as x \gset
select is((select status from app.agent_turn_traces where job_id = current_setting('t.a2')::bigint),
  'running', 'job que só vai tentar de novo: o traço segue running');
update app.jobs set run_after = now() - interval '1 minute' where id = current_setting('t.a2')::bigint;
do $do$ begin perform count(*) from public.claim_jobs('w628', array['agent_turn'], 100); end $do$;
select pg_temp.val(format($q$ select public.fail_job(%s, 'acabou', 0, 'w628', null, true) $q$,
  current_setting('t.a2'))) is null as x \gset
select is((select concat_ws('|', j.status, t.status, t.outcome_code, t.finished_at is not null)
             from app.jobs j join app.agent_turn_traces t on t.job_id = j.id
            where j.id = current_setting('t.a2')::bigint),
  'dead|failed|job_dead|t', 'job morto: traço failed com job_dead');
select is((select status from app.agent_turn_traces where job_id = current_setting('t.b')::bigint),
  'running', 'o traço de outro job não muda');

-- ---------------------------------------------------------------------------
-- Prazo do traço: 400 dias, piso de 100, em lotes
-- ---------------------------------------------------------------------------
insert into app.agent_turn_traces (organization_id, job_id, conversation_id, status, started_at)
select pg_temp.a(), 9000000 + n, pg_temp.cv('01'), 'replied', now() - make_interval(days => d)
  from (values (1, 450), (2, 450), (3, 450), (4, 120), (5, 60), (6, 20)) v(n, d);
select is(pg_temp.val($$ select public.purge_agent_turn_traces() $$), '3',
  'padrão: apaga só o que passou de 400 dias');
select is(pg_temp.val($$ select public.purge_agent_turn_traces(1, 1000) $$), '1',
  'prazo menor que 100 dias vira 100: apaga o de 120, deixa os de 60 e 20');
insert into app.agent_turn_traces (organization_id, job_id, conversation_id, status, started_at)
select pg_temp.a(), 9000000 + n, pg_temp.cv('01'), 'replied', now() - interval '450 days'
  from generate_series(7, 8) n;
select is(pg_temp.val($$ select public.purge_agent_turn_traces(null, 1) $$), '1',
  'lote de 1: apaga um por vez');
select is((select count(*) from app.agent_turn_traces where job_id in (9000007, 9000008)), 1::bigint,
  'o outro do lote fica para a próxima rodada');
set local role authenticated;
select is(pg_temp.code($$ select public.purge_agent_turn_traces() $$), '42501',
  'authenticated não apaga traço');
reset role;

select * from finish();
rollback;
