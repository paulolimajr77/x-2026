-- Tarefa 2.4a (Onda 2): caixa de entrada, ver e responder.
-- inbox_list/counts/changes/thread/conversation, reply_in_conversation, retry_message,
-- mark_conversation_read, inbox_badge_counts e a espera do canal fora do ar em send_context.
-- Cobre: isolamento entre duas clínicas em TODAS as funções, quem só lê não responde, nome de
-- paciente só para quem o pode ver, filtros, busca, idempotência, fila. Tudo em begin/rollback.
begin;
select plan(71);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6100000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-610-a', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30),
  ('b6100000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-610-b', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-610-%';

insert into auth.users (id, email)
select ('61000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste610.local'
  from unnest(array['01','02','03','04','05','06']) as n;

-- 01 Recepção A (ver + responder + patients.view team) · 02 "Só os meus" A (ver + responder +
-- patients.view own) · 03 Só leitura A (só ver conversas) · 04 Recepção B · 05 Sem conversas A.
insert into public.roles (id, organization_id, name) values
  ('c6100000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-00000000000a', 'Recepção'),
  ('c6100000-0000-4000-8000-000000000002', 'a6100000-0000-4000-8000-00000000000a', 'Próprios'),
  ('c6100000-0000-4000-8000-000000000003', 'a6100000-0000-4000-8000-00000000000a', 'Leitura'),
  ('c6100000-0000-4000-8000-000000000004', 'b6100000-0000-4000-8000-00000000000b', 'Recepção'),
  ('c6100000-0000-4000-8000-000000000005', 'a6100000-0000-4000-8000-00000000000a', 'Sem conversas');
insert into public.role_permissions (role_id, organization_id, permission_key, scope)
select ('c6100000-0000-4000-8000-0000000000' || n)::uuid, o::uuid, k, s from (values
  ('01', 'a6100000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view', null),
  ('01', 'a6100000-0000-4000-8000-00000000000a', 'ai_channels.conversations_reply', null),
  ('01', 'a6100000-0000-4000-8000-00000000000a', 'patients.view', 'team'),
  ('02', 'a6100000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view', null),
  ('02', 'a6100000-0000-4000-8000-00000000000a', 'ai_channels.conversations_reply', null),
  ('02', 'a6100000-0000-4000-8000-00000000000a', 'patients.view', 'own'),
  ('03', 'a6100000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view', null),
  ('04', 'b6100000-0000-4000-8000-00000000000b', 'ai_channels.conversations_view', null),
  ('04', 'b6100000-0000-4000-8000-00000000000b', 'ai_channels.conversations_reply', null),
  ('04', 'b6100000-0000-4000-8000-00000000000b', 'patients.view', 'team'),
  ('05', 'a6100000-0000-4000-8000-00000000000a', 'patients.view', 'team')
) v(n, o, k, s);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select o::uuid, ('61000000-0000-4000-8000-0000000000' || u)::uuid, 'administrative', 'active',
       ('c6100000-0000-4000-8000-0000000000' || role)::uuid
  from (values
    ('01', 'a6100000-0000-4000-8000-00000000000a', '01'),
    ('02', 'a6100000-0000-4000-8000-00000000000a', '02'),
    ('03', 'a6100000-0000-4000-8000-00000000000a', '03'),
    ('04', 'b6100000-0000-4000-8000-00000000000b', '04'),
    ('05', 'a6100000-0000-4000-8000-00000000000a', '05')) v(u, o, role);
insert into public.user_profiles (user_id, full_name, preferred_name)
values ('61000000-0000-4000-8000-000000000001', 'Rita Exemplo', 'Rita')
on conflict (user_id) do update set full_name = excluded.full_name,
  preferred_name = excluded.preferred_name;

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6100000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6100000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('f6100000-0000-4000-8000-0000000000' || p)::uuid $$;

-- Pacientes: p1 Inês Araújo (ficha sem o 9), p2 "só meu" do usuário 02; q1 de B, mesmo número.
insert into public.patients (id, organization_id, full_name, phone_e164) values
  (pg_temp.id('a1'), pg_temp.a(), 'Inês Araújo', '+553198966398'),
  (pg_temp.id('a9'), pg_temp.b(), 'Inês Outra', '+5531998966398');
select set_config('request.jwt.claims',
  '{"sub":"61000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
insert into public.patients (id, organization_id, full_name, phone_e164) values
  (pg_temp.id('a2'), pg_temp.a(), 'Nuno Meu', '+5531997000000');
select set_config('request.jwt.claims', '', true);

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  (pg_temp.id('d1'), pg_temp.a(), 'whatsapp_waha', 'Recepção', 'connected', repeat('1', 64)),
  (pg_temp.id('d2'), pg_temp.a(), 'whatsapp_waha', 'Caído', 'disconnected', repeat('2', 64)),
  (pg_temp.id('d3'), pg_temp.a(), 'whatsapp_waha', 'Desligado', 'disabled', repeat('3', 64)),
  (pg_temp.id('db'), pg_temp.b(), 'whatsapp_waha', 'B', 'connected', repeat('4', 64));
insert into public.contacts (id, organization_id, address_kind, address, display_name) values
  (pg_temp.id('c1'), pg_temp.a(), 'phone', '+5531998966398', 'Inezinha Zap'),
  (pg_temp.id('c2'), pg_temp.a(), 'phone', '+5531997000000', 'Nuno Zap'),
  (pg_temp.id('c3'), pg_temp.a(), 'phone', '+351910000077', null),
  (pg_temp.id('c4'), pg_temp.a(), 'phone', '+351910000088', 'Ana Visitante'),
  (pg_temp.id('cb'), pg_temp.b(), 'phone', '+5531998966398', 'Inês de B');
-- 11 Inês (não lida, atribuída a 01) · 12 Nuno (encerrada, lida) · 13 sem cadastro (não lida)
-- · 14 canal desligado · 1b clínica B.
insert into public.conversations (id, organization_id, channel_id, contact_id, status,
  unread_count, assigned_user_id, last_message_at) values
  (pg_temp.id('11'), pg_temp.a(), pg_temp.id('d1'), pg_temp.id('c1'), 'open', 2,
   '61000000-0000-4000-8000-000000000001', now() - interval '1 minute'),
  (pg_temp.id('12'), pg_temp.a(), pg_temp.id('d2'), pg_temp.id('c2'), 'closed', 0, null,
   now() - interval '2 minutes'),
  (pg_temp.id('13'), pg_temp.a(), pg_temp.id('d1'), pg_temp.id('c3'), 'open', 1, null,
   now() - interval '3 minutes'),
  (pg_temp.id('14'), pg_temp.a(), pg_temp.id('d3'), pg_temp.id('c4'), 'open', 0, null,
   now() - interval '4 minutes'),
  (pg_temp.id('1b'), pg_temp.b(), pg_temp.id('db'), pg_temp.id('cb'), 'open', 5, null, now());
insert into public.messages (id, organization_id, conversation_id, direction, author_kind,
  message_text, media_kind, media_meta, status, created_at) values
  (pg_temp.id('e1'), pg_temp.a(), pg_temp.id('11'), 'in', 'contact', repeat('x', 120), 'none',
   null, 'received', now() - interval '2 minutes'),
  (pg_temp.id('e2'), pg_temp.a(), pg_temp.id('11'), 'in', 'contact', null, 'audio',
   '{"transcript":"quinta às três"}', 'received', now() - interval '1 minute'),
  (pg_temp.id('eb'), pg_temp.b(), pg_temp.id('1b'), 'in', 'contact', 'segredo de B', 'none', null,
   'received', now());

create function pg_temp.act_as(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '61000000-0000-4000-8000-0000000000' || u, 'role', 'authenticated')::text, true) $$;
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end;
$$;
-- "nome" das conversas na ordem devolvida.
create function pg_temp.names(p_org uuid, p_filter text default 'all', p_search text default null,
  p_channel uuid default null) returns text language sql as $$
  select coalesce(string_agg(shown_name, ',' order by last_message_at desc, id), '')
    from public.inbox_list(p_org, p_filter, p_channel, p_search, null, 50) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.id(text), pg_temp.act_as(text),
  pg_temp.code(text), pg_temp.names(uuid, text, text, uuid) to authenticated, service_role;

set local role authenticated;

-- Lista: nomes por permissão.
select pg_temp.act_as('01');
select is(pg_temp.names(pg_temp.a()),
  'Inês Araújo,Nuno Meu,+351910000077,Ana Visitante',
  'recepção vê o nome do paciente; sem cadastro mostra contato ou número');
select pg_temp.act_as('03');
select is(pg_temp.names(pg_temp.a()),
  'Inezinha Zap,Nuno Zap,+351910000077,Ana Visitante',
  'sem patients.view: nunca nome de paciente');
select pg_temp.act_as('02');
select is(pg_temp.names(pg_temp.a()),
  'Inezinha Zap,Nuno Meu,+351910000077,Ana Visitante',
  '"só os meus": nome só do próprio paciente');
select pg_temp.act_as('01');
select results_eq(
  $$ select unread_count, assignee_name, has_patient, ai_paused, channel_name, preview_kind
       from public.inbox_list(pg_temp.a(), 'all', null, null, null, 50)
      where id = pg_temp.id('11') $$,
  $$ values (2, 'Rita', true, false, 'Recepção', 'audio') $$,
  'linha da lista: não lidas, responsável, cadastro, canal e tipo da última mensagem');
select is((select char_length(preview) from public.inbox_list(pg_temp.a(), 'all', null, null,
    null, 50) where id = pg_temp.id('12')), null::int, 'sem mensagem: prévia nula');

-- Filtros.
select is(pg_temp.names(pg_temp.a(), 'mine'), 'Inês Araújo', 'mine');
select is(pg_temp.names(pg_temp.a(), 'unassigned'), 'Nuno Meu,+351910000077,Ana Visitante',
  'unassigned');
select is(pg_temp.names(pg_temp.a(), 'no_patient'), '+351910000077,Ana Visitante', 'no_patient');
select is(pg_temp.names(pg_temp.a(), 'all', null, pg_temp.id('d2')), 'Nuno Meu',
  'filtro por canal');
select is(public.inbox_counts(pg_temp.a(), null),
  '{"all": 4, "mine": 1, "unassigned": 3, "no_patient": 2, "waiting_human": 0, "ai_paused": 0}'::jsonb, 'contagens numa passada');
select is(public.inbox_counts(pg_temp.a(), pg_temp.id('d1')),
  '{"all": 2, "mine": 1, "unassigned": 1, "no_patient": 1, "waiting_human": 0, "ai_paused": 0}'::jsonb, 'contagens do canal');

-- Busca.
select is(pg_temp.names(pg_temp.a(), 'all', 'ines araujo'), 'Inês Araújo', 'nome sem acento');
select is(pg_temp.names(pg_temp.a(), 'all', 'araujo, ines'), 'Inês Araújo',
  'palavras em qualquer ordem, com vírgula');
select is(pg_temp.names(pg_temp.a(), 'all', '31 99896-6398'), 'Inês Araújo', 'número com o 9');
select is(pg_temp.names(pg_temp.a(), 'all', '+55 31 9896 6398'), 'Inês Araújo', 'com +55');
select is(pg_temp.names(pg_temp.a(), 'all', '3198966398'), 'Inês Araújo', 'sem o 9');
select is(pg_temp.names(pg_temp.a(), 'all', 'zap'), 'Inês Araújo,Nuno Meu',
  'acha pelo nome do WhatsApp também');
select is(pg_temp.names(pg_temp.a(), 'all', '%_'), '', 'curinga digitado é texto');
select is(pg_temp.names(pg_temp.a(), 'all', ', ,'), 'Inês Araújo,Nuno Meu,+351910000077,Ana Visitante',
  'só pontuação não filtra');
select pg_temp.act_as('03');
select is(pg_temp.names(pg_temp.a(), 'all', 'araujo'), '',
  'sem patients.view não se busca pelo nome do paciente');

-- Isolamento entre clínicas.
select pg_temp.act_as('04');
select is(pg_temp.code($$ select * from public.inbox_list(pg_temp.a(), 'all', null, null, null, 50) $$),
  '42501:forbidden', 'B não lista A');
select is(pg_temp.code($$ select public.inbox_counts(pg_temp.a(), null) $$), '42501:forbidden',
  'B não conta A');
select is(pg_temp.code($$ select * from public.inbox_changes(pg_temp.a(), null) $$),
  '42501:forbidden', 'B não lê mudanças de A');
select is(pg_temp.code($$ select * from public.inbox_thread(pg_temp.a(), pg_temp.id('11'), null, 50) $$),
  '42501:forbidden', 'B não lê conversa de A');
select is(pg_temp.code($$ select * from public.inbox_conversation(pg_temp.a(), pg_temp.id('11')) $$),
  '42501:forbidden', 'B não lê o cabeçalho de A');
select is(pg_temp.code($$ select public.reply_in_conversation(pg_temp.a(), pg_temp.id('11'), 'oi', 'k') $$),
  '42501:forbidden', 'B não responde em A');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), pg_temp.id('e1')) $$),
  '42501:forbidden', 'B não reenvia em A');
select is(pg_temp.code($$ select public.mark_conversation_read(pg_temp.a(), pg_temp.id('11')) $$),
  '42501:forbidden', 'B não marca lida em A');
select is(pg_temp.code($$ select public.inbox_badge_counts(pg_temp.a()) $$), '42501:forbidden',
  'B não lê o selo de A');
select is(pg_temp.code($$ select * from public.inbox_thread(pg_temp.b(), pg_temp.id('11'), null, 50) $$),
  '22023:conversation_not_found', 'conversa de A pedida como B: não existe');
select is(pg_temp.code($$ select public.reply_in_conversation(pg_temp.b(), pg_temp.id('11'), 'oi', 'k') $$),
  '22023:conversation_not_found', 'responder conversa de A como B: não existe');
select is(pg_temp.names(pg_temp.b(), 'all', 'ines'), 'Inês Outra', 'busca de B não acha A');
select is((select count(*)::int from public.inbox_changes(pg_temp.b(), now() - interval '1 hour')
  where conversation_id in (pg_temp.id('11'), pg_temp.id('12'), pg_temp.id('13'), pg_temp.id('14'))),
  0, 'mudanças de B não trazem conversa de A');
select is((select count(*)::int from public.inbox_conversation(pg_temp.b(), pg_temp.id('11'))), 0,
  'cabeçalho de conversa de A pedido como B: vazio');
select is(pg_temp.code($$ select public.mark_conversation_read(pg_temp.b(), pg_temp.id('11')) $$), 'ok',
  'B marcar lida com id de A não dá erro');
reset role;
select is((select unread_count from public.conversations where id = pg_temp.id('11')), 2,
  'e não zera a conversa de A');
set local role authenticated;
select pg_temp.act_as('05');
select is(pg_temp.code($$ select * from public.inbox_list(pg_temp.a(), 'all', null, null, null, 50) $$),
  '42501:forbidden', 'sem conversations_view não lista');

-- Conversa aberta.
select pg_temp.act_as('03');
select results_eq(
  $$ select direction, author_kind, media_kind, transcript
       from public.inbox_thread(pg_temp.a(), pg_temp.id('11'), null, 50) $$,
  $$ values ('in', 'contact', 'audio', 'quinta às três'), ('in', 'contact', 'none', null) $$,
  'só leitura lê, mais novas primeiro, com a transcrição');
select is((select count(*)::int from public.inbox_thread(pg_temp.a(), pg_temp.id('11'),
  now() - interval '90 seconds', 50)), 1, 'p_before pagina para trás');

-- Responder.
select is(pg_temp.code($$ select public.reply_in_conversation(pg_temp.a(), pg_temp.id('11'), 'oi', 'k1') $$),
  '42501:forbidden', 'só leitura não responde');
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.reply_in_conversation(pg_temp.a(), pg_temp.id('11'), E'  \n ', 'k0') $$),
  '22023:invalid_text', 'texto vazio');
select is(pg_temp.code($$ select public.reply_in_conversation(pg_temp.a(), pg_temp.id('11'),
  repeat('a', 4097), 'k0') $$), '22023:invalid_text', 'texto grande demais');
select is(pg_temp.code($$ select public.reply_in_conversation(pg_temp.a(), pg_temp.id('14'), 'oi', 'k2') $$),
  'P0001:channel_unavailable', 'canal desligado recusa na hora');
create temp table sent as
  select public.reply_in_conversation(pg_temp.a(), pg_temp.id('12'), E'  Olá!  ', 'k3') as id;
select is(public.reply_in_conversation(pg_temp.a(), pg_temp.id('12'), 'Olá!', 'k3'),
  (select id from sent), 'mesma chave devolve a mesma mensagem');
select results_eq(
  $$ select status, author_name, message_text from public.inbox_thread(pg_temp.a(),
       pg_temp.id('12'), null, 50) where event_kind is null $$,
  $$ values ('queued', 'Rita', 'Olá!') $$,
  'uma mensagem, na fila, com o nome de quem respondeu e o texto aparado');
reset role;
select is((select status from public.conversations where id = pg_temp.id('12')), 'open',
  'conversa encerrada reabre ao responder (canal caído aceita)');
select is((select count(*)::int from app.jobs where organization_id = pg_temp.a()
   and kind = 'send_message' and lane_key = 'conv:' || pg_temp.id('12')), 1, '1 job na raia');
select is((select count(*)::int from app.audit_log where organization_id = pg_temp.a()
   and action = 'message_sent' and metadata::text not like '%Olá%'), 1,
  'registro "mensagem enviada" sem o texto, uma vez só');

-- send_context carrega a espera do canal.
select ok((public.send_context(pg_temp.a(), (select id from sent)) ->> 'queuedAt') is not null
  and (public.send_context(pg_temp.a(), (select id from sent)) ->> 'teamWaitMinutes')::int = 30,
  'send_context: desde quando espera e o padrão de 30 min');
select is((select team_send_wait_minutes from public.org_settings where organization_id = pg_temp.a()),
  30, 'coluna nasce 30');
select throws_ok($$ update public.org_settings set team_send_wait_minutes = 241
  where organization_id = pg_temp.a() $$, '23514', null, 'teto 240');

-- Tentar de novo.
update public.messages set status = 'failed', error_code = 'channel_offline',
  external_id = 'ext-velho' where id = (select id from sent);
update app.jobs set status = 'done' where organization_id = pg_temp.a();
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), (select id from sent)) $$),
  '42501:forbidden', 'só leitura não reenvia');
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), pg_temp.id('e1')) $$),
  'P0001:not_retryable', 'só mensagem falhada da equipe');
reset role;
update public.messages set error_code = 'partial_send' where id = (select id from sent);
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), (select id from sent)) $$),
  'P0001:not_retryable', 'parte já chegou: não se reenvia');
reset role;
update public.messages set error_code = 'send_interrupted' where id = (select id from sent);
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), (select id from sent)) $$),
  'P0001:not_retryable', 'envio interrompido: não se reenvia');
reset role;
update public.messages set error_code = 'send_unconfirmed' where id = (select id from sent);
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), (select id from sent)) $$),
  'P0001:not_retryable', 'resposta do provedor se perdeu: pode ter chegado, não se reenvia');
reset role;
update public.messages set error_code = 'number_restricted' where id = (select id from sent);
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), (select id from sent)) $$),
  'P0001:not_retryable', 'número restrito pelo WhatsApp: cada tentativa conta contra o número');
reset role;
-- Texto em parágrafos sai em várias bolhas: o erro do provedor é só da última.
insert into public.messages (id, organization_id, conversation_id, direction, author_kind,
  message_text, status, error_code) values (pg_temp.id('e3'), pg_temp.a(), pg_temp.id('12'), 'out',
  'user', E'Olá!\n\nAté já.', 'failed', 'provider_error');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), pg_temp.id('e3')) $$),
  'P0001:not_retryable', 'várias bolhas com erro do provedor: as primeiras já chegaram');
reset role;
select pg_temp.act_as('04');
update public.messages set error_code = 'send_failed'
 where id = (select id from sent);
set local role authenticated;
select is(pg_temp.code($$ select public.retry_message(pg_temp.b(), (select id from sent)) $$),
  'P0001:not_retryable', 'B não reenvia mensagem de A pelo id');
reset role;
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.retry_message(pg_temp.a(), (select id from sent)) $$), 'ok',
  'volta para a fila');
reset role;
select is((select status || ':' || coalesce(error_code, '') || ':' || coalesce(external_id, '')
  from public.messages where id = (select id from sent)), 'queued::', 'limpa erro e id externo');
select is((select count(*)::int from app.jobs where organization_id = pg_temp.a()
   and status = 'queued' and payload ->> 'messageId' = (select id::text from sent)), 1,
  'um job novo na fila');

-- Mudanças, lida e selo.
set local role authenticated;
select pg_temp.act_as('01');
select is((public.inbox_badge_counts(pg_temp.a()) ->> 'unread')::int, 2, 'selo: abertas com não lidas (11 e 13)');
-- Chegou mensagem depois da última que a tela mostrou: continua não lida.
select public.mark_conversation_read(pg_temp.a(), pg_temp.id('11'), now() - interval '90 seconds');
select is((public.inbox_badge_counts(pg_temp.a()) ->> 'unread')::int, 2, 'mensagem que a tela não mostrou não vira lida');
select is(pg_temp.code($$ select public.mark_conversation_read(pg_temp.a(), pg_temp.id('11'), now()) $$),
  'ok', 'marca lida até a mais nova exibida');
select is((public.inbox_badge_counts(pg_temp.a()) ->> 'unread')::int, 1, 'selo diminui');
select ok((select conversation_id from public.inbox_changes(pg_temp.a(), now() - interval '1 hour')
  where conversation_id = pg_temp.id('11')) is not null, 'mudança aparece');
select is((select count(*)::int from public.inbox_changes(pg_temp.a(), now() + interval '1 hour')
  where conversation_id is not null), 0, 'nada depois do futuro');
select ok((select server_now from public.inbox_changes(pg_temp.a(), now() + interval '1 hour'))
  is not null, 'server_now vem mesmo sem mudança');

-- Status de mensagem mexe na conversa (a lista descobre a falha).
reset role;
-- O gatilho de toque regravaria a data: desligado só para envelhecer a linha.
alter table public.conversations disable trigger conversations_touch;
update public.conversations set updated_at = now() - interval '1 day';
alter table public.conversations enable trigger conversations_touch;
select public.mark_outbound_result((select id from sent), 'failed', null, 'send_failed');
select ok((select updated_at > now() - interval '1 minute' from public.conversations
  where id = pg_temp.id('12')), 'falha de envio toca a conversa');

alter table public.conversations disable trigger conversations_touch;
update public.conversations set updated_at = now() - interval '1 day';
alter table public.conversations enable trigger conversations_touch;
update public.messages set status = 'delivered' where id = (select id from sent);
select ok((select updated_at > now() - interval '1 minute' from public.conversations
  where id = pg_temp.id('12')), 'entrega também toca a conversa');

select * from finish();
rollback;
