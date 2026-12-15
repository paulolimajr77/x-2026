-- Caixa de entrada: quem cuida da conversa (Onda 2, tarefa 2.4b). Porte do Deskcomm
-- (fn_conversation_assign, pausarIaHandler, retomada, fechar/reabrir, extendBotSilence,
-- conversation_assignment_events, assinatura, responsáveis por número).
--  - Atribuir, pausar, devolver, encerrar e reabrir exigem ai_channels.conversations_reply.
--  - Cada gesto que muda alguma coisa grava uma linha em conversation_events; repetir não grava.
--  - Responsáveis por número: quem RECEBE (sino da 2.23), não quem pode responder.

alter table public.org_settings
  add column sign_team_messages boolean not null default false;

create table public.conversation_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  conversation_id uuid not null,
  kind text not null check (kind in ('claimed', 'transferred', 'released', 'ai_paused',
                                     'ai_resumed', 'closed', 'reopened')),
  -- Sem FK: a linha sobrevive à saída da pessoa.
  actor_user_id uuid,
  target_user_id uuid,
  -- clock_timestamp: dois eventos do mesmo gesto mantêm a ordem.
  created_at timestamptz not null default clock_timestamp(),
  foreign key (conversation_id, organization_id)
    references public.conversations (id, organization_id) on delete cascade
);

create index conversation_events_conversation_idx
  on public.conversation_events (organization_id, conversation_id, created_at desc);

create table public.channel_responsibles (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  channel_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, channel_id, user_id),
  foreign key (channel_id, organization_id)
    references public.channels (id, organization_id) on delete cascade
);

create index channel_responsibles_channel_idx
  on public.channel_responsibles (channel_id, organization_id);

create trigger zz_guard_immutable_keys
  before update on public.conversation_events
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'conversation_id', 'created_at');
create trigger zz_guard_immutable_keys
  before update on public.channel_responsibles
  for each row execute function app.guard_immutable_keys(
    'organization_id', 'channel_id', 'user_id', 'created_at');

select app.enable_audit('public.conversation_events');
select app.enable_audit('public.channel_responsibles');

revoke all on table public.conversation_events, public.channel_responsibles
  from public, anon, authenticated, service_role;
grant select on table public.conversation_events, public.channel_responsibles
  to authenticated, service_role;

alter table public.conversation_events enable row level security;
alter table public.channel_responsibles enable row level security;

create policy conversation_events_select on public.conversation_events
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.conversations_view')));

create policy channel_responsibles_select on public.channel_responsibles
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.conversations_view'))
         or organization_id in (select app.orgs_with_permission('ai_channels.channels_connect'))
         or organization_id in (select app.orgs_with_permission('automations.whatsapp_connect')));

-- O gatilho da 2.1 também dispara quando o UPDATE repete o mesmo responsável: se a pessoa foi
-- inativada depois de assumir, pausar a conversa falhava. Só confere quando o responsável muda.
create or replace function app.check_conversation_assignee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.assigned_user_id is not distinct from old.assigned_user_id then
    return new;
  end if;
  if new.assigned_user_id is not null and not exists (
    select 1 from public.memberships m
     where m.organization_id = new.organization_id
       and m.user_id = new.assigned_user_id
       and m.status = 'active') then
    raise exception using errcode = '23514', message = 'assignee_not_member';
  end if;
  return new;
end;
$$;

-- Membro ativo da clínica que vê conversas: pode receber uma ou ser responsável por um número.
create function app.can_receive_conversations(p_org uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
      join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where m.organization_id = p_org and m.user_id = p_user and m.status = 'active'
       and (r.is_protected
            or exists (select 1 from public.role_permissions rp
                        where rp.role_id = r.id
                          and rp.permission_key = 'ai_channels.conversations_view')))
$$;
revoke all on function app.can_receive_conversations(uuid, uuid)
  from public, anon, authenticated, service_role;

create function app.add_conversation_event(
  p_org uuid, p_conversation_id uuid, p_kind text, p_target uuid default null)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.conversation_events (organization_id, conversation_id, kind, actor_user_id,
                                          target_user_id)
  values (p_org, p_conversation_id, p_kind, auth.uid(), p_target)
$$;
revoke all on function app.add_conversation_event(uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;

-- As linhas da caixa ganham o estado da IA e da espera: o tipo devolvido muda, então recria.
drop function public.inbox_list(uuid, text, uuid, text, timestamptz, integer);
drop function public.inbox_conversation(uuid, uuid);
drop function public.inbox_thread(uuid, uuid, timestamptz, integer);
drop function app.inbox_rows(uuid, uuid, uuid);

create function app.inbox_rows(p_org uuid, p_channel_id uuid default null, p_id uuid default null)
returns table (
  id uuid, channel_id uuid, channel_name text, channel_status text, contact_id uuid,
  address_kind text, address text, display_name text, shown_name text, preview text,
  preview_kind text, last_message_at timestamptz, unread_count integer, assignee_id uuid,
  assignee_name text, status text, has_patient boolean, ai_paused boolean,
  subject_patient_id uuid, ai_paused_until timestamptz, ai_paused_indefinitely boolean,
  waiting_human boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with scope as (select app.permission_scope(p_org, 'patients.view') as view)
  select v.id, v.channel_id, c.name, c.status, v.contact_id, ct.address_kind, ct.address,
         ct.display_name,
         coalesce(shown.full_name, ct.display_name, ct.address),
         left(m.message_text, 80), m.media_kind,
         coalesce(v.last_message_at, v.created_at), v.unread_count, v.assigned_user_id,
         coalesce(nullif(btrim(u.preferred_name), ''), u.full_name), v.status,
         v.subject_patient_id is not null or cand.any_candidate,
         v.ai_paused_indefinitely or coalesce(v.ai_paused_until > now(), false),
         v.subject_patient_id, v.ai_paused_until, v.ai_paused_indefinitely,
         -- "Aguardam pessoa": pediu uma pessoa e a equipe ainda não respondeu depois disso.
         v.status = 'open' and v.handoff_at is not null and not exists (
           select 1 from public.messages h
            where h.organization_id = v.organization_id and h.conversation_id = v.id
              and h.direction = 'out' and h.author_kind = 'user'
              and h.status not in ('draft', 'failed') and h.created_at > v.handoff_at)
    from public.conversations v
    cross join scope s
    join public.channels c on c.id = v.channel_id and c.organization_id = v.organization_id
    join public.contacts ct on ct.id = v.contact_id and ct.organization_id = v.organization_id
    cross join lateral (
      select count(*) > 0 as any_candidate,
             count(*) filter (where k.relation = 'self') as selves,
             (array_agg(k.patient_id) filter (where k.relation = 'self'))[1] as self_id
        from app.contact_candidates(p_org, v.contact_id) k) cand
    left join public.patients shown
      on shown.organization_id = v.organization_id
     and shown.id = coalesce(v.subject_patient_id,
                             case when cand.selves = 1 then cand.self_id end)
     and (s.view = 'team' or (s.view = 'own' and app.is_my_patient(p_org, shown.id)))
    left join lateral (
      select x.message_text, x.media_kind from public.messages x
       where x.organization_id = v.organization_id and x.conversation_id = v.id
         and x.status <> 'draft'
       order by x.created_at desc, x.id desc
       limit 1) m on true
    left join public.user_profiles u on u.user_id = v.assigned_user_id
   where v.organization_id = p_org
     and (p_channel_id is null or v.channel_id = p_channel_id)
     and (p_id is null or v.id = p_id)
$$;
revoke all on function app.inbox_rows(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

create function public.inbox_list(
  p_org uuid,
  p_filter text,
  p_channel_id uuid default null,
  p_search text default '',
  p_before timestamptz default null,
  p_limit integer default 50
)
returns table (
  id uuid, channel_id uuid, channel_name text, channel_status text, contact_id uuid,
  address_kind text, address text, display_name text, shown_name text, preview text,
  preview_kind text, last_message_at timestamptz, unread_count integer, assignee_id uuid,
  assignee_name text, status text, has_patient boolean, ai_paused boolean,
  subject_patient_id uuid, ai_paused_until timestamptz, ai_paused_indefinitely boolean,
  waiting_human boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_words text[];
  v_digits text;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_filter is null or p_filter not in ('all', 'mine', 'unassigned', 'no_patient',
                                        'waiting_human', 'ai_paused') then
    raise exception using errcode = '22023', message = 'invalid_filter';
  end if;
  -- Menos de 2 caracteres úteis (só pontuação, um caractere) não é busca.
  if char_length(regexp_replace(coalesce(p_search, ''), '[()*,;\s]', '', 'g')) >= 2 then
    v_words := array_remove(
      regexp_split_to_array(app.search_fold(p_search), '[\s,;]+'), '');
    -- Número como se digita: com +, espaços, traços e parênteses.
    if p_search ~ '^[\s\d()+.-]+$'
       and char_length(regexp_replace(p_search, '\D', '', 'g')) >= 4 then
      v_digits := regexp_replace(p_search, '\D', '', 'g');
    end if;
  end if;

  return query
    select r.* from app.inbox_rows(p_org, p_channel_id) r
     where (p_filter = 'all'
            or (p_filter = 'mine' and r.assignee_id = auth.uid())
            or (p_filter = 'unassigned' and r.assignee_id is null)
            or (p_filter = 'no_patient' and not r.has_patient)
            or (p_filter = 'waiting_human' and r.waiting_human)
            or (p_filter = 'ai_paused' and r.ai_paused))
       and (p_before is null or r.last_message_at < p_before)
       and (v_words is null
            or not exists (
                 select 1 from unnest(v_words) w
                  where strpos(app.search_fold(r.shown_name), w) = 0
                    and strpos(app.search_fold(r.display_name), w) = 0)
            or (v_digits is not null and r.address_kind = 'phone' and exists (
                 select 1 from unnest(app.phone_variants(r.address)) t
                  where strpos(regexp_replace(t, '\D', '', 'g'), v_digits) > 0)))
     -- shortcut: o cursor é só o horário; duas conversas no mesmo microssegundo na virada da
     -- página perderiam uma.
     order by r.last_message_at desc, r.id
     limit least(greatest(coalesce(p_limit, 50), 1), 50);
end;
$$;

create function public.inbox_conversation(p_org uuid, p_conversation_id uuid)
returns table (
  id uuid, channel_id uuid, channel_name text, channel_status text, contact_id uuid,
  address_kind text, address text, display_name text, shown_name text, preview text,
  preview_kind text, last_message_at timestamptz, unread_count integer, assignee_id uuid,
  assignee_name text, status text, has_patient boolean, ai_paused boolean,
  subject_patient_id uuid, ai_paused_until timestamptz, ai_paused_indefinitely boolean,
  waiting_human boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_conversation_id is null then
    return;
  end if;
  return query select r.* from app.inbox_rows(p_org, null, p_conversation_id) r;
end;
$$;

create or replace function public.inbox_counts(p_org uuid, p_channel_id uuid default null)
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
  return (
    select jsonb_build_object(
             'all', count(*),
             'mine', count(*) filter (where r.assignee_id = auth.uid()),
             'unassigned', count(*) filter (where r.assignee_id is null),
             'no_patient', count(*) filter (where not r.has_patient),
             'waiting_human', count(*) filter (where r.waiting_human),
             'ai_paused', count(*) filter (where r.ai_paused))
      from app.inbox_rows(p_org, p_channel_id) r);
end;
$$;

-- O fio passa a trazer os eventos (linha pequena no meio da conversa). Evento: event_kind
-- preenchido, author_name = quem fez, target_name = para quem.
create function public.inbox_thread(
  p_org uuid,
  p_conversation_id uuid,
  p_before timestamptz default null,
  p_limit integer default 50
)
returns table (
  id uuid, direction text, author_kind text, author_name text, message_text text,
  media_kind text, transcript text, status text, error_code text, created_at timestamptz,
  event_kind text, target_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not exists (select 1 from public.conversations v
                  where v.id = p_conversation_id and v.organization_id = p_org) then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  return query
    select t.* from (
      select m.id, m.direction, m.author_kind,
             coalesce(nullif(btrim(u.preferred_name), ''), u.full_name) as author_name,
             m.message_text, m.media_kind, m.media_meta ->> 'transcript' as transcript,
             m.status, m.error_code, m.created_at, null::text as event_kind,
             null::text as target_name
        from public.messages m
        left join public.user_profiles u on u.user_id = m.author_user_id
       where m.organization_id = p_org and m.conversation_id = p_conversation_id
         and m.status <> 'draft'
         and (p_before is null or m.created_at < p_before)
      union all
      select e.id, null, null, coalesce(nullif(btrim(a.preferred_name), ''), a.full_name),
             null, null, null, null, null, e.created_at, e.kind,
             coalesce(nullif(btrim(g.preferred_name), ''), g.full_name)
        from public.conversation_events e
        left join public.user_profiles a on a.user_id = e.actor_user_id
        left join public.user_profiles g on g.user_id = e.target_user_id
       where e.organization_id = p_org and e.conversation_id = p_conversation_id
         and (p_before is null or e.created_at < p_before)
    ) t
     order by t.created_at desc, t.id desc
     limit least(greatest(coalesce(p_limit, 50), 1), 50);
end;
$$;

create or replace function public.reply_in_conversation(
  p_org uuid,
  p_conversation_id uuid,
  p_text text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text := regexp_replace(coalesce(p_text, ''), '^\s+|\s+$', '', 'g');
  v_channel_status text;
  v_assignee uuid;
  v_status text;
  -- Prefixo por pessoa: a chave da tela não esbarra na de outra pessoa nem na da IA.
  v_key text := 'ui:' || auth.uid() || ':' || p_idempotency_key;
  v_id uuid;
  v_conv uuid;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_text) not between 1 and 4096 then
    raise exception using errcode = '22023', message = 'invalid_text';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'invalid_key';
  end if;
  -- A trava da conversa serializa dois envios com a mesma chave.
  select c.status, v.assigned_user_id, v.status into v_channel_status, v_assignee, v_status
    from public.conversations v
    join public.channels c on c.id = v.channel_id and c.organization_id = v.organization_id
   where v.id = p_conversation_id and v.organization_id = p_org
     for update of v;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;

  select m.id, m.conversation_id into v_id, v_conv from public.messages m
   where m.organization_id = p_org and m.idempotency_key = v_key;
  if found then
    if v_conv <> p_conversation_id then
      raise exception using errcode = '22023', message = 'invalid_key';
    end if;
    return v_id;
  end if;

  if v_channel_status = 'disabled' then
    raise exception using errcode = 'P0001', message = 'channel_unavailable';
  end if;
  -- Canal caído aceita: a mensagem espera (worker de envio).
  insert into public.messages (organization_id, conversation_id, direction, author_kind,
                               author_user_id, message_text, status, idempotency_key)
  values (p_org, p_conversation_id, 'out', 'user', auth.uid(), v_text, 'queued', v_key)
  returning id into v_id;
  -- Quem responde e é o responsável está a atender: a IA cala até ele devolver. Outra pessoa
  -- cala só 5 min, renovados a cada resposta, sem encurtar uma pausa maior.
  update public.conversations v set status = 'open', last_message_at = now(),
         ai_paused_indefinitely = v.ai_paused_indefinitely
           or coalesce(v_assignee = auth.uid(), false),
         ai_paused_until = case
           when coalesce(v_assignee = auth.uid(), false) or v.ai_paused_indefinitely then null
           else greatest(v.ai_paused_until, now() + interval '5 minutes') end
   where v.id = p_conversation_id and v.organization_id = p_org;
  if v_status = 'closed' then
    perform app.add_conversation_event(p_org, p_conversation_id, 'reopened');
  end if;
  perform app.log_event(p_org, 'message_sent', 'message', v_id::text, null,
                        jsonb_build_object('conversation_id', p_conversation_id));
  return v_id;
end;
$$;

-- p_expected = o responsável que a tela mostrava (nulo = livre). Assumir ou receber cala a IA
-- até devolver; soltar devolve à IA, a não ser que haja um pedido de pessoa em aberto.
create function public.assign_conversation(
  p_org uuid, p_conversation_id uuid, p_user_id uuid, p_expected uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.conversations%rowtype;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select * into v from public.conversations c
   where c.id = p_conversation_id and c.organization_id = p_org for update;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  -- Repetir o gesto (duplo clique, duas abas) não muda nada.
  if v.assigned_user_id is not distinct from p_user_id then
    return;
  end if;
  if v.assigned_user_id is distinct from p_expected then
    raise exception using errcode = 'P0001', message = 'assignment_conflict';
  end if;
  if p_user_id is not null and not app.can_receive_conversations(p_org, p_user_id) then
    raise exception using errcode = '22023', message = 'assignee_invalid';
  end if;
  update public.conversations c set
         assigned_user_id = p_user_id,
         status = 'open',
         ai_paused_indefinitely = case
           when p_user_id is not null then true
           when v.handoff_at is null then false
           else v.ai_paused_indefinitely end,
         ai_paused_until = case
           when p_user_id is null and v.handoff_at is not null then v.ai_paused_until end
   where c.id = p_conversation_id and c.organization_id = p_org;
  if v.status = 'closed' then
    perform app.add_conversation_event(p_org, p_conversation_id, 'reopened');
  end if;
  perform app.add_conversation_event(p_org, p_conversation_id,
    case when p_user_id is null then 'released'
         when p_user_id = auth.uid() then 'claimed'
         else 'transferred' end,
    p_user_id);
end;
$$;

-- p_minutes: 30, 120 ou nulo (até devolver). Nunca encurta. Pausa com prazo não põe responsável
-- (senão a IA não voltava no prazo); "até devolver" sem responsável faz quem clicou assumir.
create function public.set_ai_pause(p_org uuid, p_conversation_id uuid, p_minutes integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.conversations%rowtype;
  v_until timestamptz;
  v_extends boolean;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_minutes is not null and p_minutes not in (30, 120) then
    raise exception using errcode = '22023', message = 'invalid_duration';
  end if;
  select * into v from public.conversations c
   where c.id = p_conversation_id and c.organization_id = p_org for update;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  if v.status = 'closed' then
    raise exception using errcode = 'P0001', message = 'conversation_closed';
  end if;
  v_until := now() + make_interval(mins => p_minutes);
  -- A folga de 1 min faz o duplo clique não contar como pausa maior.
  v_extends := not v.ai_paused_indefinitely
    and (p_minutes is null
         or coalesce(v.ai_paused_until < v_until - interval '1 minute', true));
  if not v_extends and (p_minutes is not null or v.assigned_user_id is not null) then
    return;
  end if;
  update public.conversations c set
         assigned_user_id = coalesce(v.assigned_user_id,
                                     case when p_minutes is null then auth.uid() end),
         ai_paused_indefinitely = v.ai_paused_indefinitely or p_minutes is null,
         ai_paused_until = case
           when v.ai_paused_indefinitely or p_minutes is null then null
           when v_extends then v_until
           else v.ai_paused_until end
   where c.id = p_conversation_id and c.organization_id = p_org;
  perform app.add_conversation_event(p_org, p_conversation_id, 'ai_paused',
    case when p_minutes is null and v.assigned_user_id is null then auth.uid() end);
end;
$$;

-- Devolver à IA: limpa a pausa e o pedido de pessoa e solta o responsável.
create function public.resume_ai(p_org uuid, p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.conversations%rowtype;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select * into v from public.conversations c
   where c.id = p_conversation_id and c.organization_id = p_org for update;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  if v.assigned_user_id is null and not v.ai_paused_indefinitely and v.handoff_at is null
     and coalesce(v.ai_paused_until <= now(), true) then
    return;
  end if;
  update public.conversations c set
         assigned_user_id = null, ai_paused_until = null, ai_paused_indefinitely = false,
         ai_pause_reason = null, handoff_at = null, handoff_reason = null
   where c.id = p_conversation_id and c.organization_id = p_org;
  perform app.add_conversation_event(p_org, p_conversation_id, 'ai_resumed');
end;
$$;

-- Encerrar não solta o responsável; com p_resume_ai devolve ANTES de encerrar.
create function public.set_conversation_status(
  p_org uuid, p_conversation_id uuid, p_status text, p_resume_ai boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_status is null or p_status not in ('open', 'closed') then
    raise exception using errcode = '22023', message = 'invalid_status';
  end if;
  select c.status into v_status from public.conversations c
   where c.id = p_conversation_id and c.organization_id = p_org for update;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  if v_status = p_status then
    return;
  end if;
  if p_status = 'closed' and p_resume_ai then
    perform public.resume_ai(p_org, p_conversation_id);
  end if;
  update public.conversations c set status = p_status
   where c.id = p_conversation_id and c.organization_id = p_org;
  perform app.add_conversation_event(p_org, p_conversation_id,
    case when p_status = 'closed' then 'closed' else 'reopened' end);
end;
$$;

-- Quem pode receber uma conversa ("Atribuir" e "Responsáveis por número"). Sem e-mail: quem só vê
-- conversas não vê a equipe; sem perfil o nome sai nulo.
create function public.conversation_assignees(p_org uuid)
returns table (user_id uuid, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not (app.has_permission(p_org, 'ai_channels.conversations_view')
             or app.has_permission(p_org, 'ai_channels.channels_connect')
             or app.has_permission(p_org, 'automations.whatsapp_connect')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select m.user_id,
           coalesce(nullif(btrim(u.preferred_name), ''), u.full_name)
      from public.memberships m
      left join public.user_profiles u on u.user_id = m.user_id
     where m.organization_id = p_org and app.can_receive_conversations(p_org, m.user_id)
     order by 2, 1;
end;
$$;

-- Substitui a lista inteira; lista vazia = todos com conversations_view recebem.
create function public.set_channel_responsibles(p_org uuid, p_channel_id uuid, p_user_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := coalesce(p_user_ids, '{}');
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not (app.has_permission(p_org, 'ai_channels.channels_connect')
             or app.has_permission(p_org, 'automations.whatsapp_connect')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  -- A trava do canal serializa duas gravações da lista.
  perform 1 from public.channels c
    where c.id = p_channel_id and c.organization_id = p_org for update;
  if not found then
    raise exception using errcode = '22023', message = 'channel_not_found';
  end if;
  if exists (select 1 from unnest(v_ids) i
              where i is null or not app.can_receive_conversations(p_org, i)) then
    raise exception using errcode = '22023', message = 'assignee_invalid';
  end if;
  delete from public.channel_responsibles r
   where r.organization_id = p_org and r.channel_id = p_channel_id and r.user_id <> all (v_ids);
  insert into public.channel_responsibles (organization_id, channel_id, user_id)
  select distinct p_org, p_channel_id, i from unnest(v_ids) i
  on conflict do nothing;
end;
$$;

-- Definições › Atendimento. Mesma permissão das outras opções de atendimento em org_settings.
create function public.set_service_settings(
  p_org uuid, p_sign_team_messages boolean, p_team_send_wait_minutes integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'clinic_settings.hours_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_sign_team_messages is null then
    raise exception using errcode = '22023', message = 'invalid_signature';
  end if;
  if p_team_send_wait_minutes is null or p_team_send_wait_minutes not between 0 and 240 then
    raise exception using errcode = '22023', message = 'invalid_wait';
  end if;
  insert into public.org_settings (organization_id, sign_team_messages, team_send_wait_minutes)
  values (p_org, p_sign_team_messages, p_team_send_wait_minutes)
  on conflict (organization_id) do update
    set sign_team_messages = excluded.sign_team_messages,
        team_send_wait_minutes = excluded.team_send_wait_minutes;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.inbox_list(uuid, text, uuid, text, timestamptz, integer)',
    'public.inbox_conversation(uuid, uuid)',
    'public.inbox_thread(uuid, uuid, timestamptz, integer)',
    'public.assign_conversation(uuid, uuid, uuid, uuid)',
    'public.set_ai_pause(uuid, uuid, integer)', 'public.resume_ai(uuid, uuid)',
    'public.set_conversation_status(uuid, uuid, text, boolean)',
    'public.conversation_assignees(uuid)',
    'public.set_channel_responsibles(uuid, uuid, uuid[])',
    'public.set_service_settings(uuid, boolean, integer)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- A assinatura vai no contexto do envio; o worker a põe só no texto que sai.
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
     where m.id = p_message_id and m.organization_id = p_org and m.direction = 'out'
  );
end;
$$;
