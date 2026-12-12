-- Núcleo de canais (Onda 2, tarefa 2.1): canais, contatos, conversas, mensagens e eventos de
-- webhook, mais as funções que o servidor usa para ingerir e enviar (só service_role).
--
--  - A clínica de toda gravação vem da LINHA DO CANAL (ou da conversa/mensagem), nunca do corpo
--    do webhook. O webhook não tem login: quem vale é o token do canal (guardado só como hash).
--  - authenticated só LÊ (RLS por permissão). Ninguém grava direto: só as funções abaixo.
--  - messages e channel_events são tabelas de registro: não levam app.enable_audit (o texto de
--    paciente nunca vai para o registro de atividades); message_text/memory_text são redigidos.
--  - O segredo do canal fica cifrado em app.channel_secrets (contexto channel:<org>:<canal>).

-- ---------------------------------------------------------------------------
-- Ação nova no registro de atividades: formato de mensagem não reconhecido (sem o texto).
-- ---------------------------------------------------------------------------
alter table app.audit_log drop constraint audit_log_action_check;
alter table app.audit_log add constraint audit_log_action_check
  check (action in ('insert', 'update', 'delete', 'read', 'login', 'logout', 'login_failed',
                    'export', 'print', 'password_reset_requested', 'password_changed',
                    'invite_accepted', 'session_ended', 'login_failed_flood',
                    'channel_unknown_format'));

insert into app.audit_redacted_columns values ('message_text'), ('memory_text')
  on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Celular do Brasil: as duas grafias (com e sem o nono dígito). A canônica (com o 9) vem primeiro.
-- Espelha lib/channels/address.ts (canonicalPhone / phoneVariants).
-- ---------------------------------------------------------------------------
create function app.phone_variants(p text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    when p ~ '^\+55[1-9][0-9][6-9][0-9]{7}$'
      then array['+55' || substr(p, 4, 2) || '9' || substr(p, 6), p]
    when p ~ '^\+55[1-9][0-9]9[0-9]{8}$'
      then array[p, '+55' || substr(p, 4, 2) || substr(p, 7)]
    else array[p]
  end
$$;

revoke all on function app.phone_variants(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Canais
-- ---------------------------------------------------------------------------
create table public.channels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('whatsapp_waha', 'whatsapp_meta', 'instagram', 'messenger',
                                     'telegram', 'web_chat')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  status text not null default 'pending'
    check (status in ('pending', 'connecting', 'connected', 'disconnected', 'error', 'disabled')),
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  external_id text check (char_length(external_id) <= 200),
  -- sha256 hex do token da URL do webhook; o token em si nunca é gravado.
  webhook_token_hash text not null unique check (webhook_token_hash ~ '^[0-9a-f]{64}$'),
  config jsonb not null default '{}',
  last_status_at timestamptz,
  created_at timestamptz not null default now(),
  -- Sem FK: sobrevive à exclusão do usuário.
  created_by uuid,
  updated_at timestamptz not null default now(),
  disabled_at timestamptz,
  unique (id, organization_id)
);

comment on table public.channels is
  'Canal de mensagens da clínica (WhatsApp, Instagram...). Segredo cifrado fica em app.channel_secrets; o token do webhook só como hash.';

create trigger zz_guard_immutable_keys
  before update on public.channels
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'kind', 'webhook_token_hash', 'created_at', 'created_by');
create trigger channels_touch
  before update on public.channels
  for each row execute function app.touch_updated_at();

select app.enable_audit('public.channels');

-- Segredo cifrado (AES-GCM, contexto channel:<org>:<canal>). Ninguém do app lê direto.
create table app.channel_secrets (
  channel_id uuid primary key,
  organization_id uuid not null,
  secret_ciphertext text not null check (char_length(secret_ciphertext) > 0),
  foreign key (channel_id, organization_id) references public.channels (id, organization_id)
    on delete cascade
);

create trigger zz_guard_immutable_keys
  before update on app.channel_secrets
  for each row execute function app.guard_immutable_keys('channel_id', 'organization_id');

alter table app.channel_secrets enable row level security;
revoke all on table app.channel_secrets from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Contatos (quem escreve; paciente ou não)
-- ---------------------------------------------------------------------------
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  address_kind text not null
    check (address_kind in ('phone', 'telegram', 'instagram', 'messenger', 'web_visitor')),
  address text not null check (char_length(address) between 1 and 200),
  display_name text check (char_length(display_name) <= 200),
  opt_out_ai_at timestamptz,
  opt_out_marketing_at timestamptz,
  only_human boolean not null default false,
  is_internal boolean not null default false,
  last_inbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, address_kind, address)
);

comment on table public.contacts is
  'Contato de mensagens: um endereço (telefone, usuário do Telegram...) por clínica. Celular BR guardado com o nono dígito.';

create trigger zz_guard_immutable_keys
  before update on public.contacts
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'address_kind', 'address', 'created_at');
create trigger contacts_touch
  before update on public.contacts
  for each row execute function app.touch_updated_at();

select app.enable_audit('public.contacts');

-- ---------------------------------------------------------------------------
-- Conversas (um contato em um canal)
-- ---------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  channel_id uuid not null,
  contact_id uuid not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  subject_patient_id uuid,
  assigned_user_id uuid,
  ai_paused_until timestamptz,
  ai_paused_indefinitely boolean not null default false,
  ai_pause_reason text check (char_length(ai_pause_reason) <= 200),
  handoff_at timestamptz,
  handoff_reason text check (char_length(handoff_reason) <= 200),
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz,
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, channel_id, contact_id),
  foreign key (channel_id, organization_id) references public.channels (id, organization_id),
  foreign key (contact_id, organization_id) references public.contacts (id, organization_id),
  foreign key (subject_patient_id, organization_id)
    references public.patients (id, organization_id)
);

create index conversations_org_last_message_idx
  on public.conversations (organization_id, last_message_at desc);
create index conversations_contact_idx on public.conversations (contact_id, organization_id);
create index conversations_channel_idx on public.conversations (channel_id, organization_id);

comment on table public.conversations is
  'Conversa de um contato em um canal. Reabre sozinha quando chega mensagem.';

-- Quem atende precisa ser membro ativo da MESMA clínica.
create function app.check_conversation_assignee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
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

revoke all on function app.check_conversation_assignee()
  from public, anon, authenticated, service_role;

create trigger conversations_assignee
  before insert or update of assigned_user_id on public.conversations
  for each row execute function app.check_conversation_assignee();
create trigger zz_guard_immutable_keys
  before update on public.conversations
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'channel_id', 'contact_id', 'created_at');
create trigger conversations_touch
  before update on public.conversations
  for each row execute function app.touch_updated_at();

select app.enable_audit('public.conversations');

-- ---------------------------------------------------------------------------
-- Mensagens (registro: sem auditoria; o texto nunca vai para o registro de atividades)
-- ---------------------------------------------------------------------------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  conversation_id uuid not null,
  direction text not null check (direction in ('in', 'out')),
  author_kind text not null check (author_kind in ('contact', 'user', 'agent', 'automation', 'system')),
  author_user_id uuid,
  agent_turn_id uuid,
  message_text text check (char_length(message_text) <= 8010),
  media_kind text not null default 'none'
    check (media_kind in ('none', 'image', 'audio', 'video', 'document', 'sticker', 'location',
                          'contact', 'other')),
  media_meta jsonb,
  external_id text check (char_length(external_id) <= 200),
  status text not null check (status in ('received', 'queued', 'draft', 'sent', 'delivered',
                                         'read', 'failed')),
  error_code text check (error_code ~ '^[a-z0-9_]{1,40}$'),
  idempotency_key text check (char_length(idempotency_key) between 1 and 200),
  reply_to_message_id uuid,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (id, organization_id),
  unique (organization_id, conversation_id, external_id),
  unique (organization_id, idempotency_key),
  foreign key (conversation_id, organization_id)
    references public.conversations (id, organization_id),
  foreign key (reply_to_message_id, organization_id)
    references public.messages (id, organization_id)
);

create index messages_conversation_idx
  on public.messages (conversation_id, organization_id, created_at);

comment on table public.messages is
  'Mensagens de conversa. Tabela de registro: só as funções do servidor gravam; sem auditoria (texto de paciente).';

create trigger zz_guard_immutable_keys
  before update on public.messages
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'conversation_id', 'direction', 'author_kind', 'author_user_id',
    'agent_turn_id', 'message_text', 'media_kind', 'media_meta', 'idempotency_key',
    'reply_to_message_id', 'created_at');

-- ---------------------------------------------------------------------------
-- Eventos de webhook (registro; nunca o corpo)
-- ---------------------------------------------------------------------------
create table public.channel_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  channel_id uuid not null,
  received_at timestamptz not null default now(),
  event_type text not null check (char_length(event_type) between 1 and 40),
  external_id text check (char_length(external_id) <= 200),
  outcome text not null
    check (outcome in ('accepted', 'duplicate', 'ignored', 'bad_signature', 'failed')),
  error_code text check (error_code ~ '^[a-z0-9_]{1,40}$'),
  foreign key (channel_id, organization_id) references public.channels (id, organization_id)
);

create index channel_events_channel_idx
  on public.channel_events (organization_id, channel_id, received_at desc);

comment on table public.channel_events is
  'O que chegou em cada webhook e o que foi feito. Sem corpo, sem texto.';

create trigger zz_guard_immutable_keys
  before update on public.channel_events
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'channel_id', 'received_at', 'event_type', 'external_id', 'outcome',
    'error_code');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
revoke all on table public.channels, public.contacts, public.conversations, public.messages,
  public.channel_events from public, anon, authenticated, service_role;
grant select on table public.channels, public.contacts, public.conversations, public.messages,
  public.channel_events to authenticated, service_role;
grant update (status, phone_e164, last_status_at, updated_at) on public.channels to service_role;

alter table public.channels enable row level security;
alter table public.contacts enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.channel_events enable row level security;

create policy channels_select on public.channels for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.channels_connect'))
         or organization_id in (select app.orgs_with_permission('ai_channels.channels_disconnect'))
         or organization_id in (select app.orgs_with_permission('automations.whatsapp_view'))
         or organization_id in (select app.orgs_with_permission('ai_channels.conversations_view')));
create policy contacts_select on public.contacts for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.conversations_view')));
create policy conversations_select on public.conversations for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.conversations_view')));
create policy messages_select on public.messages for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.conversations_view')));
create policy channel_events_select on public.channel_events for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.channels_connect')));

-- ---------------------------------------------------------------------------
-- Ingestão de mensagem recebida. A clínica é a da linha do canal.
-- Canal inexistente ou desligado: uma linha de nulos (nada é gravado).
-- ---------------------------------------------------------------------------
create function public.ingest_inbound_message(
  p_channel_id uuid,
  p_address_kind text,
  p_address text,
  p_display_name text,
  p_external_id text,
  p_text text,
  p_media_kind text,
  p_media_meta jsonb,
  p_sent_at timestamptz,
  p_opt_out_marketing boolean
)
returns table (message_id uuid, conversation_id uuid, contact_id uuid, duplicate boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_org uuid;
  v_status text;
  v_variants text[];
  v_contact uuid;
  v_conv uuid;
  v_msg uuid;
  v_text text := p_text;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select c.organization_id, c.status into v_org, v_status
    from public.channels c where c.id = p_channel_id
    for share;
  if not found or v_status = 'disabled' then
    return query select null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  v_variants := case when p_address_kind = 'phone' then app.phone_variants(p_address)
                     else array[p_address] end;

  -- Contato: a grafia canônica (com o 9) tem prioridade se já existirem as duas.
  select ct.id into v_contact from public.contacts ct
   where ct.organization_id = v_org and ct.address_kind = p_address_kind
     and ct.address = any (v_variants)
   order by (ct.address = v_variants[1]) desc
   limit 1;
  if v_contact is null then
    insert into public.contacts (organization_id, address_kind, address, display_name)
    values (v_org, p_address_kind, v_variants[1], nullif(btrim(p_display_name), ''))
    on conflict (organization_id, address_kind, address) do nothing
    returning id into v_contact;
    if v_contact is null then
      select ct.id into v_contact from public.contacts ct
       where ct.organization_id = v_org and ct.address_kind = p_address_kind
         and ct.address = v_variants[1];
    end if;
  end if;

  update public.contacts ct set
    display_name = coalesce(ct.display_name, nullif(btrim(p_display_name), '')),
    opt_out_marketing_at = coalesce(ct.opt_out_marketing_at,
                                    case when p_opt_out_marketing then now() end)
   where ct.id = v_contact and ct.organization_id = v_org;

  select v.id into v_conv from public.conversations v
   where v.organization_id = v_org and v.channel_id = p_channel_id and v.contact_id = v_contact;
  if v_conv is null then
    insert into public.conversations (organization_id, channel_id, contact_id)
    values (v_org, p_channel_id, v_contact)
    on conflict (organization_id, channel_id, contact_id) do nothing
    returning id into v_conv;
    if v_conv is null then
      select v.id into v_conv from public.conversations v
       where v.organization_id = v_org and v.channel_id = p_channel_id
         and v.contact_id = v_contact;
    end if;
  end if;

  if char_length(v_text) > 8000 then
    v_text := left(v_text, 8000) || '…[cortado]';
  end if;

  insert into public.messages (organization_id, conversation_id, direction, author_kind,
                               message_text, media_kind, media_meta, external_id, status, sent_at)
  values (v_org, v_conv, 'in', 'contact', v_text, coalesce(p_media_kind, 'none'), p_media_meta,
          p_external_id, 'received', coalesce(p_sent_at, now()))
  on conflict (organization_id, conversation_id, external_id) do nothing
  returning id into v_msg;

  if v_msg is null then
    select m.id into v_msg from public.messages m
     where m.organization_id = v_org and m.conversation_id = v_conv
       and m.external_id = p_external_id;
    return query select v_msg, v_conv, v_contact, true;
    return;
  end if;

  -- Só mensagem nova mexe em "última vez que escreveu": reenvio do provedor não reabre janela.
  update public.contacts ct set last_inbound_at = now()
   where ct.id = v_contact and ct.organization_id = v_org;

  update public.conversations v set
    status = 'open',
    unread_count = v.unread_count + 1,
    last_inbound_at = now(),
    last_message_at = now()
   where v.id = v_conv and v.organization_id = v_org;

  if p_media_meta ->> 'unknown' = 'true' then
    -- Só o aviso e o canal: nunca o texto da mensagem.
    perform app.log_event(v_org, 'channel_unknown_format', 'message', v_msg::text, null,
                          jsonb_build_object('channel_id', p_channel_id));
  end if;

  return query select v_msg, v_conv, v_contact, false;
end;
$$;

revoke all on function public.ingest_inbound_message(uuid, text, text, text, text, text, text,
  jsonb, timestamptz, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ingest_inbound_message(uuid, text, text, text, text, text, text,
  jsonb, timestamptz, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- Fila de saída. A conversa tem de ser da clínica informada; a mesma chave devolve a mesma mensagem.
-- ---------------------------------------------------------------------------
create function app.queue_outbound_message(
  p_org uuid,
  p_conversation_id uuid,
  p_text text,
  p_author_kind text,
  p_author_user_id uuid,
  p_agent_turn_id uuid,
  p_idempotency_key text,
  p_status text default 'queued'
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
  if p_status not in ('queued', 'draft') then
    raise exception using errcode = '22023', message = 'invalid_status';
  end if;
  perform 1 from public.conversations v
   where v.id = p_conversation_id and v.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;

  if p_idempotency_key is not null then
    select m.id into v_id from public.messages m
     where m.organization_id = p_org and m.idempotency_key = p_idempotency_key;
    if found then
      return v_id;
    end if;
  end if;

  insert into public.messages (organization_id, conversation_id, direction, author_kind,
                               author_user_id, agent_turn_id, message_text, status,
                               idempotency_key)
  values (p_org, p_conversation_id, 'out', p_author_kind, p_author_user_id, p_agent_turn_id,
          p_text, p_status, p_idempotency_key)
  on conflict (organization_id, idempotency_key) do nothing
  returning id into v_id;
  if v_id is null then
    select m.id into v_id from public.messages m
     where m.organization_id = p_org and m.idempotency_key = p_idempotency_key;
  end if;
  return v_id;
end;
$$;

revoke all on function app.queue_outbound_message(uuid, uuid, text, text, uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function app.queue_outbound_message(uuid, uuid, text, text, uuid, uuid, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- Resultado do envio: queued -> sent -> delivered -> read, nunca para trás.
-- failed só vale sobre queued/sent. external_id só se ainda vazio.
-- ---------------------------------------------------------------------------
create function app.apply_outbound_result(
  p_message_id uuid,
  p_status text,
  p_external_id text,
  p_error_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_conv uuid;
  v_old text;
  v_sent_at timestamptz;
  v_rank constant text[] := array['queued', 'sent', 'delivered', 'read'];
begin
  if p_status not in ('sent', 'delivered', 'read', 'failed') then
    raise exception using errcode = '22023', message = 'invalid_status';
  end if;
  select m.organization_id, m.conversation_id, m.status, m.sent_at
    into v_org, v_conv, v_old, v_sent_at
    from public.messages m
   where m.id = p_message_id and m.direction = 'out'
   for update;
  if not found then
    return;
  end if;

  if p_status = 'failed' then
    if v_old not in ('queued', 'sent') then
      return;
    end if;
    update public.messages m set
      status = 'failed',
      error_code = left(p_error_code, 40),
      external_id = coalesce(m.external_id, p_external_id)
     where m.id = p_message_id and m.organization_id = v_org;
    return;
  end if;

  if array_position(v_rank, v_old) is null
     or array_position(v_rank, p_status) <= array_position(v_rank, v_old) then
    return;
  end if;
  update public.messages m set
    status = p_status,
    external_id = coalesce(m.external_id, p_external_id),
    sent_at = coalesce(m.sent_at, now())
   where m.id = p_message_id and m.organization_id = v_org;
  if v_sent_at is null then
    update public.conversations v set last_outbound_at = now(), last_message_at = now()
     where v.id = v_conv and v.organization_id = v_org;
  end if;
end;
$$;

revoke all on function app.apply_outbound_result(uuid, text, text, text)
  from public, anon, authenticated, service_role;

create function public.mark_outbound_result(
  p_message_id uuid,
  p_status text,
  p_external_id text,
  p_error_code text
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
  perform app.apply_outbound_result(p_message_id, p_status, p_external_id, p_error_code);
end;
$$;

revoke all on function public.mark_outbound_result(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.mark_outbound_result(uuid, text, text, text) to service_role;

-- Ack do provedor: acha a saída só entre as conversas DESTE canal e da clínica do canal.
create function public.mark_outbound_result_by_external(
  p_channel_id uuid,
  p_external_id text,
  p_status text,
  p_error_code text
)
returns void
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
  select m.id into v_id
    from public.channels c
    join public.conversations v on v.channel_id = c.id and v.organization_id = c.organization_id
    join public.messages m on m.conversation_id = v.id and m.organization_id = v.organization_id
   where c.id = p_channel_id and m.direction = 'out' and m.external_id = p_external_id
   limit 1;
  if v_id is not null then
    perform app.apply_outbound_result(v_id, p_status, null, p_error_code);
  end if;
end;
$$;

revoke all on function public.mark_outbound_result_by_external(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.mark_outbound_result_by_external(uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- Evento de webhook (a clínica é a da linha do canal) e segredo cifrado do canal.
-- ---------------------------------------------------------------------------
create function public.record_channel_event(
  p_channel_id uuid,
  p_event_type text,
  p_external_id text,
  p_outcome text,
  p_error_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select c.organization_id into v_org from public.channels c where c.id = p_channel_id;
  if not found then
    return;
  end if;
  insert into public.channel_events (organization_id, channel_id, event_type, external_id,
                                     outcome, error_code)
  values (v_org, p_channel_id, left(p_event_type, 40), left(p_external_id, 200), p_outcome,
          left(p_error_code, 40));
end;
$$;

revoke all on function public.record_channel_event(uuid, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_channel_event(uuid, text, text, text, text)
  to service_role;

create function public.get_channel_secret(p_channel_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select s.secret_ciphertext into v_secret
    from app.channel_secrets s where s.channel_id = p_channel_id;
  return v_secret;
end;
$$;

revoke all on function public.get_channel_secret(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_channel_secret(uuid) to service_role;
