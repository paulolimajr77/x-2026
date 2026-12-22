-- Tarefa 2.11b-A (PR B): a IA lê a agenda e o paciente identificado, sob consulta.
--  - Preço por profissional (1.33 aboliu): a sessão (authenticated/anon) não grava mais
--    service_professionals.single_price_cents nem service_pack_prices; o dado legado NÃO é apagado.
--    Com isso o preço por profissional deixa de provar preço em agent_send_gate_context (cópia de
--    20261212001495 sem as duas linhas do catalogCents).
--  - public.agent_slot_context / agent_group_sessions: a agenda que o motor de horários livres lê.
--  - public.agent_set_subject_patient: fixa o paciente da conversa por nome + nascimento (ORDENS 22).
--  - public.agent_patient_appointments / agent_package_balance / agent_open_balance: leituras do
--    paciente fixado, sem notas, preço, motivo nem lista de lançamentos.
-- Tudo só service_role; a clínica e a conversa saem SEMPRE da linha do job (app.agent_turn_job).

-- ---------------------------------------------------------------------------
-- 1. Trava da escrita do preço por profissional (só a sessão; o servidor e os testes semeiam)
-- ---------------------------------------------------------------------------
create function app.professional_price_lock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Sem security definer de propósito: current_user é quem escreve (authenticated, anon, ...).
  if current_user in ('authenticated', 'anon') then
    if tg_table_name = 'service_professionals' then
      if new.single_price_cents is not null
         and (tg_op = 'INSERT' or new.single_price_cents is distinct from old.single_price_cents) then
        raise exception using errcode = '23514', message = 'professional_price_removed';
      end if;
    elsif tg_op = 'INSERT' or new.total_cents is distinct from old.total_cents then
      raise exception using errcode = '23514', message = 'professional_price_removed';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app.professional_price_lock() from public, anon, authenticated, service_role;

create trigger service_professionals_price_lock
  before insert or update on public.service_professionals
  for each row execute function app.professional_price_lock();
create trigger service_pack_prices_price_lock
  before insert or update on public.service_pack_prices
  for each row execute function app.professional_price_lock();

-- ---------------------------------------------------------------------------
-- 2. A agenda que o motor de horários livres lê
-- ---------------------------------------------------------------------------
create function public.agent_slot_context(
  p_job_id bigint, p_service_id uuid, p_professional_ids uuid[], p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_svc record;
  v_org record;
  v_ids uuid[] := coalesce(p_professional_ids, '{}');
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > interval '62 days' then
    raise exception using errcode = '22023', message = 'invalid_window';
  end if;
  select s.id, s.duration_min, s.is_group_class into v_svc
    from public.services s where s.id = p_service_id and s.organization_id = v_job.org;
  if not found then
    return null;
  end if;
  select o.timezone, o.country into v_org from public.organizations o where o.id = v_job.org;
  return jsonb_build_object(
    'service', jsonb_build_object('id', v_svc.id, 'durationMinutes', v_svc.duration_min,
                                  'isGroupClass', v_svc.is_group_class),
    'timezone', v_org.timezone,
    'country', v_org.country,
    'hours', coalesce((select jsonb_agg(jsonb_build_object('weekday', h.weekday, 'is_open', h.is_open,
                         'opens_at', h.opens_at, 'closes_at', h.closes_at) order by h.weekday)
                         from public.business_hours h where h.organization_id = v_job.org), '[]'),
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('kind', c.kind, 'holiday_key', c.holiday_key,
                         'name', c.name, 'month', c.month, 'day', c.day))
                         from public.clinic_holidays c where c.organization_id = v_job.org), '[]'),
    -- Só o que ocupa (o cancelado nunca ocupa); a leitura é inteira, sem página.
    'existing', coalesce((select jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'ends_at', a.ends_at,
                         'professional_user_id', a.professional_user_id, 'service_id', a.service_id,
                         'status', a.status))
                         from public.appointments a
                        where a.organization_id = v_job.org and a.professional_user_id = any (v_ids)
                          and a.status <> 'cancelled'
                          and a.starts_at >= p_from - interval '24 hours'
                          and a.starts_at < p_to + interval '24 hours'), '[]'),
    'blocks', coalesce((select jsonb_agg(jsonb_build_object('starts_at', b.starts_at, 'ends_at', b.ends_at,
                         'professional_user_id', b.professional_user_id))
                         from public.agenda_blocks b
                        where b.organization_id = v_job.org and b.professional_user_id = any (v_ids)
                          and b.ends_at > p_from - interval '24 hours'
                          and b.starts_at < p_to + interval '24 hours'), '[]'),
    'scheduleUserIds', coalesce((select jsonb_agg(ps.user_id) from public.professional_schedules ps
                        where ps.organization_id = v_job.org and ps.user_id = any (v_ids)), '[]'),
    'ownHours', coalesce((select jsonb_agg(jsonb_build_object('user_id', ph.user_id, 'weekday', ph.weekday,
                         'opens_at', ph.opens_at, 'closes_at', ph.closes_at))
                         from public.professional_hours ph
                        where ph.organization_id = v_job.org and ph.user_id = any (v_ids)), '[]'));
end;
$$;
revoke all on function public.agent_slot_context(bigint, uuid, uuid[], timestamptz, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_slot_context(bigint, uuid, uuid[], timestamptz, timestamptz)
  to service_role;

create function public.agent_group_sessions(
  p_job_id bigint, p_service_id uuid, p_from timestamptz, p_to timestamptz)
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
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > interval '62 days' then
    raise exception using errcode = '22023', message = 'invalid_window';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('startsAt', g.starts_at, 'professionalId', g.prof,
                                        'roomId', g.room, 'capacity', g.cap, 'enrolled', g.n)
                     order by g.starts_at, g.room)
      from (select a.starts_at, a.professional_user_id as prof, a.room_id as room, r.capacity as cap,
                   -- A mesma conta de app.check_room_capacity.
                   (count(*) filter (where a.status in ('scheduled', 'pending_payment', 'done')))::int as n
              from public.appointments a
              join public.services s on s.id = a.service_id and s.organization_id = a.organization_id
              left join public.rooms r on r.id = a.room_id and r.organization_id = a.organization_id
             where a.organization_id = v_job.org and a.service_id = p_service_id and s.is_group_class
               and a.room_id is not null and a.status <> 'cancelled'
               and a.starts_at >= p_from and a.starts_at < p_to
             group by a.starts_at, a.professional_user_id, a.room_id, r.capacity
             order by a.starts_at limit 200) g), '[]');
end;
$$;
revoke all on function public.agent_group_sessions(bigint, uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_group_sessions(bigint, uuid, timestamptz, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. O paciente da conversa
-- ---------------------------------------------------------------------------
-- Sem acento, sem maiúsculas, só o primeiro nome.
create function app.name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select split_part(btrim(translate(lower(coalesce(p_name, '')),
    'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')), ' ', 1)
$$;
revoke all on function app.name_key(text) from public, anon, authenticated, service_role;

-- O paciente fixado na conversa do job, se ele ainda é candidato do contato; senão nulo.
create function app.agent_subject_patient(p_job_id bigint, out org uuid, out patient uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_subject uuid;
  v_contact uuid;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  org := v_job.org;
  select c.subject_patient_id, c.contact_id into v_subject, v_contact
    from public.conversations c where c.id = v_job.conversation and c.organization_id = v_job.org;
  if v_subject is not null and exists (
       select 1 from app.contact_candidates(v_job.org, v_contact) k where k.patient_id = v_subject) then
    patient := v_subject;
  end if;
end;
$$;
revoke all on function app.agent_subject_patient(bigint) from public, anon, authenticated, service_role;

-- 'set' | 'not_matched' | 'ambiguous' | 'too_many_attempts'. p_turn_failures: falhas já feitas neste
-- turno (o traço só é gravado ao fim dele). 3 falhas em 24 h na conversa fecham a porta.
create function public.agent_set_subject_patient(
  p_job_id bigint, p_full_name text, p_birth_date date, p_turn_failures integer default 0)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_conv public.conversations;
  v_key text := app.name_key(p_full_name);
  v_prior integer;
  v_matches uuid[];
  v_result text;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  select * into v_conv from public.conversations c
   where c.id = v_job.conversation and c.organization_id = v_job.org for update;
  select count(*)::int + greatest(coalesce(p_turn_failures, 0), 0) into v_prior
    from app.agent_turn_traces t, jsonb_array_elements(t.tool_calls) c
   where t.organization_id = v_job.org and t.conversation_id = v_job.conversation
     and t.started_at > now() - interval '24 hours'
     and c ->> 'name' = 'set_subject_patient' and c ->> 'ok' = 'false'
     and c ->> 'code' in ('not_matched', 'ambiguous', 'too_many_attempts');
  if v_prior >= 3 then
    return 'too_many_attempts';
  end if;
  if v_key <> '' and p_birth_date is not null then
    select array_agg(p.id) into v_matches
      from app.contact_candidates(v_job.org, v_conv.contact_id) k
      join public.patients p on p.id = k.patient_id and p.organization_id = v_job.org
     where p.birth_date = p_birth_date
       and (app.name_key(p.full_name) = v_key or app.name_key(p.preferred_name) = v_key);
  end if;
  if coalesce(array_length(v_matches, 1), 0) = 1 then
    if v_conv.subject_patient_id is distinct from v_matches[1] then
      perform app.set_audit_context('ai_agent', null, 'agent_turn', null, null);
      update public.conversations c set subject_patient_id = v_matches[1]
       where c.id = v_conv.id and c.organization_id = v_job.org;
    end if;
    return 'set';
  end if;
  v_result := case when coalesce(array_length(v_matches, 1), 0) > 1 then 'ambiguous' else 'not_matched' end;
  return case when v_prior + 1 >= 3 then 'too_many_attempts' else v_result end;
end;
$$;
revoke all on function public.agent_set_subject_patient(bigint, text, date, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_set_subject_patient(bigint, text, date, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Leituras do paciente fixado
-- ---------------------------------------------------------------------------
create function public.agent_patient_appointments(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v record;
begin
  select * into v from app.agent_subject_patient(p_job_id);
  if v.patient is null then
    return jsonb_build_object('error', 'not_identified');
  end if;
  return jsonb_build_object(
    'patient', (select jsonb_build_object('firstName',
                  coalesce(nullif(btrim(p.preferred_name), ''), split_part(btrim(p.full_name), ' ', 1)))
                  from public.patients p where p.id = v.patient and p.organization_id = v.org),
    'upcoming', coalesce((
      select jsonb_agg(x.j order by x.at) from (
        select a.starts_at as at, jsonb_build_object('startsAt', a.starts_at, 'endsAt', a.ends_at,
                 'service', s.name, 'professional', up.full_name, 'status', a.status, 'room', r.name) as j
          from public.appointments a
          join public.services s on s.id = a.service_id and s.organization_id = a.organization_id
          left join public.user_profiles up on up.user_id = a.professional_user_id
          left join public.rooms r on r.id = a.room_id and r.organization_id = a.organization_id
         where a.organization_id = v.org and a.patient_id = v.patient
           and a.status in ('scheduled', 'pending_payment') and a.starts_at >= now()
         order by a.starts_at limit 20) x), '[]'),
    'recent', coalesce((
      select jsonb_agg(x.j order by x.at desc) from (
        select a.starts_at as at, jsonb_build_object('startsAt', a.starts_at, 'endsAt', a.ends_at,
                 'service', s.name, 'professional', up.full_name, 'status', a.status, 'room', r.name) as j
          from public.appointments a
          join public.services s on s.id = a.service_id and s.organization_id = a.organization_id
          left join public.user_profiles up on up.user_id = a.professional_user_id
          left join public.rooms r on r.id = a.room_id and r.organization_id = a.organization_id
         where a.organization_id = v.org and a.patient_id = v.patient
           and a.starts_at < now() and a.starts_at >= now() - interval '30 days'
         order by a.starts_at desc limit 20) x), '[]'));
end;
$$;
revoke all on function public.agent_patient_appointments(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_patient_appointments(bigint) to service_role;

create function public.agent_package_balance(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v record;
  v_today date;
begin
  select * into v from app.agent_subject_patient(p_job_id);
  if v.patient is null then
    return jsonb_build_object('error', 'not_identified');
  end if;
  select (now() at time zone o.timezone)::date into v_today from public.organizations o where o.id = v.org;
  return jsonb_build_object('packages', coalesce((
    select jsonb_agg(jsonb_build_object('service', x.service, 'quantity', x.quantity,
                       'remaining', x.remaining, 'validUntil', x.valid_until) order by x.sold_on, x.id)
      from (
        select s.id, s.sold_on, sv.name as service, s.quantity,
               greatest(s.quantity - c.consumed, 0) as remaining,
               coalesce(s.valid_until, s.period_end) as valid_until
          from public.sales s
          join public.services sv on sv.id = s.service_id and sv.organization_id = s.organization_id
         cross join lateral (
           select (count(*) filter (where app.appointment_uses_session(a)))::int as consumed
             from public.appointments a
            where a.organization_id = s.organization_id and a.sale_id = s.id) c
         where s.organization_id = v.org and s.patient_id = v.patient and s.cancelled_at is null
           and (coalesce(s.valid_until, s.period_end) is null
                or coalesce(s.valid_until, s.period_end) >= v_today)
           and s.quantity - c.consumed > 0) x), '[]'));
end;
$$;
revoke all on function public.agent_package_balance(bigint) from public, anon, authenticated, service_role;
grant execute on function public.agent_package_balance(bigint) to service_role;

create function public.agent_open_balance(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v record;
  v_org public.organizations;
  v_today date;
begin
  select * into v from app.agent_subject_patient(p_job_id);
  if v.patient is null then
    return jsonb_build_object('error', 'not_identified');
  end if;
  select * into v_org from public.organizations o where o.id = v.org;
  v_today := (now() at time zone v_org.timezone)::date;
  return (
    select jsonb_build_object(
             'totalCents', coalesce(sum(f.amount_cents), 0)::bigint,
             'count', count(*)::int,
             'overdueCount', (count(*) filter (where f.due_date < v_today))::int,
             'currency', v_org.currency)
      from public.finance_entries f
     where f.organization_id = v.org and f.patient_id = v.patient
       and f.kind = 'income' and f.status = 'pending');
end;
$$;
revoke all on function public.agent_open_balance(bigint) from public, anon, authenticated, service_role;
grant execute on function public.agent_open_balance(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- 5. agent_send_gate_context: igual à de 20261212001495, sem o preço por profissional no catálogo.
-- ---------------------------------------------------------------------------
create or replace function public.agent_send_gate_context(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_conv public.conversations;
  v_ct public.contacts;
  v_reason text;
  v_org public.organizations;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  select * into v_conv from public.conversations c
   where c.id = v_job.conversation and c.organization_id = v_job.org;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  select * into v_org from public.organizations o where o.id = v_job.org;
  select * into v_ct from public.contacts c
   where c.id = v_conv.contact_id and c.organization_id = v_job.org;
  v_reason := case
    when v_ct.opt_out_ai_at is not null then 'contato_bloqueado'
    when v_ct.is_internal then 'contato_interno'
    when v_ct.only_human or v_conv.handoff_at is not null or v_conv.ai_paused_indefinitely
         or coalesce(v_conv.ai_paused_until > now(), false)
         or v_conv.assigned_user_id is not null then 'atendimento_com_humano'
  end;
  return jsonb_build_object(
    'stop', jsonb_build_object('optedOut', v_reason is not null, 'reason', v_reason),
    -- A proteção do número (repetição e ritmo) como o envio a lê.
    'protection', (select coalesce(c.config -> 'protection', '{}') from public.channels c
                    where c.id = v_conv.channel_id and c.organization_id = v_job.org),
    'lastInboundAt', (select max(m.created_at) from public.messages m
                       where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                         and m.direction = 'in'),
    -- Respostas da IA nesta conversa, contadas no banco (inclui as bolhas já na fila deste turno).
    'agentReplies', coalesce((
      select jsonb_agg(jsonb_build_object('at', m.created_at) order by m.created_at desc, m.id desc)
        from public.messages m
       where m.organization_id = v_job.org and m.conversation_id = v_conv.id
         and m.author_kind = 'agent' and m.status not in ('draft', 'failed')
         and m.created_at > now() - interval '24 hours'
         and coalesce(m.idempotency_key, '') not like 'afterhours:%'), '[]'),
    -- Quadro do robô do outro lado: as últimas falas dos dois lados.
    'recentMessages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'from', case x.author_kind when 'contact' then 'patient' when 'agent' then 'agent'
                                          when 'user' then 'team' else 'automation' end,
               'text', coalesce(x.message_text, ''), 'at', x.created_at)
             order by x.created_at, x.id)
        from (select m.id, m.author_kind, m.message_text, m.created_at
                from public.messages m
               where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                 and m.status not in ('draft', 'failed')
               order by m.created_at desc, m.id desc limit 20) x), '[]'),
    -- Repetição: as últimas falas da IA no número, em todas as conversas.
    'channelTexts', coalesce((
      select jsonb_agg(x.message_text order by x.created_at desc)
        from (select m.message_text, m.created_at
                from public.messages m
                join public.conversations c
                  on c.id = m.conversation_id and c.organization_id = m.organization_id
               where m.organization_id = v_job.org and c.channel_id = v_conv.channel_id
                 and m.author_kind = 'agent' and m.status not in ('draft', 'failed')
                 and m.message_text is not null
                 and m.created_at > now() - interval '24 hours'
               order by m.created_at desc limit 50) x), '[]'),
    'disclosure', jsonb_build_object(
      'text', (select v.body from app.disclosure_template_pointers p
                 join app.disclosure_template_versions v
                   on v.id = p.version_id and v.organization_id = p.organization_id
                where p.organization_id = v_job.org),
      -- A 1.ª mensagem a este contato. A bolha já na fila deste mesmo turno conta: a apresentação
      -- abre a 1.ª bolha e a 2.ª não a repete. O aviso fora do horário não é apresentação.
      'isFirstOutbound', not exists (
        select 1 from public.messages m
          join public.conversations c
            on c.id = m.conversation_id and c.organization_id = m.organization_id
         where m.organization_id = v_job.org and c.contact_id = v_conv.contact_id
           and m.direction = 'out' and m.status not in ('draft', 'failed')
           and coalesce(m.idempotency_key, '') not like 'afterhours:%')),
    -- Fuso e moeda da clínica: o dia e o preço escritos pela IA são lidos neles.
    'timezone', v_org.timezone,
    'currency', v_org.currency,
    -- A tabela de promessa vigente (desconto máximo, menor preço); nula se a clínica não tem.
    'promise', (select v.limits from app.promise_table_pointers p
                  join app.promise_table_versions v
                    on v.id = p.version_id and v.organization_id = p.organization_id
                 where p.organization_id = v_job.org),
    -- Os preços do cadastro (avulso, packs, plano e escalões): provam o que a IA cita.
    'catalogCents', coalesce((
      select jsonb_agg(distinct x.cents) from (
        select s.single_price_cents::bigint as cents from public.services s
         where s.organization_id = v_job.org and s.status = 'active' and s.sells_single
           and s.single_price_cents is not null
        union all
        select p.total_cents::bigint from public.service_packs p
          join public.services s on s.id = p.service_id and s.organization_id = p.organization_id
         where p.organization_id = v_job.org and s.status = 'active' and p.active
        union all
        select t.monthly_price_cents::bigint from public.service_plan_terms t
          join public.services s on s.id = t.service_id and s.organization_id = t.organization_id
         where t.organization_id = v_job.org and s.status = 'active'
        union all
        select t.unit_price_cents::bigint from public.service_package_tiers t
          join public.services s on s.id = t.service_id and s.organization_id = t.organization_id
         where t.organization_id = v_job.org and s.status = 'active') x), '[]'),
    -- A conversa recente com quem escreveu: o valor que só o paciente trouxe não vira condição da clínica.
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'direction', x.direction, 'text', x.message_text, 'at', x.created_at,
               'human', x.author_kind = 'user') order by x.created_at, x.id)
        from (select m.id, m.direction, m.message_text, m.created_at, m.author_kind
                from public.messages m
               where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                 and m.status not in ('draft', 'failed') and m.message_text is not null
               order by m.created_at desc, m.id desc limit 100) x), '[]'),
    'contactName', v_ct.display_name);
end;
$$;
revoke all on function public.agent_send_gate_context(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_send_gate_context(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- agent_services: sem o preço por profissional (a 1.33 o aboliu; a trava acima impede gravar). Igual à de
-- 20261212001495, só `professionals` perde `singlePriceCents` e `packs`. Dado antigo não se apaga: só deixa de chegar à IA.
-- ---------------------------------------------------------------------------
create or replace function public.agent_services(p_job_id bigint)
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
  return coalesce((
    select jsonb_agg(x.j order by x.name, x.id)
      from (
        select s.id, s.name, jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'description', s.description,
          'durationMinutes', s.duration_min,
          'isGroupClass', s.is_group_class,
          'sellsSingle', s.sells_single,
          'singlePriceCents', case when s.sells_single then s.single_price_cents end,
          'packs', coalesce((
            select jsonb_agg(jsonb_build_object('sessions', p.sessions, 'totalCents', p.total_cents)
                             order by p.sessions)
              from public.service_packs p
             where p.organization_id = s.organization_id and p.service_id = s.id and p.active), '[]'),
          'plans', coalesce((
            select jsonb_agg(jsonb_build_object('months', t.months,
                                                'monthlyPriceCents', t.monthly_price_cents)
                             order by t.months)
              from public.service_plan_terms t
             where t.organization_id = s.organization_id and t.service_id = s.id), '[]'),
          -- Quem faz: a lista do serviço; sem lista, todos os profissionais ativos (como a agenda).
          'professionals', coalesce((
            select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', up.full_name)
                   order by up.full_name, m.user_id)
              from public.memberships m
              join public.user_profiles up on up.user_id = m.user_id
              left join public.service_professionals sp
                on sp.organization_id = s.organization_id and sp.service_id = s.id
               and sp.user_id = m.user_id
             where m.organization_id = s.organization_id and m.status = 'active'
               and m.collaborator_type = 'health_professional'
               and (sp.user_id is not null
                    or not exists (select 1 from public.service_professionals q
                                    where q.organization_id = s.organization_id
                                      and q.service_id = s.id))), '[]')) as j
          from public.services s
         where s.organization_id = v_job.org and s.status = 'active'
         order by s.name, s.id
         limit 60) x), '[]'::jsonb);
end;
$$;
revoke all on function public.agent_services(bigint) from public, anon, authenticated, service_role;
grant execute on function public.agent_services(bigint) to service_role;
