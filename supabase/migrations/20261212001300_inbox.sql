-- Caixa de entrada: ver e responder (Onda 2, tarefa 2.4a).
--  - Leituras exigem ai_channels.conversations_view; responder e reenviar, conversations_reply.
--  - Nome de paciente só para quem pode ver aquele paciente (patients.view; com "só os meus",
--    app.is_my_patient). Sem isso vale o nome do contato ou o número.
--  - Ninguém ganha escrita direta nas tabelas de canal.
--  - Quanto a mensagem da equipe espera o canal voltar: org_settings.team_send_wait_minutes.

alter table public.org_settings
  add column team_send_wait_minutes integer not null default 30
    constraint org_settings_team_send_wait_minutes_check
      check (team_send_wait_minutes between 0 and 240);

alter table app.audit_log drop constraint audit_log_action_check;
alter table app.audit_log add constraint audit_log_action_check
  check (action in ('insert', 'update', 'delete', 'read', 'login', 'logout', 'login_failed',
                    'export', 'print', 'password_reset_requested', 'password_changed',
                    'invite_accepted', 'session_ended', 'login_failed_flood',
                    'channel_unknown_format', 'agent_turn_checked', 'message_sent'));

create index messages_org_conversation_idx
  on public.messages (organization_id, conversation_id, created_at desc, id desc);

-- Falha, entrega e leitura não passavam pela conversa: a tela não saberia que o estado mudou.
-- Envio e reenvio já atualizam a conversa (e cada atualização vira linha de auditoria).
create function app.touch_conversation_on_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations v set updated_at = now()
   where v.id = new.conversation_id and v.organization_id = new.organization_id;
  return null;
end;
$$;
revoke all on function app.touch_conversation_on_status()
  from public, anon, authenticated, service_role;

create trigger messages_touch_on_status
  after update of status on public.messages
  for each row when (new.status in ('failed', 'delivered', 'read')
                     and new.status is distinct from old.status)
  execute function app.touch_conversation_on_status();

-- Sem acento e em minúscula: a mesma dobra do termo digitado e do texto comparado.
create function app.search_fold(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(lower(coalesce(p, '')), 'áàâãäåéèêëíìîïóòôõöúùûüçñ',
                   'aaaaaaeeeeiiiiooooouuuucn')
$$;
revoke all on function app.search_fold(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Linhas da caixa: fonte única da lista, das contagens e do cabeçalho. Sem grant para a sessão;
-- quem chama já conferiu a permissão.
-- shortcut: app.contact_candidates por linha; se uma clínica passar de alguns milhares de
-- conversas, materializar "tem cadastro" na conversa.
-- ---------------------------------------------------------------------------
create function app.inbox_rows(p_org uuid, p_channel_id uuid default null, p_id uuid default null)
returns table (
  id uuid, channel_id uuid, channel_name text, channel_status text, contact_id uuid,
  address_kind text, address text, display_name text, shown_name text, preview text,
  preview_kind text, last_message_at timestamptz, unread_count integer, assignee_id uuid,
  assignee_name text, status text, has_patient boolean, ai_paused boolean,
  subject_patient_id uuid)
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
         v.subject_patient_id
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
  subject_patient_id uuid)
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
  if p_filter is null or p_filter not in ('all', 'mine', 'unassigned', 'no_patient') then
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
            or (p_filter = 'no_patient' and not r.has_patient))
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
  subject_patient_id uuid)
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

-- Os números dos filtros numa passada só.
create function public.inbox_counts(p_org uuid, p_channel_id uuid default null)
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
             'no_patient', count(*) filter (where not r.has_patient))
      from app.inbox_rows(p_org, p_channel_id) r);
end;
$$;

-- O que mudou desde a última pergunta. Sem mudança, uma linha só com o relógio do servidor.
create function public.inbox_changes(p_org uuid, p_since timestamptz)
returns table (conversation_id uuid, updated_at timestamptz, server_now timestamptz)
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
  return query
    select c.id, c.updated_at, now()
      from (select 1) one
      left join lateral (
        select v.id, v.updated_at from public.conversations v
         where v.organization_id = p_org and v.updated_at > p_since
         order by v.updated_at desc
         limit 200) c on true;
end;
$$;

create function public.inbox_thread(
  p_org uuid,
  p_conversation_id uuid,
  p_before timestamptz default null,
  p_limit integer default 50
)
returns table (
  id uuid, direction text, author_kind text, author_name text, message_text text,
  media_kind text, transcript text, status text, error_code text, created_at timestamptz)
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
    select m.id, m.direction, m.author_kind,
           coalesce(nullif(btrim(u.preferred_name), ''), u.full_name),
           m.message_text, m.media_kind, m.media_meta ->> 'transcript', m.status, m.error_code,
           m.created_at
      from public.messages m
      left join public.user_profiles u on u.user_id = m.author_user_id
     where m.organization_id = p_org and m.conversation_id = p_conversation_id
       and m.status <> 'draft'
       and (p_before is null or m.created_at < p_before)
     order by m.created_at desc, m.id desc
     limit least(greatest(coalesce(p_limit, 50), 1), 50);
end;
$$;

create function public.reply_in_conversation(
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
  select c.status into v_channel_status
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
  update public.conversations v set status = 'open', last_message_at = now()
   where v.id = p_conversation_id and v.organization_id = p_org;
  perform app.log_event(p_org, 'message_sent', 'message', v_id::text, null,
                        jsonb_build_object('conversation_id', p_conversation_id));
  return v_id;
end;
$$;

create function public.retry_message(p_org uuid, p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v record;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select m.conversation_id, m.direction, m.author_kind, m.status, m.error_code, m.message_text
    into v
    from public.messages m
   where m.id = p_message_id and m.organization_id = p_org
     for update;
  if not found or v.direction <> 'out' or v.author_kind <> 'user' or v.status <> 'failed'
     -- Parte já chegou (ou pode ter chegado) ao paciente: não se repete.
     or v.error_code in ('partial_send', 'send_interrupted', 'send_unconfirmed')
     -- Número restrito pelo WhatsApp: cada tentativa conta contra ele.
     or v.error_code = 'number_restricted'
     -- Texto em parágrafos sai em várias bolhas e o erro do provedor é só o da última.
     or (v.error_code = 'provider_error' and v.message_text ~ '\n\s*\n') then
    raise exception using errcode = 'P0001', message = 'not_retryable';
  end if;
  if exists (select 1 from public.conversations cv
               join public.channels c
                 on c.id = cv.channel_id and c.organization_id = cv.organization_id
              where cv.id = v.conversation_id and cv.organization_id = p_org
                and c.status = 'disabled') then
    raise exception using errcode = 'P0001', message = 'channel_unavailable';
  end if;
  -- Sem o id antigo do provedor: senão o aviso de entrega do novo envio não acharia a linha.
  update public.messages m set status = 'queued', error_code = null, external_id = null,
         sent_at = null
   where m.id = p_message_id and m.organization_id = p_org;
  update public.conversations cv set last_message_at = now()
   where cv.id = v.conversation_id and cv.organization_id = p_org;
  perform app.enqueue_job(p_org, 'send_message', 'conv:' || v.conversation_id,
                          jsonb_build_object('messageId', p_message_id), 'send:' || p_message_id);
  perform app.log_event(p_org, 'message_sent', 'message', p_message_id::text, null,
                        jsonb_build_object('conversation_id', v.conversation_id, 'retry', true));
end;
$$;

-- p_seen = horário da mensagem mais nova que a tela mostrou.
create function public.mark_conversation_read(
  p_org uuid,
  p_conversation_id uuid,
  p_seen timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  -- Trava antes de olhar as mensagens: a que está chegando agora é esperada e vista.
  perform 1 from public.conversations v
    where v.id = p_conversation_id and v.organization_id = p_org for update;
  update public.conversations v set unread_count = 0
   where v.id = p_conversation_id and v.organization_id = p_org and v.unread_count > 0
     and (p_seen is null or not exists (
           select 1 from public.messages m
            where m.organization_id = p_org and m.conversation_id = v.id
              and m.direction = 'in' and m.created_at > p_seen));
end;
$$;

-- Selo do menu: conversas abertas com mensagem não lida.
create function public.inbox_badge(p_org uuid)
returns integer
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
  return (select count(*)::integer from public.conversations v
           where v.organization_id = p_org and v.status = 'open' and v.unread_count > 0);
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.inbox_list(uuid, text, uuid, text, timestamptz, integer)',
    'public.inbox_conversation(uuid, uuid)', 'public.inbox_counts(uuid, uuid)',
    'public.inbox_changes(uuid, timestamptz)',
    'public.inbox_thread(uuid, uuid, timestamptz, integer)',
    'public.reply_in_conversation(uuid, uuid, text, text)', 'public.retry_message(uuid, uuid)',
    'public.mark_conversation_read(uuid, uuid, timestamptz)', 'public.inbox_badge(uuid)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- O worker precisa saber desde quando a mensagem espera e quanto a clínica deixa esperar. A
-- espera começa no job (uma nova tentativa abre janela nova).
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
