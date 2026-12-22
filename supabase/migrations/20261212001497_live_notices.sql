-- Avisos ao vivo em qualquer tela (Onda 2, tarefa 2.4n, PR A). Porte do Deskcomm (ER-86 e ER-87:
-- quem recebe o aviso). Entrega:
--  - public.inbox_badge_counts: o número do menu (não lidas) e quantas esperam uma pessoa;
--  - public.conversation_notice_facts: os fatos para decidir se ESTA pessoa é avisada. A decisão
--    é do app (decideNotice, com a mesma checkEligibility e a mesma pickAgent do worker); aqui só
--    se leem os fatos, sem afrouxar a permissão de nada;
--  - app.conversation_facts e app.turn_agents: o corpo de turn_snapshot e a lista de agentes de
--    agent_turn_context, extraídos para o worker e o aviso lerem a MESMA coisa.

-- ---------------------------------------------------------------------------
-- Extração 1: os fatos da conversa (antes dentro de turn_snapshot).
-- ---------------------------------------------------------------------------
create function app.conversation_facts(p_org uuid, p_conversation_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
$$;
revoke all on function app.conversation_facts(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function public.turn_snapshot(p_org uuid, p_conversation_id uuid)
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
  return app.conversation_facts(p_org, p_conversation_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Extração 2: os agentes automáticos e publicados (antes dentro de agent_turn_context).
-- p_slim = só os 5 campos da regra de quando o agente entra (sem prompt, ferramentas, aviso de fora
-- do horário nem credencial): é o que o aviso lê, e quem vê conversas não vê a configuração do agente.
-- ---------------------------------------------------------------------------
create function app.turn_agents(p_org uuid, p_slim boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((

      select jsonb_agg(jsonb_build_object(
               'agentId', a.id, 'versionId', v.id, 'priority', a.priority,
               'channelIds', coalesce((select jsonb_agg(l.channel_id)
                                         from public.ai_agent_version_channels l
                                        where l.agent_version_id = v.id
                                          and l.organization_id = p_org), '[]'),
               'config', case when p_slim then jsonb_build_object('trigger_config', jsonb_strip_nulls(jsonb_build_object(
                 'audience', v.trigger_config -> 'audience',
                 'origin_channel_ids', v.trigger_config -> 'origin_channel_ids',
                 'exclude_origin_channel_ids', v.trigger_config -> 'exclude_origin_channel_ids',
                 'business_hours_only', v.trigger_config -> 'business_hours_only',
                 'use_holidays', v.trigger_config -> 'use_holidays')))
               else to_jsonb(v) end) order by a.priority desc, a.created_at, a.id)
        from public.ai_agents a
        join public.ai_agent_versions v
          on v.id = a.published_version_id and v.organization_id = a.organization_id
       where a.organization_id = p_org and v.status = 'published' and a.archived_at is null
         and a.paused_at is null and a.operation_mode = 'automatic'), '[]')
$$;
revoke all on function app.turn_agents(uuid, boolean)
  from public, anon, authenticated, service_role;

create or replace function public.agent_turn_context(p_job_id bigint, p_limit integer default 20)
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
    'agents', app.turn_agents(v_job.org),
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

-- ---------------------------------------------------------------------------
-- O número do menu: não lidas (a conta de inbox_badge) e as que esperam uma pessoa.
-- ---------------------------------------------------------------------------
create function public.inbox_badge_counts(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return (select jsonb_build_object(
            'unread', count(*) filter (where v.unread_count > 0),
            'waiting', count(*) filter (where v.handoff_at is not null
                                          and v.assigned_user_id is null
                                          and not exists (
                                            select 1 from public.messages h
                                             where h.organization_id = v.organization_id
                                               and h.conversation_id = v.id
                                               and h.direction = 'out' and h.author_kind = 'user'
                                               and h.status not in ('draft', 'failed')
                                               and h.created_at > v.handoff_at)))
            from public.conversations v
           where v.organization_id = p_org and v.status = 'open');
end;
$$;
revoke all on function public.inbox_badge_counts(uuid) from public, anon, authenticated, service_role;
grant execute on function public.inbox_badge_counts(uuid) to authenticated;

-- inbox_badge ficou sem uso: o menu e a rota leem inbox_badge_counts.
drop function public.inbox_badge(uuid);

-- ---------------------------------------------------------------------------
-- Os fatos de um aviso. Conversa de outra clínica = null. Nunca devolve a lista de outras pessoas:
-- só se EU sou administrador, se EU sou responsável do canal e quantos responsáveis há.
-- ---------------------------------------------------------------------------
create function public.conversation_notice_facts(p_org uuid, p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_conv public.conversations;
  v_row record;
  v_event record;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select * into v_conv from public.conversations c
   where c.id = p_conversation_id and c.organization_id = p_org;
  if not found then
    return null;
  end if;
  select * into v_row from app.inbox_rows(p_org, null, p_conversation_id) r;
  -- Quem passou a conversa para o responsável de agora, e quando.
  select e.actor_user_id, e.created_at into v_event
    from public.conversation_events e
   where e.organization_id = p_org and e.conversation_id = v_conv.id
     and e.kind in ('claimed', 'transferred') and e.target_user_id is not distinct from v_conv.assigned_user_id
   order by e.created_at desc limit 1;

  return jsonb_build_object(
    'me', auth.uid(),
    'snapshot', app.conversation_facts(p_org, v_conv.id),
    'agents', app.turn_agents(p_org, true),
    'channelId', v_conv.channel_id,
    'contact', jsonb_build_object(
      -- só a contagem importa a quem escolhe o agente: o nome não sai daqui.
      'candidates', coalesce((select jsonb_agg(true)
                                from app.contact_candidates(p_org, v_conv.contact_id) k), '[]'),
      'originChannelId', (
        select p.origin_channel_id from app.contact_candidates(p_org, v_conv.contact_id) k
          join public.patients p on p.id = k.patient_id and p.organization_id = p_org
         where p.origin_channel_id is not null
         order by (k.relation = 'self') desc limit 1)),
    'lastAgentId', (select t.agent_id from app.agent_turn_traces t
                     where t.organization_id = p_org and t.conversation_id = v_conv.id
                       and t.agent_id is not null
                     order by t.started_at desc limit 1),
    'meIsAdmin', app.is_clinic_admin(p_org),
    'meIsChannelResponsible', exists (
      select 1 from public.channel_responsibles r
       where r.organization_id = p_org and r.channel_id = v_conv.channel_id
         and r.user_id = auth.uid() and app.can_receive_conversations(p_org, r.user_id)),
    'channelResponsibles', (
      select count(*) from public.channel_responsibles r
       where r.organization_id = p_org and r.channel_id = v_conv.channel_id
         and app.can_receive_conversations(p_org, r.user_id)),
    'shownName', v_row.shown_name,
    'channelName', v_row.channel_name,
    'preview', v_row.preview,
    'previewKind', v_row.preview_kind,
    'assignedBy', v_event.actor_user_id,
    'assignedAt', v_event.created_at,
    'now', now());
end;
$$;
revoke all on function public.conversation_notice_facts(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.conversation_notice_facts(uuid, uuid) to authenticated;
