-- Tarefa 2.8 (Onda 2): fila durável por conversa, gatilhos de mensagem e aquecimento no ritmo.
--
--  - app.jobs: uma linha por trabalho. A organização é a da linha, nunca a do payload.
--  - Uma "raia" (lane_key) só tem um job 'running' por vez (índice único parcial).
--  - Mesmo dedup_key ainda 'queued' = agrupamento: empurra o run_after até o teto.
--  - Job cuja trava venceu depois de começar a enviar nunca é repetido (nada de envio em dobro).

-- O worker anota no registro de atividades se a IA podia responder.
alter table app.audit_log drop constraint audit_log_action_check;
alter table app.audit_log add constraint audit_log_action_check
  check (action in ('insert', 'update', 'delete', 'read', 'login', 'logout', 'login_failed',
                    'export', 'print', 'password_reset_requested', 'password_changed',
                    'invite_accepted', 'session_ended', 'login_failed_flood',
                    'channel_unknown_format', 'agent_turn_checked'));

create table app.jobs (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in (
    'agent_turn', 'send_message', 'memory_compact', 'kb_index', 'auto_message_scan',
    'auto_message', 'followup_step', 'followup_scan', 'channel_health', 'auto_return')),
  lane_key text not null check (char_length(lane_key) between 1 and 200),
  payload jsonb not null default '{}'
    check (jsonb_typeof(payload) = 'object' and not payload ? 'organization_id'),
  dedup_key text check (char_length(dedup_key) between 1 and 200),
  run_after timestamptz not null default now(),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'done', 'failed', 'dead', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  locked_by text,
  locked_until timestamptz,
  last_error text check (char_length(last_error) <= 300),
  effect_started_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

comment on table app.jobs is
  'Fila de trabalho do worker. Sem auditoria (volume); sem texto de paciente.';

-- Só 'queued': o que chega durante um turno vira job novo, que espera a raia (ER-15).
create unique index jobs_dedup_queued_uq on app.jobs (organization_id, dedup_key)
  where status = 'queued';
create unique index jobs_lane_running_uq on app.jobs (organization_id, lane_key)
  where status = 'running';
create index jobs_queued_idx on app.jobs (run_after, id) where status = 'queued';

create trigger zz_guard_immutable_keys
  before update on app.jobs
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'kind', 'lane_key', 'dedup_key');

alter table app.jobs enable row level security;
revoke all on table app.jobs from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enfileirar (só o banco chama: gatilhos e funções do dono)
-- ---------------------------------------------------------------------------
create function app.enqueue_job(
  p_org uuid,
  p_kind text,
  p_lane text,
  p_payload jsonb,
  p_dedup text default null,
  p_run_after timestamptz default now(),
  p_max_wait interval default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  -- Job adiado ou em nova tentativa (attempts > 0) não pega carona: fica como está.
  insert into app.jobs as j (organization_id, kind, lane_key, payload, dedup_key, run_after)
  values (p_org, p_kind, p_lane, coalesce(p_payload, '{}'), p_dedup, coalesce(p_run_after, now()))
  on conflict (organization_id, dedup_key) where status = 'queued' do update
    set run_after = case when j.attempts = 0
                         then least(excluded.run_after, j.created_at + p_max_wait)
                         else j.run_after end
  returning j.id into v_id;
  perform pg_notify('app_jobs', p_kind);
  return v_id;
end;
$$;
revoke all on function app.enqueue_job(uuid, text, text, jsonb, text, timestamptz, interval)
  from public, anon, authenticated, service_role;

-- Volta um job 'running' para a fila. Se já nasceu outro igual na fila, este sai de cena.
create function app.requeue_job(p_id bigint, p_run_after timestamptz, p_attempts integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.jobs set status = 'queued', run_after = p_run_after, attempts = p_attempts,
    locked_by = null, locked_until = null, effect_started_at = null
   where id = p_id and status = 'running';
exception when unique_violation then
  update app.jobs set status = 'cancelled', finished_at = now(), locked_by = null,
    locked_until = null
   where id = p_id and status = 'running';
end;
$$;
revoke all on function app.requeue_job(bigint, timestamptz, integer)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Worker (só service_role)
-- ---------------------------------------------------------------------------
create function public.claim_jobs(p_worker text, p_kinds text[], p_limit integer)
returns table (id bigint, organization_id uuid, kind text, payload jsonb, attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v record;
  v_job bigint;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  -- Travas vencidas (worker caiu). Quem já tinha começado a enviar morre: não repete.
  for v in
    select j.id, j.organization_id, j.kind, j.payload, j.attempts, j.max_attempts,
           j.effect_started_at
      from app.jobs j
     where j.status = 'running' and j.locked_until < now()
     for update skip locked
  loop
    if v.effect_started_at is not null or v.attempts >= v.max_attempts then
      update app.jobs j set status = 'dead', finished_at = now(), locked_by = null,
        locked_until = null,
        last_error = case when v.effect_started_at is null then 'lock_expired'
                          else 'interrupted' end
       where j.id = v.id;
      if v.kind = 'send_message' then
        perform app.apply_outbound_result(m.id, 'failed', null, 'send_interrupted')
           from public.messages m
          where m.id = (v.payload ->> 'messageId')::uuid
            and m.organization_id = v.organization_id and m.status = 'queued';
      end if;
    else
      perform app.requeue_job(v.id, now(), v.attempts);
    end if;
  end loop;

  -- Duas etapas: um candidato por raia, depois a trava linha a linha.
  for v in
    select c.id from (
      select distinct on (j.organization_id, j.lane_key) j.id, j.run_after
        from app.jobs j
       where j.status = 'queued' and j.run_after <= now() and j.kind = any (p_kinds)
         and not exists (select 1 from app.jobs r
                          where r.organization_id = j.organization_id
                            and r.lane_key = j.lane_key and r.status = 'running')
         -- Ordem da conversa: um envio não passa à frente de outro mais antigo ainda na fila
         -- (adiado ou a repetir). Exceção: a equipe passa à frente de IA e automáticas, que
         -- podem estar à espera da janela de horário.
         and not (j.kind = 'send_message' and exists (
           select 1
             from app.jobs o
             join public.messages om on om.id = (o.payload ->> 'messageId')::uuid
                                    and om.organization_id = o.organization_id
             join public.messages nm on nm.id = (j.payload ->> 'messageId')::uuid
                                    and nm.organization_id = j.organization_id
            where o.organization_id = j.organization_id and o.lane_key = j.lane_key
              and o.kind = 'send_message' and o.status = 'queued' and o.id < j.id
              and not (nm.author_kind = 'user' and om.author_kind <> 'user')))
       order by j.organization_id, j.lane_key, j.run_after, j.id
    ) c
    order by c.run_after, c.id
    limit greatest(p_limit, 0)
  loop
    select j.id into v_job from app.jobs j
     where j.id = v.id and j.status = 'queued'
     for update skip locked;
    continue when not found;
    begin
      return query
        update app.jobs j set status = 'running', attempts = j.attempts + 1,
          locked_by = left(p_worker, 100), locked_until = now() + interval '2 minutes'
         where j.id = v_job
        returning j.id, j.organization_id, j.kind, j.payload, j.attempts;
    exception when unique_violation then
      null; -- outro worker pegou a raia no mesmo instante
    end;
  end loop;
end;
$$;

create function public.complete_job(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update app.jobs set status = 'done', finished_at = now(), locked_by = null, locked_until = null
   where id = p_id and status = 'running';
end;
$$;

-- p_error nulo = adiamento (ritmo, horário): a tentativa não conta.
create function public.fail_job(p_id bigint, p_error text, p_retry_in integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
  v_max integer;
  v_kind text;
  v_org uuid;
  v_payload jsonb;
  v_effect timestamptz;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select j.attempts, j.max_attempts, j.kind, j.organization_id, j.payload, j.effect_started_at
    into v_attempts, v_max, v_kind, v_org, v_payload, v_effect
    from app.jobs j where j.id = p_id and j.status = 'running'
     for update;
  if not found then
    return;
  end if;

  if p_error is null then
    perform app.requeue_job(p_id, now() + make_interval(secs => greatest(coalesce(p_retry_in, 30), 1)),
                            greatest(v_attempts - 1, 0));
    return;
  end if;

  update app.jobs set last_error = left(p_error, 300) where id = p_id;
  -- Já tinha começado a enviar: repetir mandaria a mesma mensagem outra vez.
  if v_attempts >= v_max or v_effect is not null then
    update app.jobs set status = 'dead', finished_at = now(), locked_by = null, locked_until = null
     where id = p_id;
    -- Nada termina em silêncio: a mensagem que não saiu aparece como falhada.
    if v_kind = 'send_message' then
      perform app.apply_outbound_result(m.id, 'failed', null,
                case when v_effect is null then 'send_failed' else 'send_interrupted' end)
         from public.messages m
        where m.id = (v_payload ->> 'messageId')::uuid and m.organization_id = v_org
          and m.status = 'queued';
    end if;
  else
    perform app.requeue_job(p_id, now() + make_interval(secs => greatest(coalesce(p_retry_in, 30), 1)),
                            v_attempts);
  end if;
end;
$$;

create function public.extend_job_lock(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update app.jobs set locked_until = now() + interval '2 minutes'
   where id = p_id and status = 'running';
end;
$$;

-- Marca que o envio começou: dali em diante o job não é repetido se o worker cair.
-- Falso = já estava marcado (o mesmo job entregue duas vezes depois de a trava vencer).
create function public.begin_job_effect(p_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update app.jobs set effect_started_at = now()
   where id = p_id and status = 'running' and effect_started_at is null;
  return found;
end;
$$;

create function public.next_job_delay(p_kinds text[])
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return (
    select greatest(ceil(extract(epoch from (min(j.run_after) - now()))), 0)::integer
      from app.jobs j
     where j.status = 'queued' and j.kind = any (p_kinds)
    having count(*) > 0
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Leituras dos handlers. p_org é a clínica da linha do job.
-- ---------------------------------------------------------------------------
create function public.turn_snapshot(p_org uuid, p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return (
    select jsonb_build_object(
      'orgStatus', o.status,
      'aiModule', exists (select 1 from public.org_modules om
                           where om.organization_id = o.id and om.module_key = 'ai_agent'
                             and om.enabled),
      'channelStatus', c.status,
      'onlyHuman', ct.only_human,
      'optedOut', ct.opt_out_ai_at is not null,
      'internal', ct.is_internal,
      'aiPausedUntil', v.ai_paused_until,
      'aiPausedIndefinitely', v.ai_paused_indefinitely,
      'handoffAt', v.handoff_at,
      'assignedUserId', v.assigned_user_id,
      'timezone', o.timezone,
      'country', o.country,
      'hours', coalesce((select jsonb_agg(jsonb_build_object(
                   'weekday', h.weekday, 'is_open', h.is_open,
                   'opens_at', h.opens_at, 'closes_at', h.closes_at) order by h.weekday)
                   from public.business_hours h where h.organization_id = o.id), '[]'),
      'holidays', coalesce((select jsonb_agg(jsonb_build_object(
                   'kind', y.kind, 'holiday_key', y.holiday_key, 'name', y.name,
                   'month', y.month, 'day', y.day))
                   from public.clinic_holidays y where y.organization_id = o.id), '[]'),
      -- A opção "não atender em feriado" nasce com a configuração do agente (2.10).
      'skipHolidays', false)
      from public.conversations v
      join public.organizations o on o.id = v.organization_id
      join public.channels c on c.id = v.channel_id and c.organization_id = v.organization_id
      join public.contacts ct on ct.id = v.contact_id and ct.organization_id = v.organization_id
     where v.id = p_conversation_id and v.organization_id = p_org
  );
end;
$$;

create function public.record_turn_check(p_job_id bigint, p_eligible boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_conv text;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select j.organization_id, j.payload ->> 'conversationId' into v_org, v_conv
    from app.jobs j where j.id = p_job_id and j.kind = 'agent_turn';
  if not found then
    return;
  end if;
  perform app.log_event(v_org, 'agent_turn_checked', 'conversation', v_conv, null,
                        jsonb_build_object('eligible', p_eligible, 'reason', left(p_reason, 40)));
end;
$$;

create function public.send_context(p_org uuid, p_message_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return (
    select jsonb_build_object(
      'status', m.status,
      'authorKind', m.author_kind,
      'channelId', v.channel_id,
      'timezone', o.timezone,
      'protection', coalesce(c.config -> 'protection', '{}'),
      'lastInboundAt', v.last_inbound_at,
      'lastOutboundAt', v.last_outbound_at,
      'recentTexts', coalesce((
        select jsonb_agg(r.message_text order by r.sent_at desc)
          from (select x.message_text, x.sent_at
                  from public.messages x
                  join public.conversations xv
                    on xv.id = x.conversation_id and xv.organization_id = x.organization_id
                 where x.organization_id = p_org and xv.channel_id = v.channel_id
                   and x.direction = 'out' and x.status in ('sent', 'delivered', 'read')
                   and x.id <> m.id and x.message_text is not null
                 order by x.sent_at desc
                 limit 100) r), '[]'))
      from public.messages m
      join public.conversations v
        on v.id = m.conversation_id and v.organization_id = m.organization_id
      join public.channels c on c.id = v.channel_id and c.organization_id = v.organization_id
      join public.organizations o on o.id = v.organization_id
     where m.id = p_message_id and m.organization_id = p_org and m.direction = 'out'
  );
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.claim_jobs(text, text[], integer)', 'public.complete_job(bigint)',
    'public.fail_job(bigint, text, integer)', 'public.extend_job_lock(bigint)',
    'public.begin_job_effect(bigint)', 'public.next_job_delay(text[])',
    'public.turn_snapshot(uuid, uuid)', 'public.record_turn_check(bigint, boolean, text)',
    'public.send_context(uuid, uuid)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Gatilhos de mensagem: quem chega vira turno; quem sai vira envio.
-- ---------------------------------------------------------------------------
create function app.enqueue_message_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.direction = 'in' and new.author_kind = 'contact' then
    -- Espera 8 s depois de cada bolha, no máximo 45 s desde a primeira (ER-14). A 2.10 configura.
    perform app.enqueue_job(
      new.organization_id, 'agent_turn', 'conv:' || new.conversation_id,
      jsonb_build_object('conversationId', new.conversation_id, 'triggerMessageId', new.id),
      'turn:' || new.conversation_id, now() + interval '8 seconds', interval '45 seconds');
  elsif new.direction = 'out' and new.status = 'queued' then
    perform app.enqueue_job(
      new.organization_id, 'send_message', 'conv:' || new.conversation_id,
      jsonb_build_object('messageId', new.id), 'send:' || new.id);
  end if;
  return null;
end;
$$;
revoke all on function app.enqueue_message_job()
  from public, anon, authenticated, service_role;

create trigger messages_enqueue_job
  after insert on public.messages
  for each row execute function app.enqueue_message_job();

-- ---------------------------------------------------------------------------
-- Ritmo: igual à 2.2b, mais o aquecimento do número no teto de conversas começadas por dia
-- (mesma curva de lib/channels/pacing.ts › warmupCap).
-- ---------------------------------------------------------------------------
create function app.warmup_daily_cap(p_protection jsonb, p_today date, p_cap numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when coalesce((p_protection ->> 'warmedUp')::boolean, false) then p_cap
    else least(p_cap,
      case when a.age <= 3 then 20 when a.age <= 7 then 50 when a.age <= 14 then 100
           when a.age <= 30 then 200 else p_cap end)
    end
    from (select coalesce(p_today - (p_protection ->> 'numberStartedOn')::date, 0) as age) a
$$;
revoke all on function app.warmup_daily_cap(jsonb, date, numeric)
  from public, anon, authenticated, service_role;

create or replace function public.reserve_send_slot(p_channel_id uuid, p_initiated boolean)
returns table (allowed boolean, wait_seconds int, reason text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_status text;
  v_paused timestamptz;
  v_tz text;
  v_pacing jsonb;
  v_protection jsonb;
  v_pause_end timestamptz;
  v_now timestamptz;
  v_day date;
  v_last timestamptz;
  v_gap_ms numeric;
  v_hour_start timestamptz;
  v_hour_count int;
  v_initiated int;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select c.organization_id, c.status, c.paused_at, o.timezone,
         '{"replyGapMs":1200,"replyJitterMs":800,"initiatedGapSeconds":5,"maxPerHour":120,"maxInitiatedPerDay":50}'::jsonb
           || coalesce(c.config -> 'pacing', '{}'::jsonb),
         coalesce(c.config -> 'protection', '{}'::jsonb)
    into v_org, v_status, v_paused, v_tz, v_pacing, v_protection
    from public.channels c
    join public.organizations o on o.id = c.organization_id
   where c.id = p_channel_id;
  if not found or v_status = 'disabled' then
    return query select false, 0, 'unavailable'::text;
    return;
  end if;
  if v_paused is not null then
    return query select false, 60, 'paused'::text;
    return;
  end if;
  v_now := clock_timestamp();
  select max(p.ends_at) into v_pause_end from public.channel_pauses p
   where p.organization_id = v_org and p.cancelled_at is null
     and p.starts_at <= v_now and p.ends_at > v_now;
  if v_pause_end is not null then
    return query select false, ceil(extract(epoch from (v_pause_end - v_now)))::int, 'paused'::text;
    return;
  end if;

  -- Só as chaves presentes na proteção sobrepõem o ritmo; iniciada nunca abaixo de 5 s.
  v_pacing := v_pacing || jsonb_strip_nulls(jsonb_build_object(
    'replyGapMs', (v_protection ->> 'minGapSeconds')::numeric * 1000,
    'replyJitterMs', (v_protection ->> 'jitterSeconds')::numeric * 1000,
    'initiatedGapSeconds', case when v_protection ? 'minGapSeconds'
                                then greatest(5, (v_protection ->> 'minGapSeconds')::numeric) end,
    'maxPerHour', v_protection -> 'maxPerHour',
    'maxInitiatedPerDay', v_protection -> 'dailyCap'));

  -- A linha do dia é a trava do canal: quem chega junto espera aqui.
  v_day := (clock_timestamp() at time zone v_tz)::date;
  v_pacing := v_pacing || jsonb_build_object('maxInitiatedPerDay',
    app.warmup_daily_cap(v_protection, v_day, (v_pacing ->> 'maxInitiatedPerDay')::numeric));
  insert into app.channel_send_counters (channel_id, organization_id, day)
  values (p_channel_id, v_org, v_day)
  on conflict (channel_id, day) do nothing;
  select k.initiated into v_initiated from app.channel_send_counters k
   where k.channel_id = p_channel_id and k.day = v_day
   for update;
  v_now := clock_timestamp();

  -- Intervalo desde o último envio, de qualquer dia.
  select max(k.last_sent_at) into v_last from app.channel_send_counters k
   where k.channel_id = p_channel_id;
  v_gap_ms := case when p_initiated then (v_pacing ->> 'initiatedGapSeconds')::numeric * 1000
                   else (v_pacing ->> 'replyGapMs')::numeric
                        + random()::numeric * (v_pacing ->> 'replyJitterMs')::numeric
              end - extract(epoch from (v_now - v_last)) * 1000;
  if v_last is not null and v_gap_ms > 0 then
    return query select false, ceil(v_gap_ms / 1000)::int, 'gap'::text;
    return;
  end if;

  -- Janela de 1 h: a mais nova vale, mesmo que tenha começado ontem.
  select k.hour_start, k.hour_count into v_hour_start, v_hour_count
    from app.channel_send_counters k
   where k.channel_id = p_channel_id and k.hour_start is not null
   order by k.hour_start desc
   limit 1;
  if v_hour_start is null or v_now >= v_hour_start + interval '1 hour' then
    v_hour_start := v_now;
    v_hour_count := 0;
  end if;
  if v_hour_count >= (v_pacing ->> 'maxPerHour')::numeric then
    return query select false,
      ceil(extract(epoch from (v_hour_start + interval '1 hour' - v_now)))::int, 'hour_cap'::text;
    return;
  end if;

  -- Teto do dia: só para conversa iniciada pela clínica; resposta não paga.
  if p_initiated and v_initiated >= (v_pacing ->> 'maxInitiatedPerDay')::numeric then
    return query select false,
      ceil(extract(epoch from ((v_day + 1)::timestamp at time zone v_tz) - v_now))::int,
      'day_cap'::text;
    return;
  end if;

  update app.channel_send_counters k set
    total = k.total + 1,
    initiated = k.initiated + case when p_initiated then 1 else 0 end,
    hour_start = v_hour_start,
    hour_count = v_hour_count + 1,
    last_sent_at = v_now
   where k.channel_id = p_channel_id and k.day = v_day;
  return query select true, 0, 'ok'::text;
end;
$$;
revoke all on function public.reserve_send_slot(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_send_slot(uuid, boolean) to service_role;
