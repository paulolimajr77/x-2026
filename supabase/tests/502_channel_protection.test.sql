-- Tarefa 2.2b (Onda 2): limite de canais WhatsApp por clínica, pausa programada e proteção de envio.
-- Cobre: plataforma, permissão (só administrador da clínica), isolamento entre duas clínicas,
-- privilégios, auditoria e o efeito em reserve_send_slot. Tudo em begin/rollback (a502…/b502…).
begin;
select plan(152);

-- A e B sem NENHUM módulo: conectar não depende de módulo (R12).
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('a5020000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-502-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active'),
  ('b5020000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-502-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30, 'active');
select app.seed_default_roles(id) from public.organizations where slug like 'teste-502-%';

-- 01 admin A · 02 channels_connect A · 03 conversations_view A · 04 sem permissão de canal A ·
-- 05 admin B · 06 plataforma · 07 whatsapp_view A · 08 channels_disconnect A.
insert into auth.users (id, email)
select ('50200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste502.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;
insert into public.platform_admins (user_id, reason)
  values ('50200000-0000-4000-8000-000000000006', 'teste 502');
insert into public.roles (id, organization_id, name)
select v.id::uuid, 'a5020000-0000-4000-8000-00000000000a', v.name from (values
  ('e5020000-0000-4000-8000-000000000002', 'Liga canal'),
  ('e5020000-0000-4000-8000-000000000003', 'Vê conversas'),
  ('e5020000-0000-4000-8000-000000000004', 'Sem canais'),
  ('e5020000-0000-4000-8000-000000000007', 'Vê WhatsApp'),
  ('e5020000-0000-4000-8000-000000000008', 'Desliga canal')) as v(id, name);
insert into public.role_permissions (role_id, organization_id, permission_key)
select v.id::uuid, 'a5020000-0000-4000-8000-00000000000a', v.k from (values
  ('e5020000-0000-4000-8000-000000000002', 'ai_channels.channels_connect'),
  ('e5020000-0000-4000-8000-000000000003', 'ai_channels.conversations_view'),
  ('e5020000-0000-4000-8000-000000000007', 'automations.whatsapp_view'),
  ('e5020000-0000-4000-8000-000000000008', 'ai_channels.channels_disconnect')) as v(id, k);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org::uuid, ('50200000-0000-4000-8000-0000000000' || v.u)::uuid, 'administrative', 'active', r.id
  from (values
    ('a5020000-0000-4000-8000-00000000000a', '01', null),
    ('a5020000-0000-4000-8000-00000000000a', '02', 'Liga canal'),
    ('a5020000-0000-4000-8000-00000000000a', '03', 'Vê conversas'),
    ('a5020000-0000-4000-8000-00000000000a', '04', 'Sem canais'),
    ('b5020000-0000-4000-8000-00000000000b', '05', null),
    ('a5020000-0000-4000-8000-00000000000a', '07', 'Vê WhatsApp'),
    ('a5020000-0000-4000-8000-00000000000a', '08', 'Desliga canal')
  ) as v(org, u, role)
  join public.roles r on r.organization_id = v.org::uuid
   and case when v.role is null then r.is_protected else r.name = v.role end;

create function pg_temp.act_as(p_user text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '50200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', p_aal)::text, true)
$$;
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5020000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5020000-0000-4000-8000-00000000000b'::uuid
$$;
-- Canais criados direto: 1 = WAHA de A, 2 = WAHA de B, 3 = Telegram de A, 4 = WAHA desligado de A,
-- 5 = WhatsApp oficial (Meta) de A.
create function pg_temp.ch(p text) returns uuid language sql immutable as $$
  select ('d5020000-0000-4000-8000-00000000000' || p)::uuid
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
create function pg_temp.connect(p_org uuid) returns text language sql as $$
  select pg_temp.code(format('select * from public.connect_whatsapp_waha(%L, %L)', p_org, 'Recepção'))
$$;
create function pg_temp.set_max(p_org uuid, p_max int) returns text language sql as $$
  select pg_temp.code(format('select public.platform_set_max_channels(%L, %L)', p_org, p_max))
$$;
create function pg_temp.usage(p_org uuid) returns text language sql as $$
  select pg_temp.val(format($q$ select concat_ws('|', used, max)
    from public.platform_channel_usage(%L) $q$, p_org))
$$;
-- Agenda uma pausa (minutos a partir de agora) e guarda o id em t.p_<chave>.
create function pg_temp.sched(p_key text, p_org uuid, p_from int, p_to int) returns text language plpgsql as $$
declare
  v_id uuid;
begin
  execute 'select public.schedule_channel_pause($1, $2, $3)' into v_id
    using p_org, now() + make_interval(mins => p_from), now() + make_interval(mins => p_to);
  perform set_config('t.p_' || p_key, v_id::text, true);
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create function pg_temp.pid(p_key text) returns uuid language sql as $$
  select nullif(current_setting('t.p_' || p_key, true), '')::uuid
$$;
create function pg_temp.cancel(p_org uuid, p_pause uuid) returns text language sql as $$
  select pg_temp.code(format('select public.cancel_channel_pause(%L, %L)', p_org, p_pause))
$$;
create function pg_temp.pauses() returns text language sql as $$
  select pg_temp.val($q$ select concat_ws('|',
      count(*) filter (where organization_id = pg_temp.a()),
      count(*) filter (where organization_id = pg_temp.b())) from public.channel_pauses $q$)
$$;
create function pg_temp.pauses_as(p_user text) returns text language plpgsql as $$
begin
  perform pg_temp.act_as(p_user);
  return pg_temp.pauses();
end;
$$;
create function pg_temp.prot(p_org uuid, p_ch uuid, p_json text) returns text language sql as $$
  select pg_temp.code(format('select public.set_channel_protection(%L, %L, %L::jsonb)', p_org, p_ch, p_json))
$$;
create function pg_temp.config(p_ch uuid) returns jsonb language sql security definer as $$
  select config from public.channels where id = p_ch
$$;
-- allowed|reason|wait
create function pg_temp.slot(p_ch uuid, p_initiated boolean default false) returns text language sql as $$
  select pg_temp.val(format($q$ select concat_ws('|', allowed, reason, wait_seconds)
    from public.reserve_send_slot(%L, %L) $q$, p_ch, p_initiated))
$$;
create function pg_temp.wait(p_slot text) returns int language sql immutable as $$
  select case when split_part(p_slot, '|', 3) ~ '^\d+$' then split_part(p_slot, '|', 3)::int end
$$;
-- Recomeça o contador do canal como se o último envio fosse há p_ago segundos (security definer:
-- usada com o papel de servidor, que não toca na tabela).
create function pg_temp.sent(p_ch uuid, p_ago numeric, p_initiated int default 0, p_hour int default 1)
returns void language plpgsql security definer as $$
begin
  delete from app.channel_send_counters where channel_id = p_ch;
  insert into app.channel_send_counters
    (channel_id, organization_id, day, initiated, total, hour_start, hour_count, last_sent_at)
  select c.id, c.organization_id, (now() at time zone o.timezone)::date, p_initiated, p_hour,
         clock_timestamp() - interval '10 minutes', p_hour,
         clock_timestamp() - make_interval(secs => p_ago::double precision)
    from public.channels c join public.organizations o on o.id = c.organization_id
   where c.id = p_ch;
end;
$$;
-- Maior espera em 20 tentativas 2,5 s depois do último envio (a variação é aleatória).
create function pg_temp.max_wait(p_ch uuid) returns int language plpgsql as $$
declare
  v_max int := 0;
begin
  for i in 1..20 loop
    perform pg_temp.sent(p_ch, 2.5);
    v_max := greatest(v_max, pg_temp.wait(pg_temp.slot(p_ch)));
  end loop;
  return v_max;
end;
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

do $do$ begin
  perform pg_temp.code($$ update app.waha_servers set enabled = false $$);
  perform pg_temp.code($$ insert into app.waha_servers (id, name, base_url, api_key_ciphertext, api_key_last4, max_sessions)
    values ('f5020000-0000-4000-8000-000000000001', '502', 'http://waha502:3000', 'v1.aaa.bbb.C', 'ssss', 50) $$);
end $do$;

-- ---------------------------------------------------------------------------
-- Esquema e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select max_channels::text from public.organizations where id = pg_temp.a() $$),
  '1', 'clínica nova tem max_channels = 1');
select is(pg_temp.val($$ select concat_ws('|', data_type, is_nullable) from information_schema.columns
    where table_schema = 'public' and table_name = 'organizations' and column_name = 'max_channels' $$),
  'integer|NO', 'max_channels é int not null');
select is(left(pg_temp.code(format('update public.organizations set max_channels = %s where id = pg_temp.b()', v)), 5),
    want, 'check de max_channels: ' || v)
  from (values (0, '23514'), (51, '23514'), (50, 'ok'), (1, 'ok')) as t(v, want);
select is(pg_temp.val($$ select relrowsecurity::text from pg_class
    where oid = to_regclass('public.channel_pauses') $$), 'true', 'channel_pauses com RLS');
select is(pg_temp.val($$ select concat_ws('|',
    has_table_privilege('authenticated', 'public.channel_pauses', 'SELECT'),
    has_table_privilege('authenticated', 'public.channel_pauses', 'INSERT, UPDATE, DELETE, TRUNCATE'),
    has_table_privilege('anon', 'public.channel_pauses', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')) $$),
  't|f|f', 'authenticated só lê channel_pauses; anon nada');
select is(pg_temp.val($$ select count(*)::text from pg_trigger
    where tgrelid = to_regclass('public.channel_pauses') and tgname = 'zz_guard_immutable_keys' $$),
  '1', 'channel_pauses tem zz_guard_immutable_keys');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.platform_set_max_channels(uuid,integer)',
      'public.platform_channel_usage(uuid)',
      'public.schedule_channel_pause(uuid,timestamptz,timestamptz)',
      'public.cancel_channel_pause(uuid,uuid)',
      'public.set_channel_protection(uuid,uuid,jsonb)']) f
   where has_function_privilege('authenticated', f, 'EXECUTE')
     and not has_function_privilege('anon', f, 'EXECUTE') $$),
  '5', 'funções novas: authenticated executa, anon não');

-- ---------------------------------------------------------------------------
-- Limite de canais por clínica
-- ---------------------------------------------------------------------------
-- Canal que não é WhatsApp não ocupa o limite.
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash)
values (pg_temp.ch('3'), pg_temp.a(), 'telegram', 'Telegram', 'connected', repeat('3', 64));

set local role authenticated;
select pg_temp.act_as('01', 'aal2');
select is(pg_temp.connect(pg_temp.a()), 'ok', 'sem módulo nenhum, o primeiro canal conecta');
select is(pg_temp.connect(pg_temp.a()), '22023 channel_limit_reached', 'o segundo passa do limite de 1');
select pg_temp.act_as('05');
select is(pg_temp.connect(pg_temp.b()), 'ok', 'o limite esgotado de A não afeta B');
select pg_temp.act_as('04');
select is(left(pg_temp.connect(pg_temp.a()), 5), '42501', 'sem permissão continua sem conectar');

-- Plataforma
select pg_temp.act_as('01', 'aal2');
select is(left(pg_temp.set_max(pg_temp.a(), 5), 5), '42501', 'admin de clínica não muda o próprio limite');
select is(left(pg_temp.usage(pg_temp.a()), 10), 'ERRO 42501', 'admin de clínica não usa platform_channel_usage');
select is(left(pg_temp.code($$ update public.organizations set max_channels = 5 where id = pg_temp.a() $$), 5),
  '42501', 'nem direto na tabela');
select pg_temp.act_as('06', 'aal1');
select is(left(pg_temp.set_max(pg_temp.a(), 5), 5), '42501', 'plataforma sem MFA não muda o limite');
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.set_max(pg_temp.a(), v), '22023 invalid_max_channels',
    'limite inválido: ' || coalesce(v::text, 'null'))
  from (values (null::int), (0), (51)) as t(v);
select is(pg_temp.set_max('c5020000-0000-4000-8000-00000000000c', 2), '22023 organization_not_found',
  'clínica que não existe');
select is(pg_temp.usage(pg_temp.a()), '1|1', 'usados|máximo de A (Telegram não conta)');
select is(pg_temp.set_max(pg_temp.a(), 3), 'ok', 'plataforma sobe o limite de A');
select is(pg_temp.usage(pg_temp.b()), '1|1', 'o limite de B continua 1');
reset role;
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash)
values (pg_temp.ch('5'), pg_temp.a(), 'whatsapp_meta', 'Oficial', 'connected', repeat('5', 64)),
       (pg_temp.ch('4'), pg_temp.a(), 'whatsapp_waha', 'Antigo', 'disabled', repeat('4', 64));
set local role authenticated;
select is(pg_temp.usage(pg_temp.a()), '2|3', 'Meta conta; desligado não');
select is(pg_temp.set_max(pg_temp.a(), 1), '22023 below_current_usage', 'não baixa abaixo do uso');
select is(pg_temp.set_max(pg_temp.a(), 2), 'ok', 'baixa até o uso');
select pg_temp.act_as('01');
select is(pg_temp.connect(pg_temp.a()), '22023 channel_limit_reached', 'o canal Meta também ocupa o limite');

-- ---------------------------------------------------------------------------
-- Canais fixos para pausa e proteção
-- ---------------------------------------------------------------------------
reset role;
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash, config)
values (pg_temp.ch('1'), pg_temp.a(), 'whatsapp_waha', 'A', 'connected', repeat('1', 64),
        '{"server_id":"f5020000-0000-4000-8000-000000000001","pacing":{}}'),
       (pg_temp.ch('2'), pg_temp.b(), 'whatsapp_waha', 'B', 'connected', repeat('2', 64),
        '{"server_id":"f5020000-0000-4000-8000-000000000001","pacing":{}}');

-- ---------------------------------------------------------------------------
-- Pausa programada: quem agenda e valores
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('02');
select is(left(pg_temp.sched('x', pg_temp.a(), 10, 20), 5), '42501',
  'quem conecta canal mas não é administrador não agenda pausa');
select pg_temp.act_as('05');
select is(pg_temp.sched('x', pg_temp.a(), 10, 20), '42501 forbidden', 'admin de B não agenda passando o p_org de A');
select pg_temp.act_as('01');
select is(pg_temp.code(format('select public.schedule_channel_pause(pg_temp.a(), %s, %s)', s, e)),
    '22023 invalid_pause', 'pausa inválida: ' || label)
  from (values
    ('início nulo', 'null', $$now() + interval '1 hour'$$),
    ('fim nulo', 'now()', 'null'),
    ('fim igual ao início', $$now() + interval '1 hour'$$, $$now() + interval '1 hour'$$),
    ('fim antes do início', $$now() + interval '2 hours'$$, $$now() + interval '1 hour'$$),
    ('já encerrada', $$now() - interval '2 hours'$$, $$now() - interval '1 hour'$$),
    ('termina agora', $$now() - interval '1 hour'$$, 'now()')
  ) as t(label, s, e);
select is(pg_temp.sched('a', pg_temp.a(), 60, 120), 'ok', 'administrador agenda pausa futura');
select pg_temp.act_as('05');
select is(pg_temp.sched('b', pg_temp.b(), -1, 60), 'ok', 'B agenda pausa já em curso');
reset role;
select is(pg_temp.val($$ select concat_ws('|', organization_id = pg_temp.a(),
      created_by = '50200000-0000-4000-8000-000000000001', cancelled_at is null)
    from public.channel_pauses where id = pg_temp.pid('a') $$), 't|t|t', 'pausa gravada com clínica e autor');
select is(pg_temp.val($$ select (count(*) > 0)::text from app.audit_log
    where entity = 'public.channel_pauses' and organization_id = pg_temp.a() and action = 'insert' $$),
  'true', 'pausa fica no registro de atividades');
select is(left(pg_temp.code($$ insert into public.channel_pauses (organization_id, starts_at, ends_at)
    values (pg_temp.a(), now(), now()) $$), 5), '23514', 'check ends_at > starts_at na tabela');

-- Leitura (mesma regra de channels_select) e isolamento
set local role authenticated;
select is(pg_temp.pauses_as(u), want, label)
  from (values
    ('01', '1|0', 'admin de A lê só as de A'),
    ('02', '1|0', 'channels_connect lê'),
    ('03', '1|0', 'conversations_view lê'),
    ('07', '1|0', 'whatsapp_view lê'),
    ('08', '1|0', 'channels_disconnect lê'),
    ('04', '0|0', 'sem permissão de canal não lê'),
    ('05', '0|1', 'admin de B lê só as de B')
  ) as t(u, want, label);

-- Sem escrita direta
select pg_temp.act_as('01');
select is(left(pg_temp.code(q), 5), '42501', 'authenticated não grava direto: ' || label)
  from (values
    ('insert', $$ insert into public.channel_pauses (organization_id, starts_at, ends_at)
       values (pg_temp.a(), now(), now() + interval '1 hour') $$),
    ('update', 'update public.channel_pauses set cancelled_at = now()'),
    ('delete', 'delete from public.channel_pauses')
  ) as t(label, q);

-- ---------------------------------------------------------------------------
-- Pausa no envio e cancelamento
-- ---------------------------------------------------------------------------
-- Até aqui: A só tem pausa futura, B tem pausa em curso.
set local role service_role;
select pg_temp.svc();
select is(pg_temp.slot(pg_temp.ch('1')), 't|ok|0', 'pausa futura de A e pausa de B não bloqueiam A');
select set_config('t.s', pg_temp.slot(pg_temp.ch('2')), true);
select ok(current_setting('t.s') like 'f|paused|%' and pg_temp.wait(current_setting('t.s')) between 3590 and 3601,
  'pausa em curso: paused até o fim dela');

reset role;
do $do$ begin
  perform pg_temp.code($$ insert into public.channel_pauses (organization_id, starts_at, ends_at)
    values (pg_temp.a(), now() - interval '2 hours', now() - interval '1 hour') $$);
  perform pg_temp.sent(pg_temp.ch('1'), 60);
end $do$;
set local role service_role;
select is(pg_temp.slot(pg_temp.ch('1')), 't|ok|0', 'pausa encerrada não bloqueia');

set local role authenticated;
select pg_temp.act_as('02');
select is(left(pg_temp.cancel(pg_temp.a(), pg_temp.pid('a')), 5), '42501', 'quem não é administrador não cancela');
select pg_temp.act_as('05');
select is(pg_temp.cancel(pg_temp.a(), pg_temp.pid('a')), '42501 forbidden', 'B não cancela passando o p_org de A');
select is(pg_temp.cancel(pg_temp.b(), pg_temp.pid('a')), '22023 pause_not_found', 'B não cancela pausa de A (p_org de B)');
select is(pg_temp.cancel(pg_temp.b(), pg_temp.pid('b')), 'ok', 'B cancela a própria');
select is(pg_temp.cancel(pg_temp.b(), pg_temp.pid('b')), '22023 pause_not_found', 'já cancelada');
select is(pg_temp.cancel(pg_temp.b(), 'c5020000-0000-4000-8000-00000000000c'), '22023 pause_not_found',
  'pausa que não existe');
reset role;
select is(pg_temp.val($$ select string_agg((cancelled_at is not null)::text, '|' order by organization_id = pg_temp.b())
    from public.channel_pauses where id in (pg_temp.pid('a'), pg_temp.pid('b')) $$),
  'false|true', 'só a de B ficou com cancelled_at');
do $do$ begin perform pg_temp.sent(pg_temp.ch('2'), 60); end $do$;
set local role service_role;
select is(pg_temp.slot(pg_temp.ch('2')), 't|ok|0', 'pausa cancelada não bloqueia');

-- ---------------------------------------------------------------------------
-- Proteção de envio: quem grava, qual canal
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.val($$ select count(*)::text from public.channels where id = pg_temp.ch('1') $$), '1',
  'o perfil de leitura enxerga o canal');
select is(left(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), '{"dailyCap":1000}'), 5), '42501',
  'quem só lê não muda a proteção');
select pg_temp.act_as('02');
select is(left(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), '{"dailyCap":1000}'), 5), '42501',
  'quem conecta mas não é administrador não muda a proteção');
select pg_temp.act_as('05');
select is(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), '{"dailyCap":1000}'), '42501 forbidden',
  'B não muda passando o p_org de A');
select is(pg_temp.prot(pg_temp.b(), pg_temp.ch('1'), '{"dailyCap":1000}'), '22023 channel_not_found',
  'B não muda canal de A (p_org de B)');
select pg_temp.act_as('01');
select is(pg_temp.prot(pg_temp.a(), c, '{"dailyCap":1000}'), '22023 channel_not_found', 'recusado: ' || label)
  from (values
    ('canal de outro tipo', pg_temp.ch('3')),
    ('canal desligado', pg_temp.ch('4')),
    ('canal inexistente', pg_temp.ch('9'))
  ) as t(label, c);
select is(pg_temp.prot(pg_temp.a(), pg_temp.ch('5'), '{"dailyCap":10}'), 'ok', 'WhatsApp oficial aceita proteção');

-- Valores recusados
select is(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), j), '22023 invalid_protection', 'inválido: ' || j)
  from unnest(array[
    '[]', '"x"', '1', 'null',
    '{"apiKey":"x"}', '{"dailyCap":10,"token":"x"}',
    '{"numberStartedOn":"2026-02-30"}', '{"numberStartedOn":"01/01/2026"}', '{"numberStartedOn":20260101}',
    '{"warmedUp":"true"}', '{"sundays":1}', '{"sundays":null}',
    '{"replyFrom":-1}', '{"replyTo":25}', '{"replyFrom":8.5}', '{"replyFrom":"8"}',
    '{"replyFrom":22}', '{"replyTo":7}', '{"replyFrom":10,"replyTo":10}',
    '{"initiateFrom":19}', '{"initiateTo":9}', '{"initiateFrom":15,"initiateTo":12}',
    '{"initiateDays":1}', '{"initiateDays":[0]}', '{"initiateDays":[7]}', '{"initiateDays":[1,1]}',
    '{"initiateDays":["1"]}', '{"initiateDays":[1.5]}',
    '{"dailyCap":0}', '{"dailyCap":1001}', '{"dailyCap":1.5}', '{"dailyCap":"10"}',
    '{"maxPerHour":0}', '{"maxPerHour":1001}',
    '{"minGapSeconds":0.4}', '{"minGapSeconds":61}', '{"minGapSeconds":"1"}',
    '{"jitterSeconds":-1}', '{"jitterSeconds":31}',
    '{"repeatWindow":4}', '{"repeatWindow":101}',
    '{"repeatSimilarity":0.49}', '{"repeatSimilarity":1.01}',
    '{"repeatCopies":0}', '{"repeatCopies":11}',
    '{"delayReadMs":-1}', '{"delayReadMs":10001}', '{"delayPerCharMs":201}',
    '{"delayMinMs":-1}', '{"delayMinMs":15001}', '{"delayMaxMs":1199}', '{"delayMaxMs":30001}',
    '{"delayMinMs":2000,"delayMaxMs":1999}', '{"delayMinMs":8000}',
    '{"timezone":"Lisboa/Centro"}', '{"timezone":1}'
  ]) as j;
select is(pg_temp.code(format('select public.set_channel_protection(%L, %L, null)', pg_temp.a(), pg_temp.ch('1'))),
  '22023 invalid_protection', 'proteção nula');
select is(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), format('{"numberStartedOn":"%s"}',
    (now() at time zone 'Europe/Lisbon')::date + 1)), '22023 invalid_protection', 'início no futuro');
select is(pg_temp.val($$ select (pg_temp.config(pg_temp.ch('1')) ? 'protection')::text $$), 'false',
  'nada recusado foi gravado');

-- Valores aceitos (os limites)
select is(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), j), 'ok', 'válido: ' || j)
  from unnest(array[
    '{"replyFrom":0,"replyTo":24,"initiateFrom":0,"initiateTo":24,"initiateDays":[],"warmedUp":true,"sundays":false}',
    '{"initiateDays":[1,2,3,4,5,6],"dailyCap":1,"maxPerHour":1,"minGapSeconds":0.5,"jitterSeconds":0,"repeatWindow":5,"repeatSimilarity":0.5,"repeatCopies":1,"delayReadMs":0,"delayPerCharMs":0,"delayMinMs":0,"delayMaxMs":1200}',
    '{"dailyCap":1000,"maxPerHour":1000,"minGapSeconds":60,"jitterSeconds":30,"repeatWindow":100,"repeatSimilarity":1,"repeatCopies":10,"delayReadMs":10000,"delayPerCharMs":200,"delayMinMs":15000,"delayMaxMs":30000,"timezone":"America/Sao_Paulo"}'
  ]) as j;
select is(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), format('{"numberStartedOn":"%s"}',
    (now() at time zone 'Europe/Lisbon')::date)), 'ok', 'início hoje, no fuso da clínica');

select is(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), '{"repeatCopies":2}'), 'ok', 'grava');
select is(pg_temp.config(pg_temp.ch('1')),
  '{"server_id":"f5020000-0000-4000-8000-000000000001","pacing":{},"protection":{"repeatCopies":2}}'::jsonb,
  'substitui a proteção sem apagar server_id e pacing');
select is((pg_temp.config(pg_temp.ch('2')) ? 'protection') or pg_temp.config(pg_temp.ch('1')) -> 'protection' is null,
  false, 'gravou em A e o canal de B não mudou');
reset role;
select is(pg_temp.val($$ select (count(*) > 0)::text from app.audit_log l
    where entity = 'public.channels' and organization_id = pg_temp.a() and action = 'update'
      and l::text like '%repeatCopies%' $$), 'true', 'a mudança fica no registro de atividades');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), '{}'), 'ok', '{} volta ao padrão');
select is(pg_temp.config(pg_temp.ch('1')),
  '{"server_id":"f5020000-0000-4000-8000-000000000001","pacing":{}}'::jsonb, 'a chave protection sai');

-- ---------------------------------------------------------------------------
-- Proteção no envio
-- ---------------------------------------------------------------------------
reset role;
-- Grava a proteção do canal de A como o administrador dele.
create function pg_temp.use(p_json text) returns void language plpgsql security definer as $$
begin
  perform pg_temp.act_as('01');
  perform pg_temp.prot(pg_temp.a(), pg_temp.ch('1'), p_json);
  perform pg_temp.svc();
end;
$$;
grant execute on function pg_temp.use(text) to service_role;
set local role service_role;

select pg_temp.use('{"minGapSeconds":10,"jitterSeconds":0}');
select pg_temp.sent(pg_temp.ch('1'), 3);
select set_config('t.s', pg_temp.slot(pg_temp.ch('1')), true);
select ok(current_setting('t.s') like 'f|gap|%' and pg_temp.wait(current_setting('t.s')) between 6 and 7,
  'minGapSeconds vale no intervalo de resposta');
select pg_temp.sent(pg_temp.ch('1'), 7);
select is(left(pg_temp.slot(pg_temp.ch('1'), true), 5), 'f|gap', 'iniciada usa o maior entre 5 s e minGapSeconds');

select pg_temp.use('{"minGapSeconds":0.5,"jitterSeconds":0}');
select pg_temp.sent(pg_temp.ch('1'), 0.8);
select is(pg_temp.slot(pg_temp.ch('1')), 't|ok|0', 'minGapSeconds menor que o padrão solta a resposta');
select pg_temp.sent(pg_temp.ch('1'), 3);
select is(left(pg_temp.slot(pg_temp.ch('1'), true), 5), 'f|gap', 'iniciada nunca abaixo de 5 s');

select pg_temp.use('{"minGapSeconds":0.5,"jitterSeconds":30}');
select ok(pg_temp.max_wait(pg_temp.ch('1')) > 2, 'jitterSeconds vale como variação');

select pg_temp.use('{"dailyCap":2}');
select pg_temp.sent(pg_temp.ch('1'), 60, 2);
select is(left(pg_temp.slot(pg_temp.ch('1'), true), 9), 'f|day_cap', 'dailyCap é o teto de iniciadas');
select is(pg_temp.slot(pg_temp.ch('1'), false), 't|ok|0', 'resposta não paga o dailyCap');
select pg_temp.use('{"dailyCap":100,"warmedUp":true}'); -- número antigo: sem aquecimento (2.8)
select pg_temp.sent(pg_temp.ch('1'), 60, 50);
select is(pg_temp.slot(pg_temp.ch('1'), true), 't|ok|0', 'dailyCap acima do padrão libera');

select pg_temp.use('{"maxPerHour":3}');
select pg_temp.sent(pg_temp.ch('1'), 60, 0, 3);
select is(left(pg_temp.slot(pg_temp.ch('1')), 10), 'f|hour_cap', 'maxPerHour é o teto da hora');
reset role;
do $do$ begin
  perform pg_temp.code($$ update public.channels set config = jsonb_set(config, '{pacing}', '{"maxPerHour":1}')
    where id = pg_temp.ch('1') $$);
end $do$;
set local role service_role;
select pg_temp.use('{"maxPerHour":200}');
select pg_temp.sent(pg_temp.ch('1'), 60, 0, 150);
select is(pg_temp.slot(pg_temp.ch('1')), 't|ok|0', 'a proteção vale por cima do pacing do canal');
-- A proteção de A não muda o ritmo de B.
select pg_temp.sent(pg_temp.ch('2'), 60, 0, 120);
select is(left(pg_temp.slot(pg_temp.ch('2')), 10), 'f|hour_cap', 'B continua no padrão de 120 por hora');

select * from finish();
rollback;
