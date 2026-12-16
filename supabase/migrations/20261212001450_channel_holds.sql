-- Tarefa 2.2r (Onda 2): conserto do envio no WhatsApp (porte do Deskcomm, com a 2.4s).
--
--  - Restrição 463/475 e disjuntor de saúde marcam o canal e seguram o envio (nunca descartam).
--  - Trava de reinício por canal: o vigia e a tela não reiniciam juntos.
--  - Proxy de saída por número (vence) ou padrão do servidor WAHA: só a plataforma grava e lê; a
--    senha chega JÁ CIFRADA pelo app (contexto proxy:channel:<id> / proxy:server:<id>).
--  - Limiares do disjuntor na proteção do canal (padrão de fábrica no código).

alter table public.channels
  add column restricted_at timestamptz,
  add column restricted_code text check (restricted_code in ('463', '475')),
  add column health_hold_until timestamptz,
  add column health_hold_reason text check (health_hold_reason in ('block_rate', 'response_rate')),
  add column health_checked_at timestamptz,
  add column restarted_at timestamptz,
  -- Religado: o que falhou antes (talvez com outro número) não conta no disjuntor.
  add column health_reset_at timestamptz;

-- Quantas vezes o provedor pediu para ir devagar nesta mensagem (reenvio desacelerado).
alter table public.messages add column resend_count smallint not null default 0;

-- ---------------------------------------------------------------------------
-- Proxy de saída
-- ---------------------------------------------------------------------------
create function app.proxy_address_ok(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when p ~* '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?:[0-9]{1,5}$'
              then split_part(p, ':', 2)::int between 1 and 65535
              else false end
$$;
revoke all on function app.proxy_address_ok(text) from public, anon, authenticated, service_role;

create table app.channel_proxies (
  channel_id uuid primary key,
  organization_id uuid not null,
  scheme text not null check (scheme in ('http', 'https', 'socks5')),
  server text not null check (char_length(server) <= 200 and app.proxy_address_ok(server)),
  username text check (username ~ '^[^[:space:]:]{1,200}$'),
  password_ciphertext text check (char_length(password_ciphertext) between 1 and 2048),
  updated_at timestamptz not null default now(),
  check (password_ciphertext is null or username is not null),
  foreign key (channel_id, organization_id) references public.channels (id, organization_id)
    on delete cascade
);
create trigger zz_guard_immutable_keys
  before update on app.channel_proxies
  for each row execute function app.guard_immutable_keys('channel_id', 'organization_id');
alter table app.channel_proxies enable row level security;
revoke all on table app.channel_proxies from public, anon, authenticated, service_role;

alter table app.waha_servers
  add column default_proxy jsonb,
  add column proxy_updated_at timestamptz;

-- O que gravar, a partir do que já existe. Senha guardada só segue para o mesmo endereço e usuário
-- (quem digitou a senha não viu o endereço novo). Servidor vazio = remover (nulo).
create function app.proxy_next(
  p_old jsonb, p_scheme text, p_server text, p_username text, p_cipher text, p_keep boolean
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_user text := nullif(btrim(coalesce(p_username, '')), '');
  v_server text := nullif(btrim(coalesce(p_server, '')), '');
  v_cipher text := p_cipher;
begin
  if v_server is null then
    return null;
  end if;
  if coalesce(p_scheme, '') not in ('http', 'https', 'socks5')
     or not app.proxy_address_ok(v_server) or char_length(v_server) > 200
     or (v_user is not null and v_user !~ '^[^[:space:]:]{1,200}$') then
    raise exception using errcode = '23514', message = 'invalid_proxy';
  end if;
  if p_keep and v_cipher is null and p_old ->> 'senha_cifrada' is not null then
    if p_old ->> 'scheme' is distinct from p_scheme
       or lower(p_old ->> 'servidor') is distinct from lower(v_server)
       or p_old ->> 'usuario' is distinct from v_user then
      raise exception using errcode = '22023', message = 'password_required';
    end if;
    v_cipher := p_old ->> 'senha_cifrada';
  end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'scheme', p_scheme, 'servidor', v_server, 'usuario', v_user,
    'senha_cifrada', case when v_user is not null then v_cipher end));
end;
$$;
revoke all on function app.proxy_next(jsonb, text, text, text, text, boolean)
  from public, anon, authenticated, service_role;

create function public.platform_set_channel_proxy(
  p_channel_id uuid, p_scheme text, p_server text, p_username text, p_password_ciphertext text,
  p_keep_password boolean, p_expected timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_old jsonb;
  v_at timestamptz;
  v_next jsonb;
begin
  perform app.require_platform_admin();
  -- A trava do canal serializa dois administradores, mesmo sem linha de proxy ainda.
  select c.organization_id into v_org from public.channels c
   where c.id = p_channel_id and c.kind = 'whatsapp_waha' and c.status <> 'disabled'
     for no key update;
  if not found then
    raise exception using errcode = '22023', message = 'channel_not_found';
  end if;
  select jsonb_build_object('scheme', p.scheme, 'servidor', p.server, 'usuario', p.username,
                            'senha_cifrada', p.password_ciphertext), p.updated_at
    into v_old, v_at from app.channel_proxies p where p.channel_id = p_channel_id;
  if p_expected is not null and v_at is distinct from p_expected then
    raise exception using errcode = '40001', message = 'stale_proxy';
  end if;
  v_next := app.proxy_next(v_old, p_scheme, p_server, p_username, p_password_ciphertext,
                           p_keep_password);
  if v_next is null then
    delete from app.channel_proxies p where p.channel_id = p_channel_id;
  else
    insert into app.channel_proxies as p
      (channel_id, organization_id, scheme, server, username, password_ciphertext, updated_at)
    values (p_channel_id, v_org, v_next ->> 'scheme', v_next ->> 'servidor', v_next ->> 'usuario',
            v_next ->> 'senha_cifrada', clock_timestamp())
    on conflict (channel_id) do update set scheme = excluded.scheme, server = excluded.server,
      username = excluded.username, password_ciphertext = excluded.password_ciphertext,
      updated_at = excluded.updated_at;
  end if;
  -- Sem o segredo.
  perform app.log_event(v_org, 'update', 'app.channel_proxies', p_channel_id::text, null,
    jsonb_build_object('server', v_next ->> 'servidor', 'removed', v_next is null,
                       'password_changed', p_password_ciphertext is not null), null);
end;
$$;

create function public.platform_set_waha_default_proxy(
  p_server_id uuid, p_scheme text, p_server text, p_username text, p_password_ciphertext text,
  p_keep_password boolean, p_expected timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_at timestamptz;
  v_next jsonb;
begin
  perform app.require_platform_admin();
  select s.default_proxy, s.proxy_updated_at into v_old, v_at
    from app.waha_servers s where s.id = p_server_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'server_not_found';
  end if;
  if p_expected is not null and v_at is distinct from p_expected then
    raise exception using errcode = '40001', message = 'stale_proxy';
  end if;
  v_next := app.proxy_next(v_old, p_scheme, p_server, p_username, p_password_ciphertext,
                           p_keep_password);
  update app.waha_servers s set default_proxy = v_next, proxy_updated_at = clock_timestamp()
   where s.id = p_server_id;
  perform app.log_event(null, 'update', 'app.waha_servers', p_server_id::text, null,
    jsonb_build_object('proxy_server', v_next ->> 'servidor', 'removed', v_next is null,
                       'password_changed', p_password_ciphertext is not null), null);
end;
$$;

create function public.platform_channel_proxies()
returns table (
  channel_id uuid, organization_id uuid, organization_name text, channel_name text,
  scheme text, server text, username text, has_password boolean, updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select c.id, c.organization_id, o.name, c.name, p.scheme, p.server, p.username,
           p.password_ciphertext is not null, p.updated_at
      from public.channels c
      join public.organizations o on o.id = c.organization_id
      left join app.channel_proxies p on p.channel_id = c.id
     where c.kind = 'whatsapp_waha' and c.status <> 'disabled'
     order by o.name, c.name;
end;
$$;

create function public.platform_waha_default_proxies()
returns table (
  server_id uuid, scheme text, server text, username text, has_password boolean,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select s.id, s.default_proxy ->> 'scheme', s.default_proxy ->> 'servidor',
           s.default_proxy ->> 'usuario', s.default_proxy ->> 'senha_cifrada' is not null,
           s.proxy_updated_at
      from app.waha_servers s order by s.created_at, s.id;
end;
$$;

revoke all on function public.platform_set_channel_proxy(uuid, text, text, text, text, boolean, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_channel_proxy(uuid, text, text, text, text, boolean, timestamptz) to authenticated;
revoke all on function public.platform_set_waha_default_proxy(uuid, text, text, text, text, boolean, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_waha_default_proxy(uuid, text, text, text, text, boolean, timestamptz) to authenticated;
revoke all on function public.platform_channel_proxies()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_channel_proxies() to authenticated;
revoke all on function public.platform_waha_default_proxies()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_waha_default_proxies() to authenticated;

-- ---------------------------------------------------------------------------
-- Retenção do envio e funções do worker (a clínica é sempre a da linha do canal)
-- ---------------------------------------------------------------------------
-- Por que o canal não envia agora (nulo = envia). Restrição sem medida do WhatsApp vale 24 h;
-- depois um envio tenta de novo e, se ainda estiver restrito, marca outra vez.
create function app.channel_hold(p_status text, p_restricted_at timestamptz, p_health_reason text)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_status = 'disabled' then null
    when p_status <> 'connected' then 'offline'
    when p_restricted_at > now() - interval '24 hours' then 'restricted'
    when p_health_reason is not null then 'health'
  end
$$;
revoke all on function app.channel_hold(text, timestamptz, text)
  from public, anon, authenticated, service_role;

create function public.channel_runtime_list(p_channel_id uuid default null)
returns table (
  channel_id uuid, organization_id uuid, status text, phone_e164 text, starting_since timestamptz,
  health_restarts int, restricted_at timestamptz, session text, server_id uuid, base_url text,
  api_key_ciphertext text, proxy jsonb, proxy_context text, protection jsonb,
  health_hold_reason text, health_hold_until timestamptz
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
    select c.id, c.organization_id, c.status, c.phone_e164, c.starting_since, c.health_restarts,
           c.restricted_at, c.external_id, s.id, s.base_url, s.api_key_ciphertext,
           case when p.channel_id is not null then jsonb_strip_nulls(jsonb_build_object(
                  'scheme', p.scheme, 'servidor', p.server, 'usuario', p.username,
                  'senha_cifrada', p.password_ciphertext))
                else s.default_proxy end,
           case when p.channel_id is not null then 'proxy:channel:' || c.id
                when s.default_proxy is not null then 'proxy:server:' || s.id end,
           coalesce(c.config -> 'protection', '{}'::jsonb), c.health_hold_reason,
           c.health_hold_until
      from public.channels c
      join app.waha_servers s on s.id::text = c.config ->> 'server_id'
      left join app.channel_proxies p on p.channel_id = c.id
     where c.kind = 'whatsapp_waha' and c.status <> 'disabled'
       and (p_channel_id is null or c.id = p_channel_id)
     order by c.id;
end;
$$;

-- Verdadeiro para um só de quem pedir ao mesmo tempo.
create function public.claim_channel_restart(p_channel_id uuid, p_min_seconds int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.channels c set restarted_at = now()
   where c.id = p_channel_id and c.status <> 'disabled'
     and (c.restarted_at is null or c.restarted_at <= now() - make_interval(secs => p_min_seconds));
  return found;
end;
$$;

-- p_code nulo = o WhatsApp mediu o número limpo.
create function public.set_channel_restriction(p_channel_id uuid, p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.channels c
     set restricted_code = p_code, restricted_at = case when p_code is not null then now() end
   where c.id = p_channel_id and c.status <> 'disabled'
     and (p_code is not null or c.restricted_at is not null);
end;
$$;

-- Porte de computeSessionRates (health/circuit.ts do Deskcomm), sobre public.messages.
create function public.channel_health_rates(p_channel_id uuid, p_window_ms bigint)
returns table (total_sends int, blocked_sends int, sent_leads int, responded_leads int)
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
    with cut as (select now() - p_window_ms * interval '1 millisecond' as t),
    m as (
      select x.conversation_id, x.direction, x.status, x.error_code
        from public.channels c
        join public.conversations v on v.channel_id = c.id and v.organization_id = c.organization_id
        join public.messages x
          on x.conversation_id = v.id and x.organization_id = v.organization_id
       where c.id = p_channel_id and x.created_at >= greatest((select t from cut), c.health_reset_at)
    )
    select
      count(*) filter (where m.direction = 'out'
        and m.status in ('sent', 'delivered', 'read', 'failed'))::int,
      count(*) filter (where m.direction = 'out' and m.status = 'failed'
        and m.error_code in ('number_restricted', 'provider_error'))::int,
      count(distinct m.conversation_id) filter (where m.direction = 'out'
        and m.status in ('sent', 'delivered', 'read'))::int,
      count(distinct m.conversation_id) filter (where m.direction = 'out'
        and m.status in ('sent', 'delivered', 'read')
        and exists (select 1 from m i
                     where i.conversation_id = m.conversation_id and i.direction = 'in'))::int
      from m;
end;
$$;

-- Liga a retenção (se ainda não há) ou solta (p_reason nulo).
create function public.set_channel_health(p_channel_id uuid, p_reason text, p_cooldown_ms bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.channels c set
    health_hold_reason = p_reason,
    health_hold_until = case when p_reason is not null
                             then now() + p_cooldown_ms * interval '1 millisecond' end,
    health_checked_at = now()
   where c.id = p_channel_id and c.status <> 'disabled'
     and (c.health_hold_reason is null) = (p_reason is not null);
end;
$$;

create function public.note_message_throttled(p_org uuid, p_message_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v int;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.messages m set resend_count = m.resend_count + 1
   where m.id = p_message_id and m.organization_id = p_org and m.status = 'queued'
  returning m.resend_count into v;
  return v;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.channel_runtime_list(uuid)', 'public.claim_channel_restart(uuid, int)',
    'public.set_channel_restriction(uuid, text)', 'public.channel_health_rates(uuid, bigint)',
    'public.set_channel_health(uuid, text, bigint)',
    'public.note_message_throttled(uuid, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- O estado do canal muda na tela sozinho; a RLS de channels é a barreira entre clínicas.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public'
                    and tablename = 'channels') then
    alter publication supabase_realtime add table public.channels;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Funções existentes, com a retenção, o "digitando" e os limiares do disjuntor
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
      -- shortcut: sem o turno do agente (2.11a), vale o indicador de todos os agentes publicados.
      'typingIndicator', coalesce((select bool_and(av.typing_indicator) from public.ai_agents g
          join public.ai_agent_versions av on av.id = g.published_version_id
         where g.organization_id = p_org and g.archived_at is null), true),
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
  v_restricted timestamptz;
  v_health text;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select c.organization_id, c.status, c.paused_at, o.timezone, c.restricted_at, c.health_hold_reason,
         '{"replyGapMs":1200,"replyJitterMs":800,"initiatedGapSeconds":5,"maxPerHour":120,"maxInitiatedPerDay":50}'::jsonb
           || coalesce(c.config -> 'pacing', '{}'::jsonb),
         coalesce(c.config -> 'protection', '{}'::jsonb)
    into v_org, v_status, v_paused, v_tz, v_restricted, v_health, v_pacing, v_protection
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
  -- Número restrito ou com a saúde degradada: espera, nunca descarta.
  if v_restricted > now() - interval '24 hours' then
    return query select false, 300, 'restricted'::text;
    return;
  end if;
  if v_health is not null then
    return query select false, 300, 'health_hold'::text;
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

create or replace function app.channel_protection_valid(p jsonb, p_today date)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  k text;
  v jsonb;
  v_min numeric;
  v_max numeric;
  v_int boolean;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return false;
  end if;
  for k, v in select e.key, e.value from jsonb_each(p) e loop
    if k in ('warmedUp', 'sundays') then
      if jsonb_typeof(v) <> 'boolean' then
        return false;
      end if;
    elsif k = 'timezone' then
      if jsonb_typeof(v) <> 'string'
         or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v #>> '{}') then
        return false;
      end if;
    elsif k = 'numberStartedOn' then
      if jsonb_typeof(v) <> 'string' or v #>> '{}' !~ '^\d{4}-\d{2}-\d{2}$' then
        return false;
      end if;
      begin
        if (v #>> '{}')::date > p_today then
          return false;
        end if;
      exception when datetime_field_overflow or invalid_datetime_format then
        return false;
      end;
    elsif k = 'initiateDays' then
      -- 1 a 6 (segunda a sábado), sem repetir; domingo é a chave sundays.
      if jsonb_typeof(v) <> 'array' then
        return false;
      end if;
      if exists (select 1 from jsonb_array_elements(v) d
                  where d.value not in ('1', '2', '3', '4', '5', '6'))
         or (select count(*) <> count(distinct d.value) from jsonb_array_elements(v) d) then
        return false;
      end if;
    else
      select r.lo, r.hi, r.whole into v_min, v_max, v_int
        from (values
          ('replyFrom', 0, 24, true), ('replyTo', 0, 24, true),
          ('initiateFrom', 0, 24, true), ('initiateTo', 0, 24, true),
          ('dailyCap', 1, 1000, true), ('maxPerHour', 1, 1000, true),
          ('minGapSeconds', 0.5, 60, false), ('jitterSeconds', 0, 30, false),
          ('repeatWindow', 5, 100, true), ('repeatSimilarity', 0.5, 1, false),
          ('repeatCopies', 1, 10, true), ('delayReadMs', 0, 10000, true),
          ('delayPerCharMs', 0, 200, true), ('delayMinMs', 0, 15000, true),
          ('delayMaxMs', 1200, 30000, true),
          ('healthWindowMs', 60000, 86400000, true), ('blockRateThreshold', 0, 1, false),
          ('blockRateMinSends', 1, 1000, true), ('responseRateFloor', 0, 1, false),
          ('responseRateMinSends', 1, 1000, true), ('healthCooldownMs', 0, 86400000, true)
        ) as r(key, lo, hi, whole)
       where r.key = k;
      if not found or jsonb_typeof(v) <> 'number' then
        return false;
      end if;
      if v::numeric not between v_min and v_max or (v_int and v::numeric % 1 <> 0) then
        return false;
      end if;
    end if;
  end loop;
  return coalesce((p ->> 'replyFrom')::numeric, 7) < coalesce((p ->> 'replyTo')::numeric, 22)
     and coalesce((p ->> 'initiateFrom')::numeric, 9) < coalesce((p ->> 'initiateTo')::numeric, 19)
     and coalesce((p ->> 'delayMinMs')::numeric, 1200) <= coalesce((p ->> 'delayMaxMs')::numeric, 7500);
end;
$$;

-- Religar pode trazer outro número: as retenções do antigo não vão junto.
create function app.clear_channel_holds()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.restricted_at := null;
  new.restricted_code := null;
  new.health_hold_until := null;
  new.health_hold_reason := null;
  new.health_checked_at := null;
  new.restarted_at := null;
  new.health_reset_at := now();
  return new;
end;
$$;
revoke all on function app.clear_channel_holds() from public, anon, authenticated, service_role;
create trigger clear_channel_holds
  before update of status on public.channels
  for each row when (old.status = 'disabled' and new.status <> 'disabled')
  execute function app.clear_channel_holds();

-- "Tentar de novo" recomeça a contagem do reenvio desacelerado.
create function app.reset_resend_count()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.resend_count := 0;
  return new;
end;
$$;
revoke all on function app.reset_resend_count() from public, anon, authenticated, service_role;
create trigger reset_resend_count
  before update of status on public.messages
  for each row when (old.status = 'failed' and new.status = 'queued')
  execute function app.reset_resend_count();
