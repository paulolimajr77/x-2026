-- Tarefa 2.1 (Onda 2): núcleo de canais. Tabelas channels, contacts, conversations, messages,
-- channel_events (+ app.channel_secrets) e as funções de ingestão e envio (só service_role).
-- Cobre: RLS e permissão por tabela (quem lê, quem não lê), isolamento entre duas clínicas,
-- ninguém grava direto (authenticated/anon), a clínica vem da linha do canal (nunca do texto),
-- dedup, celular BR com nono dígito, canal desligado/inexistente, texto fora da auditoria,
-- fila de saída com idempotência, avanço de status só para frente, ack por canal e segredo.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(95);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a5000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-500-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b5000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-500-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-500-%';

insert into auth.users (id, email)
select ('50000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste500.local'
  from unnest(array['01','02','03','04','05']) as n;

-- Perfis: 'Leitura' (conversas + canais), 'Conversas' (só conversations_view), 'WhatsApp' (só
-- automations.whatsapp_view), 'Sem' (nenhuma permissão de canais).
insert into public.roles (id, organization_id, name) values
  ('c5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'Leitura'),
  ('c5000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'Sem'),
  ('c5000000-0000-4000-8000-000000000003', 'a5000000-0000-4000-8000-00000000000a', 'Conversas'),
  ('c5000000-0000-4000-8000-000000000004', 'a5000000-0000-4000-8000-00000000000a', 'WhatsApp'),
  ('c5000000-0000-4000-8000-000000000005', 'b5000000-0000-4000-8000-00000000000b', 'Leitura');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view', null, null),
  ('c5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'ai_channels.channels_connect', null, null),
  ('c5000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'patients.view', 'team', null),
  ('c5000000-0000-4000-8000-000000000003', 'a5000000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view', null, null),
  ('c5000000-0000-4000-8000-000000000004', 'a5000000-0000-4000-8000-00000000000a', 'automations.whatsapp_view', null, null),
  ('c5000000-0000-4000-8000-000000000005', 'b5000000-0000-4000-8000-00000000000b', 'ai_channels.conversations_view', null, null),
  ('c5000000-0000-4000-8000-000000000005', 'b5000000-0000-4000-8000-00000000000b', 'ai_channels.channels_connect', null, null);

-- 01 Leitura A · 02 Sem A · 03 Leitura B · 04 Conversas A · 05 WhatsApp A.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a5000000-0000-4000-8000-00000000000a', '50000000-0000-4000-8000-000000000001', 'administrative', 'active', 'c5000000-0000-4000-8000-000000000001'),
  ('a5000000-0000-4000-8000-00000000000a', '50000000-0000-4000-8000-000000000002', 'administrative', 'active', 'c5000000-0000-4000-8000-000000000002'),
  ('b5000000-0000-4000-8000-00000000000b', '50000000-0000-4000-8000-000000000003', 'administrative', 'active', 'c5000000-0000-4000-8000-000000000005'),
  ('a5000000-0000-4000-8000-00000000000a', '50000000-0000-4000-8000-000000000004', 'administrative', 'active', 'c5000000-0000-4000-8000-000000000003'),
  ('a5000000-0000-4000-8000-00000000000a', '50000000-0000-4000-8000-000000000005', 'administrative', 'active', 'c5000000-0000-4000-8000-000000000004');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '50000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5000000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5000000-0000-4000-8000-00000000000b'::uuid
$$;
-- Canais: 0a (A, conectado), 0b (B, conectado), 0d (A, desligado).
create function pg_temp.ch(p text) returns uuid language sql immutable as $$
  select ('d5000000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f5000000-0000-4000-8000-0000000000' || p)::uuid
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
-- Código de erro de um comando ('ok' se rodou).
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;
-- Chama a ingestão (como o papel atual) e resume: mensagem|conversa|contato|duplicado.
create function pg_temp.ing(p_ch uuid, p_addr text, p_ext text, p_text text default 'oi',
  p_name text default null, p_meta jsonb default null, p_opt boolean default false)
returns text language plpgsql as $$
declare
  r record;
begin
  select * into r from public.ingest_inbound_message(
    p_ch, 'phone', p_addr, p_name, p_ext, p_text, 'none', p_meta, now(), p_opt);
  return concat_ws('|', r.message_id is not null, r.conversation_id is not null,
    r.contact_id is not null, r.duplicate);
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
-- Ids lidos como dono (para os perfis sem acesso também poderem usá-los).
create function pg_temp.conv(p_org uuid, p_addr text) returns uuid language plpgsql security definer as $$
declare
  v uuid;
begin
  execute format('select v.id from public.conversations v join public.contacts c on c.id = v.contact_id
    where v.organization_id = %L and c.address = %L', p_org, p_addr) into v;
  return v;
exception when others then
  return null;
end;
$$;
create function pg_temp.mid(p_key text) returns uuid language plpgsql security definer as $$
declare
  v uuid;
begin
  execute format('select id from public.messages where idempotency_key = %L', p_key) into v;
  return v;
exception when others then
  return null;
end;
$$;
-- Status e id externo de uma mensagem pelo id (como dono).
create function pg_temp.mstat(p_id uuid) returns text language plpgsql security definer as $$
declare
  v text;
begin
  execute format('select concat_ws(%L, status, coalesce(external_id, %L), coalesce(error_code, %L), sent_at is not null)
    from public.messages where id = %L', '|', '-', '-', p_id) into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate;
end;
$$;
-- Para cada uma das 5 tabelas: "há linha e todas são da clínica p_org".
create function pg_temp.iso(p_org uuid) returns text language plpgsql as $$
declare
  t text;
  r text;
  o text[] := '{}';
begin
  foreach t in array array['channels', 'contacts', 'conversations', 'messages', 'channel_events'] loop
    begin
      execute format('select (count(*) > 0 and bool_and(organization_id = %L))::text from public.%I', p_org, t) into r;
      o := array_append(o, r);
    exception when others then
      o := array_append(o, 'ERRO');
    end;
  end loop;
  return array_to_string(o, '|');
end;
$$;
grant execute on function pg_temp.act_as(text), pg_temp.svc(), pg_temp.a(), pg_temp.b(),
  pg_temp.ch(text), pg_temp.pid(text), pg_temp.val(text), pg_temp.code(text),
  pg_temp.ing(uuid, text, text, text, text, jsonb, boolean), pg_temp.conv(uuid, text),
  pg_temp.mid(text), pg_temp.mstat(uuid), pg_temp.iso(uuid) to authenticated, service_role;

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  (pg_temp.ch('0a'), pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected', repeat('a', 64)),
  (pg_temp.ch('0b'), pg_temp.b(), 'whatsapp_waha', 'WhatsApp B', 'connected', repeat('b', 64)),
  (pg_temp.ch('0d'), pg_temp.a(), 'telegram', 'Telegram A', 'disabled', repeat('d', 64));
insert into public.patients (id, organization_id, full_name, phone_e164) values
  (pg_temp.pid('11'), pg_temp.a(), 'Paciente A', '+351910000011'),
  (pg_temp.pid('21'), pg_temp.b(), 'Paciente B', '+5511900000021');

-- ---------------------------------------------------------------------------
-- Esquema, travas e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_class
    where oid in (to_regclass('public.channels'), to_regclass('public.contacts'), to_regclass('public.conversations'),
                  to_regclass('public.messages'), to_regclass('public.channel_events'))
      and relrowsecurity $$), '5', 'as 5 tabelas existem com RLS ligada');
select is(pg_temp.val($$ select count(*)::text from pg_trigger t
    where t.tgrelid in (to_regclass('public.channels'), to_regclass('public.contacts'), to_regclass('public.conversations'),
                        to_regclass('public.messages'), to_regclass('public.channel_events'))
      and t.tgname = 'zz_guard_immutable_keys' $$), '5', 'as 5 tabelas têm zz_guard_immutable_keys');
select is(pg_temp.val($$ select string_agg(c.relname, ',' order by c.relname) from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    where t.tgfoid = 'app.audit_row_change()'::regprocedure
      and c.oid in (to_regclass('public.channels'), to_regclass('public.contacts'), to_regclass('public.conversations'),
                    to_regclass('public.messages'), to_regclass('public.channel_events')) $$),
  'channels,contacts,conversations', 'auditoria em channels, contacts e conversations; messages e channel_events não levam');
select is(pg_temp.val($$ select (
      select count(*) from pg_class where oid = to_regclass('app.channel_secrets') and relrowsecurity) || '|'
      || (select count(*) from information_schema.columns
           where table_schema = 'app' and table_name = 'channel_secrets'
             and column_name in ('channel_id', 'organization_id', 'secret_ciphertext')) $$),
  '1|3', 'app.channel_secrets existe, com RLS e as colunas do contrato');
select is(pg_temp.val($$ select count(*)::text from information_schema.columns
    where table_schema = 'public' and table_name = 'channels' and column_name ilike '%secret%' $$),
  '0', 'nenhuma coluna de channels tem "secret" no nome');
select is(pg_temp.val($$ select string_agg(column_name, ',') from information_schema.columns
    where table_schema = 'public' and table_name = 'channels' and column_name ilike '%token%' $$),
  'webhook_token_hash', 'a única coluna com "token" em channels é webhook_token_hash');
select is(pg_temp.val($$ select count(*)::text from information_schema.columns
    where table_schema = 'public' and table_name = 'channel_events'
      and column_name ~* 'payload|body|raw|content|text|json|data' $$),
  '0', 'channel_events não guarda payload nem corpo');
select is(pg_temp.val($$ select string_agg(column_name, ',' order by column_name) from information_schema.columns
    where table_schema = 'public' and table_name = 'channel_events' $$),
  'channel_id,error_code,event_type,external_id,id,organization_id,outcome,received_at',
  'channel_events tem só as colunas do contrato');
select is(pg_temp.code($$ insert into public.channels (organization_id, kind, name, status, webhook_token_hash)
    values (pg_temp.a(), 'telegram', 'Repetido', 'pending', repeat('a', 64)) $$),
  '23505', 'webhook_token_hash é único');
select is(pg_temp.val($$ select (
      not has_table_privilege('anon', 'public.channels', 'SELECT, INSERT, UPDATE, DELETE')
      and not has_table_privilege('anon', 'public.contacts', 'SELECT, INSERT, UPDATE, DELETE')
      and not has_table_privilege('anon', 'public.conversations', 'SELECT, INSERT, UPDATE, DELETE')
      and not has_table_privilege('anon', 'public.messages', 'SELECT, INSERT, UPDATE, DELETE')
      and not has_table_privilege('anon', 'public.channel_events', 'SELECT, INSERT, UPDATE, DELETE'))::text $$),
  'true', 'anon não tem privilégio nas 5 tabelas');
select is(pg_temp.val($$ select (
      has_table_privilege('authenticated', 'public.channels', 'SELECT')
      and has_table_privilege('authenticated', 'public.contacts', 'SELECT')
      and has_table_privilege('authenticated', 'public.conversations', 'SELECT')
      and has_table_privilege('authenticated', 'public.messages', 'SELECT')
      and has_table_privilege('authenticated', 'public.channel_events', 'SELECT')
      and not has_table_privilege('authenticated', 'public.channels', 'INSERT, UPDATE, DELETE')
      and not has_table_privilege('authenticated', 'public.contacts', 'INSERT, UPDATE, DELETE')
      and not has_table_privilege('authenticated', 'public.conversations', 'INSERT, UPDATE, DELETE')
      and not has_table_privilege('authenticated', 'public.messages', 'INSERT, UPDATE, DELETE')
      and not has_table_privilege('authenticated', 'public.channel_events', 'INSERT, UPDATE, DELETE'))::text $$),
  'true', 'authenticated só lê as 5 tabelas');
select is(pg_temp.val($$ select (
      has_table_privilege('service_role', 'public.channels', 'SELECT')
      and has_table_privilege('service_role', 'public.contacts', 'SELECT')
      and has_table_privilege('service_role', 'public.conversations', 'SELECT')
      and has_table_privilege('service_role', 'public.messages', 'SELECT')
      and has_table_privilege('service_role', 'public.channel_events', 'SELECT')
      and has_column_privilege('service_role', 'public.channels', 'status', 'UPDATE')
      and has_column_privilege('service_role', 'public.channels', 'phone_e164', 'UPDATE')
      and has_column_privilege('service_role', 'public.channels', 'last_status_at', 'UPDATE')
      and not has_column_privilege('service_role', 'public.channels', 'organization_id', 'UPDATE')
      and not has_column_privilege('service_role', 'public.channels', 'webhook_token_hash', 'UPDATE'))::text $$),
  'true', 'service_role lê as 5 e só atualiza status, telefone e data de status em channels');
select is(pg_temp.val($$ select (
      not has_table_privilege('service_role', 'public.messages', 'DELETE')
      and not has_table_privilege('service_role', 'public.channel_events', 'DELETE')
      and not has_table_privilege('service_role', 'public.messages', 'INSERT, UPDATE')
      and not has_table_privilege('service_role', 'public.channel_events', 'INSERT, UPDATE'))::text $$),
  'true', 'service_role não apaga (nem grava direto) em messages e channel_events: só pelas funções');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.ingest_inbound_message(uuid, text, text, text, text, text, text, jsonb, timestamptz, boolean, text, text, text)',
      'app.queue_outbound_message(uuid, uuid, text, text, uuid, uuid, text, text)',
      'public.mark_outbound_result(uuid, text, text, text)',
      'public.mark_outbound_result_by_external(uuid, text, text, text)',
      'public.record_channel_event(uuid, text, text, text, text)',
      'public.get_channel_secret(uuid)']) f
    where has_function_privilege('service_role', f::regprocedure, 'EXECUTE')
      and not has_function_privilege('authenticated', f::regprocedure, 'EXECUTE')
      and not has_function_privilege('anon', f::regprocedure, 'EXECUTE') $$),
  '6',
  'as 6 funções: só service_role executa');
select is(pg_temp.val($$ select count(*)::text from pg_proc p
    where p.oid in ('public.ingest_inbound_message(uuid, text, text, text, text, text, text, jsonb, timestamptz, boolean, text, text, text)'::regprocedure,
                    'app.queue_outbound_message(uuid, uuid, text, text, uuid, uuid, text, text)'::regprocedure,
                    'public.mark_outbound_result(uuid, text, text, text)'::regprocedure,
                    'public.mark_outbound_result_by_external(uuid, text, text, text)'::regprocedure,
                    'public.record_channel_event(uuid, text, text, text, text)'::regprocedure,
                    'public.get_channel_secret(uuid)'::regprocedure)
      and p.prosecdef
      and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c in ('search_path=""', 'search_path=') ) $$),
  '6', 'as 6 funções são security definer com search_path vazio');
select is(pg_temp.val($$ select count(*)::text from app.audit_redacted_columns
    where column_name in ('message_text', 'memory_text') $$),
  '2', 'message_text e memory_text estão nas colunas que a auditoria nunca guarda');

-- ---------------------------------------------------------------------------
-- authenticated e anon: ninguém grava, ninguém chama as funções
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ insert into public.channels (organization_id) values (pg_temp.a()) $$) || '|'
  || pg_temp.code($$ update public.channels set name = 'x' where false $$) || '|'
  || pg_temp.code($$ delete from public.channels where false $$), '42501|42501|42501',
  'authenticated não insere, muda nem apaga em channels');
select is(pg_temp.code($$ insert into public.contacts (organization_id) values (pg_temp.a()) $$) || '|'
  || pg_temp.code($$ update public.contacts set display_name = 'x' where false $$) || '|'
  || pg_temp.code($$ delete from public.contacts where false $$), '42501|42501|42501',
  'authenticated não insere, muda nem apaga em contacts');
select is(pg_temp.code($$ insert into public.conversations (organization_id) values (pg_temp.a()) $$) || '|'
  || pg_temp.code($$ update public.conversations set status = 'closed' where false $$) || '|'
  || pg_temp.code($$ delete from public.conversations where false $$), '42501|42501|42501',
  'authenticated não insere, muda nem apaga em conversations');
select is(pg_temp.code($$ insert into public.messages (organization_id) values (pg_temp.a()) $$) || '|'
  || pg_temp.code($$ update public.messages set message_text = 'x' where false $$) || '|'
  || pg_temp.code($$ delete from public.messages where false $$), '42501|42501|42501',
  'authenticated não insere, muda nem apaga em messages');
select is(pg_temp.code($$ insert into public.channel_events (organization_id) values (pg_temp.a()) $$) || '|'
  || pg_temp.code($$ update public.channel_events set outcome = 'failed' where false $$) || '|'
  || pg_temp.code($$ delete from public.channel_events where false $$), '42501|42501|42501',
  'authenticated não insere, muda nem apaga em channel_events');
select throws_ok(
  $$ select * from public.ingest_inbound_message(pg_temp.ch('0a'), 'phone', '+351910000001', null, 'x', 'oi',
       'none', null, now(), false) $$,
  '42501', null, 'authenticated não chama ingest_inbound_message');
select throws_ok(
  $$ select public.get_channel_secret(pg_temp.ch('0a')) $$,
  '42501', null, 'authenticated não chama get_channel_secret');
reset role;
-- Segunda camada: mesmo com o EXECUTE concedido por engano, o corpo da função recusa quem não é
-- service_role (a transação é desfeita no fim).
grant execute on function public.ingest_inbound_message(uuid, text, text, text, text, text, text, jsonb, timestamptz, boolean, text, text, text) to authenticated;
grant execute on function public.get_channel_secret(uuid) to authenticated;
set local role authenticated;
select throws_ok(
  $$ select * from public.ingest_inbound_message(pg_temp.ch('0a'), 'phone', '+351910000001', null, 'x', 'oi',
       'none', null, now(), false) $$,
  '42501', null, 'camada 2: o corpo de ingest_inbound_message recusa quem não é service_role');
select throws_ok(
  $$ select public.get_channel_secret(pg_temp.ch('0a')) $$,
  '42501', null, 'camada 2: o corpo de get_channel_secret recusa quem não é service_role');
reset role;
set local role anon;
select throws_ok($$ select count(*) from public.messages $$, '42501', null, 'anon não lê messages');
reset role;

-- ---------------------------------------------------------------------------
-- Ingestão (service_role): a clínica vem da linha do canal
-- ---------------------------------------------------------------------------
select pg_temp.svc();
set local role service_role;
select is(pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e1',
    'oi, organization_id = b5000000-0000-4000-8000-00000000000b', 'Ana'),
  't|t|t|f', 'canal de A: mensagem nova, conversa e contato criados (mesmo com outro organization_id no texto)');
reset role;
select is(pg_temp.val($$ select concat_ws('|',
      (select count(*) from public.messages where organization_id = pg_temp.a() and external_id = 'e1'),
      (select count(*) from public.messages where organization_id = pg_temp.b()),
      (select count(*) from public.contacts where organization_id = pg_temp.b()),
      (select count(*) from public.conversations where organization_id = pg_temp.b())) $$),
  '1|0|0|0', 'a mensagem ficou em A e nada foi gravado em B');
select is(pg_temp.val($$ select concat_ws('|', m.direction, m.author_kind, m.status, m.media_kind,
      c.address_kind, c.address, c.display_name, c.last_inbound_at is not null,
      v.status, v.unread_count, v.last_inbound_at is not null, v.last_message_at is not null)
    from public.messages m
    join public.conversations v on v.id = m.conversation_id
    join public.contacts c on c.id = v.contact_id
   where m.external_id = 'e1' $$),
  'in|contact|received|none|phone|+351910000001|Ana|t|open|1|t|t',
  'a mensagem entra como "in/contact/received", a conversa abre com 1 não lida');

select pg_temp.svc();
set local role service_role;
select is(pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e1', 'oi de novo'),
  't|t|t|t', 'o mesmo external_id: duplicate = true e devolve a mensagem existente');
reset role;
select is(pg_temp.val($$ select concat_ws('|',
      (select count(*) from public.messages where external_id = 'e1' and organization_id = pg_temp.a()),
      (select unread_count from public.conversations where id = pg_temp.conv(pg_temp.a(), '+351910000001')),
      (select message_text from public.messages where external_id = 'e1' and organization_id = pg_temp.a())) $$),
  '1|1|oi, organization_id = b5000000-0000-4000-8000-00000000000b',
  'repetido: continua uma mensagem, não soma não lida e o texto original não muda');

select pg_temp.svc();
set local role service_role;
select is(pg_temp.ing(pg_temp.ch('0b'), '+351910000001', 'e1', 'oi na B', 'Ana B'),
  't|t|t|f', 'o mesmo telefone e o mesmo external_id em B: mensagem nova (clínicas separadas)');
select is(pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e2', 'segunda', 'Apelido'),
  't|t|t|f', 'segunda mensagem de A');
reset role;
select is(pg_temp.val($$ select concat_ws('|',
      (select count(*) from public.contacts where address = '+351910000001'),
      (select count(*) from public.conversations v join public.contacts c on c.id = v.contact_id
        where c.address = '+351910000001'),
      (select count(distinct organization_id) from public.contacts where address = '+351910000001'),
      (select unread_count from public.conversations where id = pg_temp.conv(pg_temp.a(), '+351910000001')),
      (select unread_count from public.conversations where id = pg_temp.conv(pg_temp.b(), '+351910000001'))) $$),
  '2|2|2|2|1', 'mesmo telefone em A e em B: dois contatos, duas conversas; não lidas separadas');
select is(pg_temp.val($$ select display_name from public.contacts
    where organization_id = pg_temp.a() and address = '+351910000001' $$),
  'Ana', 'o nome que o contato já tem nunca é trocado pelo apelido que chega');
select pg_temp.svc();
set local role service_role;
select pg_temp.ing(pg_temp.ch('0a'), '+351910000003', 'n1', 'sem nome');
select pg_temp.ing(pg_temp.ch('0a'), '+351910000003', 'n2', 'com nome', 'Beto');
reset role;
select is(pg_temp.val($$ select display_name from public.contacts
    where organization_id = pg_temp.a() and address = '+351910000003' $$),
  'Beto', 'contato sem nome recebe o nome que chegar');

-- Celular do Brasil: nono dígito
select pg_temp.svc();
set local role service_role;
select is(pg_temp.ing(pg_temp.ch('0a'), '+553198966398', 'b1'), 't|t|t|f', 'celular BR sem o nono dígito entra');
select is(pg_temp.ing(pg_temp.ch('0a'), '+5531998966398', 'b2'), 't|t|t|f', 'o mesmo celular com o nono dígito entra');
select is(pg_temp.ing(pg_temp.ch('0a'), '+5521998765432', 'b3'), 't|t|t|f', 'outro celular BR chega primeiro com o 9');
select is(pg_temp.ing(pg_temp.ch('0a'), '+552198765432', 'b4'), 't|t|t|f', 'e depois sem o 9');
select is(pg_temp.ing(pg_temp.ch('0a'), '+553132345678', 'b5'), 't|t|t|f', 'telefone fixo BR');
select is(pg_temp.ing(pg_temp.ch('0a'), '+351910000009', 'b6'), 't|t|t|f', 'celular de Portugal');
reset role;
select is(pg_temp.val($$ select string_agg(address, ',') from public.contacts
    where organization_id = pg_temp.a() and address like '+5531%98966398' $$),
  '+5531998966398', '+553198966398 e +5531998966398: um contato só, guardado com o 9');
select is(pg_temp.val($$ select string_agg(address, ',') from public.contacts
    where organization_id = pg_temp.a() and address like '+5521%98765432' $$),
  '+5521998765432', 'primeiro com o 9, depois sem: um contato só, com o 9');
select is(pg_temp.val($$ select count(*)::text from public.messages m
    join public.conversations v on v.id = m.conversation_id
    join public.contacts c on c.id = v.contact_id
   where c.address = '+5531998966398' and m.organization_id = pg_temp.a() $$),
  '2', 'as duas mensagens caíram na mesma conversa');
select is(pg_temp.val($$ select string_agg(address, ',' order by address) from public.contacts
    where organization_id = pg_temp.a() and address in ('+553132345678', '+351910000009') $$),
  '+351910000009,+553132345678', 'fixo BR e número de Portugal ficam como chegaram');

-- Canal desligado e inexistente: nada gravado
select set_config('t500.counts', pg_temp.val($$ select (select count(*) from public.contacts) || '|'
  || (select count(*) from public.conversations) || '|' || (select count(*) from public.messages) $$), true);
select pg_temp.svc();
set local role service_role;
select is(pg_temp.ing(pg_temp.ch('0d'), '+351910000050', 'd1'), 'f|f|f|f', 'canal desligado: devolve nulos');
select is(pg_temp.ing(pg_temp.ch('ff'), '+351910000050', 'd2'), 'f|f|f|f', 'canal inexistente: devolve nulos');
reset role;
select is(pg_temp.val($$ select (select count(*) from public.contacts) || '|' || (select count(*) from public.conversations)
    || '|' || (select count(*) from public.messages) $$), current_setting('t500.counts'),
  'canal desligado ou inexistente: nenhum contato, conversa ou mensagem novos');

-- Texto longo, conversa fechada, opt-out
select pg_temp.svc();
set local role service_role;
select pg_temp.ing(pg_temp.ch('0a'), '+351910000004', 'long1', repeat('x', 9000));
reset role;
select is(pg_temp.val($$ select concat_ws('|', length(message_text), right(message_text, 10))
    from public.messages where external_id = 'long1' and organization_id = pg_temp.a() $$),
  '8010|…[cortado]', 'texto de 9.000 caracteres é gravado com 8.000 + …[cortado]');

update public.conversations set status = 'closed' where id = pg_temp.conv(pg_temp.a(), '+351910000004');
select pg_temp.svc();
set local role service_role;
select pg_temp.ing(pg_temp.ch('0a'), '+351910000004', 'long2', 'voltei');
reset role;
select is(pg_temp.val($$ select status from public.conversations where id = pg_temp.conv(pg_temp.a(), '+351910000004') $$),
  'open', 'conversa fechada reabre quando chega mensagem');

select pg_temp.svc();
set local role service_role;
select pg_temp.ing(pg_temp.ch('0a'), '+351910000005', 'o1', 'oi');
reset role;
select is(pg_temp.val($$ select (opt_out_marketing_at is null)::text from public.contacts
    where organization_id = pg_temp.a() and address = '+351910000005' $$),
  'true', 'sem pedido, o contato não tem opt-out de marketing');
select pg_temp.svc();
set local role service_role;
select pg_temp.ing(pg_temp.ch('0a'), '+351910000005', 'o2', 'sair', null, null, true);
reset role;
select set_config('t500.optout', pg_temp.val($$ select opt_out_marketing_at::text from public.contacts
  where organization_id = pg_temp.a() and address = '+351910000005' $$), true);
select is(pg_temp.val($$ select (opt_out_marketing_at is not null)::text from public.contacts
    where organization_id = pg_temp.a() and address = '+351910000005' $$),
  'true', 'p_opt_out_marketing preenche opt_out_marketing_at');
select pg_temp.svc();
set local role service_role;
select pg_temp.ing(pg_temp.ch('0a'), '+351910000005', 'o3', 'sair de novo', null, null, true);
reset role;
select is(pg_temp.val($$ select opt_out_marketing_at::text from public.contacts
    where organization_id = pg_temp.a() and address = '+351910000005' $$),
  current_setting('t500.optout'), 'pedido repetido mantém a data do primeiro');

-- Formato desconhecido: aviso na atividade, sem o texto; texto nunca na auditoria
select set_config('t500.warn', pg_temp.val($$ select count(*)::text from app.audit_log
  where organization_id = pg_temp.a() and action not in ('insert', 'update', 'delete') $$), true);
select pg_temp.svc();
set local role service_role;
select pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'u1', 'TEXTOSECRETO500', null, '{"unknown": "true"}'::jsonb);
reset role;
select is(pg_temp.val($$ select count(*)::text from app.audit_log
    where organization_id = pg_temp.a() and action not in ('insert', 'update', 'delete') $$),
  (current_setting('t500.warn')::int + 1)::text, 'media_meta com unknown=true gera um registro de aviso na atividade');
select is(pg_temp.val($$ select count(*)::text from app.audit_log l
    where to_jsonb(l)::text like '%TEXTOSECRETO500%' or to_jsonb(l)::text like '%oi de novo%'
       or to_jsonb(l)::text like '%segunda%' or to_jsonb(l)::text like '%organization_id = b5000000%' $$),
  '0', 'nenhuma linha do registro de atividades contém texto de mensagem');
select is(pg_temp.val($$ select count(*)::text from app.audit_log
    where entity = 'public.messages' or entity = 'public.channel_events' $$),
  '0', 'messages e channel_events não geram registro de atividades');
select is(pg_temp.val($$ select count(*)::text from app.audit_log
    where organization_id = pg_temp.a() and action = 'insert' and entity = 'public.contacts' $$) || '|'
  || pg_temp.val($$ select (count(*) > 0)::text from app.audit_log
    where organization_id = pg_temp.a() and action = 'insert' and entity = 'public.conversations' $$),
  (select count(*) from public.contacts where organization_id = pg_temp.a())::text || '|true',
  'inserir contato e conversa gera registro de atividades');

-- ---------------------------------------------------------------------------
-- Fila de saída e resultado do envio
-- ---------------------------------------------------------------------------
select pg_temp.svc();
set local role service_role;
select lives_ok(
  $$ select app.queue_outbound_message(pg_temp.a(), pg_temp.conv(pg_temp.a(), '+351910000001'),
       'Olá Ana', 'automation', null, null, 'k1') $$,
  'queue_outbound_message grava a mensagem de saída');
select is(pg_temp.val($$ select app.queue_outbound_message(pg_temp.a(), pg_temp.conv(pg_temp.a(), '+351910000001'),
      'Olá Ana', 'automation', null, null, 'k1')::text $$), pg_temp.mid('k1')::text,
  'a mesma chave de idempotência devolve o id já existente');
select is(pg_temp.code($$ select app.queue_outbound_message(pg_temp.a(), pg_temp.conv(pg_temp.b(), '+351910000001'),
      'vaza?', 'automation', null, null, 'k-vaza') $$), '22023',
  'conversa de outra clínica com o p_org de A: erro 22023');
select is(pg_temp.code($$ select app.queue_outbound_message(pg_temp.b(), pg_temp.conv(pg_temp.a(), '+351910000001'),
      'vaza?', 'automation', null, null, 'k-vaza2') $$), '22023',
  'conversa de A com o p_org de B: erro 22023');
select lives_ok(
  $$ select app.queue_outbound_message(pg_temp.b(), pg_temp.conv(pg_temp.b(), '+351910000001'),
       'Olá B', 'automation', null, null, 'kb1') $$, 'mensagem de saída em B');
select lives_ok(
  $$ select app.queue_outbound_message(pg_temp.a(), pg_temp.conv(pg_temp.a(), '+351910000003'),
       'Olá Beto', 'automation', null, null, 'k2') $$, 'outra mensagem de saída em A');
reset role;
select is(pg_temp.val($$ select concat_ws('|', count(*), min(direction), min(status), min(organization_id::text))
    from public.messages where idempotency_key = 'k1' $$),
  '1|out|queued|a5000000-0000-4000-8000-00000000000a', 'uma linha só, direção "out", status "queued", na clínica A');
select is(pg_temp.val($$ select count(*)::text from public.messages where idempotency_key in ('k-vaza', 'k-vaza2') $$),
  '0', 'as recusas não gravaram nada');

select pg_temp.svc();
set local role service_role;
select lives_ok($$ select public.mark_outbound_result(pg_temp.mid('k1'), 'sent', 'x1', null) $$, 'marca como enviada');
reset role;
select is(pg_temp.mstat(pg_temp.mid('k1')), 'sent|x1|-|t', 'sent: status, id externo e sent_at preenchidos');
select is(pg_temp.val($$ select concat_ws('|', last_outbound_at is not null, last_message_at is not null)
    from public.conversations where id = pg_temp.conv(pg_temp.a(), '+351910000001') $$),
  't|t', 'sent preenche last_outbound_at e last_message_at da conversa');
select pg_temp.svc();
set local role service_role;
select public.mark_outbound_result(pg_temp.mid('k1'), 'delivered', 'x2', null);
reset role;
select is(pg_temp.mstat(pg_temp.mid('k1')), 'delivered|x1|-|t', 'delivered avança e o id externo que já existe não é trocado');
select pg_temp.svc();
set local role service_role;
select public.mark_outbound_result(pg_temp.mid('k1'), 'read', null, null);
select public.mark_outbound_result(pg_temp.mid('k1'), 'delivered', null, null);
reset role;
select is(pg_temp.mstat(pg_temp.mid('k1')), 'read|x1|-|t', 'delivered depois de read não regride');
select pg_temp.svc();
set local role service_role;
select public.mark_outbound_result(pg_temp.mid('k1'), 'failed', null, 'late');
select public.mark_outbound_result(pg_temp.mid('k1'), 'sent', null, null);
reset role;
select is(pg_temp.mstat(pg_temp.mid('k1')), 'read|x1|-|t', 'failed e sent sobre read são ignorados');
select pg_temp.svc();
set local role service_role;
select public.mark_outbound_result(pg_temp.mid('k2'), 'failed', null, 'rate_limited');
reset role;
select is(pg_temp.mstat(pg_temp.mid('k2')), 'failed|-|rate_limited|f', 'failed sobre queued vale e guarda o código de erro');

-- Ack por canal: o mesmo external_id existe em A e em B
select pg_temp.svc();
set local role service_role;
select public.mark_outbound_result(pg_temp.mid('kb1'), 'sent', 'dup-ext', null);
select lives_ok(
  $$ select app.queue_outbound_message(pg_temp.a(), pg_temp.conv(pg_temp.a(), '+351910000004'),
       'Olá 4', 'automation', null, null, 'k4') $$, 'mensagem de saída em A para o ack');
select public.mark_outbound_result(pg_temp.mid('k4'), 'sent', 'dup-ext', null);
select lives_ok($$ select public.mark_outbound_result_by_external(pg_temp.ch('0a'), 'dup-ext', 'delivered', null) $$,
  'ack pelo canal de A');
reset role;
select is(pg_temp.mstat(pg_temp.mid('k4')) || '/' || pg_temp.mstat(pg_temp.mid('kb1')),
  'delivered|dup-ext|-|t/sent|dup-ext|-|t',
  'o ack do canal de A muda só a mensagem de A; a de B (mesmo id externo) fica como estava');
select pg_temp.svc();
set local role service_role;
select public.mark_outbound_result(pg_temp.mid('kb1'), 'sent', 'so-b', null);
select lives_ok($$ select public.mark_outbound_result_by_external(pg_temp.ch('0a'), 'so-b', 'read', null) $$,
  'ack de A para id que só existe em B: sem erro');
select lives_ok($$ select public.mark_outbound_result_by_external(pg_temp.ch('0a'), 'nao-existe', 'read', null) $$,
  'ack sem mensagem achada: sem erro');
reset role;
select is(pg_temp.mstat(pg_temp.mid('kb1')), 'sent|dup-ext|-|t',
  'o ack de A nunca toca mensagem de B, nem para id externo que só B tem');

-- ---------------------------------------------------------------------------
-- Subject patient: chave estrangeira composta
-- ---------------------------------------------------------------------------
select is(pg_temp.code(format($f$ update public.conversations set subject_patient_id = %L where id = %L $f$,
    pg_temp.pid('21'), pg_temp.conv(pg_temp.a(), '+351910000001'))), '23503',
  'conversa de A não aponta para paciente de B (FK composta)');
select is(pg_temp.code(format($f$ update public.conversations set subject_patient_id = %L where id = %L $f$,
    pg_temp.pid('11'), pg_temp.conv(pg_temp.a(), '+351910000001'))), 'ok',
  'conversa de A aponta para paciente de A');

-- ---------------------------------------------------------------------------
-- Eventos e segredo
-- ---------------------------------------------------------------------------
select pg_temp.svc();
set local role service_role;
select lives_ok($$ select public.record_channel_event(pg_temp.ch('0a'), 'message', 'ev1', 'accepted', null) $$,
  'record_channel_event em A');
select lives_ok($$ select public.record_channel_event(pg_temp.ch('0b'), 'message', 'ev2', 'bad_signature', null) $$,
  'record_channel_event em B');
reset role;
select is(pg_temp.val($$ select concat_ws('|', organization_id, channel_id, event_type, external_id, outcome)
    from public.channel_events where external_id = 'ev1' $$),
  'a5000000-0000-4000-8000-00000000000a|d5000000-0000-4000-8000-0000000000' || '0a|message|ev1|accepted',
  'o evento fica na clínica do canal');

insert into app.channel_secrets (channel_id, organization_id, secret_ciphertext)
values (pg_temp.ch('0a'), pg_temp.a(), 'cifrado-do-canal-a');
select pg_temp.svc();
set local role service_role;
select is(pg_temp.val($$ select public.get_channel_secret(pg_temp.ch('0a')) $$), 'cifrado-do-canal-a',
  'get_channel_secret devolve o segredo do canal certo');
select is(pg_temp.val($$ select coalesce(public.get_channel_secret(pg_temp.ch('0b')), 'nulo') $$), 'nulo',
  'canal sem segredo: nulo (nunca o de outro canal)');
reset role;
select is(pg_temp.val($$ select (
      not has_table_privilege('anon', 'app.channel_secrets', 'SELECT, INSERT, UPDATE, DELETE')
      and not has_table_privilege('authenticated', 'app.channel_secrets', 'SELECT, INSERT, UPDATE, DELETE')
      and not has_table_privilege('service_role', 'app.channel_secrets', 'SELECT, INSERT, UPDATE, DELETE'))::text $$),
  'true', 'ninguém do app lê ou grava app.channel_secrets direto');

-- ---------------------------------------------------------------------------
-- Leitura por permissão e isolamento (cada perfil enxerga só a própria clínica)
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.iso(pg_temp.a()), 'true|true|true|true|true',
  'perfil Leitura de A lê as 5 tabelas e só vê linhas de A');
select is(pg_temp.val($$ select count(*)::text from public.channels where organization_id = pg_temp.b() $$), '0',
  'e nenhum canal de B, nem filtrando por B');
select is(pg_temp.val($$ select count(*)::text from public.messages where organization_id = pg_temp.b() $$), '0',
  'nem mensagem de B, nem filtrando por B');
select pg_temp.act_as('04');
select is(pg_temp.iso(pg_temp.a()), 'true|true|true|true|false',
  'só conversations_view: lê canais, contatos, conversas e mensagens; não lê channel_events');
select pg_temp.act_as('05');
select is(pg_temp.iso(pg_temp.a()), 'true|false|false|false|false',
  'só automations.whatsapp_view: lê só os canais');
select pg_temp.act_as('02');
select is(pg_temp.iso(pg_temp.a()), 'false|false|false|false|false',
  'perfil sem permissão de canais não lê nada das 5 tabelas');
select pg_temp.act_as('03');
select is(pg_temp.iso(pg_temp.b()), 'true|true|true|true|true',
  'perfil Leitura de B lê as 5 tabelas e só vê linhas de B');
select is(pg_temp.val($$ select (select count(*) from public.contacts where organization_id = pg_temp.a())
    + (select count(*) from public.conversations where organization_id = pg_temp.a())
    + (select count(*) from public.messages where organization_id = pg_temp.a())
    + (select count(*) from public.channels where organization_id = pg_temp.a())
    + (select count(*) from public.channel_events where organization_id = pg_temp.a()) $$), '0',
  'B não vê contato, conversa, mensagem, canal nem evento de A');
reset role;

select * from finish();
rollback;
