-- Tarefa 2.2r: retenções do canal (restrição 463/475 e disjuntor de saúde), trava de reinício,
-- reenvio desacelerado, proxy de saída (só a plataforma grava; a clínica não lê) e a publicação
-- do Realtime. Tudo em begin/rollback; UUIDs fixos (a627…/b627…).
begin;
select plan(59);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6270000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-627-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6270000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-627-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-627-%';

-- 01 admin A · 06 plataforma.
insert into auth.users (id, email) values
  ('62700000-0000-4000-8000-000000000001', 'u01@teste627.local'),
  ('62700000-0000-4000-8000-000000000006', 'u06@teste627.local');
insert into public.platform_admins (user_id, reason)
  values ('62700000-0000-4000-8000-000000000006', 'teste 627');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a6270000-0000-4000-8000-00000000000a', '62700000-0000-4000-8000-000000000001',
       'administrative', 'active', r.id
  from public.roles r
 where r.organization_id = 'a6270000-0000-4000-8000-00000000000a' and r.is_protected;

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6270000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6270000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.srv() returns uuid language sql immutable as $$
  select 'f6270000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.ca() returns uuid language sql immutable as $$
  select 'c6270000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.cb() returns uuid language sql immutable as $$
  select 'c6270000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.act_as(p_user text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '62700000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', p_aal)::text, true)
$$;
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
grant execute on function pg_temp.a(), pg_temp.ca(), pg_temp.cb(), pg_temp.srv(), pg_temp.code(text),
  pg_temp.val(text) to authenticated;

insert into app.waha_servers (id, name, base_url, api_key_ciphertext, max_sessions)
values (pg_temp.srv(), 'Servidor 627', 'http://waha-627:3000', 'cifrado', 10);
insert into public.channels
  (id, organization_id, kind, name, status, external_id, webhook_token_hash, config) values
  (pg_temp.ca(), pg_temp.a(), 'whatsapp_waha', 'A', 'connected', 's627a', repeat('a', 64),
   jsonb_build_object('server_id', pg_temp.srv())),
  (pg_temp.cb(), pg_temp.b(), 'whatsapp_waha', 'B', 'connected', 's627b', repeat('b', 64),
   jsonb_build_object('server_id', pg_temp.srv()));
insert into public.contacts (id, organization_id, display_name, address_kind, address) values
  ('d6270000-0000-4000-8000-00000000000a', pg_temp.a(), 'Contato A', 'phone', '+351910000627'),
  ('d6270000-0000-4000-8000-00000000000b', pg_temp.b(), 'Contato B', 'phone', '+5511900000627');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  ('e6270000-0000-4000-8000-00000000000a', pg_temp.a(), pg_temp.ca(), 'd6270000-0000-4000-8000-00000000000a'),
  ('e6270000-0000-4000-8000-00000000000b', pg_temp.b(), pg_temp.cb(), 'd6270000-0000-4000-8000-00000000000b');
insert into public.messages
  (id, organization_id, conversation_id, direction, author_kind, message_text, status, error_code, sent_at, created_at)
values
  ('f6270000-0000-4000-8000-000000000001', pg_temp.a(), 'e6270000-0000-4000-8000-00000000000a',
   'out', 'agent', 'um', 'queued', null, null, now() - interval '1 minute'),
  ('f6270000-0000-4000-8000-000000000002', pg_temp.a(), 'e6270000-0000-4000-8000-00000000000a',
   'out', 'agent', 'dois', 'sent', null, now(), now() - interval '1 minute'),
  ('f6270000-0000-4000-8000-000000000003', pg_temp.a(), 'e6270000-0000-4000-8000-00000000000a',
   'out', 'agent', 'três', 'failed', 'number_restricted', null, now() - interval '1 minute'),
  ('f6270000-0000-4000-8000-000000000004', pg_temp.a(), 'e6270000-0000-4000-8000-00000000000a',
   'in', 'contact', 'olá', 'received', null, now(), now() - interval '1 minute'),
  ('f6270000-0000-4000-8000-000000000005', pg_temp.b(), 'e6270000-0000-4000-8000-00000000000b',
   'out', 'agent', 'outro', 'queued', null, null, now() - interval '1 minute');

create function pg_temp.ctx(p_org uuid, p_msg uuid, p_key text) returns text language sql as $$
  select pg_temp.val(format('select public.send_context(%L, %L) ->> %L', p_org, p_msg, p_key)) $$;
create function pg_temp.slot(p_ch uuid) returns text language sql as $$
  select pg_temp.val(format($q$ select concat_ws('|', allowed, reason)
    from public.reserve_send_slot(%L, false) $q$, p_ch)) $$;

-- ---------------------------------------------------------------------------
-- Privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.channel_runtime_list(uuid)', 'public.claim_channel_restart(uuid, int)',
      'public.set_channel_restriction(uuid, text)', 'public.channel_health_rates(uuid, bigint)',
      'public.set_channel_health(uuid, text, bigint)',
      'public.note_message_throttled(uuid, uuid)']) f
    join pg_proc p on p.oid = f::regprocedure
    where has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and p.prosecdef $$), '6', 'as 6 funções do worker: só service_role');
select is(pg_temp.val($$ select string_agg(r, ',') from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_table_privilege(r, 'app.channel_proxies', 'SELECT, INSERT, UPDATE, DELETE') $$),
  null, 'ninguém tem privilégio direto em app.channel_proxies');
select is(pg_temp.val($$ select relrowsecurity::text from pg_class where oid = 'app.channel_proxies'::regclass $$),
  'true', 'app.channel_proxies com RLS ligada');
select is(pg_temp.val($$ select count(*)::text from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'channels' $$),
  '1', 'channels na publicação do Realtime');

-- ---------------------------------------------------------------------------
-- Retenção e restrição: isolamento entre números e entre clínicas
-- ---------------------------------------------------------------------------
select is(pg_temp.ctx(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001', 'hold'), null,
  'sem retenção');
select lives_ok($$ select public.set_channel_restriction(pg_temp.ca(), '463') $$, 'marca a restrição');
select is(pg_temp.ctx(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001', 'hold'), 'restricted',
  'send_context diz restrito');
select is(pg_temp.slot(pg_temp.ca()), 'f|restricted', 'reserve_send_slot segura o número restrito');
select is(pg_temp.ctx(pg_temp.b(), 'f6270000-0000-4000-8000-000000000005', 'hold'), null,
  'a restrição de A não segura o número de B');
select is(pg_temp.slot(pg_temp.cb()), 't|ok', 'B envia');
select is(pg_temp.val($$ select status from public.channels where id = pg_temp.ca() $$), 'connected',
  'restrição não é queda');
update public.channels set restricted_at = now() - interval '25 hours' where id = pg_temp.ca();
select is(pg_temp.ctx(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001', 'hold'), null,
  'restrição sem medida há mais de 24 h deixa tentar de novo');
select public.set_channel_restriction(pg_temp.ca(), null);
select is(pg_temp.val($$ select concat_ws('|', coalesce(restricted_at::text, '-'), coalesce(restricted_code, '-'))
    from public.channels where id = pg_temp.ca() $$), '-|-', 'limpa a restrição');
select is(pg_temp.code($$ select public.set_channel_restriction(pg_temp.ca(), '999') $$), '23514',
  'código fora de 463/475 não entra');

update public.channels set status = 'disconnected' where id = pg_temp.ca();
select is(pg_temp.ctx(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001', 'hold'), 'offline',
  'canal fora do ar retém');
update public.channels set status = 'connected' where id = pg_temp.ca();

select public.set_channel_health(pg_temp.ca(), 'block_rate', 3600000);
select is(pg_temp.ctx(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001', 'hold'), 'health',
  'disjuntor retém');
select is(pg_temp.slot(pg_temp.ca()), 'f|health_hold', 'reserve_send_slot respeita o disjuntor');
select is(pg_temp.ctx(pg_temp.b(), 'f6270000-0000-4000-8000-000000000005', 'hold'), null,
  'o disjuntor de A não segura o número de B');
select is(pg_temp.val($$ select (health_hold_until between now() + interval '59 minutes'
    and now() + interval '61 minutes')::text from public.channels where id = pg_temp.ca() $$), 'true',
  'retenção com o tempo de espera');
select set_config('t.until', (select health_hold_until::text from public.channels where id = pg_temp.ca()), true);
select public.set_channel_health(pg_temp.ca(), 'response_rate', 7200000);
select is((select health_hold_until::text || health_hold_reason from public.channels where id = pg_temp.ca()),
  current_setting('t.until') || 'block_rate', 'segunda avaliação não estica nem troca a retenção');
select public.set_channel_health(pg_temp.ca(), null, 0);
select is(pg_temp.ctx(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001', 'hold'), null, 'solta');

select is(pg_temp.ctx(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001', 'typingIndicator'), 'true',
  'sem agente publicado, o "digitando…" vale');

-- ---------------------------------------------------------------------------
-- Taxas do disjuntor: só o canal e a janela
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select concat_ws('|', total_sends, blocked_sends, sent_leads, responded_leads)
    from public.channel_health_rates(pg_temp.ca(), 3600000) $$), '2|1|1|1', 'taxas de A');
select is(pg_temp.val($$ select concat_ws('|', total_sends, blocked_sends, sent_leads, responded_leads)
    from public.channel_health_rates(pg_temp.cb(), 3600000) $$), '0|0|0|0', 'B não vê o que é de A');

-- ---------------------------------------------------------------------------
-- Trava de reinício e reenvio desacelerado
-- ---------------------------------------------------------------------------
select is(public.claim_channel_restart(pg_temp.ca(), 60), true, 'primeiro pede o reinício');
select is(public.claim_channel_restart(pg_temp.ca(), 60), false, 'o segundo, em seguida, não');
select is(public.claim_channel_restart(pg_temp.cb(), 60), true, 'a trava é por canal');
select is(public.note_message_throttled(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001'), 1, 'conta 1');
select is(public.note_message_throttled(pg_temp.a(), 'f6270000-0000-4000-8000-000000000001'), 2, 'conta 2');
select is(public.note_message_throttled(pg_temp.b(), 'f6270000-0000-4000-8000-000000000001'), null,
  'outra clínica não conta a mensagem de A');

-- ---------------------------------------------------------------------------
-- Proxy de saída: só a plataforma
-- ---------------------------------------------------------------------------
create function pg_temp.set_proxy(p_server text, p_cipher text default 'enc', p_keep boolean default false,
  p_expected text default null) returns text language sql as $$
  select pg_temp.code(format(
    'select public.platform_set_channel_proxy(%L, %L, %L, %L, %L, %L, %L)',
    pg_temp.ca(), 'http', p_server, 'user', p_cipher, p_keep, p_expected)) $$;
grant execute on function pg_temp.set_proxy(text, text, boolean, text) to authenticated;

select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.set_proxy('proxy.exemplo.com:8080'), '42501', 'administrador da clínica não grava');
select is(pg_temp.code($$ select public.platform_set_waha_default_proxy(pg_temp.srv(), 'http',
    'p.exemplo.com:1', null, null, false, null) $$), '42501', 'nem o padrão do servidor');
select is(pg_temp.code($$ select * from public.platform_channel_proxies() $$), '42501', 'nem lê a lista');
select is(pg_temp.code($$ select * from app.channel_proxies $$), '42501', 'nem a tabela');
select is(pg_temp.code($$ select public.channel_runtime_list(pg_temp.ca()) $$), '42501',
  'authenticated não chama a função do worker');
reset role;
select pg_temp.act_as('06');
set local role authenticated;
select is(pg_temp.set_proxy('proxy.exemplo.com:8080'), '42501', 'plataforma sem 2 fatores não grava');
reset role;
select pg_temp.act_as('06', 'aal2');
set local role authenticated;
select is(pg_temp.set_proxy('proxy.exemplo.com:8080'), 'ok', 'plataforma com 2 fatores grava');
select is(pg_temp.set_proxy('sem porta'), '23514', 'endereço fora de host:porta');
select is(pg_temp.set_proxy('h:70000'), '23514', 'porta inválida');
select is(pg_temp.val($$ select concat_ws('|', server, username, has_password) from public.platform_channel_proxies()
    where channel_id = pg_temp.ca() $$), 'proxy.exemplo.com:8080|user|t', 'lista sem a senha');
select is(pg_temp.set_proxy('outro.exemplo.com:9', null, true), '22023',
  'endereço novo não herda a senha guardada');
select is(pg_temp.set_proxy('proxy.exemplo.com:8080', null, true), 'ok', 'mesmo endereço mantém a senha');
select is(pg_temp.set_proxy('outro.exemplo.com:9', 'x', false, '2000-01-01T00:00:00Z'), '40001',
  'tela velha não sobrescreve');
select is(pg_temp.code($$ select public.platform_set_waha_default_proxy(pg_temp.srv(), 'socks5',
    'padrao.exemplo.com:1080', null, null, false, null) $$), 'ok', 'padrão do servidor, sem senha');
reset role;

select is(pg_temp.val($$ select concat_ws('|', proxy ->> 'servidor', proxy ->> 'senha_cifrada', proxy_context)
    from public.channel_runtime_list(pg_temp.ca()) $$),
  'proxy.exemplo.com:8080|enc|proxy:channel:c6270000-0000-4000-8000-00000000000a',
  'o número vence o padrão');
select is(pg_temp.val($$ select concat_ws('|', proxy ->> 'scheme', proxy ->> 'servidor', proxy_context)
    from public.channel_runtime_list(pg_temp.cb()) $$),
  'socks5|padrao.exemplo.com:1080|proxy:server:f6270000-0000-4000-8000-000000000001',
  'sem proxy no número vale o padrão do servidor');
select is(pg_temp.val($$ select count(*)::text from public.channel_runtime_list(null)
    where channel_id in (pg_temp.ca(), pg_temp.cb()) $$), '2', 'o vigia vê os dois canais');
select is(pg_temp.val($$ select count(*)::text from app.audit_log
    where entity like '%channel_proxies' and metadata::text like '%enc%' $$), '0',
  'o registro não leva a senha');

select pg_temp.act_as('06', 'aal2');
set local role authenticated;
select is(pg_temp.set_proxy(null, null), 'ok', 'endereço vazio remove');
reset role;
select is(pg_temp.val($$ select count(*)::text from app.channel_proxies where channel_id = pg_temp.ca() $$),
  '0', 'removido');

-- Retidos saem todos, na ordem em que entraram.
create temp table held (n int, id bigint);
insert into held
select g, app.enqueue_job(pg_temp.a(), 'memory_compact', 'h627-' || g, '{}', 'h627-' || g,
                          now() - interval '1 minute')
  from generate_series(1, 30) g;
do $do$ declare r record; begin
  for r in select * from public.claim_jobs('w627', array['memory_compact'], 30) loop
    perform public.fail_job(r.id, null, 30, 'w627', r.claimed_at);
  end loop;
end $do$;
select is((select count(*)::text from app.jobs j join held h using (id)
            where j.status = 'queued' and j.attempts = 0), '30', '30 retidos, sem gastar tentativa');
update app.jobs set run_after = run_after - interval '1 minute' where id in (select id from held);
create temp table freed (n serial, id bigint);
insert into freed (id) select c.id from public.claim_jobs('w627', array['memory_compact'], 100) c
  where c.id in (select id from held);
select is((select concat_ws('|', count(*), bool_and(f.n = h.n)) from freed f join held h using (id)),
  '30|t', 'saem os 30, na ordem');

-- Religar um canal desligado não herda as retenções do número antigo.
select public.set_channel_restriction(pg_temp.ca(), '463');
select public.set_channel_health(pg_temp.ca(), 'block_rate', 3600000);
update public.channels set status = 'disabled', disabled_at = now() where id = pg_temp.ca();
update public.channels set status = 'connecting', disabled_at = null where id = pg_temp.ca();
select is(pg_temp.val($$ select concat_ws('|', coalesce(restricted_at::text, '-'),
    coalesce(health_hold_reason, '-'), coalesce(restarted_at::text, '-'))
    from public.channels where id = pg_temp.ca() $$), '-|-|-', 'religado sem retenção antiga');
select is(pg_temp.val($$ select concat_ws('|', total_sends, blocked_sends)
    from public.channel_health_rates(pg_temp.ca(), 3600000) $$), '0|0',
  'as falhas do número antigo não entram no disjuntor');

update public.messages set status = 'failed', error_code = 'channel_throttled', resend_count = 5
 where id = 'f6270000-0000-4000-8000-000000000001';
update public.messages set status = 'queued', error_code = null
 where id = 'f6270000-0000-4000-8000-000000000001';
select is((select resend_count::text from public.messages
            where id = 'f6270000-0000-4000-8000-000000000001'), '0', 'reenvio manual zera a contagem');

-- Fila de 30 envios da mesma conversa: adiada a primeira, ninguém passa à frente.
create temp table bubbles as
select g as n, gen_random_uuid() as message_id from generate_series(1, 30) g;
insert into public.messages
  (id, organization_id, conversation_id, direction, author_kind, message_text, status)
select message_id, pg_temp.a(), 'e6270000-0000-4000-8000-00000000000a', 'out', 'agent', 'f' || n,
       'queued' from bubbles;
create temp table sends (n int, id bigint);
insert into sends
select n, app.enqueue_job(pg_temp.a(), 'send_message', 'conv:627',
                          jsonb_build_object('messageId', message_id), 's627-' || n,
                          now() - interval '1 minute')
  from bubbles order by n;
create temp table sent_order (n serial, id bigint);
do $do$ declare r record; begin
  for r in select * from public.claim_jobs('w627', array['send_message'], 100) loop
    if r.id in (select id from sends) then
      perform public.fail_job(r.id, null, 30, 'w627', r.claimed_at);
    end if;
  end loop;
end $do$;
select is((select count(*)::text from public.claim_jobs('w627', array['send_message'], 100) c
            where c.id in (select id from sends)), '0', 'com a primeira retida, nenhuma passa');
update app.jobs set run_after = run_after - interval '1 minute' where id in (select id from sends);
do $do$ declare r record; begin
  for i in 1..40 loop
    for r in select * from public.claim_jobs('w627', array['send_message'], 100) loop
      if r.id in (select id from sends) then
        insert into sent_order (id) values (r.id);
        perform public.complete_job(r.id, 'w627', r.claimed_at);
      end if;
    end loop;
  end loop;
end $do$;
select is((select concat_ws('|', count(*), bool_and(o.n = s.n)) from sent_order o join sends s using (id)),
  '30|t', 'saem as 30 mensagens, na ordem');

-- Disjuntor: os limiares entram na proteção do canal.
select is(app.channel_protection_valid(
    '{"healthWindowMs":3600000,"blockRateThreshold":0.2,"blockRateMinSends":10,"responseRateFloor":0,
      "responseRateMinSends":20,"healthCooldownMs":600000}'::jsonb, current_date), true,
  'limiares válidos');
select is(app.channel_protection_valid('{"blockRateThreshold":2}'::jsonb, current_date), false,
  'taxa acima de 1 recusada');

select * from finish();
rollback;
