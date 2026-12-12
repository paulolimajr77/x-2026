-- WhatsApp por QR code (WAHA) (Onda 2, tarefa 2.2): servidores WAHA da plataforma, ritmo de envio
-- por canal e as funções da clínica, do servidor do app e da plataforma.
--
--  - Canal WAHA: kind 'whatsapp_waha', external_id = nome da sessão no WAHA, config->>'server_id'.
--  - A chave do servidor chega JÁ CIFRADA pelo app (contexto waha:<servidor>) e só o service_role
--    a lê de volta; a tela da plataforma vê os 4 últimos caracteres.
--  - A clínica vem sempre da linha do canal; nas funções da clínica, p_org é conferido pela
--    permissão e o canal precisa ser dessa clínica.

-- ---------------------------------------------------------------------------
-- Servidores WAHA (globais, da plataforma)
-- ---------------------------------------------------------------------------
create table app.waha_servers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  base_url text not null
    check (char_length(base_url) <= 200 and base_url ~ '^https?://[^[:space:]]+$'),
  api_key_ciphertext text not null check (char_length(api_key_ciphertext) between 1 and 2048),
  api_key_last4 text check (char_length(api_key_last4) <= 4),
  max_sessions int not null check (max_sessions between 1 and 500),
  engine text not null default 'NOWEB',
  enabled boolean not null default true,
  signs_webhooks boolean not null default false,
  signed_count bigint not null default 0,
  unsigned_count bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger zz_guard_immutable_keys
  before update on app.waha_servers
  for each row execute function app.guard_immutable_keys('id', 'created_at');
alter table app.waha_servers enable row level security;
revoke all on table app.waha_servers from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Canais e mensagens: colunas novas
-- ---------------------------------------------------------------------------
alter table public.channels
  add column ai_test_mode boolean not null default true,
  add column paused_at timestamptz,
  add column starting_since timestamptz,
  add column health_restarts int not null default 0;
grant update (starting_since, health_restarts) on public.channels to service_role;

alter table public.messages add column delivered_at timestamptz;

-- Igual à 2.1, mais delivered_at na primeira vez que chegar 'delivered' ou 'read'.
create or replace function app.apply_outbound_result(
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
    sent_at = coalesce(m.sent_at, now()),
    delivered_at = coalesce(m.delivered_at,
                            case when p_status in ('delivered', 'read') then now() end)
   where m.id = p_message_id and m.organization_id = v_org;
  if v_sent_at is null then
    update public.conversations v set last_outbound_at = now(), last_message_at = now()
     where v.id = v_conv and v.organization_id = v_org;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Contadores do ritmo de envio (um por canal e dia, no fuso da clínica)
-- ---------------------------------------------------------------------------
create table app.channel_send_counters (
  channel_id uuid not null,
  organization_id uuid not null,
  day date not null,
  initiated int not null default 0,
  total int not null default 0,
  hour_start timestamptz,
  hour_count int not null default 0,
  last_sent_at timestamptz,
  primary key (channel_id, day),
  foreign key (channel_id, organization_id) references public.channels (id, organization_id)
    on delete cascade
);
create trigger zz_guard_immutable_keys
  before update on app.channel_send_counters
  for each row execute function app.guard_immutable_keys('channel_id', 'organization_id', 'day');
alter table app.channel_send_counters enable row level security;
revoke all on table app.channel_send_counters from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Clínica: conectar, desconectar, renomear, pausar (auditoria: gatilho de channels)
-- ---------------------------------------------------------------------------
create function public.connect_whatsapp_waha(p_org uuid, p_name text)
returns table (channel_id uuid, webhook_token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_server uuid;
  v_id uuid := gen_random_uuid();
  v_token text;
begin
  if not (app.has_permission(p_org, 'ai_channels.channels_connect')
          or app.has_permission(p_org, 'automations.whatsapp_connect')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not (app.has_module(p_org, 'ai_agent') or app.has_module(p_org, 'auto_messages')
          or app.has_module(p_org, 'social_channels') or app.has_module(p_org, 'web_chat')) then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception using errcode = '22023', message = 'invalid_name';
  end if;

  -- A vaga é contada entre todas as clínicas: as conexões simultâneas se enfileiram.
  perform pg_advisory_xact_lock(hashtextextended('waha_capacity', 0));
  select s.id into v_server
    from app.waha_servers s
   where s.enabled
     and (select count(*) from public.channels c
           where c.kind = 'whatsapp_waha' and c.status <> 'disabled'
             and c.config ->> 'server_id' = s.id::text) < s.max_sessions
   order by s.created_at, s.id
   limit 1;
  if v_server is null then
    raise exception using errcode = '22023', message = 'no_waha_capacity';
  end if;

  -- 32 bytes em base64url sem "="; no banco só o sha256 (como lib/channels/token.ts).
  v_token := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  insert into public.channels
    (id, organization_id, kind, name, status, external_id, webhook_token_hash, config,
     last_status_at, created_by)
  values
    (v_id, p_org, 'whatsapp_waha', v_name, 'connecting',
     'c' || left(p_org::text, 8) || '_' || left(v_id::text, 8),
     encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
     jsonb_build_object('server_id', v_server, 'pacing', '{}'::jsonb),
     now(), auth.uid());
  return query select v_id, v_token;
end;
$$;
revoke all on function public.connect_whatsapp_waha(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.connect_whatsapp_waha(uuid, text) to authenticated;

create function public.disconnect_channel(p_org uuid, p_channel_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission(p_org, 'ai_channels.channels_disconnect')
          or app.has_permission(p_org, 'automations.whatsapp_disconnect')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.channels c set
    status = 'disabled',
    disabled_at = coalesce(c.disabled_at, now()),
    last_status_at = now()
   where c.id = p_channel_id and c.organization_id = p_org and c.kind = 'whatsapp_waha';
  if not found then
    raise exception using errcode = '22023', message = 'channel_not_found';
  end if;
end;
$$;
revoke all on function public.disconnect_channel(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.disconnect_channel(uuid, uuid) to authenticated;

create function public.rename_channel(p_org uuid, p_channel_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  if not (app.has_permission(p_org, 'ai_channels.channels_connect')
          or app.has_permission(p_org, 'automations.whatsapp_connect')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception using errcode = '22023', message = 'invalid_name';
  end if;
  update public.channels c set name = v_name
   where c.id = p_channel_id and c.organization_id = p_org and c.status <> 'disabled'
     and c.kind = 'whatsapp_waha';
  if not found then
    raise exception using errcode = '22023', message = 'channel_not_found';
  end if;
end;
$$;
revoke all on function public.rename_channel(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.rename_channel(uuid, uuid, text) to authenticated;

create function public.set_channel_paused(p_org uuid, p_channel_id uuid, p_paused boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission(p_org, 'ai_channels.channels_connect')
          or app.has_permission(p_org, 'automations.whatsapp_connect')
          or app.has_permission(p_org, 'ai_channels.channels_disconnect')
          or app.has_permission(p_org, 'automations.whatsapp_disconnect')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.channels c set
    paused_at = case when p_paused then coalesce(c.paused_at, now()) end
   where c.id = p_channel_id and c.organization_id = p_org and c.status <> 'disabled'
     and c.kind = 'whatsapp_waha';
  if not found then
    raise exception using errcode = '22023', message = 'channel_not_found';
  end if;
end;
$$;
revoke all on function public.set_channel_paused(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_channel_paused(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Servidor do app (só service_role)
-- ---------------------------------------------------------------------------
-- Vale também para canal desligado: é preciso para apagar a sessão no WAHA.
create function public.waha_channel_runtime(p_channel_id uuid)
returns table (
  organization_id uuid, session text, server_id uuid, base_url text, api_key_ciphertext text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select c.organization_id, c.external_id, s.id, s.base_url, s.api_key_ciphertext
      from public.channels c
      join app.waha_servers s on s.id::text = c.config ->> 'server_id'
     where c.id = p_channel_id and c.kind = 'whatsapp_waha';
end;
$$;
revoke all on function public.waha_channel_runtime(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.waha_channel_runtime(uuid) to service_role;

create function public.set_channel_secret(p_channel_id uuid, p_ciphertext text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  insert into app.channel_secrets (channel_id, organization_id, secret_ciphertext)
  select c.id, c.organization_id, p_ciphertext from public.channels c where c.id = p_channel_id
  on conflict (channel_id) do update set secret_ciphertext = excluded.secret_ciphertext;
end;
$$;
revoke all on function public.set_channel_secret(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_channel_secret(uuid, text) to service_role;

create function public.abort_waha_channel(p_channel_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.channels c set status = 'disabled', disabled_at = now(), last_status_at = now()
   where c.id = p_channel_id and c.kind = 'whatsapp_waha' and c.status <> 'disabled';
end;
$$;
revoke all on function public.abort_waha_channel(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.abort_waha_channel(uuid) to service_role;

create function public.waha_webhook_context(p_token_hash text)
returns table (channel_id uuid, signs_webhooks boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select c.id, s.signs_webhooks
      from public.channels c
      join app.waha_servers s on s.id::text = c.config ->> 'server_id'
     where c.webhook_token_hash = p_token_hash and c.kind = 'whatsapp_waha';
end;
$$;
revoke all on function public.waha_webhook_context(text)
  from public, anon, authenticated, service_role;
grant execute on function public.waha_webhook_context(text) to service_role;

create function public.note_waha_webhook(p_channel_id uuid, p_signed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update app.waha_servers s set
    signed_count = s.signed_count + case when p_signed then 1 else 0 end,
    unsigned_count = s.unsigned_count + case when p_signed then 0 else 1 end
   where s.id::text = (select c.config ->> 'server_id' from public.channels c
                        where c.id = p_channel_id and c.kind = 'whatsapp_waha');
end;
$$;
revoke all on function public.note_waha_webhook(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.note_waha_webhook(uuid, boolean) to service_role;

-- Reserva a vez de um envio. allowed=false diz quanto esperar e por quê; só o permitido conta.
create function public.reserve_send_slot(p_channel_id uuid, p_initiated boolean)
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
           || coalesce(c.config -> 'pacing', '{}'::jsonb)
    into v_org, v_status, v_paused, v_tz, v_pacing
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

  -- A linha do dia é a trava do canal: quem chega junto espera aqui.
  v_day := (clock_timestamp() at time zone v_tz)::date;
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
  if v_hour_count >= (v_pacing ->> 'maxPerHour')::int then
    return query select false,
      ceil(extract(epoch from (v_hour_start + interval '1 hour' - v_now)))::int, 'hour_cap'::text;
    return;
  end if;

  -- Teto do dia: só para conversa iniciada pela clínica; resposta não paga.
  if p_initiated and v_initiated >= (v_pacing ->> 'maxInitiatedPerDay')::int then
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

-- ---------------------------------------------------------------------------
-- Plataforma (administrador com MFA). A leitura nunca devolve o texto cifrado.
-- ---------------------------------------------------------------------------
create function public.platform_list_waha_servers()
returns table (
  id uuid, name text, base_url text, api_key_last4 text, max_sessions int, engine text,
  enabled boolean, signs_webhooks boolean, signed_count bigint, unsigned_count bigint,
  used_sessions int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select s.id, s.name, s.base_url, s.api_key_last4, s.max_sessions, s.engine, s.enabled,
           s.signs_webhooks, s.signed_count, s.unsigned_count,
           (select count(*)::int from public.channels c
             where c.kind = 'whatsapp_waha' and c.status <> 'disabled'
               and c.config ->> 'server_id' = s.id::text)
      from app.waha_servers s
     order by s.created_at, s.id;
end;
$$;
revoke all on function public.platform_list_waha_servers()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_list_waha_servers() to authenticated;

-- p_ciphertext nulo mantém a chave; exigido em linha nova e quando o endereço muda (a chave
-- guardada nunca segue para um endereço que quem a digitou não viu).
create function public.platform_save_waha_server(
  p_id uuid,
  p_name text,
  p_base_url text,
  p_ciphertext text,
  p_last4 text,
  p_max_sessions int,
  p_engine text,
  p_enabled boolean,
  p_signs boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_exists boolean;
begin
  perform app.require_platform_admin();
  perform pg_advisory_xact_lock(hashtextextended('waha_capacity', 0));

  select s.base_url into v_url from app.waha_servers s where s.id = p_id;
  v_exists := found;
  if p_ciphertext is null and (not v_exists or v_url is distinct from p_base_url) then
    raise exception using errcode = '22023', message = 'key_required';
  end if;

  if v_exists then
    update app.waha_servers s set
      name = p_name,
      base_url = p_base_url,
      api_key_ciphertext = coalesce(p_ciphertext, s.api_key_ciphertext),
      api_key_last4 = case when p_ciphertext is null then s.api_key_last4 else p_last4 end,
      max_sessions = p_max_sessions,
      engine = p_engine,
      enabled = p_enabled,
      signs_webhooks = p_signs,
      updated_at = now()
     where s.id = p_id;
  else
    insert into app.waha_servers
      (id, name, base_url, api_key_ciphertext, api_key_last4, max_sessions, engine, enabled,
       signs_webhooks)
    values (p_id, p_name, p_base_url, p_ciphertext, p_last4, p_max_sessions, p_engine, p_enabled,
            p_signs);
  end if;

  -- Sem o segredo.
  perform app.log_event(
    null, case when v_exists then 'update' else 'insert' end, 'app.waha_servers', p_id::text, null,
    jsonb_build_object('key_changed', p_ciphertext is not null, 'base_url', p_base_url,
                       'max_sessions', p_max_sessions, 'enabled', p_enabled,
                       'signs_webhooks', p_signs), null
  );
  return p_id;
end;
$$;
revoke all on function public.platform_save_waha_server(uuid, text, text, text, text, int, text,
  boolean, boolean) from public, anon, authenticated, service_role;
grant execute on function public.platform_save_waha_server(uuid, text, text, text, text, int, text,
  boolean, boolean) to authenticated;

create function public.platform_delete_waha_server(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  perform pg_advisory_xact_lock(hashtextextended('waha_capacity', 0));
  if exists (select 1 from public.channels c
              where c.kind = 'whatsapp_waha' and c.status <> 'disabled'
                and c.config ->> 'server_id' = p_id::text) then
    raise exception using errcode = '22023', message = 'server_in_use';
  end if;
  delete from app.waha_servers s where s.id = p_id;
  if found then
    perform app.log_event(
      null, 'delete', 'app.waha_servers', p_id::text, null, '{}'::jsonb, null
    );
  end if;
end;
$$;
revoke all on function public.platform_delete_waha_server(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_delete_waha_server(uuid) to authenticated;
