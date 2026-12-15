-- Tarefa 2.8r (Onda 2): conserto da fila, porte do que faltou do Deskcomm (docs/porte/2.8r.md).
--
--  - Cerca do lease: fechar e renovar um job só vale para a MESMA aquisição (quem pegou e quando).
--    Job repego depois de a trava vencer não é fechado pelo primeiro dono (queue.ts, completeJob).
--  - Recuo exponencial entre tentativas (10 s a 120 s) e falha terminal direto para 'dead'.
--  - app.cron_jobs: agendador persistente (0050). Dispara um agendamento por vez: enfileira e
--    reagenda no mesmo commit.

alter table app.jobs add column claimed_at timestamptz;

comment on column app.jobs.claimed_at is
  'Instante da aquisição atual. Com locked_by, é a cerca do lease (2.8r).';

drop function public.claim_jobs(text, text[], integer);
drop function public.complete_job(bigint);
drop function public.fail_job(bigint, text, integer);
drop function public.extend_job_lock(bigint);

create function public.claim_jobs(p_worker text, p_kinds text[], p_limit integer)
returns table (
  id bigint, organization_id uuid, kind text, payload jsonb, attempts integer,
  claimed_at text, created_at timestamptz
)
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
          locked_by = left(p_worker, 100), locked_until = now() + interval '2 minutes',
          claimed_at = clock_timestamp()
         where j.id = v_job
        returning j.id, j.organization_id, j.kind, j.payload, j.attempts,
                  j.claimed_at::text, j.created_at;
    exception when unique_violation then
      null; -- outro worker pegou a raia no mesmo instante
    end;
  end loop;
end;
$$;

-- p_worker e p_claimed_at preenchidos (o worker sempre manda): só a mesma aquisição fecha.
create function public.complete_job(
  p_id bigint, p_worker text default null, p_claimed_at text default null
)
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
   where id = p_id and status = 'running'
     and (p_worker is null or locked_by = left(p_worker, 100))
     and (p_claimed_at is null or claimed_at = p_claimed_at::timestamptz);
end;
$$;

-- p_error nulo = adiamento (ritmo, horário, espera de saldo): a tentativa não conta.
-- p_retry_in nulo com erro = recuo do failJob do Deskcomm: 10, 20, 40, 80, teto 120 s.
create function public.fail_job(
  p_id bigint, p_error text, p_retry_in integer,
  p_worker text default null, p_claimed_at text default null,
  p_terminal boolean default false, p_wait_reason text default null
)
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
    from app.jobs j
   where j.id = p_id and j.status = 'running'
     and (p_worker is null or j.locked_by = left(p_worker, 100))
     and (p_claimed_at is null or j.claimed_at = p_claimed_at::timestamptz)
     for update;
  if not found then
    return;
  end if;

  if p_error is null then
    if p_wait_reason is not null then
      update app.jobs set last_error = left(p_wait_reason, 300) where id = p_id;
    end if;
    perform app.requeue_job(p_id, now() + make_interval(secs => greatest(coalesce(p_retry_in, 30), 1)),
                            greatest(v_attempts - 1, 0));
    return;
  end if;

  update app.jobs set last_error = left(p_error, 300) where id = p_id;
  -- Já tinha começado a enviar: repetir mandaria a mesma mensagem outra vez.
  if p_terminal or v_attempts >= v_max or v_effect is not null then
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
    perform app.requeue_job(p_id, now() + make_interval(secs => greatest(
              coalesce(p_retry_in, least(10 * 2 ^ greatest(v_attempts - 1, 0), 120)), 1)),
            v_attempts);
  end if;
end;
$$;

-- Falso = o job já não é desta aquisição: quem renova para de bater (lease-vivo).
create function public.extend_job_lock(
  p_id bigint, p_worker text default null, p_claimed_at text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update app.jobs set locked_until = now() + interval '2 minutes'
   where id = p_id and status = 'running'
     and (p_worker is null or locked_by = left(p_worker, 100))
     and (p_claimed_at is null or claimed_at = p_claimed_at::timestamptz);
  return found;
end;
$$;

-- ---------------------------------------------------------------------------
-- Agendador persistente
-- ---------------------------------------------------------------------------
create table app.cron_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contact_id uuid,
  kind text not null check (kind in ('at', 'every', 'cron')),
  interval_ms bigint check (interval_ms >= 60000),
  cron_expr text check (char_length(cron_expr) <= 100 and cron_expr ~ '^\s*\S+(\s+\S+){4}\s*$'),
  tz text not null default 'UTC' check (char_length(tz) <= 64),
  job_kind text not null check (job_kind in (
    'agent_turn', 'send_message', 'memory_compact', 'kb_index', 'auto_message_scan',
    'auto_message', 'followup_step', 'followup_scan', 'channel_health', 'auto_return')),
  payload jsonb not null default '{}'
    check (jsonb_typeof(payload) = 'object' and not payload ? 'organization_id'
           and pg_column_size(payload) <= 8192),
  next_run_at timestamptz not null,
  enabled boolean not null default true,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  last_error text check (char_length(last_error) <= 300),
  claimed_until timestamptz,
  created_at timestamptz not null default now(),
  foreign key (contact_id, organization_id)
    references public.contacts (id, organization_id) on delete cascade,
  check ((kind = 'every') = (interval_ms is not null)),
  check ((kind = 'cron') = (cron_expr is not null))
);

comment on table app.cron_jobs is
  'Agendador persistente do worker. Sem auditoria (como app.jobs); sem texto de paciente.';

create index cron_jobs_due_idx on app.cron_jobs (next_run_at) where enabled;
create index cron_jobs_contact_idx on app.cron_jobs (organization_id, contact_id) where enabled;

create trigger zz_guard_immutable_keys
  before update on app.cron_jobs
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'contact_id', 'kind', 'job_kind');

alter table app.cron_jobs enable row level security;
revoke all on table app.cron_jobs from public, anon, authenticated, service_role;

-- O 1.º disparo vem calculado de quem agenda (lib/cron: fuso, espalhamento e expressão impossível).
create function public.schedule_cron(
  p_org uuid, p_kind text, p_job_kind text, p_next_run_at timestamptz,
  p_contact_id uuid default null, p_interval_ms bigint default null,
  p_cron_expr text default null, p_tz text default 'UTC',
  p_payload jsonb default '{}', p_max_attempts integer default 5
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_tz) then
    raise exception using errcode = '22023', message = 'invalid_timezone';
  end if;
  insert into app.cron_jobs (organization_id, contact_id, kind, interval_ms, cron_expr, tz,
                             job_kind, payload, next_run_at, max_attempts)
  values (p_org, p_contact_id, p_kind, p_interval_ms, p_cron_expr, p_tz, p_job_kind,
          coalesce(p_payload, '{}'), p_next_run_at, p_max_attempts)
  returning id into v_id;
  return v_id;
end;
$$;

-- Opt-out e passagem para pessoa: nada agendado para o contato dispara depois.
create function public.cancel_contact_crons(p_org uuid, p_contact_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update app.cron_jobs set enabled = false
   where organization_id = p_org and contact_id = p_contact_id and enabled;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Trava curta de 1 min: se o worker morrer entre pegar e disparar, o agendamento volta sozinho.
create function public.claim_due_cron(p_limit integer)
returns table (
  id uuid, contact_id uuid, kind text, interval_ms bigint, cron_expr text, tz text,
  next_run_at timestamptz, attempts integer
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    update app.cron_jobs c set claimed_until = now() + interval '1 minute'
     where c.id in (
       select d.id from app.cron_jobs d
        where d.enabled and d.next_run_at <= now()
          and (d.claimed_until is null or d.claimed_until < now())
        order by d.next_run_at
        limit greatest(p_limit, 0)
        for update skip locked)
    returning c.id, c.contact_id, c.kind, c.interval_ms, c.cron_expr, c.tz, c.next_run_at, c.attempts;
end;
$$;

-- Enfileira e reagenda no MESMO commit: falha no meio não deixa job nem perde o agendamento.
-- A clínica é a da linha, nunca a do payload.
create function public.fire_cron(p_id uuid, p_next_run_at timestamptz)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.cron_jobs;
  v_operating boolean;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select * into c from app.cron_jobs j
   where j.id = p_id and j.enabled and j.claimed_until is not null and j.next_run_at <= now()
     for update;
  if not found then
    return 'stale'; -- outro laço já disparou ou alguém desligou
  end if;

  -- Clínica suspensa ou encerrada não recebe disparo; reativar não traz rajada do que venceu.
  select o.status in ('trial', 'active') into v_operating
    from public.organizations o where o.id = c.organization_id;
  if v_operating then
    perform app.enqueue_job(
      c.organization_id, c.job_kind,
      coalesce('contact:' || c.contact_id, 'cron:' || c.id),
      c.payload,
      'cron:' || c.id || ':' || extract(epoch from c.next_run_at));
  end if;

  if c.kind <> 'at' and p_next_run_at is null then
    raise exception using errcode = '22023', message = 'next_run_required';
  end if;
  update app.cron_jobs set
    enabled = c.kind <> 'at',
    next_run_at = coalesce(p_next_run_at, c.next_run_at),
    attempts = 0,
    last_error = case when v_operating then null else 'org_not_operating' end,
    claimed_until = null
   where id = c.id;
  return case when v_operating then 'fired' else 'skipped' end;
end;
$$;

create function public.fail_cron(
  p_id uuid, p_error text, p_permanent boolean, p_retry_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_disabled boolean;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update app.cron_jobs set
    attempts = attempts + 1,
    enabled = not (p_permanent or attempts + 1 >= max_attempts),
    next_run_at = case when p_permanent or attempts + 1 >= max_attempts then next_run_at
                       else coalesce(p_retry_at, next_run_at) end,
    last_error = left(p_error, 300),
    claimed_until = null
   where id = p_id and enabled and claimed_until is not null
  returning not enabled into v_disabled;
  if not found then
    return 'stale';
  end if;
  return case when v_disabled then 'disabled' else 'retried' end;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.claim_jobs(text, text[], integer)',
    'public.complete_job(bigint, text, text)',
    'public.fail_job(bigint, text, integer, text, text, boolean, text)',
    'public.extend_job_lock(bigint, text, text)',
    'public.schedule_cron(uuid, text, text, timestamptz, uuid, bigint, text, text, jsonb, integer)',
    'public.cancel_contact_crons(uuid, uuid)',
    'public.claim_due_cron(integer)',
    'public.fire_cron(uuid, timestamptz)',
    'public.fail_cron(uuid, text, boolean, timestamptz)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Aviso de sem saldo (2.8r): corpo da 20261212000710, mais a primeira falta de saldo do dia.
-- ---------------------------------------------------------------------------
create or replace function public.ai_note_fallback(
  p_org uuid, p_source text, p_reason text, p_credential uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date;
  v_label text;
  v_first boolean;
  v_previous text;
  v_cents bigint;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select (now() at time zone o.timezone)::date, o.ai_monthly_allowance_cents
    into v_day, v_cents
    from public.organizations o where o.id = p_org;
  -- O nome só da chave DA CLÍNICA; o da incluída a clínica nunca vê.
  if p_source = 'own' then
    select c.label into v_label from public.ai_credentials c
     where c.id = p_credential and c.organization_id = p_org;
  end if;

  select f.reason into v_previous from app.ai_fallback_notices f
   where f.organization_id = p_org and f.day = v_day and f.source = p_source
     for update;

  insert into app.ai_fallback_notices as n
    (organization_id, day, source, reason, credential_label)
  values (p_org, v_day, p_source, p_reason, v_label)
  on conflict (organization_id, day, source) do update
    set reason = excluded.reason, credential_label = excluded.credential_label,
        updated_at = now(), cleared_at = null
  returning (n.xmax = 0) into v_first;
  -- Falta de saldo pede ação: outro aviso do dia (um timeout) não pode engolir o e-mail dela.
  v_first := v_first or (p_reason = 'no_credit' and v_previous is distinct from 'no_credit');
  if v_first then
    perform app.log_event(p_org, 'update', 'public.ai_usage', 'fallback', null,
      jsonb_build_object('source', p_source, 'reason', p_reason), null);
  end if;

  return jsonb_build_object('first_today', v_first, 'label', v_label,
                            'used_micros', app.ai_month_used(p_org),
                            'allowance_usd_cents', v_cents);
end;
$$;
