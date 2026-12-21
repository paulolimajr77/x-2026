-- Tarefa 2.13 (PR A): rastro da cadeia antes de enviar, contexto de envio, pausa pelo teto de
-- respostas, apresentação de fábrica e linha "a IA não enviou" no fio da caixa.
-- Tudo em begin/rollback; UUIDs fixos (a630…/b630…).
begin;
select plan(74);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6300000-0000-4000-8000-00000000000a', 'Clínica A630', 'teste-630-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6300000-0000-4000-8000-00000000000b', 'Clínica B630', 'teste-630-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-630-%';

-- 01 administra A (vê conversas, vê e edita agentes) · 02 administra B · 03 membro de A que só vê
-- conversas.
insert into auth.users (id, email)
select ('63000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste630.local'
  from unnest(array['01', '02', '03', '04']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6300000-0000-4000-8000-000000000001', 'a6300000-0000-4000-8000-00000000000a', 'Admin'),
  ('c6300000-0000-4000-8000-000000000002', 'b6300000-0000-4000-8000-00000000000b', 'Admin'),
  ('c6300000-0000-4000-8000-000000000003', 'a6300000-0000-4000-8000-00000000000a', 'Só conversas'),
  ('c6300000-0000-4000-8000-000000000004', 'a6300000-0000-4000-8000-00000000000a', 'Só agentes');
insert into public.role_permissions (role_id, organization_id, permission_key)
select r.id, r.organization_id, k
  from public.roles r
 cross join unnest(array['ai_channels.conversations_view', 'ai_channels.agents_view',
                         'ai_channels.agents_edit', 'ai_channels.agents_publish']) as k
 where r.id::text in ('c6300000-0000-4000-8000-000000000001',
                      'c6300000-0000-4000-8000-000000000002');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6300000-0000-4000-8000-000000000003', 'a6300000-0000-4000-8000-00000000000a',
   'ai_channels.conversations_view'),
  ('c6300000-0000-4000-8000-000000000004', 'a6300000-0000-4000-8000-00000000000a',
   'ai_channels.agents_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select r.organization_id, ('63000000-0000-4000-8000-0000000000' || right(r.id::text, 2))::uuid,
       'administrative', 'active', r.id
  from public.roles r where r.id::text like 'c6300000%';

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6300000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6300000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.cv(p text) returns uuid language sql immutable as $$
  select ('e6300000-0000-4000-8000-0000000000' || p)::uuid $$;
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
    'sub', '63000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.cv(text), pg_temp.val(text),
  pg_temp.code(text) to authenticated, anon, service_role;

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6300000-0000-4000-8000-00000000000a', pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected',
   repeat('8', 63) || 'a'),
  ('d6300000-0000-4000-8000-00000000000b', pg_temp.b(), 'whatsapp_waha', 'WhatsApp B', 'connected',
   repeat('8', 63) || 'b');
insert into public.contacts (id, organization_id, display_name, address_kind, address) values
  ('f6300000-0000-4000-8000-00000000000a', pg_temp.a(), 'Contato A', 'phone', '+351910000630'),
  ('f6300000-0000-4000-8000-00000000000b', pg_temp.b(), 'Contato B', 'phone', '+5511900000630');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  (pg_temp.cv('0a'), pg_temp.a(), 'd6300000-0000-4000-8000-00000000000a',
   'f6300000-0000-4000-8000-00000000000a'),
  (pg_temp.cv('0b'), pg_temp.b(), 'd6300000-0000-4000-8000-00000000000b',
   'f6300000-0000-4000-8000-00000000000b');

-- Entrada de texto: o gatilho cria o job agent_turn de cada conversa.
insert into public.messages (organization_id, conversation_id, direction, author_kind,
                             message_text, status)
select organization_id, id, 'in', 'contact', 'Quanto custa a consulta?', 'received'
  from public.conversations where id in (pg_temp.cv('0a'), pg_temp.cv('0b'));
select set_config('t.a', (select max(id)::text from app.jobs where kind = 'agent_turn'
  and lane_key = 'conv:' || pg_temp.cv('0a')), true);
select set_config('t.b', (select max(id)::text from app.jobs where kind = 'agent_turn'
  and lane_key = 'conv:' || pg_temp.cv('0b')), true);
select public.agent_turn_begin(current_setting('t.a')::bigint, pg_temp.a(), pg_temp.cv('0a'), null, null);
select public.agent_turn_begin(current_setting('t.b')::bigint, pg_temp.b(), pg_temp.cv('0b'), null, null);

create function pg_temp.trace(p_job text, p_attempt int, p_entries jsonb, p_text text default null)
returns text language sql as $$
  select pg_temp.code(format('select public.agent_record_gate_trace(%s, %s, 1, %L, %L)',
    current_setting(p_job), p_attempt, p_entries, p_text)) $$;
create function pg_temp.entries(p_veto boolean) returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('gate', 'stop', 'verdict', 'pass'),
    jsonb_build_object('gate', 'lgpd', 'verdict', 'skipped', 'code', 'not_applicable'),
    case when p_veto then jsonb_build_object('gate', 'teto_de_respostas', 'verdict', 'veto',
                                             'code', 'reply_cap')
         else jsonb_build_object('gate', 'teto_de_respostas', 'verdict', 'pass') end) $$;

-- ---------------------------------------------------------------------------
-- Rastro: forma, gravação só pelo worker, sem corpo, sem duplicar
-- ---------------------------------------------------------------------------
select has_table('app', 'before_send_traces', 'a tabela do rastro existe');
select col_not_null('app', 'before_send_traces', 'organization_id', 'rastro: sempre tem clínica');
select hasnt_column('app', 'before_send_traces', 'body', 'rastro: sem coluna de corpo da mensagem');
select hasnt_column('app', 'before_send_traces', 'message_text', 'rastro: sem texto da mensagem');
select is(has_function_privilege('authenticated',
    'public.agent_record_gate_trace(bigint, integer, integer, jsonb, text)', 'execute'),
  false, 'quem está logado não grava o rastro');
select is(has_function_privilege('anon',
    'public.agent_record_gate_trace(bigint, integer, integer, jsonb, text)', 'execute'),
  false, 'anônimo não grava o rastro');
select is(has_function_privilege('service_role',
    'public.agent_record_gate_trace(bigint, integer, integer, jsonb, text)', 'execute'),
  true, 'o worker grava o rastro');

select is(pg_temp.trace('t.a', 1, pg_temp.entries(false)), 'ok', 'grava a tentativa 1 sem veto');
select is(pg_temp.val($$ select count(*)::text from app.before_send_traces
    where job_id = current_setting('t.a')::bigint $$), '3', 'uma linha por trava avaliada');
select is(pg_temp.val($$ select string_agg(gate || ':' || verdict || ':' || position, ',' order by position)
    from app.before_send_traces where job_id = current_setting('t.a')::bigint $$),
  'stop:pass:1,lgpd:skipped:2,teto_de_respostas:pass:3', 'ordem e veredito guardados');
select is(pg_temp.val($$ select count(distinct chain_version)::text from app.before_send_traces
    where job_id = current_setting('t.a')::bigint $$), '1', 'versão da cadeia gravada');
select is(pg_temp.trace('t.a', 1, pg_temp.entries(false)), 'ok', 'mesmo job e tentativa de novo: ok');
select is(pg_temp.val($$ select count(*)::text from app.before_send_traces
    where job_id = current_setting('t.a')::bigint $$), '3', 'repetir o job não grava o rastro em dobro');
select is(pg_temp.val($$ select count(*)::text from public.conversation_events
    where conversation_id = pg_temp.cv('0a') and kind = 'ai_veto' $$), '0',
  'sem veto, nada no fio');

-- Veto: uma linha no fio, uma só vez, com a trava e o texto barrado.
select is(pg_temp.trace('t.a', 2, pg_temp.entries(true), 'Posso marcar para amanhã às 9h.'), 'ok',
  'grava a tentativa 2, vetada pelo teto');
select is(pg_temp.trace('t.a', 2, pg_temp.entries(true), 'Posso marcar para amanhã às 9h.'), 'ok',
  'mesma tentativa vetada de novo: ok');
select is(pg_temp.val($$ select count(*)::text from public.conversation_events
    where conversation_id = pg_temp.cv('0a') and kind = 'ai_veto' $$), '1',
  'um veto repetido não abre duas linhas no fio');
select is(pg_temp.val($$ select gate || '|' || blocked_text from public.conversation_events
    where conversation_id = pg_temp.cv('0a') and kind = 'ai_veto' $$),
  'teto_de_respostas|Posso marcar para amanhã às 9h.', 'a linha guarda a trava e o texto barrado');
select is(pg_temp.val($$ select count(*)::text from app.audit_log
    where entity like '%conversation_events%' and after::text like '%Posso marcar%' $$), '0',
  'o texto barrado nunca vai para o registro de atividades');
select is(pg_temp.val($$ select count(*)::text from app.audit_log
    where entity like '%conversation_events%' and after::text like '%teto_de_respostas%' $$), '1',
  'mas o registro sabe que houve o veto (a trava)');
select is(pg_temp.trace('t.a', 3, jsonb_build_array(jsonb_build_object('gate', 'x', 'verdict', 'oops')), null),
  '23514', 'veredito fora da lista: recusado');
select is(pg_temp.code(format('select public.agent_record_gate_trace(%s, 3, 1, %L, null)', 999999999,
  pg_temp.entries(false))), '22023', 'job que não existe: recusado');
select is(pg_temp.code(format('select public.agent_record_gate_trace(%s, 4, 1, %L, null)',
    current_setting('t.a'), '{"gate":"stop"}')), '22023', 'rastro que não é lista: recusado');

-- Só acréscimo e isolamento.
select pg_temp.trace('t.b', 1, pg_temp.entries(false)) as _ \gset
set local role service_role;
select is(pg_temp.code($$ update app.before_send_traces set verdict = 'pass' $$), '42501',
  'ninguém altera o rastro (nem o service_role: só acréscimo)');
select is(pg_temp.code($$ delete from app.before_send_traces $$), '42501',
  'ninguém apaga o rastro por fora (o prazo do traço apaga por cascata)');
reset role;

select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.before_send_traces $$), '6',
  'o administrador de A vê o rastro de A (2 tentativas)');
select is(pg_temp.val(format($$ select count(*)::text from app.before_send_traces
    where organization_id = %L $$, pg_temp.b())), '0', 'e não vê o rastro de B');
reset role;
select pg_temp.act_as('02');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.before_send_traces $$), '3',
  'o administrador de B vê só o de B');
reset role;
select pg_temp.act_as('03');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.before_send_traces $$), '6',
  'quem vê conversas de A lê o rastro de A');
reset role;
set local role anon;
select is(pg_temp.code($$ select count(*) from app.before_send_traces $$), '42501', 'anônimo não lê o rastro');
reset role;

-- O prazo do traço do turno leva o rastro junto.
select is(pg_temp.val($$ select count(*)::text from pg_constraint
    where conrelid = 'app.before_send_traces'::regclass and contype = 'f' and confdeltype = 'c' $$),
  '3', 'clínica, conversa e traço do turno: as três chaves apagam em cascata');

-- O prazo do traço do turno leva o rastro junto (o expurgo apaga o traço; o rastro some por cascata).
delete from app.agent_turn_traces where job_id = current_setting('t.b')::bigint;
select is(pg_temp.val($$ select count(*)::text from app.before_send_traces
    where organization_id = pg_temp.b() $$), '0', 'apagado o traço do turno, o rastro vai junto');

-- ---------------------------------------------------------------------------
-- Linha "a IA não enviou" (só quem vê a conversa)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.val(format($$ select (event_detail ->> 'gate') || '|' || (event_detail ->> 'text')
    from public.inbox_thread(%L, %L) where event_kind = 'ai_veto' $$, pg_temp.a(), pg_temp.cv('0a'))),
  'teto_de_respostas|Posso marcar para amanhã às 9h.', 'o fio traz a trava e o texto barrado');
select is(pg_temp.code(format($$ select * from public.inbox_thread(%L, %L) $$, pg_temp.b(), pg_temp.cv('0b'))),
  '42501', 'de A não se lê o fio de B');
reset role;

-- ---------------------------------------------------------------------------
-- Contexto de envio (relido no instante do envio)
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'stop' ->> 'optedOut' $$), 'false', 'contato livre: não há stop');
update public.contacts set opt_out_ai_at = now() where id = 'f6300000-0000-4000-8000-00000000000a';
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'stop' ->> 'reason' $$), 'contato_bloqueado', 'pediu para sair no meio do turno: stop relido');
update public.contacts set opt_out_ai_at = null, is_internal = true
 where id = 'f6300000-0000-4000-8000-00000000000a';
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'stop' ->> 'reason' $$), 'contato_interno', 'contato interno');
update public.contacts set is_internal = false where id = 'f6300000-0000-4000-8000-00000000000a';
update public.conversations set handoff_at = now() where id = pg_temp.cv('0a');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'stop' ->> 'reason' $$), 'atendimento_com_humano', 'a equipe assumiu no meio do turno');
update public.conversations set handoff_at = null where id = pg_temp.cv('0a');
select is(pg_temp.code($$ select public.agent_send_gate_context(current_setting('t.a')::bigint) $$),
  'ok', 'service_role lê o contexto');
select is(has_function_privilege('authenticated',
    'public.agent_send_gate_context(bigint)', 'execute'), false, 'quem está logado não lê o contexto de envio');

select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    ->> 'protection' $$), '{}', 'número sem proteção configurada: vazio (vale o padrão)');

-- Apresentação: o padrão da língua da clínica e a 1.ª mensagem ao contato.
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'disclosure' ->> 'text' $$), 'Olá! Sou o assistente virtual da clínica. Vou ajudá-lo por aqui e, se precisar, chamo um elemento da equipa.',
  'clínica de Portugal: texto de fábrica em pt-PT');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.b')::bigint)
    -> 'disclosure' ->> 'text' $$), 'Olá! Sou o assistente virtual da clínica. Vou ajudar você por aqui e, se precisar, chamo uma pessoa da equipe.',
  'clínica do Brasil: texto de fábrica em pt-BR');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'disclosure' ->> 'isFirstOutbound' $$), 'true', 'nunca falamos com este contato: é a 1.ª mensagem');
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text,
                             status, idempotency_key)
values (pg_temp.a(), pg_temp.cv('0a'), 'out', 'agent', 'Estamos fora do horário.', 'sent',
        'afterhours:' || pg_temp.cv('0a') || ':x');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'disclosure' ->> 'isFirstOutbound' $$), 'true',
  'o aviso fora do horário não é apresentação: a 1.ª resposta de verdade ainda se apresenta');
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text,
                             status, idempotency_key)
values (pg_temp.a(), pg_temp.cv('0a'), 'out', 'agent', 'Olá!', 'sent',
        'turn:' || current_setting('t.a') || ':0');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'disclosure' ->> 'isFirstOutbound' $$), 'false',
  'a 1.ª bolha do próprio turno já se apresentou: a 2.ª não repete (uma apresentação por contato)');
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text,
                             status, idempotency_key)
values (pg_temp.b(), pg_temp.cv('0b'), 'out', 'user', 'Bom dia, aqui é a recepção.', 'sent', 'user:1');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.b')::bigint)
    -> 'disclosure' ->> 'isFirstOutbound' $$), 'false', 'a equipe já falou com o contato: não repete a apresentação');

-- Pausa pelo teto de respostas: uma vez, com linha no fio.
select is(pg_temp.val($$ select public.agent_pause_for_reply_cap(current_setting('t.a')::bigint, 30)::text $$),
  'true', 'o teto pausa a IA e avisa');
select is(pg_temp.val($$ select public.agent_pause_for_reply_cap(current_setting('t.a')::bigint, 30)::text $$),
  'false', 'já pausada: não avisa de novo');
select is(pg_temp.val(format($$ select (ai_paused_until > now() + interval '29 minutes')::text
    from public.conversations where id = %L $$, pg_temp.cv('0a'))), 'true', 'pausa pelo tempo configurado');
select is(has_function_privilege('authenticated',
    'public.agent_pause_for_reply_cap(bigint, integer)', 'execute'), false, 'só o worker pausa pelo teto');

-- ---------------------------------------------------------------------------
-- Apresentação: texto por clínica, versão imutável, só administrador troca
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from app.disclosure_template_pointers
    where organization_id in (pg_temp.a(), pg_temp.b()) $$), '2', 'toda clínica nasce com apresentação');
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users)
values ('a6300000-0000-4000-8000-0000000000c1', 'Clínica nova 630', 'teste-630-c', 'PT', 'EUR',
        'pt-PT', 'Europe/Lisbon', 30);
select is(pg_temp.val($$ select count(*)::text from app.disclosure_template_pointers
    where organization_id = 'a6300000-0000-4000-8000-0000000000c1' $$), '1',
  'clínica criada depois também nasce com apresentação');

select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.val(format($$ select public.disclosure_text(%L) $$, pg_temp.a())),
  'Olá! Sou o assistente virtual da clínica. Vou ajudá-lo por aqui e, se precisar, chamo um elemento da equipa.',
  'o administrador lê o texto');
select is(pg_temp.code(format($$ select public.disclosure_text(%L) $$, pg_temp.b())), '42501',
  'e não lê o de outra clínica');
select is(pg_temp.code(format($$ select public.set_disclosure_text(%L, 'Oi, sou a IA da clínica.') $$,
  pg_temp.b())), '42501', 'nem troca o de outra clínica');
select is(pg_temp.code(format($$ select public.set_disclosure_text(%L, '   ') $$, pg_temp.a())),
  '22023', 'texto vazio: recusado');
select is(pg_temp.code(format($$ select public.set_disclosure_text(%L, 'Oi, eu') $$, pg_temp.a())),
  '22023', 'texto com menos de 10 caracteres: recusado');
select is(pg_temp.code(format($$ select public.set_disclosure_text(%L, %L) $$, pg_temp.a(), repeat('x', 501))),
  '22023', 'texto acima de 500 caracteres: recusado');
select is(pg_temp.code(format($$ select public.set_disclosure_text(%L, 'Olá! Sou a assistente virtual.') $$,
  pg_temp.a())), 'ok', 'troca o texto');
select is(pg_temp.val(format($$ select public.disclosure_text(%L) $$, pg_temp.a())),
  'Olá! Sou a assistente virtual.', 'o ponteiro vale a versão nova');
reset role;
select is(pg_temp.val($$ select count(*)::text from app.disclosure_template_versions
    where organization_id = pg_temp.a() $$), '2', 'a versão antiga continua guardada');
select is(pg_temp.code($$ update app.disclosure_template_versions set body = 'outro' $$), '42501',
  'versão de texto é imutável');
select is(pg_temp.code($$ delete from app.disclosure_template_versions $$), '42501',
  'e não se apaga');
select pg_temp.act_as('03');
set local role authenticated;
select is(pg_temp.code(format($$ select public.set_disclosure_text(%L, 'Texto de quem não pode.') $$,
  pg_temp.a())), '42501', 'quem só vê conversas não troca o texto');
reset role;

-- RLS direta (como authenticated, sem passar pelas funções): isolamento e permissão.
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.disclosure_template_pointers $$), '1',
  'o administrador de A lê só o ponteiro de A');
select is(pg_temp.val($$ select count(*)::text from app.disclosure_template_versions
    where organization_id = pg_temp.b() $$), '0', 'e nenhuma versão da apresentação de B');
reset role;
select pg_temp.act_as('04');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.before_send_traces $$), '0',
  'quem só vê agentes não lê o rastro das conversas');
select is(pg_temp.val($$ select count(*)::text from app.disclosure_template_pointers $$), '1',
  'quem vê agentes lê a apresentação');
reset role;
select pg_temp.act_as('03');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.disclosure_template_pointers $$), '0',
  'quem só vê conversas não lê o ponteiro da apresentação');
select is(pg_temp.val($$ select count(*)::text from app.disclosure_template_versions $$), '0',
  'nem as versões');
select is(pg_temp.code(format($$ select public.disclosure_text(%L) $$, pg_temp.a())), '42501',
  'nem pela função');
reset role;

select is(pg_temp.code(format($$ delete from public.organizations where id = %L $$, pg_temp.a())),
  'ok', 'apagar a clínica leva as versões da apresentação junto');
select is(pg_temp.val(format($$ select count(*)::text from app.disclosure_template_versions where organization_id = %L $$, pg_temp.a())),
  '0', 'e nenhuma versão sobra');

select * from finish();
rollback;
