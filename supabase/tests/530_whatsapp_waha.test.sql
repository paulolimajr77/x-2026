-- Tarefa 2.2 (Onda 2): WhatsApp por QR code (WAHA). app.waha_servers, app.channel_send_counters,
-- colunas novas de channels/messages e as funções da clínica, do servidor e da plataforma.
-- Cobre: permissão (sem exigir módulo), isolamento entre duas clínicas, vagas do servidor, ritmo de envio,
-- privilégios, delivered_at. Tudo em begin/rollback; UUIDs próprios (a53…/b53…).
begin;
select plan(113);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres). A = Portugal (só auto_messages), B = Brasil (ai_agent),
-- C = sem nenhum módulo de canal.
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('a5300000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-530-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active'),
  ('b5300000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-530-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30, 'active'),
  ('c5300000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-530-c', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active');
select app.seed_default_roles(id) from public.organizations where slug like 'teste-530-%';

insert into public.org_modules (organization_id, module_key, enabled) values
  ('a5300000-0000-4000-8000-00000000000a', 'auto_messages', true),
  ('b5300000-0000-4000-8000-00000000000b', 'ai_agent', true),
  ('c5300000-0000-4000-8000-00000000000c', 'ai_agent', false);

-- 01 admin A · 02 channels_connect A · 03 whatsapp_connect A · 04 só lê canais A · 05 admin B ·
-- 06 plataforma · 07 whatsapp_disconnect A · 08 admin C.
insert into auth.users (id, email)
select ('53000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste530.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;
insert into public.platform_admins (user_id, reason)
  values ('53000000-0000-4000-8000-000000000006', 'teste 530');
insert into public.roles (id, organization_id, name)
select v.id::uuid, 'a5300000-0000-4000-8000-00000000000a', v.name from (values
  ('e5300000-0000-4000-8000-000000000002', 'Liga IA'),
  ('e5300000-0000-4000-8000-000000000003', 'Liga WhatsApp'),
  ('e5300000-0000-4000-8000-000000000004', 'Lê canais'),
  ('e5300000-0000-4000-8000-000000000007', 'Desliga WhatsApp')) as v(id, name);
insert into public.role_permissions (role_id, organization_id, permission_key)
select v.id::uuid, 'a5300000-0000-4000-8000-00000000000a', v.k from (values
  ('e5300000-0000-4000-8000-000000000002', 'ai_channels.channels_connect'),
  ('e5300000-0000-4000-8000-000000000003', 'automations.whatsapp_view'),
  ('e5300000-0000-4000-8000-000000000003', 'automations.whatsapp_connect'),
  ('e5300000-0000-4000-8000-000000000004', 'ai_channels.conversations_view'),
  ('e5300000-0000-4000-8000-000000000004', 'automations.whatsapp_view'),
  ('e5300000-0000-4000-8000-000000000007', 'automations.whatsapp_view'),
  ('e5300000-0000-4000-8000-000000000007', 'automations.whatsapp_disconnect')) as v(id, k);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org::uuid, ('53000000-0000-4000-8000-0000000000' || v.u)::uuid, 'administrative', 'active', r.id
  from (values
    ('a5300000-0000-4000-8000-00000000000a', '01', null),
    ('a5300000-0000-4000-8000-00000000000a', '02', 'Liga IA'),
    ('a5300000-0000-4000-8000-00000000000a', '03', 'Liga WhatsApp'),
    ('a5300000-0000-4000-8000-00000000000a', '04', 'Lê canais'),
    ('b5300000-0000-4000-8000-00000000000b', '05', null),
    ('a5300000-0000-4000-8000-00000000000a', '07', 'Desliga WhatsApp'),
    ('c5300000-0000-4000-8000-00000000000c', '08', null)
  ) as v(org, u, role)
  join public.roles r on r.organization_id = v.org::uuid
   and case when v.role is null then r.is_protected else r.name = v.role end;

create function pg_temp.act_as(p_user text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '53000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', p_aal)::text, true)
$$;
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5300000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5300000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.c() returns uuid language sql immutable as $$
  select 'c5300000-0000-4000-8000-00000000000c'::uuid
$$;
-- Servidores: '1' e '2' criados direto; '3' pela função da plataforma.
create function pg_temp.srv(p text) returns uuid language sql immutable as $$
  select ('f5300000-0000-4000-8000-00000000000' || p)::uuid
$$;
-- Canal/token guardados por pg_temp.connect (chave curta).
create function pg_temp.ch(p text) returns uuid language sql as $$
  select nullif(current_setting('t.ch_' || p, true), '')::uuid
$$;
create function pg_temp.tok(p text) returns text language sql as $$
  select nullif(current_setting('t.tok_' || p, true), '')
$$;
create function pg_temp.hash(p text) returns text language sql as $$
  select encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex')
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
create function pg_temp.connect(p_key text, p_org uuid, p_name text default 'Recepção')
returns text language plpgsql as $$
declare
  r record;
begin
  select * into r from public.connect_whatsapp_waha(p_org, p_name);
  perform set_config('t.ch_' || p_key, r.channel_id::text, true);
  perform set_config('t.tok_' || p_key, r.webhook_token, true);
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create function pg_temp.disc(p_org uuid, p_ch uuid) returns text language sql as $$
  select pg_temp.code(format('select public.disconnect_channel(%L, %L)', p_org, p_ch))
$$;
create function pg_temp.ren(p_org uuid, p_ch uuid, p_name text) returns text language sql as $$
  select pg_temp.code(format('select public.rename_channel(%L, %L, %L)', p_org, p_ch, p_name))
$$;
create function pg_temp.pause(p_org uuid, p_ch uuid, p_on boolean) returns text language sql as $$
  select pg_temp.code(format('select public.set_channel_paused(%L, %L, %L)', p_org, p_ch, p_on))
$$;
-- allowed|reason|wait
create function pg_temp.slot(p_ch uuid, p_initiated boolean default false) returns text language sql as $$
  select pg_temp.val(format($q$ select concat_ws('|', allowed, reason, wait_seconds)
    from public.reserve_send_slot(%L, %L) $q$, p_ch, p_initiated))
$$;
create function pg_temp.wait(p_slot text) returns int language sql immutable as $$
  select case when split_part(p_slot, '|', 3) ~ '^\d+$' then split_part(p_slot, '|', 3)::int end
$$;
-- Mexe nos contadores (como postgres), para simular o tempo.
create function pg_temp.counters(p_ch uuid, p_set text) returns text language sql as $$
  select pg_temp.code(format('update app.channel_send_counters set %s where channel_id = %L', p_set, p_ch))
$$;
-- Canal (como postgres): status|kind|ai_test_mode|pausado|nome
create function pg_temp.row(p_ch uuid) returns text language sql security definer as $$
  select pg_temp.val(format($q$ select concat_ws('|', status, kind, to_jsonb(c)->>'ai_test_mode',
      ((to_jsonb(c)->>'paused_at') is not null)::text, name) from public.channels c where id = %L $q$, p_ch))
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Esquema e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_class
    where oid in (to_regclass('app.waha_servers'), to_regclass('app.channel_send_counters'))
      and relrowsecurity $$), '2', 'as duas tabelas novas existem com RLS ligada');
select is(pg_temp.val($$ select count(*)::text
    from unnest(array['app.waha_servers', 'app.channel_send_counters', 'app.channel_secrets']) t
    cross join unnest(array['anon', 'authenticated', 'service_role']) r
   where has_table_privilege(r, t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  '0', 'ninguém do app tem privilégio nas tabelas app de WAHA, contadores e segredos');
select is(pg_temp.val($$ select count(*)::text from pg_trigger
    where tgrelid = to_regclass('app.channel_send_counters') and tgname = 'zz_guard_immutable_keys' $$),
  '1', 'contadores têm zz_guard_immutable_keys');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.connect_whatsapp_waha(uuid,text)',
      'public.disconnect_channel(uuid,uuid)',
      'public.rename_channel(uuid,uuid,text)',
      'public.set_channel_paused(uuid,uuid,boolean)',
      'public.platform_list_waha_servers()',
      'public.platform_save_waha_server(uuid,text,text,text,text,integer,text,boolean,boolean)',
      'public.platform_delete_waha_server(uuid)']) f
   where has_function_privilege('authenticated', f, 'EXECUTE')
     and not has_function_privilege('anon', f, 'EXECUTE') $$),
  '7', 'funções de tela: authenticated executa, anon não');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.waha_channel_runtime(uuid)',
      'public.set_channel_secret(uuid,text)',
      'public.abort_waha_channel(uuid)',
      'public.waha_webhook_context(text)',
      'public.note_waha_webhook(uuid,boolean)',
      'public.reserve_send_slot(uuid,boolean)']) f
   where has_function_privilege('service_role', f, 'EXECUTE')
     and not has_function_privilege('authenticated', f, 'EXECUTE')
     and not has_function_privilege('anon', f, 'EXECUTE') $$),
  '6', 'funções do servidor: só service_role');
select is(pg_temp.val($$ select concat_ws('|',
    has_column_privilege('service_role', 'public.channels', 'starting_since', 'UPDATE'),
    has_column_privilege('service_role', 'public.channels', 'health_restarts', 'UPDATE'),
    has_column_privilege('service_role', 'public.channels', 'paused_at', 'UPDATE'),
    has_column_privilege('service_role', 'public.channels', 'ai_test_mode', 'UPDATE'),
    has_column_privilege('service_role', 'public.channels', 'config', 'UPDATE'),
    has_table_privilege('authenticated', 'public.channels', 'INSERT, UPDATE, DELETE')) $$),
  't|t|f|f|f|f', 'service_role só atualiza as colunas de saúde; authenticated não grava em channels');

-- Servidores direto na tabela: só o '1' ligado, com UMA vaga; o '2' desligado, com folga.
do $do$ begin
  -- A usa dois canais neste arquivo; o limite por clínica em si é testado no 502.
  perform pg_temp.code($$ update public.organizations set max_channels = 5 where id = pg_temp.a() $$);
  perform pg_temp.code($$ update app.waha_servers set enabled = false $$);
  perform pg_temp.code($$ insert into app.waha_servers (id, name, base_url, api_key_ciphertext, api_key_last4, max_sessions, enabled)
    values (pg_temp.srv('1'), 'Um', 'http://waha1:3000', 'v1.aaa.bbb.CIFRADO-S1', 'ssss', 1, true),
           (pg_temp.srv('2'), 'Dois', 'http://waha2:3000', 'v1.aaa.bbb.CIFRADO-S2', 'tttt', 50, false) $$);
end $do$;

-- ---------------------------------------------------------------------------
-- Conectar: permissão, módulo, nome, vagas
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('04');
select is(left(pg_temp.connect('x', pg_temp.a()), 5), '42501', 'quem só lê canais não conecta');
select pg_temp.act_as('07');
select is(left(pg_temp.connect('x', pg_temp.a()), 5), '42501', 'quem só desconecta não conecta');
select pg_temp.act_as('05');
select is(left(pg_temp.connect('x', pg_temp.a()), 5), '42501', 'admin de B não conecta passando o p_org de A');
select pg_temp.act_as('01');
select is(pg_temp.connect('x', pg_temp.a(), '   '), '22023 invalid_name', 'nome vazio');
select is(pg_temp.connect('x', pg_temp.a(), repeat('a', 81)), '22023 invalid_name', 'nome com 81 caracteres');

select pg_temp.act_as('02');
select is(pg_temp.connect('a', pg_temp.a()), 'ok', 'channels_connect conecta (módulo auto_messages basta)');
reset role;
select is(pg_temp.row(pg_temp.ch('a')), 'connecting|whatsapp_waha|true|false|Recepção',
  'canal nasce conectando, com a IA em modo de teste e sem pausa');
select is(pg_temp.val($$ select concat_ws('|', organization_id = pg_temp.a(),
      external_id = 'c' || left(organization_id::text, 8) || '_' || left(id::text, 8),
      config->>'server_id' = pg_temp.srv('1')::text, config->'pacing')
    from public.channels where id = pg_temp.ch('a') $$),
  't|t|t|{}', 'clínica, nome da sessão, servidor e pacing vazio');
select ok(pg_temp.tok('a') ~ '^[A-Za-z0-9_-]{43}$', 'token de 32 bytes em base64url, sem "="');
select is(pg_temp.val($$ select webhook_token_hash from public.channels where id = pg_temp.ch('a') $$),
  pg_temp.hash(pg_temp.tok('a')), 'no banco fica só o sha256 do token');

set local role authenticated;
select pg_temp.act_as('05');
select is(pg_temp.connect('b', pg_temp.b()), '22023 no_waha_capacity',
  'vaga única ocupada por A: B não conecta (e o servidor desligado não conta)');

-- ---------------------------------------------------------------------------
-- Mensagens no canal de A (para conferir que desconectar não apaga)
-- ---------------------------------------------------------------------------
set local role service_role;
select pg_temp.svc();
do $do$ begin
  perform pg_temp.code($$ select public.ingest_inbound_message(pg_temp.ch('a'), 'phone', '+351910000001',
    'Paciente', 'IN1', 'oi', 'none', null, now(), false) $$);
end $do$;
reset role;

-- ---------------------------------------------------------------------------
-- Isolamento e permissão em desconectar, renomear e pausar
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('05');
select is(pg_temp.disc(pg_temp.b(), pg_temp.ch('a')), '22023 channel_not_found', 'B não desconecta canal de A (p_org de B)');
select is(pg_temp.ren(pg_temp.b(), pg_temp.ch('a'), 'Invasor'), '22023 channel_not_found', 'B não renomeia canal de A (p_org de B)');
select is(pg_temp.pause(pg_temp.b(), pg_temp.ch('a'), true), '22023 channel_not_found', 'B não pausa canal de A (p_org de B)');
select is(left(pg_temp.disc(pg_temp.a(), pg_temp.ch('a')), 5), '42501', 'B não desconecta passando o p_org de A');
select is(left(pg_temp.ren(pg_temp.a(), pg_temp.ch('a'), 'Invasor'), 5), '42501', 'B não renomeia passando o p_org de A');
select is(left(pg_temp.pause(pg_temp.a(), pg_temp.ch('a'), true), 5), '42501', 'B não pausa passando o p_org de A');

-- As funções do WhatsApp não mexem em canal de outro tipo, nem na própria clínica.
reset role;
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash)
values ('d5300000-0000-4000-8000-000000000010', pg_temp.a(), 'instagram', 'Instagram', 'connected', repeat('e', 64));
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.ren(pg_temp.a(), 'd5300000-0000-4000-8000-000000000010', 'X'), '22023 channel_not_found', 'não renomeia canal de outro tipo');
select is(pg_temp.pause(pg_temp.a(), 'd5300000-0000-4000-8000-000000000010', true), '22023 channel_not_found', 'não pausa canal de outro tipo');
select is(pg_temp.disc(pg_temp.a(), 'd5300000-0000-4000-8000-000000000010'), '22023 channel_not_found', 'não desconecta canal de outro tipo');

select pg_temp.act_as('04');
select is(pg_temp.val($$ select count(*)::text from public.channels where id = pg_temp.ch('a') $$), '1',
  'o perfil de leitura enxerga o canal');
select is(left(pg_temp.disc(pg_temp.a(), pg_temp.ch('a')), 5), '42501', 'quem só lê não desconecta');
select is(left(pg_temp.ren(pg_temp.a(), pg_temp.ch('a'), 'X'), 5), '42501', 'quem só lê não renomeia');
select is(left(pg_temp.pause(pg_temp.a(), pg_temp.ch('a'), true), 5), '42501', 'quem só lê não pausa');
select pg_temp.act_as('03');
select is(left(pg_temp.disc(pg_temp.a(), pg_temp.ch('a')), 5), '42501', 'quem só conecta não desconecta');
select is(pg_temp.ren(pg_temp.a(), pg_temp.ch('a'), ''), '22023 invalid_name', 'renomear: nome vazio');
select is(pg_temp.ren(pg_temp.a(), pg_temp.ch('a'), 'Balcão'), 'ok', 'whatsapp_connect renomeia');
select is(pg_temp.pause(pg_temp.a(), pg_temp.ch('a'), true), 'ok', 'quem conecta pausa');
select pg_temp.act_as('07');
select is(left(pg_temp.ren(pg_temp.a(), pg_temp.ch('a'), 'X'), 5), '42501', 'quem só desconecta não renomeia');
select is(pg_temp.pause(pg_temp.a(), pg_temp.ch('a'), false), 'ok', 'quem desconecta retoma');
select is(pg_temp.pause(pg_temp.a(), pg_temp.ch('a'), true), 'ok', 'e pausa');
reset role;
select is(pg_temp.row(pg_temp.ch('a')), 'connecting|whatsapp_waha|true|true|Balcão', 'nome e pausa gravados');

-- ---------------------------------------------------------------------------
-- Ritmo de envio
-- ---------------------------------------------------------------------------
set local role service_role;
select pg_temp.svc();
select is(pg_temp.slot(pg_temp.ch('a')), 'f|paused|60', 'canal pausado: paused, 60 s');
reset role;
set local role authenticated;
select pg_temp.act_as('01');
do $do$ begin perform pg_temp.pause(pg_temp.a(), pg_temp.ch('a'), false); end $do$;
set local role service_role;
select pg_temp.svc();
select is(pg_temp.slot(pg_temp.ch('a')), 't|ok|0', 'primeiro envio passa');
select set_config('t.s', pg_temp.slot(pg_temp.ch('a')), true);
select ok(current_setting('t.s') like 'f|gap|%' and pg_temp.wait(current_setting('t.s')) between 1 and 2,
  'resposta logo em seguida: gap de 1,2 a 2 s');
reset role;
select is(pg_temp.val($$ select concat_ws('|', total, initiated, hour_count,
      day = (now() at time zone 'Europe/Lisbon')::date, organization_id = pg_temp.a())
    from app.channel_send_counters where channel_id = pg_temp.ch('a') $$),
  '1|0|1|t|t', 'o contador conta só o permitido, no dia do fuso da clínica');

do $do$ begin perform pg_temp.counters(pg_temp.ch('a'), $$ last_sent_at = clock_timestamp() - interval '3 seconds' $$); end $do$;
set local role service_role;
select is(left(pg_temp.slot(pg_temp.ch('a'), true), 5), 'f|gap', 'iniciada 3 s depois: ainda no intervalo de 5 s');
select is(pg_temp.slot(pg_temp.ch('a'), false), 't|ok|0', 'resposta 3 s depois passa');
reset role;
do $do$ begin perform pg_temp.counters(pg_temp.ch('a'), $$ last_sent_at = clock_timestamp() - interval '10 seconds' $$); end $do$;
set local role service_role;
select is(pg_temp.slot(pg_temp.ch('a'), true), 't|ok|0', 'iniciada depois de 10 s passa');
reset role;
select is(pg_temp.val($$ select concat_ws('|', total, initiated) from app.channel_send_counters
    where channel_id = pg_temp.ch('a') $$), '3|1', 'só a iniciada conta em initiated');

-- Teto por hora
do $do$ begin perform pg_temp.counters(pg_temp.ch('a'), $$ hour_count = 120,
  hour_start = clock_timestamp() - interval '30 minutes', last_sent_at = clock_timestamp() - interval '1 minute' $$); end $do$;
set local role service_role;
select set_config('t.s', pg_temp.slot(pg_temp.ch('a')), true);
select ok(current_setting('t.s') like 'f|hour_cap|%' and pg_temp.wait(current_setting('t.s')) between 1700 and 1801,
  '120 na hora: hour_cap até a janela acabar');
reset role;
do $do$ begin perform pg_temp.counters(pg_temp.ch('a'), $$ hour_start = clock_timestamp() - interval '61 minutes' $$); end $do$;
set local role service_role;
select is(pg_temp.slot(pg_temp.ch('a')), 't|ok|0', 'janela vencida: volta a enviar');
reset role;
select is(pg_temp.val($$ select hour_count::text from app.channel_send_counters where channel_id = pg_temp.ch('a') $$),
  '1', 'a janela nova começa do 1');

-- Teto diário (só iniciadas)
do $do$ begin perform pg_temp.counters(pg_temp.ch('a'), $$ initiated = 50,
  last_sent_at = clock_timestamp() - interval '1 minute' $$); end $do$;
set local role service_role;
select set_config('t.s', pg_temp.slot(pg_temp.ch('a'), true), true);
select ok(current_setting('t.s') like 'f|day_cap|%' and pg_temp.wait(current_setting('t.s')) between 1 and 90000,
  '50 iniciadas no dia: day_cap até a meia-noite do fuso');
select is(pg_temp.slot(pg_temp.ch('a'), false), 't|ok|0', 'resposta não paga o teto diário');

-- Pacing do canal sobre os padrões
reset role;
do $do$ begin
  perform pg_temp.code($$ update public.channels set config = jsonb_set(config, '{pacing}', '{"maxPerHour":1}')
    where id = pg_temp.ch('a') $$);
  perform pg_temp.counters(pg_temp.ch('a'), $f$ last_sent_at = clock_timestamp() - interval '1 minute' $f$);
end $do$;
set local role service_role;
select is(left(pg_temp.slot(pg_temp.ch('a')), 10), 'f|hour_cap', 'config->pacing do canal vale sobre o padrão');

-- O teto de A não afeta B
reset role;
do $do$ begin perform pg_temp.code($$ update app.waha_servers set max_sessions = 50 where id = pg_temp.srv('1') $$); end $do$;
set local role authenticated;
select pg_temp.act_as('05');
select is(pg_temp.connect('b', pg_temp.b()), 'ok', 'com vaga, B conecta');
select pg_temp.act_as('08');
select is(pg_temp.connect('c', pg_temp.c()), 'ok', 'sem nenhum módulo de canal também conecta (R12)');
do $do$ begin perform pg_temp.disc(pg_temp.c(), pg_temp.ch('c')); end $do$;
set local role service_role;
select pg_temp.svc();
select is(pg_temp.slot(pg_temp.ch('b'), true), 't|ok|0', 'o teto e o intervalo de A não afetam B');

-- O intervalo vale entre dias
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.connect('a2', pg_temp.a(), 'Segundo'), 'ok', 'whatsapp_connect também conecta');
reset role;
do $do$ begin perform pg_temp.code($$ insert into app.channel_send_counters
  (channel_id, organization_id, day, total, last_sent_at)
  values (pg_temp.ch('a2'), pg_temp.a(), (now() at time zone 'Europe/Lisbon')::date - 1, 1,
          clock_timestamp()) $$); end $do$;
set local role service_role;
select is(left(pg_temp.slot(pg_temp.ch('a2'), true), 5), 'f|gap', 'o último envio de ontem ainda conta no intervalo');
reset role;
select is(left(pg_temp.code($$ insert into app.channel_send_counters (channel_id, organization_id, day)
    values (pg_temp.ch('b'), pg_temp.a(), date '2030-01-01') $$), 5), '23503',
  'contador não aceita canal de outra clínica');

set local role authenticated;
select pg_temp.act_as('01');
select is(left(pg_temp.slot(pg_temp.ch('a')), 10), 'ERRO 42501', 'authenticated não reserva envio');
select is(left(pg_temp.code(c), 5), '42501', 'authenticated não lê: ' || label)
  from (values
    ('app.waha_servers', 'select * from app.waha_servers'),
    ('app.channel_secrets', 'select * from app.channel_secrets'),
    ('app.channel_send_counters', 'select * from app.channel_send_counters')
  ) as v(label, c);

-- ---------------------------------------------------------------------------
-- Funções do servidor
-- ---------------------------------------------------------------------------
reset role;
do $do$ begin
  perform pg_temp.code($$ insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash)
    values ('d5300000-0000-4000-8000-00000000000f', pg_temp.a(), 'telegram', 'Telegram', 'connected', repeat('f', 64)) $$);
end $do$;
set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select concat_ws('|', organization_id = pg_temp.a(), session ~ '^c[0-9a-f]{8}_[0-9a-f]{8}$',
      server_id = pg_temp.srv('1'), base_url, api_key_ciphertext)
    from public.waha_channel_runtime(pg_temp.ch('a')) $$),
  't|t|t|http://waha1:3000|v1.aaa.bbb.CIFRADO-S1', 'runtime traz sessão, servidor e chave cifrada');
select is(pg_temp.val($$ select count(*)::text
    from public.waha_channel_runtime('d5300000-0000-4000-8000-00000000000f') $$),
  '0', 'runtime vazio para canal que não é WAHA');
select is(pg_temp.code($$ select public.set_channel_secret(pg_temp.ch('a'), 'v1.aaa.bbb.HMAC1') $$), 'ok',
  'grava o segredo do canal');
select is(pg_temp.code($$ select public.set_channel_secret(pg_temp.ch('a'), 'v1.aaa.bbb.HMAC2') $$), 'ok',
  'grava de novo (upsert)');
reset role;
select is(pg_temp.val($$ select string_agg(concat_ws('|', organization_id = pg_temp.a(), secret_ciphertext), ';')
    from app.channel_secrets where channel_id = pg_temp.ch('a') $$),
  't|v1.aaa.bbb.HMAC2', 'uma linha, com a clínica do canal e o último valor');
set local role service_role;
select is(pg_temp.val($$ select concat_ws('|', channel_id = pg_temp.ch('a'), signs_webhooks)
    from public.waha_webhook_context(pg_temp.hash(pg_temp.tok('a'))) $$),
  't|f', 'contexto do webhook pelo hash do token');
select is(pg_temp.val($$ select count(*)::text from public.waha_webhook_context(repeat('f', 64)) $$),
  '0', 'hash que não é de canal WAHA não tem contexto');
select is(pg_temp.val($$ select concat_ws('|', count(*), bool_and(channel_id = pg_temp.ch('b')))
    from public.waha_webhook_context(pg_temp.hash(pg_temp.tok('b'))) $$),
  '1|t', 'o token de B devolve só o canal de B, nunca o de outra clínica');
select is(pg_temp.code($$ select public.note_waha_webhook(pg_temp.ch('a'), v) from unnest(array[true, false, false]) v $$),
  'ok', 'anota webhooks');
reset role;
select is(pg_temp.val($$ select concat_ws('|', signed_count, unsigned_count) from app.waha_servers
    where id = pg_temp.srv('1') $$), '1|2', 'conta assinados e sem assinatura no servidor do canal');
set local role service_role;
select is(pg_temp.code($$ select public.abort_waha_channel(pg_temp.ch('a2')) $$), 'ok', 'aborta a criação');
reset role;
select is(split_part(pg_temp.row(pg_temp.ch('a2')), '|', 1), 'disabled', 'canal abortado fica disabled');

-- ---------------------------------------------------------------------------
-- delivered_at é a primeira hora; o status não volta
-- ---------------------------------------------------------------------------
set local role service_role;
select pg_temp.svc();
do $do$ begin
  perform set_config('t.m', coalesce(pg_temp.val($$ select app.queue_outbound_message(pg_temp.a(),
    (select id from public.conversations where channel_id = pg_temp.ch('a')), 'olá', 'system', null, null, 'k530') $$), ''), true);
  perform pg_temp.code($$ select public.mark_outbound_result(current_setting('t.m')::uuid, 'sent', 'OUT1', null) $$);
  perform pg_temp.code($$ select public.mark_outbound_result(current_setting('t.m')::uuid, 'delivered', null, null) $$);
end $do$;
reset role;
select is(pg_temp.val($$ select concat_ws('|', status, (to_jsonb(m)->>'delivered_at') is not null)
    from public.messages m where idempotency_key = 'k530' $$), 'delivered|t', 'delivered preenche delivered_at');
do $do$ begin perform pg_temp.code($$ update public.messages set delivered_at = '2020-01-01T00:00:00Z'
  where idempotency_key = 'k530' $$); end $do$;
set local role service_role;
do $do$ begin
  perform pg_temp.code($$ select public.mark_outbound_result(current_setting('t.m')::uuid, v, null, 'x')
    from unnest(array['read', 'delivered', 'sent', 'failed']) v $$);
end $do$;
reset role;
select is(pg_temp.val($$ select concat_ws('|', status, extract(year from delivered_at))
    from public.messages where idempotency_key = 'k530' $$), 'read|2020',
  'a primeira hora fica; status não volta e failed não vale sobre entregue');
do $do$ begin
  perform pg_temp.code($$ update public.messages set status = 'sent', delivered_at = null where idempotency_key = 'k530' $$);
  perform pg_temp.code($$ select app.apply_outbound_result(current_setting('t.m')::uuid, 'read', null, null) $$);
end $do$;
select is(pg_temp.val($$ select concat_ws('|', status, (to_jsonb(m)->>'delivered_at') is not null)
    from public.messages m where idempotency_key = 'k530' $$), 'read|t', 'read direto também preenche delivered_at');

-- ---------------------------------------------------------------------------
-- Desconectar
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('07');
select is(pg_temp.disc(pg_temp.a(), pg_temp.ch('a')), 'ok', 'whatsapp_disconnect desconecta');
reset role;
select is(pg_temp.val($$ select concat_ws('|', status, disabled_at is not null) from public.channels
    where id = pg_temp.ch('a') $$), 'disabled|t', 'status disabled com disabled_at');
select is(pg_temp.val($$ select concat_ws('|', count(distinct v.id), count(m.id)) from public.conversations v
    join public.messages m on m.conversation_id = v.id where v.channel_id = pg_temp.ch('a') $$),
  '1|2', 'conversa e mensagens continuam guardadas');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.ren(pg_temp.a(), pg_temp.ch('a'), 'X'), '22023 channel_not_found', 'desconectado não se renomeia');
select is(pg_temp.pause(pg_temp.a(), pg_temp.ch('a'), true), '22023 channel_not_found', 'desconectado não se pausa');
set local role service_role;
select pg_temp.svc();
select is(pg_temp.slot(pg_temp.ch('a')), 'f|unavailable|0', 'canal desligado não envia');
select is(pg_temp.slot('d5300000-0000-4000-8000-0000000000ee'), 'f|unavailable|0', 'canal inexistente não envia');
select is(pg_temp.val($$ select count(*)::text from public.waha_channel_runtime(pg_temp.ch('a')) $$), '1',
  'runtime ainda vale para canal desligado (apagar a sessão)');

-- ---------------------------------------------------------------------------
-- Plataforma
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01', 'aal2');
select is(left(pg_temp.code(c), 5), '42501', 'admin de clínica não usa ' || label)
  from (values
    ('platform_list_waha_servers', $$ select * from public.platform_list_waha_servers() $$),
    ('platform_save_waha_server', $$ select public.platform_save_waha_server(pg_temp.srv('3'), 'X', 'http://x:3000', 'v1.a.b.C', 'abcd', 5, 'NOWEB', true, false) $$),
    ('platform_delete_waha_server', $$ select public.platform_delete_waha_server(pg_temp.srv('1')) $$)
  ) as v(label, c);
select pg_temp.act_as('06', 'aal1');
select is(left(pg_temp.code($$ select * from public.platform_list_waha_servers() $$), 5), '42501',
  'administrador da plataforma sem MFA não lista');

select pg_temp.act_as('06', 'aal2');
create function pg_temp.save_srv(p_url text, p_cipher text, p_max int default 5, p_name text default 'Três')
returns text language sql as $$
  select pg_temp.code(format('select public.platform_save_waha_server(%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    pg_temp.srv('3'), p_name, p_url, p_cipher, case when p_cipher is null then null else 'cccc' end,
    p_max, 'NOWEB', true, true))
$$;
select is(pg_temp.save_srv('http://waha3:3000', null), '22023 key_required', 'servidor novo sem chave');
select is(pg_temp.save_srv('http://waha3:3000', 'v1.aaa.bbb.CIFRADO-S3'), 'ok', 'cria o servidor com o id dado');
select is(pg_temp.save_srv('http://waha3:3000', null, 7), 'ok', 'mesmo endereço sem chave: mantém');
select is(pg_temp.save_srv('http://outro:3000', null), '22023 key_required', 'endereço novo sem chave nova');
select ok(left(pg_temp.save_srv(u, 'v1.aaa.bbb.X', m, n), 5) in ('22023', '23514'), 'recusado: ' || label)
  from (values
    ('endereço sem http', 'ftp://waha3', 5, 'Três'),
    ('endereço com espaço', 'http://waha 3', 5, 'Três'),
    ('zero vagas', 'http://waha3:3000', 0, 'Três'),
    ('501 vagas', 'http://waha3:3000', 501, 'Três'),
    ('sem nome', 'http://waha3:3000', 5, '')
  ) as v(label, u, m, n);
select is(pg_temp.val($$ select concat_ws('|', name, base_url, api_key_last4, max_sessions, engine, enabled,
      signs_webhooks, signed_count, unsigned_count, used_sessions)
    from public.platform_list_waha_servers() where id = pg_temp.srv('3') $$),
  'Três|http://waha3:3000|cccc|7|NOWEB|t|t|0|0|0', 'a lista mostra o servidor, sem uso');
select is(pg_temp.val($$ select used_sessions::text from public.platform_list_waha_servers()
    where id = pg_temp.srv('1') $$), '1', 'vagas usadas contam só canais não desligados (o de B)');
select ok(pg_temp.val($$ select pg_get_function_result('public.platform_list_waha_servers()'::regprocedure) $$)
    ilike '%api_key_last4%'
  and pg_temp.val($$ select pg_get_function_result('public.platform_list_waha_servers()'::regprocedure) $$)
    not ilike '%cipher%', 'a lista não tem coluna de texto cifrado');
select is(pg_temp.code($$ select public.platform_delete_waha_server(pg_temp.srv('1')) $$), '22023 server_in_use',
  'servidor em uso não se apaga');
select is(pg_temp.code($$ select public.platform_delete_waha_server(pg_temp.srv('3')) $$), 'ok',
  'servidor sem uso se apaga');
reset role;
select is(pg_temp.val($$ select concat_ws('|', count(*) > 0, count(*) filter (where l::text like '%CIFRADO%'))
    from app.audit_log l where organization_id is null and entity = 'app.waha_servers' $$),
  't|0', 'mudanças da plataforma ficam registradas, sem o texto cifrado');

-- ---------------------------------------------------------------------------
-- 2.2b: há servidor com vaga? (tela) e endereço/chave de um servidor (só o servidor)
-- ---------------------------------------------------------------------------
reset role;
select is(pg_temp.val($$ select concat_ws('|',
      has_function_privilege('authenticated', 'public.waha_available()', 'EXECUTE'),
      has_function_privilege('anon', 'public.waha_available()', 'EXECUTE'),
      pg_get_function_result('public.waha_available()'::regprocedure)) $$),
  't|f|boolean', 'waha_available: authenticated executa, anon não, devolve só um booleano');
select is(pg_temp.val($$ select concat_ws('|',
      has_function_privilege('service_role', 'public.waha_server_runtime(uuid)', 'EXECUTE'),
      has_function_privilege('authenticated', 'public.waha_server_runtime(uuid)', 'EXECUTE'),
      has_function_privilege('anon', 'public.waha_server_runtime(uuid)', 'EXECUTE'),
      pg_get_function_result('public.waha_server_runtime(uuid)'::regprocedure)) $$),
  't|f|f|TABLE(base_url text, api_key_ciphertext text)',
  'waha_server_runtime: só service_role, com endereço e chave cifrada');

-- O '1' tem UM canal ligado (o de B) e três desligados; o '2', desligado, tem folga.
do $do$ begin perform pg_temp.code($$ update app.waha_servers set max_sessions = 2 where id = pg_temp.srv('1') $$); end $do$;
set local role authenticated;
select pg_temp.act_as('04');
select is(pg_temp.val($$ select public.waha_available()::text $$), 'true',
  'com vaga (canal desligado não conta): true, mesmo para quem só lê');
reset role;
do $do$ begin perform pg_temp.code($$ update app.waha_servers set max_sessions = 1 where id = pg_temp.srv('1') $$); end $do$;
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.val($$ select public.waha_available()::text $$), 'false',
  'a única vaga está com outra clínica e o servidor desligado não conta: false');
reset role;
do $do$ begin perform pg_temp.code($$ update app.waha_servers set enabled = false, max_sessions = 50 $$); end $do$;
set local role authenticated;
select pg_temp.act_as('05');
select is(pg_temp.val($$ select public.waha_available()::text $$), 'false', 'nenhum servidor ligado: false');

set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select string_agg(concat_ws('|', base_url, api_key_ciphertext), ';')
    from public.waha_server_runtime(pg_temp.srv('1')) $$),
  'http://waha1:3000|v1.aaa.bbb.CIFRADO-S1', 'runtime do servidor pedido, e só dele');
select is(pg_temp.val($$ select concat_ws('|', base_url, api_key_ciphertext)
    from public.waha_server_runtime(pg_temp.srv('2')) $$),
  'http://waha2:3000|v1.aaa.bbb.CIFRADO-S2', 'servidor desligado também se testa');
select is(pg_temp.val($$ select count(*)::text
    from public.waha_server_runtime('f5300000-0000-4000-8000-0000000000ee') $$),
  '0', 'servidor inexistente: nada');
set local role authenticated;
select pg_temp.act_as('06', 'aal2');
select is(left(pg_temp.code($$ select * from public.waha_server_runtime(pg_temp.srv('1')) $$), 5), '42501',
  'nem o administrador da plataforma lê a chave cifrada com a própria sessão');
reset role;

select * from finish();
rollback;
