-- Tarefa 2.8r: cerca do lease, recuo, falha terminal, espera sem gastar tentativa e o agendador
-- persistente (app.cron_jobs). Tudo em begin/rollback; UUIDs fixos (a626…/b626…). now() fica
-- parado na transação: o tempo é simulado mudando as datas como postgres.
begin;
select plan(46);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6260000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-626-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6260000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-626-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6260000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6260000-0000-4000-8000-00000000000b'::uuid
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
  return sqlstate;
end;
$$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.code(text) to authenticated;

insert into public.contacts (id, organization_id, display_name, address_kind, address)
values ('c6260000-0000-4000-8000-00000000000a', pg_temp.a(), 'Contato A', 'phone', '+351910000626'),
       ('c6260000-0000-4000-8000-00000000000b', pg_temp.b(), 'Contato B', 'phone', '+5511900000626');

-- Enfileira na clínica A e devolve o id.
create function pg_temp.enq(p_lane text, p_max int default 5, p_kind text default 'memory_compact')
returns bigint language plpgsql as $$
declare
  v bigint;
begin
  v := app.enqueue_job(pg_temp.a(), p_kind, p_lane, '{}', p_lane, now() - interval '1 minute');
  update app.jobs set max_attempts = p_max where id = v;
  return v;
end;
$$;
create function pg_temp.j(p_id bigint, p_expr text) returns text language sql as $$
  select pg_temp.val(format('select (%s)::text from app.jobs j where j.id = %s', p_expr, p_id))
$$;
-- "run_after é daqui a N segundos" (tolerância de 1 s).
create function pg_temp.secs(p_id bigint, p_secs int) returns text language sql as $$
  select pg_temp.j(p_id, format(
    'j.run_after between now() + make_interval(secs => %1$s - 1) and now() + make_interval(secs => %1$s + 1)',
    p_secs))
$$;
-- Pega o job da raia e devolve a marca da aquisição.
create temp table lease (lane text, id bigint, claimed_at text, created_at timestamptz);
create function pg_temp.claim(p_worker text) returns void language sql as $$
  delete from lease;
  insert into lease select j.lane_key, c.id, c.claimed_at, c.created_at
    from public.claim_jobs(p_worker, array['memory_compact', 'send_message'], 10) c
    join app.jobs j on j.id = c.id;
$$;

-- ---------------------------------------------------------------------------
-- Privilégios e esquema
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from unnest(array[
      'public.claim_jobs(text, text[], int)', 'public.complete_job(bigint, text, text)',
      'public.fail_job(bigint, text, int, text, text, boolean, text)',
      'public.extend_job_lock(bigint, text, text)',
      'public.schedule_cron(uuid, text, text, timestamptz, uuid, bigint, text, text, jsonb, int)',
      'public.cancel_contact_crons(uuid, uuid)', 'public.claim_due_cron(int)',
      'public.fire_cron(uuid, timestamptz)',
      'public.fail_cron(uuid, text, boolean, timestamptz)']) f
    join pg_proc p on p.oid = f::regprocedure
    where has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and p.prosecdef
      and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c
                   where c in ('search_path=""', 'search_path=')) $$),
  '9', 'as 9 funções: só service_role, security definer, search_path vazio');
select is(pg_temp.val($$ select string_agg(r, ',') from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_table_privilege(r, 'app.cron_jobs', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  null, 'anon, authenticated e service_role não têm privilégio em app.cron_jobs');
select is(pg_temp.val($$ select relrowsecurity::text from pg_class where oid = 'app.cron_jobs'::regclass $$),
  'true', 'app.cron_jobs com RLS ligada');

set local role authenticated;
select is(pg_temp.code($$ select count(*) from app.cron_jobs $$), '42501',
  'authenticated não lê app.cron_jobs');
select is(pg_temp.code($$ select * from public.claim_due_cron(1) $$), '42501',
  'authenticated não pega agendamentos');
select is(pg_temp.code($$ select public.schedule_cron(pg_temp.a(), 'at', 'followup_step', now()) $$),
  '42501', 'authenticated não agenda');
reset role;

-- ---------------------------------------------------------------------------
-- Cerca do lease: o job repego não é fechado pelo primeiro dono
-- ---------------------------------------------------------------------------
select set_config('t.f', pg_temp.enq('cerca')::text, true);
do $do$ begin perform pg_temp.claim('w1'); end $do$;
select is((select count(*)::text from lease where claimed_at is not null and created_at is not null),
  '1', 'claim_jobs devolve a marca da aquisição e a criação do job');
select set_config('t.c1', (select claimed_at from lease), true);
update app.jobs set locked_until = now() - interval '1 second'
 where id = current_setting('t.f')::bigint;
do $do$ begin perform pg_temp.claim('w1'); end $do$;
select set_config('t.c2', (select claimed_at from lease), true);
select isnt(current_setting('t.c2'), current_setting('t.c1'), 'repego: outra aquisição');

select is(public.extend_job_lock(current_setting('t.f')::bigint, 'w1', current_setting('t.c1')),
  false, 'a aquisição antiga não renova (mesmo worker, outra marca)');
do $do$ begin
  perform public.complete_job(current_setting('t.f')::bigint, 'w1', current_setting('t.c1'));
  perform public.fail_job(current_setting('t.f')::bigint, 'x', null, 'w1', current_setting('t.c1'));
  perform public.complete_job(current_setting('t.f')::bigint, 'w2', current_setting('t.c2'));
end $do$;
select is(pg_temp.j(current_setting('t.f')::bigint, $$ concat_ws('|', status, last_error) $$),
  'running', 'aquisição antiga ou outro worker não fecha nem falha o job');
select is(public.extend_job_lock(current_setting('t.f')::bigint, 'w1', current_setting('t.c2')),
  true, 'a aquisição atual renova');
do $do$ begin
  perform public.complete_job(current_setting('t.f')::bigint, 'w1', current_setting('t.c2'));
end $do$;
select is(pg_temp.j(current_setting('t.f')::bigint, 'status'), 'done', 'a aquisição atual fecha');

-- ---------------------------------------------------------------------------
-- Recuo entre tentativas e falha terminal
-- ---------------------------------------------------------------------------
create function pg_temp.backoff(p_attempts int) returns text language plpgsql as $$
declare
  v bigint;
begin
  v := pg_temp.enq('recuo' || p_attempts, 20);
  update app.jobs set status = 'running', attempts = p_attempts where id = v;
  perform public.fail_job(v, 'boom', null);
  return (select ceil(extract(epoch from (run_after - now())))::text from app.jobs where id = v);
end;
$$;
select is(pg_temp.backoff(1), '10', 'recuo: 1.ª falha espera 10 s');
select is(pg_temp.backoff(2), '20', 'recuo: 2.ª falha espera 20 s');
select is(pg_temp.backoff(4), '80', 'recuo: 4.ª falha espera 80 s');
select is(pg_temp.backoff(9), '120', 'recuo: teto de 120 s');

select set_config('t.t', pg_temp.enq('terminal')::text, true);
do $do$ begin
  update app.jobs set status = 'running', attempts = 1 where id = current_setting('t.t')::bigint;
  perform public.fail_job(current_setting('t.t')::bigint, 'boom', null, null, null, true);
end $do$;
select is(pg_temp.j(current_setting('t.t')::bigint, $$ concat_ws('|', status, last_error) $$),
  'dead|boom', 'terminal morre na primeira tentativa');

select set_config('t.w', pg_temp.enq('saldo')::text, true);
do $do$ begin
  update app.jobs set status = 'running', attempts = 5 where id = current_setting('t.w')::bigint;
  perform public.fail_job(current_setting('t.w')::bigint, null, 120, null, null, false,
                          'waiting_credit');
end $do$;
select is(pg_temp.j(current_setting('t.w')::bigint,
    $$ concat_ws('|', status, attempts, last_error) $$),
  'queued|4|waiting_credit', 'espera: volta à fila sem gastar a tentativa e com o motivo');
select is(pg_temp.secs(current_setting('t.w')::bigint, 120), 'true', 'espera o prazo pedido');

-- ---------------------------------------------------------------------------
-- Agendador: o que se recusa na criação
-- ---------------------------------------------------------------------------
select is(pg_temp.code($$ select public.schedule_cron(pg_temp.a(), 'at', 'qualquer', now()) $$),
  '23514', 'job_kind fora da lista');
select is(pg_temp.code($$ select public.schedule_cron(pg_temp.a(), 'at', 'followup_step', now(),
    'c6260000-0000-4000-8000-00000000000b') $$), '23503', 'contato de outra clínica');
select is(pg_temp.code($$ select public.schedule_cron(pg_temp.a(), 'cron', 'followup_step', now(),
    null, null, '0 9 * * *', 'Marte/Olimpo') $$), '22023', 'fuso inválido');
select is(pg_temp.code($$ select public.schedule_cron(pg_temp.a(), 'cron', 'followup_step', now(),
    null, null, 'todo dia') $$), '23514', 'expressão sem 5 campos');
select is(pg_temp.code($$ select public.schedule_cron(pg_temp.a(), 'at', 'followup_step', now(),
    null, null, null, 'UTC',
    '{"organization_id":"b6260000-0000-4000-8000-00000000000b"}') $$), '23514',
  'payload não leva clínica');
select is(pg_temp.code($$ select public.schedule_cron(pg_temp.a(), 'at', 'followup_step', now(),
    null, null, null, 'UTC', jsonb_build_object('t', repeat(md5(random()::text), 1000))) $$), '23514',
  'payload acima do teto');

-- ---------------------------------------------------------------------------
-- Disparo: um só, com a clínica da linha
-- ---------------------------------------------------------------------------
select set_config('t.at', public.schedule_cron(pg_temp.a(), 'at', 'followup_step',
  now() - interval '1 minute', 'c6260000-0000-4000-8000-00000000000a', null, null, 'UTC',
  '{"x":1}')::text, true);
select set_config('t.ev', public.schedule_cron(pg_temp.b(), 'every', 'followup_step',
  now() - interval '1 minute', null, 3600000)::text, true);
select is((select count(*)::text from public.claim_due_cron(10)), '2', 'pega os vencidos');
select is((select count(*)::text from public.claim_due_cron(10)), '0',
  'o segundo laço não pega os mesmos');

-- Erro no meio: nada enfileirado, o agendamento fica como estava.
select is(pg_temp.code(format('select public.fire_cron(%L, null)', current_setting('t.ev'))),
  '22023', 'recorrente sem próximo disparo é recusado');
select is((select count(*)::text from app.jobs where organization_id = pg_temp.b()), '0',
  'a falha desfaz o enfileiramento (mesmo commit)');

select is(public.fire_cron(current_setting('t.at')::uuid, null), 'fired', 'dispara');
select is(public.fire_cron(current_setting('t.at')::uuid, null), 'stale', 'não dispara duas vezes');
select is((select string_agg(concat_ws('|', organization_id = pg_temp.a(), kind, payload ->> 'x',
      lane_key = 'contact:c6260000-0000-4000-8000-00000000000a'), ',')
    from app.jobs where dedup_key like 'cron:' || current_setting('t.at') || ':%'),
  't|followup_step|1|t', 'um job só, na clínica e na raia do agendamento');
select is((select concat_ws('|', enabled, claimed_until is null) from app.cron_jobs
    where id = current_setting('t.at')::uuid), 'f|t', 'o disparo único desliga');

select is(public.fire_cron(current_setting('t.ev')::uuid, now() + interval '1 hour'), 'fired',
  'recorrente dispara');
select is((select concat_ws('|', enabled, next_run_at = now() + interval '1 hour', attempts)
    from app.cron_jobs where id = current_setting('t.ev')::uuid), 't|t|0', 'e reagenda');

-- Clínica suspensa: avança sem enfileirar.
select set_config('t.s', public.schedule_cron(pg_temp.b(), 'every', 'auto_message_scan',
  now() - interval '1 minute', null, 3600000)::text, true);
update public.organizations set status = 'suspended' where id = pg_temp.b();
do $do$ begin perform public.claim_due_cron(10); end $do$;
select is(public.fire_cron(current_setting('t.s')::uuid, now() + interval '1 hour'), 'skipped',
  'clínica suspensa é pulada');
select is((select count(*)::text from app.jobs where kind = 'auto_message_scan'
    and organization_id = pg_temp.b()), '0', 'sem job para clínica suspensa');

-- ---------------------------------------------------------------------------
-- Falha do disparo, cancelamento e limite por volta
-- ---------------------------------------------------------------------------
select set_config('t.r', public.schedule_cron(pg_temp.a(), 'every', 'followup_step',
  now() - interval '1 minute', null, 60000, null, 'UTC', '{}', 2)::text, true);
select set_config('t.p', public.schedule_cron(pg_temp.a(), 'every', 'followup_step',
  now() - interval '1 minute', null, 60000)::text, true);
do $do$ begin perform public.claim_due_cron(10); end $do$;
select is(public.fail_cron(current_setting('t.p')::uuid, '23514', true, now()), 'disabled',
  'falha permanente desliga');
select is(public.fail_cron(current_setting('t.r')::uuid, '08006', false,
  now() + interval '30 seconds'), 'retried', 'falha transitória reagenda');
update app.cron_jobs set next_run_at = now() - interval '1 second'
 where id = current_setting('t.r')::uuid;
do $do$ begin perform public.claim_due_cron(10); end $do$;
select is(public.fail_cron(current_setting('t.r')::uuid, '08006', false, now()), 'disabled',
  'tentativas esgotadas desligam');

do $do$ begin
  perform public.schedule_cron(pg_temp.a(), 'at', 'followup_step', now() + interval '1 day',
    'c6260000-0000-4000-8000-00000000000a');
end $do$;
select is(concat_ws('|',
    public.cancel_contact_crons(pg_temp.b(), 'c6260000-0000-4000-8000-00000000000a'),
    public.cancel_contact_crons(pg_temp.a(), 'c6260000-0000-4000-8000-00000000000a')),
  '0|1', 'cancela só o contato da própria clínica');

do $do$ begin
  for i in 1..50 loop
    perform public.schedule_cron(pg_temp.a(), 'at', 'followup_step', now() - interval '1 hour');
  end loop;
end $do$;
select is((select count(*)::text from public.claim_due_cron(20)), '20',
  'muitos vencidos: no máximo o limite por volta');

-- Aviso de sem saldo (e-mail): outro aviso do mesmo dia não pode engolir o de falta de saldo.
create function pg_temp.nota(p_reason text) returns text language sql as $$
  select public.ai_note_fallback(pg_temp.a(), 'own', p_reason, null) ->> 'first_today'
$$;
select is(concat_ws('|', pg_temp.nota('timeout'), pg_temp.nota('no_credit'),
    pg_temp.nota('no_credit')), 'true|true|false',
  'sem saldo depois de outro aviso no dia ainda manda e-mail, e só uma vez');
select is(concat_ws('|', pg_temp.nota('timeout'), pg_temp.nota('server_error')), 'false|false',
  'os outros motivos seguem um por dia');

-- Chaves do agendamento não mudam depois de criado.
select is(pg_temp.code($$ update app.cron_jobs set organization_id = pg_temp.b()
    where organization_id = pg_temp.a() $$), 'P0L02', 'agendamento não muda de clínica');
select is(pg_temp.code($$ update app.cron_jobs set job_kind = 'send_message'
    where organization_id = pg_temp.a() $$), 'P0L02', 'agendamento não muda de tipo de job');

select * from finish();
rollback;
