-- Tarefa 2.8 (Onda 2): fila durável (app.jobs), gatilhos de messages, contexto do turno e do envio
-- e aquecimento em reserve_send_slot. Cobre: privilégios, isolamento entre duas clínicas,
-- agrupamento com teto, raia, repetição, adiamento, trava vencida. Tudo em begin/rollback; UUIDs
-- fixos deste teste (a550…/b550…). now() fica parado na transação: o tempo é simulado mudando
-- created_at, run_after e locked_until como postgres.
begin;
select plan(97);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a5500000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-550-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b5500000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-550-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-550-%';
insert into auth.users (id, email) values ('55000000-0000-4000-8000-000000000001', 'u01@teste550.local');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select r.organization_id, '55000000-0000-4000-8000-000000000001', 'administrative', 'active', r.id
  from public.roles r
 where r.organization_id = 'a5500000-0000-4000-8000-00000000000a' and r.is_protected;

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5500000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5500000-0000-4000-8000-00000000000b'::uuid
$$;
-- Canais: 0a (A), 0c (segundo de A), 0b (B).
create function pg_temp.ch(p text) returns uuid language sql immutable as $$
  select ('d5500000-0000-4000-8000-0000000000' || p)::uuid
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
create function pg_temp.ing(p_ch uuid, p_addr text, p_ext text, p_text text default 'oi')
returns text language sql as $$
  select pg_temp.code(format(
    'select * from public.ingest_inbound_message(%L, %L, %L, null, %L, %L, %L, %L, now(), false)',
    p_ch, 'phone', p_addr, p_ext, p_text, 'none',
    '{"organization_id":"b5500000-0000-4000-8000-00000000000b"}'))
$$;
create function pg_temp.conv(p_org uuid, p_addr text) returns uuid language plpgsql security definer as $$
declare
  v uuid;
begin
  select v2.id into v from public.conversations v2 join public.contacts c on c.id = v2.contact_id
   where v2.organization_id = p_org and c.address = p_addr
   order by v2.channel_id limit 1;
  return v;
end;
$$;
create function pg_temp.ca() returns uuid language sql as $$ select pg_temp.conv(pg_temp.a(), '+351910000001') $$;
create function pg_temp.cb() returns uuid language sql as $$ select pg_temp.conv(pg_temp.b(), '+5511900000001') $$;
create function pg_temp.out(p_org uuid, p_conv uuid, p_text text, p_key text, p_status text default 'queued')
returns text language sql as $$
  select pg_temp.code(format(
    'select app.queue_outbound_message(%L, %L, %L, %L, null, null, %L, %L)',
    p_org, p_conv, p_text, 'automation', p_key, p_status))
$$;
create function pg_temp.mid(p_key text) returns uuid language plpgsql security definer as $$
declare
  v uuid;
begin
  select id into v from public.messages where idempotency_key = p_key;
  return v;
end;
$$;
-- Enfileira um job de teste; p_in = segundos até rodar (negativo = já venceu).
create function pg_temp.enq(p_org uuid, p_kind text, p_lane text, p_dedup text, p_in int default 0,
  p_payload jsonb default '{}', p_max_wait interval default null)
returns text language sql as $$
  select pg_temp.val(format(
    'select app.enqueue_job(%L, %L, %L, %L, %L, now() + make_interval(secs => %s), %L)::text',
    p_org, p_kind, p_lane, p_payload, p_dedup, p_in, p_max_wait))
$$;
-- Id de um job pelo dedup (o mais novo).
create function pg_temp.jid(p_dedup text) returns bigint language plpgsql security definer as $$
declare
  v bigint;
begin
  execute 'select max(id) from app.jobs where dedup_key = $1' into v using p_dedup;
  return v;
exception when others then
  return null;
end;
$$;
-- Uma expressão sobre o job (o mais novo daquele dedup).
create function pg_temp.j(p_dedup text, p_expr text) returns text language sql as $$
  select pg_temp.val(format('select (%s)::text from app.jobs j where j.id = %L', p_expr, pg_temp.jid(p_dedup)))
$$;
create function pg_temp.set_job(p_dedup text, p_set text) returns text language sql as $$
  select pg_temp.code(format('update app.jobs set %s where id = %L', p_set, pg_temp.jid(p_dedup)))
$$;
-- Pega jobs e devolve os dedups pegos, em ordem alfabética ('' = nenhum).
create function pg_temp.claim(p_kind text, p_limit int default 10) returns text language sql as $$
  select pg_temp.val(format(
    $q$ select coalesce(string_agg(j.dedup_key, ',' order by j.dedup_key), '')
          from public.claim_jobs('w550', array[%L], %s) c join app.jobs j on j.id = c.id $q$,
    p_kind, p_limit))
$$;
create function pg_temp.call(p_fn text, p_dedup text, p_rest text default '') returns text language sql as $$
  select pg_temp.code(format('select public.%s(%L%s)', p_fn, pg_temp.jid(p_dedup), p_rest))
$$;
-- "run_after é daqui a N segundos" (tolerância de 1 s).
create function pg_temp.in_secs(p_col text, p_secs int) returns text language sql immutable as $$
  select format('%1$s between now() + make_interval(secs => %2$s - 1) and clock_timestamp() + make_interval(secs => %2$s + 1)',
    p_col, p_secs)
$$;
create function pg_temp.snap(p_org uuid, p_conv uuid, p_expr text) returns text language sql as $$
  select pg_temp.val(format('select (%s)::text from public.turn_snapshot(%L, %L) s', p_expr, p_org, p_conv))
$$;
create function pg_temp.sctx(p_org uuid, p_msg uuid, p_expr text) returns text language sql as $$
  select pg_temp.val(format('select (%s)::text from public.send_context(%L, %L) s', p_expr, p_org, p_msg))
$$;

grant execute on function pg_temp.a(), pg_temp.code(text) to authenticated;

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  (pg_temp.ch('0a'), pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected', repeat('5', 63) || 'a'),
  (pg_temp.ch('0c'), pg_temp.a(), 'telegram', 'Telegram A', 'connected', repeat('5', 63) || 'c'),
  (pg_temp.ch('0b'), pg_temp.b(), 'whatsapp_waha', 'WhatsApp B', 'connected', repeat('5', 63) || 'b');

-- ---------------------------------------------------------------------------
-- Esquema e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select relrowsecurity::text from pg_class where oid = 'app.jobs'::regclass $$),
  'true', 'app.jobs existe com RLS ligada');
select is(pg_temp.val($$ select string_agg(column_name, ',' order by column_name collate "C")
    from information_schema.columns where table_schema = 'app' and table_name = 'jobs' $$),
  'attempts,claimed_at,created_at,dedup_key,effect_started_at,finished_at,id,kind,lane_key,last_error,locked_by,locked_until,max_attempts,organization_id,payload,run_after,status',
  'app.jobs tem as colunas do contrato');
select is(pg_temp.val($$ select confdeltype::text from pg_constraint
    where conrelid = 'app.jobs'::regclass and contype = 'f' and confrelid = 'public.organizations'::regclass $$),
  'c', 'jobs somem com a clínica (on delete cascade)');
select is(pg_temp.val($$ select count(*)::text from pg_trigger
    where tgrelid = 'app.jobs'::regclass and tgname = 'zz_guard_immutable_keys' $$),
  '1', 'app.jobs tem zz_guard_immutable_keys');
select is(pg_temp.val($$ select string_agg(r, ',') from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_table_privilege(r, 'app.jobs', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  null, 'anon, authenticated e service_role não têm privilégio em app.jobs');
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.claim_jobs(text, text[], int)', 'public.complete_job(bigint, text, text)',
      'public.fail_job(bigint, text, int, text, text, boolean, text)',
      'public.extend_job_lock(bigint, text, text)',
      'public.begin_job_effect(bigint)', 'public.next_job_delay(text[])',
      'public.turn_snapshot(uuid, uuid)', 'public.record_turn_check(bigint, boolean, text)',
      'public.send_context(uuid, uuid)']) f
    where has_function_privilege('service_role', f::regprocedure, 'EXECUTE')
      and not has_function_privilege('authenticated', f::regprocedure, 'EXECUTE')
      and not has_function_privilege('anon', f::regprocedure, 'EXECUTE') $$),
  '9', 'as 9 funções de public: só service_role executa');
select is(pg_temp.val($$ select count(*)::text from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('claim_jobs', 'complete_job', 'fail_job', 'extend_job_lock', 'begin_job_effect',
                        'next_job_delay', 'turn_snapshot', 'record_turn_check', 'send_context')
      and p.prosecdef
      and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c in ('search_path=""', 'search_path=')) $$),
  '9', 'as 9 funções são security definer com search_path vazio');
select is(pg_temp.val($$ select (
      not has_function_privilege('authenticated', f, 'EXECUTE')
      and not has_function_privilege('anon', f, 'EXECUTE'))::text
    from (select 'app.enqueue_job(uuid, text, text, jsonb, text, timestamptz, interval)'::regprocedure as f) x $$),
  'true', 'authenticated e anon não executam app.enqueue_job');

set local role authenticated;
select is(pg_temp.code($$ select count(*) from app.jobs $$), '42501', 'authenticated não lê app.jobs');
select is(pg_temp.code($$ insert into app.jobs (organization_id, kind) values (pg_temp.a(), 'x') $$), '42501',
  'authenticated não grava em app.jobs');
select is(pg_temp.code($$ select app.enqueue_job(pg_temp.a(), 'x', 'l', '{}') $$), '42501',
  'authenticated não enfileira');
select is(pg_temp.code($$ select * from public.claim_jobs('w', array['send_message'], 1) $$), '42501',
  'authenticated não pega jobs');
select is(pg_temp.code($$ select public.turn_snapshot(pg_temp.a(), gen_random_uuid()) $$), '42501',
  'authenticated não chama turn_snapshot');
select is(pg_temp.code($$ select public.send_context(pg_temp.a(), gen_random_uuid()) $$), '42501',
  'authenticated não chama send_context');
reset role;

-- ---------------------------------------------------------------------------
-- Gatilho de entrada: agent_turn
-- ---------------------------------------------------------------------------
do $do$ begin perform pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e1',
  'oi, organization_id = b5500000-0000-4000-8000-00000000000b'); end $do$;
select is(pg_temp.val($$ select concat_ws('|', count(*), min(kind), min(status), min(attempts))
    from app.jobs where organization_id = pg_temp.a() $$),
  '1|agent_turn|queued|0', 'mensagem recebida cria 1 job agent_turn na clínica do canal');
select is(pg_temp.val($$ select count(*)::text from app.jobs where organization_id = pg_temp.b() $$),
  '0', 'organization_id falso no texto e no anexo não cria job em B');
select is(pg_temp.val($$ select concat_ws('|', lane_key = 'conv:' || pg_temp.ca(), dedup_key = 'turn:' || pg_temp.ca(),
      payload = jsonb_build_object('conversationId', pg_temp.ca(),
        'triggerMessageId', (select id from public.messages where external_id = 'e1' and organization_id = pg_temp.a())))
    from app.jobs where organization_id = pg_temp.a() $$),
  't|t|t', 'raia, dedup e payload do agent_turn');
select is(pg_temp.j('turn:' || pg_temp.ca(), pg_temp.in_secs('run_after', 8)), 'true', 'agent_turn roda daqui a 8 s');
do $do$ begin perform pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e1', 'repetida'); end $do$;
select set_config('t.turn', pg_temp.jid('turn:' || pg_temp.ca())::text, true);
do $do$ begin
  perform pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e2');
  perform pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e3');
end $do$;
select is(pg_temp.val($$ select concat_ws('|', count(*), min(id)) from app.jobs where organization_id = pg_temp.a() $$),
  '1|' || current_setting('t.turn'), '3 mensagens seguidas (e uma reentrega) = 1 job');

-- Deslizante: chegou há 20 s, ia rodar há 12 s; nova bolha empurra para daqui a 8 s.
do $do$ begin
  perform pg_temp.set_job('turn:' || pg_temp.ca(),
    $$ created_at = now() - interval '20 seconds', run_after = now() - interval '12 seconds' $$);
  perform pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e4');
end $do$;
select is(pg_temp.j('turn:' || pg_temp.ca(), pg_temp.in_secs('run_after', 8)), 'true', 'nova mensagem empurra run_after');
-- Teto: criado há 40 s, só pode esperar mais 5 s (45 s no total).
do $do$ begin
  perform pg_temp.set_job('turn:' || pg_temp.ca(), $$ created_at = now() - interval '40 seconds' $$);
  perform pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e5');
end $do$;
select is(pg_temp.j('turn:' || pg_temp.ca(), pg_temp.in_secs('run_after', 5)), 'true',
  'o agrupamento para no teto de 45 s desde a criação');
-- Já tentado (attempts > 0): mensagem nova não mexe no horário da repetição.
do $do$ begin
  perform pg_temp.set_job('turn:' || pg_temp.ca(), $$ attempts = 1, run_after = now() + interval '300 seconds' $$);
  perform pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e6');
end $do$;
select is(pg_temp.j('turn:' || pg_temp.ca(), pg_temp.in_secs('run_after', 300)), 'true',
  'job com tentativas feitas não muda de horário');
select is(pg_temp.val($$ select count(*)::text from app.jobs where organization_id = pg_temp.a() $$), '1',
  'e continua sendo um só');
-- Rodando: nasce um job novo, que espera pela raia.
do $do$ begin
  perform pg_temp.set_job('turn:' || pg_temp.ca(),
    $$ status = 'running', locked_until = now() + interval '2 minutes' $$);
  perform pg_temp.ing(pg_temp.ch('0a'), '+351910000001', 'e7');
end $do$;
select is(pg_temp.val($$ select string_agg(status, ',' order by id) from app.jobs where organization_id = pg_temp.a() $$),
  'running,queued', 'mensagem durante o turno em curso cria outro job');

do $do$ begin perform pg_temp.ing(pg_temp.ch('0b'), '+5511900000001', 'b1', 'oi na B'); end $do$;
select is(pg_temp.val($$ select concat_ws('|', count(*), bool_and(payload ->> 'conversationId' = pg_temp.cb()::text))
    from app.jobs where organization_id = pg_temp.b() $$), '1|t', 'a mensagem de B cria o job de B');

-- ---------------------------------------------------------------------------
-- enqueue_job e restrições da tabela
-- ---------------------------------------------------------------------------
select set_config('t.e1', pg_temp.enq(pg_temp.a(), 'followup_scan', 'le', 'dd', 10), true);
select ok(current_setting('t.e1') ~ '^\d+$'
  and pg_temp.enq(pg_temp.a(), 'followup_scan', 'le', 'dd', 10) = current_setting('t.e1'),
  'mesmo dedup ainda na fila devolve o mesmo id');
select isnt(pg_temp.enq(pg_temp.b(), 'followup_scan', 'le', 'dd', 10), current_setting('t.e1'),
  'o mesmo dedup em outra clínica é outro job');
select is(pg_temp.code($$ insert into app.jobs (organization_id, kind, lane_key, payload, run_after, status)
    values (pg_temp.a(), 'followup_scan', 'lx', '{"organization_id":"x"}', now(), 'queued') $$), '23514',
  'payload com organization_id é recusado');
select is(pg_temp.code($$ insert into app.jobs (organization_id, kind, lane_key, payload, dedup_key, run_after, status)
    values (pg_temp.a(), 'followup_scan', 'lx', '{}', 'dd', now(), 'queued') $$), '23505',
  'dois queued com o mesmo dedup na clínica são impossíveis');
select is(pg_temp.code($$ insert into app.jobs (organization_id, kind, lane_key, payload, run_after, status)
    values (pg_temp.a(), 'followup_scan', 'lr', '{}', now(), 'running'),
           (pg_temp.a(), 'followup_scan', 'lr', '{}', now(), 'running') $$), '23505',
  'dois running na mesma raia são impossíveis');
select is(pg_temp.set_job('dd', $$ last_error = repeat('x', 301) $$), '23514', 'last_error tem no máximo 300');
select is(pg_temp.set_job('dd', $$ status = 'outro' $$), '23514', 'status fora da lista é recusado');

-- Bolhas a cada 12 s por 1 min, espera de 15 s e teto de 45 s: o worker (simulado) pega o que já
-- venceu antes de cada mensagem; o tempo anda recuando as datas do job.
create function pg_temp.bubbles() returns text language plpgsql as $$
declare
  v_turns int := 0;
  v_got text;
begin
  for i in 0..5 loop
    if i > 0 then
      perform pg_temp.code($q$ update app.jobs set created_at = created_at - interval '12 seconds',
        run_after = run_after - interval '12 seconds' where kind = 'kb_index' and status = 'queued' $q$);
      v_got := pg_temp.claim('kb_index');
      if v_got = 'sim' then
        v_turns := v_turns + 1;
        perform pg_temp.call('complete_job', 'sim');
      end if;
    end if;
    perform pg_temp.enq(pg_temp.a(), 'kb_index', 'ls', 'sim', 15, '{}', interval '45 seconds');
  end loop;
  perform pg_temp.set_job('sim', $q$ run_after = now() - interval '1 second' $q$);
  if pg_temp.claim('kb_index') = 'sim' then
    v_turns := v_turns + 1;
  end if;
  return v_turns::text;
end;
$$;
select is(pg_temp.bubbles(), '2', 'bolhas contínuas geram 2 turnos: o teto impede que nunca rode');

-- ---------------------------------------------------------------------------
-- claim_jobs: raia, ordem, horário, clínica
-- ---------------------------------------------------------------------------
do $do$ begin
  perform pg_temp.enq(pg_temp.a(), 'memory_compact', 'L1', 'd1', -30, '{"x":1}');
  perform pg_temp.enq(pg_temp.a(), 'memory_compact', 'L1', 'd2', -20);
  perform pg_temp.enq(pg_temp.a(), 'memory_compact', 'L2', 'd3', -10);
  perform pg_temp.enq(pg_temp.a(), 'memory_compact', 'L2', 'd3b', -9);
  perform pg_temp.enq(pg_temp.a(), 'memory_compact', 'L3', 'd4', 100);
  perform pg_temp.enq(pg_temp.b(), 'memory_compact', 'L1', 'd5', -5);
end $do$;
select is(pg_temp.val($$ select concat_ws('|', c.id = pg_temp.jid('d1'), c.organization_id = pg_temp.a(), c.kind,
      c.payload ->> 'x', c.attempts)
    from public.claim_jobs('w550', array['memory_compact'], 1) c $$),
  't|t|memory_compact|1|1', 'limite 1 pega o mais antigo, com clínica, tipo, payload e tentativa');
select is(pg_temp.j('d1', $$ concat_ws('|', status, attempts, locked_by) $$), 'running|1|w550',
  'o job pego fica running, com quem pegou');
select is(pg_temp.j('d1', pg_temp.in_secs('locked_until', 120)), 'true', 'trava de 2 minutos');
select is(pg_temp.claim('memory_compact'), 'd3,d5',
  'um por raia; raia com running fica de fora; futuro não; a raia L1 de B é outra');
select is(pg_temp.claim('memory_compact'), '', 'nada sobra: nunca dois da mesma raia');
select is(pg_temp.claim('auto_return'), '', 'tipo não pedido não é pego');
select is(pg_temp.call('complete_job', 'd1'), 'ok', 'complete_job');
select is(pg_temp.j('d1', $$ concat_ws('|', status, finished_at is not null) $$), 'done|t', 'running -> done');
select is(pg_temp.claim('memory_compact'), 'd2', 'raia livre: sai o próximo');
do $do$ begin perform pg_temp.call('complete_job', 'd4'); end $do$;
select is(pg_temp.j('d4', 'status'), 'queued', 'complete_job não mexe em job que não está running');

-- ---------------------------------------------------------------------------
-- fail_job, extend_job_lock, begin_job_effect
-- ---------------------------------------------------------------------------
do $do$ begin perform pg_temp.call('fail_job', 'd2', ', repeat(''e'', 400), null'); end $do$;
select is(pg_temp.j('d2', $$ concat_ws('|', status, attempts, length(last_error)) $$), 'queued|1|300',
  'erro volta para a fila, conta a tentativa e corta o texto em 300');
select is(pg_temp.j('d2', pg_temp.in_secs('run_after', 10)), 'true', 'sem prazo informado: recuo, 10 s na 1.ª');
do $do$ begin
  perform pg_temp.set_job('d3', $$ effect_started_at = now() $$);
  perform pg_temp.call('fail_job', 'd3', ', null, 120');
end $do$;
select is(pg_temp.j('d3', $$ concat_ws('|', status, attempts, effect_started_at is null, last_error is null) $$),
  'queued|0|t|t', 'adiamento (erro nulo) não conta tentativa e zera o efeito');
select is(pg_temp.j('d3', pg_temp.in_secs('run_after', 120)), 'true', 'adiamento espera o prazo');
do $do$ begin
  perform pg_temp.set_job('d5', $$ attempts = max_attempts $$);
  perform pg_temp.call('fail_job', 'd5', ', ''boom'', 1');
end $do$;
select is(pg_temp.j('d5', $$ concat_ws('|', status, last_error) $$), 'dead|boom', 'depois de max_attempts: dead');

-- Falhou um job cujo dedup já tem outro na fila: o que falhou é cancelado.
do $do$ begin
  perform pg_temp.enq(pg_temp.a(), 'auto_message', 'lf', 'dup', -10);
  perform pg_temp.claim('auto_message');
end $do$;
select set_config('t.old', pg_temp.jid('dup')::text, true);
do $do$ begin
  perform pg_temp.enq(pg_temp.a(), 'auto_message', 'lf', 'dup', 0);
  perform pg_temp.code(format('select public.fail_job(%L, %L, 5)', current_setting('t.old'), 'x'));
end $do$;
select is(pg_temp.val($$ select string_agg(status, ',' order by id) from app.jobs where dedup_key = 'dup' $$),
  'cancelled,queued', 'com outro queued no mesmo dedup, o que falhou vira cancelled');

do $do$ begin
  perform pg_temp.enq(pg_temp.a(), 'followup_step', 'lx1', 'x1', -10);
  perform pg_temp.enq(pg_temp.a(), 'followup_step', 'lx2', 'x2', 100);
  perform pg_temp.claim('followup_step');
  perform pg_temp.set_job('x1', $$ locked_until = now() + interval '10 seconds' $$);
  perform pg_temp.call('extend_job_lock', 'x1');
  perform pg_temp.call('extend_job_lock', 'x2');
  perform pg_temp.call('begin_job_effect', 'x1');
  perform pg_temp.call('begin_job_effect', 'x2');
end $do$;
select is(pg_temp.j('x1', pg_temp.in_secs('locked_until', 120)), 'true', 'extend_job_lock renova por 2 min');
select is(pg_temp.j('x1', 'effect_started_at is not null'), 'true', 'begin_job_effect marca o começo do efeito');
select is(pg_temp.j('x2', $$ concat_ws('|', locked_until is null, effect_started_at is null) $$), 't|t',
  'as duas não tocam em job que não está running');
select is(pg_temp.val(format('select public.begin_job_effect(%L)::text', pg_temp.jid('x1'))), 'false',
  'segunda marca no mesmo job: outra execução já começou a enviar');

do $do$ begin
  perform pg_temp.enq(pg_temp.a(), 'followup_step', 'lfx', 'fx', -10);
  perform pg_temp.claim('followup_step');
  perform pg_temp.set_job('fx', $$ effect_started_at = now() $$);
  perform pg_temp.call('fail_job', 'fx', ', ''handler_error'', 5');
end $do$;
select is(pg_temp.j('fx', $$ concat_ws('|', status, last_error) $$), 'dead|handler_error',
  'falha depois de começar a enviar não volta para a fila (nunca reenvia)');

-- ---------------------------------------------------------------------------
-- Trava vencida
-- ---------------------------------------------------------------------------
do $do$ begin
  perform pg_temp.enq(pg_temp.a(), 'auto_message_scan', 'v1', 'v1', -10);
  perform pg_temp.enq(pg_temp.a(), 'auto_message_scan', 'v2', 'v2', -10);
  perform pg_temp.enq(pg_temp.a(), 'auto_message_scan', 'v3', 'v3', -10);
  perform pg_temp.enq(pg_temp.a(), 'auto_message_scan', 'v4', 'v4', -10);
  perform pg_temp.claim('auto_message_scan');
  perform pg_temp.set_job('v1', $$ locked_until = now() - interval '1 second' $$);
  perform pg_temp.set_job('v2', $$ locked_until = now() - interval '1 second', attempts = max_attempts $$);
  perform pg_temp.set_job('v3', $$ locked_until = now() - interval '1 second', effect_started_at = now() $$);
end $do$;
select is(pg_temp.claim('auto_message_scan'), 'v1', 'trava vencida sem efeito volta e é pega; a válida (v4) não');
select is(pg_temp.j('v1', $$ concat_ws('|', status, attempts) $$), 'running|2', 'segunda tentativa');
select is(pg_temp.j('v2', 'status'), 'dead', 'sem tentativas sobrando: dead');
select is(pg_temp.j('v3', $$ concat_ws('|', status, last_error) $$), 'dead|interrupted',
  'efeito começado: dead, nunca repete');
select is(pg_temp.j('v4', $$ concat_ws('|', status, attempts) $$), 'running|1', 'trava ainda válida fica');

-- ---------------------------------------------------------------------------
-- next_job_delay
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select coalesce(public.next_job_delay(array['channel_health'])::text, 'nulo') $$), 'nulo',
  'sem job na fila: nulo');
do $do$ begin perform pg_temp.enq(pg_temp.a(), 'channel_health', 'n1', 'n1', 100); end $do$;
select ok(pg_temp.val($$ select public.next_job_delay(array['channel_health'])::text $$) in ('99', '100'),
  'segundos até o próximo');
do $do$ begin perform pg_temp.enq(pg_temp.a(), 'channel_health', 'n2', 'n2', -100); end $do$;
select is(pg_temp.val($$ select public.next_job_delay(array['channel_health'])::text $$), '0', 'vencido: 0');

-- ---------------------------------------------------------------------------
-- Gatilho de saída: send_message; envio interrompido
-- ---------------------------------------------------------------------------
do $do$ begin
  perform pg_temp.out(pg_temp.a(), pg_temp.ca(), 'Olá', 'k1');
  perform pg_temp.out(pg_temp.a(), pg_temp.ca(), 'Olá', 'k1');
  perform pg_temp.out(pg_temp.a(), pg_temp.ca(), 'rascunho', 'kd', 'draft');
end $do$;
select is(pg_temp.val($$ select concat_ws('|', count(*), min(organization_id::text), min(lane_key) = 'conv:' || pg_temp.ca(),
      min(dedup_key) = 'send:' || pg_temp.mid('k1'),
      bool_and(payload = jsonb_build_object('messageId', pg_temp.mid('k1'))), bool_and(run_after <= now()))
    from app.jobs where kind = 'send_message' and organization_id in (pg_temp.a(), pg_temp.b()) $$),
  '1|a5500000-0000-4000-8000-00000000000a|t|t|t|t',
  'saída queued cria 1 job send_message na raia da conversa; rascunho não');
do $do$ begin
  -- A raia da conversa ainda tem o turno "rodando" de antes: só um running por raia.
  perform pg_temp.code($q$ update app.jobs set status = 'done'
    where lane_key = 'conv:' || pg_temp.ca() and status = 'running' $q$);
  perform pg_temp.set_job('send:' || pg_temp.mid('k1'),
    $$ status = 'running', attempts = 1, effect_started_at = now(), locked_until = now() - interval '1 second' $$);
  perform pg_temp.claim('send_message');
end $do$;
select is(pg_temp.j('send:' || pg_temp.mid('k1'), $$ concat_ws('|', status, last_error) $$), 'dead|interrupted',
  'envio interrompido: job dead');
select is(pg_temp.val($$ select concat_ws('|', status, error_code) from public.messages where idempotency_key = 'k1' $$),
  'failed|send_interrupted', 'e a mensagem vira failed/send_interrupted (nunca reenvia)');

-- ---------------------------------------------------------------------------
-- turn_snapshot
-- ---------------------------------------------------------------------------
insert into public.clinic_holidays (organization_id, kind, name, month, day) values
  (pg_temp.a(), 'custom', 'Feriado de A', 3, 3),
  (pg_temp.b(), 'custom', 'Feriado de B', 4, 4);
select is(pg_temp.snap(pg_temp.a(), pg_temp.ca(),
    $$ select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(s) k $$),
  'aiModule,aiPausedIndefinitely,aiPausedUntil,assignedUserId,channelStatus,country,handoffAt,holidays,hours,internal,onlyHuman,optedOut,orgStatus,skipHolidays,timezone',
  'turn_snapshot tem as chaves do contrato');
select is(pg_temp.snap(pg_temp.a(), pg_temp.ca(), $$ concat_ws('|', s ->> 'orgStatus', s ->> 'aiModule',
      s ->> 'channelStatus', s ->> 'onlyHuman', s ->> 'optedOut', s ->> 'internal', s ->> 'aiPausedIndefinitely',
      s -> 'aiPausedUntil', s -> 'handoffAt', s -> 'assignedUserId', s ->> 'timezone', s ->> 'country',
      s ->> 'skipHolidays') $$),
  'trial|false|connected|false|false|false|false|null|null|null|Europe/Lisbon|PT|false', 'valores de partida');
select is(pg_temp.snap(pg_temp.a(), pg_temp.ca(), $$ select concat_ws('|', count(*),
      min(left(h ->> 'opens_at', 5)) filter (where h ->> 'weekday' = '1'),
      min(left(h ->> 'closes_at', 5)) filter (where h ->> 'weekday' = '1'),
      min(h ->> 'is_open') filter (where h ->> 'weekday' = '7'))
    from jsonb_array_elements(s -> 'hours') h $$), '7|08:00|18:00|false', 'hours: os 7 dias da clínica');
select is(pg_temp.snap(pg_temp.a(), pg_temp.ca(),
    $$ select string_agg(concat_ws(':', h ->> 'kind', h ->> 'name', h ->> 'month', h ->> 'day'), ',')
         from jsonb_array_elements(s -> 'holidays') h $$),
  'custom:Feriado de A:3:3', 'holidays: só os da própria clínica');

insert into public.org_modules (organization_id, module_key, enabled) values (pg_temp.a(), 'ai_agent', true);
update public.contacts set only_human = true, opt_out_ai_at = now(), is_internal = true
 where organization_id = pg_temp.a() and address = '+351910000001';
update public.conversations set ai_paused_until = now() + interval '1 hour', ai_paused_indefinitely = true,
  handoff_at = now(), assigned_user_id = '55000000-0000-4000-8000-000000000001'
 where id = pg_temp.ca();
update public.channels set status = 'disabled' where id = pg_temp.ch('0a');
select is(pg_temp.snap(pg_temp.a(), pg_temp.ca(), $$ concat_ws('|', s ->> 'aiModule', s ->> 'channelStatus',
      s ->> 'onlyHuman', s ->> 'optedOut', s ->> 'internal', s ->> 'aiPausedIndefinitely',
      s ->> 'aiPausedUntil' is not null, s ->> 'handoffAt' is not null, s ->> 'assignedUserId') $$),
  'true|disabled|true|true|true|true|t|t|55000000-0000-4000-8000-000000000001', 'reflete o estado atual');
update public.channels set status = 'connected' where id = pg_temp.ch('0a');

select is(pg_temp.val($$ select coalesce(public.turn_snapshot(pg_temp.b(), pg_temp.ca())::text, 'nulo') $$), 'nulo',
  'isolamento: B não lê a conversa de A');
select is(pg_temp.val($$ select coalesce(public.turn_snapshot(pg_temp.a(), pg_temp.cb())::text, 'nulo') $$), 'nulo',
  'isolamento: A não lê a conversa de B');
select is(pg_temp.snap(pg_temp.b(), pg_temp.cb(), $$ concat_ws('|', s ->> 'aiModule', s ->> 'timezone',
      s #>> '{holidays,0,name}', jsonb_array_length(s -> 'holidays')) $$),
  'false|America/Sao_Paulo|Feriado de B|1', 'o módulo e o feriado de A não aparecem em B');

-- ---------------------------------------------------------------------------
-- record_turn_check
-- ---------------------------------------------------------------------------
select is(pg_temp.code(format('select public.record_turn_check(%L, false, %L)',
  current_setting('t.turn'), 'module_off')), 'ok', 'record_turn_check roda');
select is(pg_temp.val($$ select concat_ws('|', count(*), min(organization_id::text), min(entity),
      bool_and(entity_id = pg_temp.ca()::text), min(metadata ->> 'eligible'), min(metadata ->> 'reason'))
    from app.audit_log
    -- só a conversa deste teste: o registro não se apaga e o banco local pode ter outros
    where action = 'agent_turn_checked' and entity_id = pg_temp.ca()::text $$),
  '1|a5500000-0000-4000-8000-00000000000a|public.conversation|t|false|module_off',
  'o registro fica na clínica DA LINHA do job');

-- ---------------------------------------------------------------------------
-- send_context
-- ---------------------------------------------------------------------------
do $do$ begin
  perform pg_temp.ing(pg_temp.ch('0c'), '+351910000002', 'c1');
  perform pg_temp.out(pg_temp.a(), pg_temp.ca(), 'mensagem atual', 'atual');
end $do$;
-- Histórico direto (datas próprias; o status já final não cria job).
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text, status,
  created_at, sent_at)
select v.org, v.conv, 'out', 'automation', v.txt, v.st, now() - make_interval(mins => v.ago),
  case when v.st in ('sent', 'delivered', 'read') then now() - make_interval(mins => v.ago) end
  from (values
    (pg_temp.a(), pg_temp.ca(), 'antiga', 'sent', 120),
    (pg_temp.a(), pg_temp.ca(), 'entregue', 'delivered', 90),
    (pg_temp.a(), pg_temp.ca(), 'lida', 'read', 60),
    (pg_temp.a(), pg_temp.ca(), 'falhou', 'failed', 50),
    (pg_temp.a(), pg_temp.ca(), 'na fila', 'draft', 40),
    (pg_temp.a(), pg_temp.conv(pg_temp.a(), '+351910000002'), 'outro canal', 'sent', 30),
    (pg_temp.b(), pg_temp.cb(), 'de B', 'sent', 20)
  ) as v(org, conv, txt, st, ago);
update public.conversations set last_outbound_at = now() - interval '2 days' where id = pg_temp.ca();

select is(pg_temp.sctx(pg_temp.a(), pg_temp.mid('atual'),
    $$ select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(s) k $$),
  'agentStyle,authorKind,channelId,hold,lastInboundAt,lastOutboundAt,protection,queuedAt,recentTexts,signatureName,status,teamWaitMinutes,timezone,typingIndicator',
  'send_context tem as chaves do contrato');
select is(pg_temp.sctx(pg_temp.a(), pg_temp.mid('atual'), $$ concat_ws('|', s ->> 'status', s ->> 'authorKind',
      s ->> 'channelId', s ->> 'timezone', s -> 'protection', s ->> 'lastInboundAt' is not null,
      (s ->> 'lastOutboundAt')::timestamptz = now() - interval '2 days') $$),
  'queued|automation|d5500000-0000-4000-8000-00000000000a|Europe/Lisbon|{}|t|t', 'valores, proteção vazia = {}');
select is(pg_temp.sctx(pg_temp.a(), pg_temp.mid('atual'), $$ s -> 'recentTexts' $$),
  '["lida", "entregue", "antiga"]',
  'recentTexts: só enviadas/entregues/lidas do mesmo canal, mais novas primeiro, sem a própria');
update public.channels set config = '{"protection":{"dailyCap":10}}' where id = pg_temp.ch('0a');
select is(pg_temp.sctx(pg_temp.a(), pg_temp.mid('atual'), $$ s #>> '{protection,dailyCap}' $$), '10',
  'protection vem da config do canal');
select is(pg_temp.val($$ select coalesce(public.send_context(pg_temp.b(), pg_temp.mid('atual'))::text, 'nulo') $$),
  'nulo', 'isolamento: B não lê a mensagem de A');
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text, status, idempotency_key)
values (pg_temp.b(), pg_temp.cb(), 'out', 'automation', 'só de B', 'draft', 'kb');
select is(pg_temp.val($$ select coalesce(public.send_context(pg_temp.a(), pg_temp.mid('kb'))::text, 'nulo') $$),
  'nulo', 'isolamento: A não lê a mensagem de B');
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text, status)
select pg_temp.a(), pg_temp.ca(), 'out', 'automation', 'n' || n, 'sent' from generate_series(1, 105) n;
select is(pg_temp.sctx(pg_temp.a(), pg_temp.mid('atual'), $$ jsonb_array_length(s -> 'recentTexts') $$), '100',
  'recentTexts para em 100');

-- ---------------------------------------------------------------------------
-- Aquecimento do número em reserve_send_slot (só iniciadas)
-- ---------------------------------------------------------------------------
-- p_days nulo = sem numberStartedOn. Devolve allowed|reason com p_used iniciadas já feitas hoje.
create function pg_temp.warm(p_days int, p_used int, p_cap int default 1000, p_warmed boolean default false,
  p_initiated boolean default true) returns text language plpgsql as $$
begin
  update public.channels set config = jsonb_build_object('protection', jsonb_strip_nulls(jsonb_build_object(
    'dailyCap', p_cap, 'warmedUp', p_warmed,
    'numberStartedOn', ((now() at time zone 'Europe/Lisbon')::date - p_days)::text)))
   where id = pg_temp.ch('0a');
  delete from app.channel_send_counters where channel_id = pg_temp.ch('0a');
  insert into app.channel_send_counters
    (channel_id, organization_id, day, initiated, total, hour_start, hour_count, last_sent_at)
  values (pg_temp.ch('0a'), pg_temp.a(), (now() at time zone 'Europe/Lisbon')::date, p_used, p_used,
    clock_timestamp() - interval '10 minutes', 1, clock_timestamp() - interval '10 minutes');
  return pg_temp.val(format($q$ select concat_ws('|', allowed, reason)
    from public.reserve_send_slot(%L, %L) $q$, pg_temp.ch('0a'), p_initiated));
end;
$$;
select is(pg_temp.warm(null, 19) || ' ' || pg_temp.warm(null, 20), 't|ok f|day_cap', 'sem data = idade 0: 20');
select is(pg_temp.warm(3, 19) || ' ' || pg_temp.warm(3, 20), 't|ok f|day_cap', 'até 3 dias: 20');
select is(pg_temp.warm(4, 49) || ' ' || pg_temp.warm(4, 50), 't|ok f|day_cap', '4 dias: 50');
select is(pg_temp.warm(7, 49) || ' ' || pg_temp.warm(7, 50), 't|ok f|day_cap', '7 dias: 50');
select is(pg_temp.warm(8, 99) || ' ' || pg_temp.warm(8, 100), 't|ok f|day_cap', '8 dias: 100');
select is(pg_temp.warm(14, 99) || ' ' || pg_temp.warm(14, 100), 't|ok f|day_cap', '14 dias: 100');
select is(pg_temp.warm(15, 199) || ' ' || pg_temp.warm(15, 200), 't|ok f|day_cap', '15 dias: 200');
select is(pg_temp.warm(30, 199) || ' ' || pg_temp.warm(30, 200), 't|ok f|day_cap', '30 dias: 200');
select is(pg_temp.warm(31, 200), 't|ok', 'depois de 30 dias: só o teto configurado');
select is(pg_temp.warm(0, 500, 1000, true), 't|ok', 'warmedUp: sem degrau');
select is(pg_temp.warm(0, 5, 5), 'f|day_cap', 'teto configurado menor que o degrau vale');
select is(pg_temp.warm(0, 500, 1000, false, false), 't|ok', 'resposta não paga o aquecimento');

-- ---------------------------------------------------------------------------
-- Ordem dentro da conversa: a mais nova não passa à frente de uma mais antiga à espera
-- ---------------------------------------------------------------------------
delete from app.jobs;
create function pg_temp.staff(p_key text) returns text language sql as $$
  select pg_temp.code(format(
    'select app.queue_outbound_message(%L, %L, %L, %L, %L, null, %L, %L)',
    pg_temp.a(), pg_temp.ca(), p_key, 'user', '55000000-0000-4000-8000-000000000001', p_key,
    'queued'))
$$;
-- Pega envios, devolve as chaves das mensagens pegas e dá-os por feitos.
create function pg_temp.next_out() returns text language plpgsql as $$
declare
  v text;
begin
  select coalesce(string_agg(m.idempotency_key, ',' order by m.idempotency_key), '') into v
    from public.claim_jobs('w550', array['send_message'], 10) c
    join public.messages m on m.id = (c.payload ->> 'messageId')::uuid;
  update app.jobs set status = 'done' where status = 'running';
  return v;
end;
$$;
create function pg_temp.defer(p_key text) returns text language sql as $$
  select pg_temp.set_job('send:' || pg_temp.mid(p_key), $q$ run_after = now() + interval '1 hour' $q$)
$$;
do $do$ begin
  perform pg_temp.out(pg_temp.a(), pg_temp.ca(), 'primeira', 'o1');
  perform pg_temp.out(pg_temp.a(), pg_temp.ca(), 'segunda', 'o2');
  perform pg_temp.defer('o1');
end $do$;
select is(pg_temp.next_out(), '', 'a mais nova espera a mais antiga da conversa, mesmo adiada');
do $do$ begin perform pg_temp.staff('u1'); end $do$;
select is(pg_temp.next_out(), 'u1', 'a equipe passa à frente de automática adiada');
do $do$ begin
  perform pg_temp.staff('u2');
  perform pg_temp.staff('u3');
  perform pg_temp.defer('u2');
end $do$;
select is(pg_temp.next_out(), '', 'entre mensagens da equipe a ordem também vale');

select * from finish();
rollback;
