-- Tarefa 2.10b (Onda 2): tela de configuração do agente.
--  1. Contato interno: public.set_contact_internal (a IA nunca responde a ele; o motor já lê a marca)
--     e is_internal na leitura da caixa (inbox_rows, inbox_list, inbox_conversation).
--  2. trigger_config ganha exclude_origin_channel_ids (cartão "Por origem": Atender só / Não atender).
-- Realtime: contacts não está na publicação; a função grava conversations.internal_changed_at, e o
-- UPDATE da conversa faz o cabeçalho reler (mesmo padrão da 2.4c).

alter table public.conversations add column internal_changed_at timestamptz;

create or replace function public.set_contact_internal(p_org uuid, p_conversation uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
  v_now boolean;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_on is null then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  select c.contact_id into v_contact from public.conversations c
   where c.id = p_conversation and c.organization_id = p_org for update;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  select ct.is_internal into v_now from public.contacts ct
   where ct.id = v_contact and ct.organization_id = p_org for update;
  -- Repetir o gesto (duplo clique, duas abas) não muda nada: nem auditoria, nem aviso ao Realtime.
  if v_now = p_on then
    return;
  end if;
  update public.contacts ct set is_internal = p_on
   where ct.id = v_contact and ct.organization_id = p_org;
  -- O contato tem uma conversa por canal: todas relêem (a marca é do contato).
  update public.conversations c set internal_changed_at = now()
   where c.contact_id = v_contact and c.organization_id = p_org;
end;
$$;
revoke all on function public.set_contact_internal(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_contact_internal(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- A caixa devolve is_internal (o tipo muda: recria as três funções, como a 2.4b)
-- ---------------------------------------------------------------------------
drop function public.inbox_list(uuid, text, uuid, text, timestamptz, integer);
drop function public.inbox_conversation(uuid, uuid);
drop function app.inbox_rows(uuid, uuid, uuid);

create function app.inbox_rows(p_org uuid, p_channel_id uuid default null, p_id uuid default null)
returns table (
  id uuid, channel_id uuid, channel_name text, channel_status text, contact_id uuid,
  address_kind text, address text, display_name text, shown_name text, preview text,
  preview_kind text, last_message_at timestamptz, unread_count integer, assignee_id uuid,
  assignee_name text, status text, has_patient boolean, ai_paused boolean,
  subject_patient_id uuid, ai_paused_until timestamptz, ai_paused_indefinitely boolean,
  waiting_human boolean, is_internal boolean)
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
              and h.status not in ('draft', 'failed') and h.created_at > v.handoff_at),
         ct.is_internal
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
  waiting_human boolean, is_internal boolean)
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
  waiting_human boolean, is_internal boolean)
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

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.inbox_list(uuid, text, uuid, text, timestamptz, integer)',
    'public.inbox_conversation(uuid, uuid)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- trigger_config: exclude_origin_channel_ids (mesma forma de origin_channel_ids; a exclusão vence,
-- como no Deskcomm; quem lê é a 2.11a). Recria as duas funções da 2.10a (o check chama pelo nome).
-- ---------------------------------------------------------------------------
create or replace function app.ai_trigger_config_valid(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  k text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return false;
  end if;
  if exists (select 1 from jsonb_object_keys(p) key
              where key <> all (array['audience', 'origin_channel_ids', 'exclude_origin_channel_ids',
                                      'business_hours_only', 'use_holidays', 'after_hours',
                                      'after_hours_notice'])) then
    return false;
  end if;
  if p ? 'audience' and not (jsonb_typeof(p -> 'audience') = 'string'
                             and p ->> 'audience' in ('all', 'patients', 'unknown')) then
    return false;
  end if;
  if p ? 'business_hours_only' and jsonb_typeof(p -> 'business_hours_only') <> 'boolean' then
    return false;
  end if;
  if p ? 'use_holidays' and jsonb_typeof(p -> 'use_holidays') <> 'boolean' then
    return false;
  end if;
  if p ? 'after_hours' and not (jsonb_typeof(p -> 'after_hours') = 'string'
                                and p ->> 'after_hours' in ('notice', 'silent')) then
    return false;
  end if;
  if p ? 'after_hours_notice' and not (jsonb_typeof(p -> 'after_hours_notice') = 'string'
                                       and length(p ->> 'after_hours_notice') <= 500) then
    return false;
  end if;
  foreach k in array array['origin_channel_ids', 'exclude_origin_channel_ids'] loop
    if p ? k and not (
         jsonb_typeof(p -> k) = 'array'
         and jsonb_array_length(p -> k) <= 50
         and not exists (
           select 1 from jsonb_array_elements(p -> k) e
            where jsonb_typeof(e) <> 'string'
               or e #>> '{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create or replace function app.ai_trigger_config_channels_ok(p_org uuid, p jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select not exists (
    select 1
      from jsonb_array_elements_text(coalesce(p -> 'origin_channel_ids', '[]')
                                     || coalesce(p -> 'exclude_origin_channel_ids', '[]')) e
     where not exists (select 1 from public.lead_channels l
                        where l.id = e::uuid and l.organization_id = p_org))
$$;
