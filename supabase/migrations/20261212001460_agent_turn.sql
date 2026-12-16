-- Tarefa 2.11a (1.ª fatia): o turno do agente de IA (porte do DeskcommCRM).
--  - app.agent_turn_traces: uma linha por job de turno (porte da 0721, o traço do turno).
--  - agent_turn_begin/finish/context, agent_queue_reply, agent_request_handoff e
--    agent_clinic_info: só service_role; a clínica e a conversa saem SEMPRE da linha do job.
--  - enqueue_message_job passa a usar a espera (inbound_debounce_ms) do agente do número.
--  - Aviso à plataforma quando a IA incluída fica sem saldo (dono, 16/12) e conserto do
--    e-mail em dobro da 2.8r.

-- ---------------------------------------------------------------------------
-- Traço do turno
-- ---------------------------------------------------------------------------
create table app.agent_turn_traces (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  job_id bigint not null unique,
  conversation_id uuid not null,
  -- Sem FK: o traço sobrevive ao agente.
  agent_id uuid,
  agent_version_id uuid,
  status text not null default 'running' check (status in (
    'running', 'replied', 'silent', 'deferred', 'ineligible', 'handoff', 'failed')),
  outcome_code text check (char_length(outcome_code) <= 60),
  steps integer not null default 0 check (steps >= 0),
  tool_calls jsonb not null default '[]' check (pg_column_size(tool_calls) < 16000),
  sends jsonb not null default '[]' check (pg_column_size(sends) < 16000),
  cost_micros bigint,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (conversation_id, organization_id)
    references public.conversations (id, organization_id) on delete cascade
);
create index agent_turn_traces_conversation_idx
  on app.agent_turn_traces (organization_id, conversation_id, started_at desc);

create trigger zz_guard_immutable_keys
  before update on app.agent_turn_traces
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'job_id', 'conversation_id');

revoke all on table app.agent_turn_traces from public, anon, authenticated, service_role;
grant select on table app.agent_turn_traces to authenticated;
alter table app.agent_turn_traces enable row level security;
create policy agent_turn_traces_select on app.agent_turn_traces for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.conversations_view')));

-- ---------------------------------------------------------------------------
-- A linha do job: única fonte da clínica e da conversa.
-- ---------------------------------------------------------------------------
create function app.agent_turn_job(p_job_id bigint, out org uuid, out conversation uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select j.organization_id, (j.payload ->> 'conversationId')::uuid into org, conversation
    from app.jobs j where j.id = p_job_id and j.kind = 'agent_turn';
  if org is null or conversation is null then
    raise exception using errcode = '22023', message = 'job_not_found';
  end if;
end;
$$;
revoke all on function app.agent_turn_job(bigint) from public, anon, authenticated, service_role;

create function public.agent_turn_begin(
  p_job_id bigint, p_org uuid, p_conversation_id uuid, p_agent_id uuid default null,
  p_version_id uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_status text;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  if v_job.org is distinct from p_org or v_job.conversation is distinct from p_conversation_id then
    raise exception using errcode = '22023', message = 'job_mismatch';
  end if;
  select t.status into v_status from app.agent_turn_traces t where t.job_id = p_job_id;
  -- Adiado (fora do horário) e interrompido voltam; terminado não responde outra vez.
  if v_status is not null and v_status not in ('running', 'deferred') then
    return 'done';
  end if;
  insert into app.agent_turn_traces
    (organization_id, job_id, conversation_id, agent_id, agent_version_id)
  values (v_job.org, p_job_id, v_job.conversation, p_agent_id, p_version_id)
  on conflict (job_id) do update set agent_id = excluded.agent_id,
    agent_version_id = excluded.agent_version_id, status = 'running', finished_at = null;
  return 'started';
end;
$$;
revoke all on function public.agent_turn_begin(bigint, uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_turn_begin(bigint, uuid, uuid, uuid, uuid) to service_role;

create function public.agent_turn_finish(
  p_job_id bigint, p_status text, p_outcome_code text default null, p_steps integer default 0,
  p_tool_calls jsonb default '[]', p_sends jsonb default '[]', p_cost_micros bigint default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  update app.agent_turn_traces t set status = p_status, outcome_code = left(p_outcome_code, 60),
    steps = coalesce(p_steps, 0), tool_calls = coalesce(p_tool_calls, '[]'),
    sends = coalesce(p_sends, '[]'), cost_micros = p_cost_micros, finished_at = now()
   where t.job_id = p_job_id and t.organization_id = v_job.org;
end;
$$;
revoke all on function public.agent_turn_finish(bigint, text, text, integer, jsonb, jsonb, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_turn_finish(bigint, text, text, integer, jsonb, jsonb, bigint)
  to service_role;

-- ---------------------------------------------------------------------------
-- Contexto enxuto do turno. Nunca prontuário (lei 4).
-- ---------------------------------------------------------------------------
create function public.agent_turn_context(p_job_id bigint, p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_conv public.conversations;
  v_contact public.contacts;
  v_last_in timestamptz;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  select * into v_conv from public.conversations c
   where c.id = v_job.conversation and c.organization_id = v_job.org;
  if not found then
    return null;
  end if;
  select * into v_contact from public.contacts c
   where c.id = v_conv.contact_id and c.organization_id = v_job.org;
  select max(m.created_at) into v_last_in from public.messages m
   where m.organization_id = v_job.org and m.conversation_id = v_conv.id and m.direction = 'in';

  return jsonb_build_object(
    'conversationId', v_conv.id,
    'channelId', v_conv.channel_id,
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'from', case x.author_kind when 'contact' then 'patient' when 'agent' then 'agent'
                                          when 'user' then 'team' else 'automation' end,
               'text', coalesce(x.message_text, '[' || x.media_kind || ']'),
               'at', x.created_at) order by x.created_at, x.id)
        from (select m.id, m.author_kind, m.message_text, m.media_kind, m.created_at
                from public.messages m
               where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                 and m.status not in ('draft', 'failed')
               order by m.created_at desc, m.id desc
               limit least(greatest(coalesce(p_limit, 20), 1), 100)) x), '[]'),
    'contact', jsonb_build_object(
      'name', v_contact.display_name,
      'candidates', coalesce((select jsonb_agg(k.first_name)
                                from app.contact_candidates(v_job.org, v_contact.id) k), '[]'),
      'originChannelId', (
        select p.origin_channel_id from app.contact_candidates(v_job.org, v_contact.id) k
          join public.patients p on p.id = k.patient_id and p.organization_id = v_job.org
         where p.origin_channel_id is not null
         order by (k.relation = 'self') desc limit 1)),
    'lastAgentId', (select t.agent_id from app.agent_turn_traces t
                     where t.organization_id = v_job.org and t.conversation_id = v_conv.id
                       and t.job_id <> p_job_id and t.agent_id is not null
                     order by t.started_at desc limit 1),
    'agents', coalesce((
      select jsonb_agg(jsonb_build_object(
               'agentId', a.id, 'versionId', v.id, 'priority', a.priority,
               'channelIds', coalesce((select jsonb_agg(l.channel_id)
                                         from public.ai_agent_version_channels l
                                        where l.agent_version_id = v.id
                                          and l.organization_id = v_job.org), '[]'),
               'config', to_jsonb(v)) order by a.priority desc, a.created_at, a.id)
        from public.ai_agents a
        join public.ai_agent_versions v
          on v.id = a.published_version_id and v.organization_id = a.organization_id
       where a.organization_id = v_job.org and v.status = 'published' and a.archived_at is null
         and a.paused_at is null and a.operation_mode = 'automatic'), '[]'),
    'clinic', (
      select jsonb_build_object(
               'name', coalesce(nullif(btrim(cp.trade_name), ''), o.name),
               'address', nullif(concat_ws(', ',
                 nullif(btrim(concat_ws(' ', cp.street, cp.street_number)), ''),
                 nullif(cp.complement, ''), nullif(cp.district, ''), nullif(cp.city, ''),
                 nullif(cp.postal_code, '')), ''),
               'phone', cp.phone_e164,
               'timezone', o.timezone, 'country', o.country, 'locale', o.locale)
        from public.organizations o
        left join public.clinic_profiles cp on cp.organization_id = o.id
       where o.id = v_job.org),
    -- Alguém já respondeu depois da última mensagem do paciente (o aviso fora do horário não conta).
    'answered', exists (
      select 1 from public.messages m
       where m.organization_id = v_job.org and m.conversation_id = v_conv.id
         and m.direction = 'out' and m.author_kind in ('agent', 'user')
         and m.status not in ('draft', 'failed') and m.created_at > v_last_in
         and coalesce(m.idempotency_key, '') not like 'afterhours:%'),
    'agentReplies', coalesce((
      select jsonb_agg(jsonb_build_object('text', coalesce(m.message_text, ''), 'at', m.created_at)
                       order by m.created_at desc, m.id desc)
        from public.messages m
       where m.organization_id = v_job.org and m.conversation_id = v_conv.id
         and m.author_kind = 'agent' and m.status not in ('draft', 'failed')
         and m.created_at > now() - interval '24 hours'
         and coalesce(m.idempotency_key, '') not like 'afterhours:%'), '[]'));
end;
$$;
revoke all on function public.agent_turn_context(bigint, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_turn_context(bigint, integer) to service_role;

-- ---------------------------------------------------------------------------
-- A fala do agente. A equipe assumiu no meio ou o paciente escreveu de novo: recusa.
-- ---------------------------------------------------------------------------
create function public.agent_queue_reply(
  p_job_id bigint, p_text text, p_bubble_index integer, p_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_conv public.conversations;
  v_key text;
  v_id uuid;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  v_key := coalesce(p_key, 'turn:' || p_job_id || ':' || p_bubble_index);
  -- A trava na conversa serializa com quem assume, pausa ou passa para uma pessoa.
  select * into v_conv from public.conversations c
   where c.id = v_job.conversation and c.organization_id = v_job.org for update;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  -- Já enviada (job repetido): devolve a mesma.
  select m.id into v_id from public.messages m
   where m.organization_id = v_job.org and m.idempotency_key = v_key;
  if found then
    return jsonb_build_object('ok', true, 'messageId', v_id);
  end if;
  if v_conv.handoff_at is not null or v_conv.ai_paused_indefinitely
     or coalesce(v_conv.ai_paused_until > now(), false) or v_conv.assigned_user_id is not null
     or exists (select 1 from public.contacts c
                 where c.id = v_conv.contact_id and c.organization_id = v_job.org
                   and (c.only_human or c.is_internal or c.opt_out_ai_at is not null)) then
    return jsonb_build_object('ok', false, 'reason', 'human');
  end if;
  if exists (select 1 from app.jobs j
              where j.organization_id = v_job.org and j.kind = 'agent_turn' and j.status = 'queued'
                and j.id <> p_job_id and j.payload ->> 'conversationId' = v_conv.id::text) then
    return jsonb_build_object('ok', false, 'reason', 'superseded');
  end if;
  v_id := app.queue_outbound_message(v_job.org, v_conv.id, p_text, 'agent', null,
    (select t.id from app.agent_turn_traces t where t.job_id = p_job_id), v_key);
  return jsonb_build_object('ok', true, 'messageId', v_id);
end;
$$;
revoke all on function public.agent_queue_reply(bigint, text, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_queue_reply(bigint, text, integer, text) to service_role;

-- ---------------------------------------------------------------------------
-- Passagem básica para uma pessoa (a completa é da 2.14).
-- ---------------------------------------------------------------------------
alter table public.conversation_events drop constraint conversation_events_kind_check;
alter table public.conversation_events add constraint conversation_events_kind_check
  check (kind in ('claimed', 'transferred', 'released', 'ai_paused', 'ai_resumed', 'closed',
                  'reopened', 'ai_handoff'));

create function public.agent_request_handoff(p_job_id bigint, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  update public.conversations c set handoff_at = now(), handoff_reason = left(p_reason, 200)
   where c.id = v_job.conversation and c.organization_id = v_job.org and c.handoff_at is null;
  if found then
    perform app.add_conversation_event(v_job.org, v_job.conversation, 'ai_handoff');
  end if;
end;
$$;
revoke all on function public.agent_request_handoff(bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_request_handoff(bigint, text) to service_role;

-- ---------------------------------------------------------------------------
-- O que a ferramenta clinic_info pode contar.
-- ---------------------------------------------------------------------------
create function public.agent_clinic_info(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  return (
    select jsonb_build_object(
      'name', coalesce(nullif(btrim(cp.trade_name), ''), o.name),
      'address', nullif(concat_ws(', ',
        nullif(btrim(concat_ws(' ', cp.street, cp.street_number)), ''),
        nullif(cp.complement, ''), nullif(cp.district, ''), nullif(cp.city, ''),
        nullif(cp.postal_code, '')), ''),
      'phone', cp.phone_e164,
      'timezone', o.timezone,
      'country', o.country,
      'currency', o.currency,
      'hours', coalesce((select jsonb_agg(jsonb_build_object(
                   'weekday', h.weekday, 'is_open', h.is_open,
                   'opens_at', h.opens_at, 'closes_at', h.closes_at) order by h.weekday)
                   from public.business_hours h where h.organization_id = o.id), '[]'),
      'holidays', coalesce((select jsonb_agg(jsonb_build_object(
                   'kind', y.kind, 'holiday_key', y.holiday_key, 'name', y.name,
                   'month', y.month, 'day', y.day))
                   from public.clinic_holidays y where y.organization_id = o.id), '[]'),
      'services', coalesce((select jsonb_agg(jsonb_build_object(
                   'name', s.name, 'durationMinutes', s.duration_min,
                   'priceCents', case when s.sells_single then s.single_price_cents end)
                   order by s.name)
                   from public.services s
                  where s.organization_id = o.id and s.status = 'active'), '[]'))
      from public.organizations o
      left join public.clinic_profiles cp on cp.organization_id = o.id
     where o.id = v_job.org);
end;
$$;
revoke all on function public.agent_clinic_info(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_clinic_info(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- Espera da rajada: a do agente do número (o ligado ao canal, senão o genérico), até 45 s.
-- ---------------------------------------------------------------------------
create function app.agent_debounce_ms(p_org uuid, p_conversation_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with conv as (
    select c.channel_id from public.conversations c
     where c.id = p_conversation_id and c.organization_id = p_org),
  candidates as (
    select v.inbound_debounce_ms as ms, a.priority, a.created_at, a.id,
           exists (select 1 from public.ai_agent_version_channels l, conv
                    where l.agent_version_id = v.id and l.organization_id = p_org
                      and l.channel_id = conv.channel_id) as linked,
           exists (select 1 from public.ai_agent_version_channels l
                    where l.agent_version_id = v.id and l.organization_id = p_org) as has_links
      from public.ai_agents a
      join public.ai_agent_versions v
        on v.id = a.published_version_id and v.organization_id = a.organization_id
     where a.organization_id = p_org and a.archived_at is null and a.paused_at is null
       and a.operation_mode = 'automatic')
  select least(coalesce((select ms from candidates where linked or not has_links
                          order by linked desc, priority desc, created_at, id limit 1), 8000),
               45000)
$$;
revoke all on function app.agent_debounce_ms(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function app.enqueue_message_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.direction = 'in' and new.author_kind = 'contact' then
    -- Espera depois de cada bolha (padrão 8 s), no máximo 45 s desde a primeira (ER-14).
    perform app.enqueue_job(
      new.organization_id, 'agent_turn', 'conv:' || new.conversation_id,
      jsonb_build_object('conversationId', new.conversation_id, 'triggerMessageId', new.id),
      'turn:' || new.conversation_id,
      now() + make_interval(
        secs => app.agent_debounce_ms(new.organization_id, new.conversation_id) / 1000.0),
      interval '45 seconds');
  elsif new.direction = 'out' and new.status = 'queued' then
    perform app.enqueue_job(
      new.organization_id, 'send_message', 'conv:' || new.conversation_id,
      jsonb_build_object('messageId', new.id), 'send:' || new.id);
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Aviso à plataforma: a IA incluída (chave nossa) sem saldo. Um por dia; o saldo voltou, apaga.
-- ---------------------------------------------------------------------------
create table app.ai_platform_dry (
  day date primary key,
  cleared_at timestamptz,
  created_at timestamptz not null default now()
);
revoke all on table app.ai_platform_dry from public, anon, authenticated, service_role;
alter table app.ai_platform_dry enable row level security;

create function app.ai_platform_dry_clear()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.ai_platform_dry set cleared_at = new.cleared_at where cleared_at is null;
  return null;
end;
$$;
revoke all on function app.ai_platform_dry_clear() from public, anon, authenticated, service_role;

create trigger ai_platform_dry_clear
  after update of cleared_at on app.ai_fallback_notices
  for each row
  when (new.source = 'included' and new.cleared_at is not null and old.cleared_at is null)
  execute function app.ai_platform_dry_clear();

create function public.ai_dry_recipients()
returns table (email text, locale text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return query
    select u.email::text, 'pt-BR'::text
      from public.platform_admins pa join auth.users u on u.id = pa.user_id
     where u.email is not null;
end;
$$;
revoke all on function public.ai_dry_recipients()
  from public, anon, authenticated, service_role;
grant execute on function public.ai_dry_recipients() to service_role;

-- Corpo da 001440 mais: `platform_first` e o e-mail em dobro (aviso criado ao mesmo tempo por outro
-- não vale como "o primeiro").
create or replace function public.ai_note_fallback(
  p_org uuid, p_source text, p_reason text, p_credential uuid)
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
  v_platform boolean := false;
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
  v_first := v_first or (p_reason = 'no_credit' and coalesce(v_previous <> 'no_credit', false));
  if v_first then
    perform app.log_event(p_org, 'update', 'public.ai_usage', 'fallback', null,
      jsonb_build_object('source', p_source, 'reason', p_reason), null);
  end if;

  if p_source = 'included' and p_reason = 'no_credit' then
    insert into app.ai_platform_dry as d (day) values ((now() at time zone 'UTC')::date)
    on conflict (day) do update set cleared_at = null where d.cleared_at is not null;
    v_platform := found;
  end if;

  return jsonb_build_object('first_today', v_first, 'label', v_label,
                            'used_micros', app.ai_month_used(p_org),
                            'allowance_usd_cents', v_cents, 'platform_first', v_platform);
end;
$$;

-- ---------------------------------------------------------------------------
-- send_context (001450) mais o estilo da versão do agente que escreveu a mensagem.
-- ---------------------------------------------------------------------------
create or replace function public.send_context(p_org uuid, p_message_id uuid)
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
      'hold', app.channel_hold(c.status, c.restricted_at, c.health_hold_reason),
      -- A fala do agente usa a versão que a escreveu; as demais, o indicador dos publicados.
      'typingIndicator', coalesce(tv.typing_indicator, (select bool_and(av.typing_indicator)
          from public.ai_agents g
          join public.ai_agent_versions av on av.id = g.published_version_id
         where g.organization_id = p_org and g.archived_at is null), true),
      'agentStyle', case when tv.id is not null then jsonb_build_object(
          'splitMessages', tv.split_messages, 'maxMessages', tv.split_max_messages,
          'maxChars', tv.split_max_chars) end,
      'channelId', v.channel_id,
      'timezone', o.timezone,
      'protection', coalesce(c.config -> 'protection', '{}'),
      'lastInboundAt', v.last_inbound_at,
      'lastOutboundAt', v.last_outbound_at,
      'queuedAt', coalesce((
        select j.created_at from app.jobs j
         where j.organization_id = p_org and j.kind = 'send_message'
           and j.payload ->> 'messageId' = m.id::text
         order by j.id desc limit 1), m.created_at),
      'teamWaitMinutes', coalesce((select s.team_send_wait_minutes from public.org_settings s
                                    where s.organization_id = p_org), 30),
      'signatureName', (
        select coalesce(nullif(btrim(u.preferred_name), ''), u.full_name)
          from public.org_settings s
          join public.user_profiles u on u.user_id = m.author_user_id
         where s.organization_id = p_org and s.sign_team_messages and m.author_kind = 'user'),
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
      left join app.agent_turn_traces t
        on t.id = m.agent_turn_id and t.organization_id = m.organization_id
       and m.author_kind = 'agent'
      left join public.ai_agent_versions tv
        on tv.id = t.agent_version_id and tv.organization_id = m.organization_id
     where m.id = p_message_id and m.organization_id = p_org and m.direction = 'out'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Job que morre sem terminar o turno: o traço "running" vira "failed" no mesmo
-- ponto onde a fila o mata (esgotou as tentativas, ou o lease expirou).
-- ---------------------------------------------------------------------------
create function app.agent_turn_job_dead()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.agent_turn_traces
     set status = 'failed', outcome_code = 'job_dead', finished_at = now()
   where job_id = new.id and organization_id = new.organization_id and status = 'running';
  return new;
end;
$$;
revoke all on function app.agent_turn_job_dead() from public, anon, authenticated, service_role;
create trigger agent_turn_job_dead
  after update of status on app.jobs
  for each row
  when (new.status = 'dead' and old.status is distinct from 'dead' and new.kind = 'agent_turn')
  execute function app.agent_turn_job_dead();

-- ---------------------------------------------------------------------------
-- Prazo do traço do turno (porte da 9021 do Deskcomm): 400 dias, nunca menos de
-- 100; apaga em lotes, os mais velhos primeiro. Sem seletor de linha nem de clínica.
-- ---------------------------------------------------------------------------
create index agent_turn_traces_expurgo_idx on app.agent_turn_traces (started_at);

create function public.purge_agent_turn_traces(
  p_retention_days integer default null, p_limit integer default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer := greatest(coalesce(p_retention_days, 400), 100);
  v_limit integer := least(greatest(coalesce(p_limit, 1000), 1), 10000);
  v_deleted integer;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  with old_rows as (
    select id from app.agent_turn_traces
     where started_at < now() - make_interval(days => v_days)
     order by started_at
     limit v_limit)
  delete from app.agent_turn_traces t using old_rows where t.id = old_rows.id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.purge_agent_turn_traces(integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.purge_agent_turn_traces(integer, integer) to service_role;
