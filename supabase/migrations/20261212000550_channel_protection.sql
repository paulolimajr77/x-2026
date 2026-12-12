-- Canais WhatsApp (Onda 2, tarefa 2.2b): limite de canais por clínica, pausa programada e proteção
-- de envio.
--
--  - organizations.max_channels (1 a 50, padrão 1): só a plataforma muda. Conta os WhatsApp (QR e
--    oficial) não desligados. Conectar não depende mais de módulo.
--  - Pausa programada vale para todos os canais da clínica; só o administrador dela agenda/cancela.
--  - Proteção de envio em channels.config->'protection', por cima do ritmo do canal.

-- ---------------------------------------------------------------------------
-- Limite de canais
-- ---------------------------------------------------------------------------
alter table public.organizations
  add column max_channels integer not null default 1 check (max_channels between 1 and 50);

comment on column public.organizations.max_channels is
  'Máximo de canais WhatsApp da clínica (plano). Muda só por platform_set_max_channels.';

create function app.whatsapp_channel_count(p_org uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer from public.channels c
   where c.organization_id = p_org and c.kind in ('whatsapp_waha', 'whatsapp_meta')
     and c.status <> 'disabled'
$$;
revoke all on function app.whatsapp_channel_count(uuid)
  from public, anon, authenticated, service_role;

create function public.platform_set_max_channels(p_org uuid, p_max integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  if p_max is null or p_max not between 1 and 50 then
    raise exception using errcode = '22023', message = 'invalid_max_channels';
  end if;
  perform 1 from public.organizations o where o.id = p_org for no key update;
  if not found then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;
  if app.whatsapp_channel_count(p_org) > p_max then
    raise exception using errcode = '22023', message = 'below_current_usage';
  end if;
  update public.organizations o set max_channels = p_max where o.id = p_org;
end;
$$;
revoke all on function public.platform_set_max_channels(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_max_channels(uuid, integer) to authenticated;

create function public.platform_channel_usage(p_org uuid)
returns table (used integer, max integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select app.whatsapp_channel_count(p_org), o.max_channels
      from public.organizations o where o.id = p_org;
end;
$$;
revoke all on function public.platform_channel_usage(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_channel_usage(uuid) to authenticated;

-- Primeiro servidor WAHA ligado com vaga (contada entre todas as clínicas); nulo = nenhum.
create function app.free_waha_server()
returns uuid
language sql
set search_path = ''
as $$
  select s.id
    from app.waha_servers s
   where s.enabled
     and (select count(*) from public.channels c
           where c.kind = 'whatsapp_waha' and c.status <> 'disabled'
             and c.config ->> 'server_id' = s.id::text) < s.max_sessions
   order by s.created_at, s.id
   limit 1
$$;
revoke all on function app.free_waha_server()
  from public, anon, authenticated, service_role;

-- Para a tela saber se vale oferecer "Ligar WhatsApp". Só o booleano.
create function public.waha_available()
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (select 1 from app.user_org_ids()) and app.free_waha_server() is not null
$$;
revoke all on function public.waha_available()
  from public, anon, authenticated, service_role;
grant execute on function public.waha_available() to authenticated;

-- "Testar ligação" de um servidor salvo: só o servidor do app lê a chave cifrada.
create function public.waha_server_runtime(p_server_id uuid)
returns table (base_url text, api_key_ciphertext text)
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
    select s.base_url, s.api_key_ciphertext from app.waha_servers s where s.id = p_server_id;
end;
$$;
revoke all on function public.waha_server_runtime(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.waha_server_runtime(uuid) to service_role;

-- Igual à 2.2, sem exigir módulo e com o limite de canais da clínica.
create or replace function public.connect_whatsapp_waha(p_org uuid, p_name text)
returns table (channel_id uuid, webhook_token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_max integer;
  v_server uuid;
  v_id uuid := gen_random_uuid();
  v_token text;
begin
  if not (app.has_permission(p_org, 'ai_channels.channels_connect')
          or app.has_permission(p_org, 'automations.whatsapp_connect')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception using errcode = '22023', message = 'invalid_name';
  end if;

  -- Trava a clínica: duas conexões simultâneas não passam juntas do limite.
  select o.max_channels into v_max from public.organizations o
   where o.id = p_org for no key update;
  if app.whatsapp_channel_count(p_org) >= v_max then
    raise exception using errcode = '22023', message = 'channel_limit_reached';
  end if;

  -- A vaga é contada entre todas as clínicas: as conexões simultâneas se enfileiram.
  perform pg_advisory_xact_lock(hashtextextended('waha_capacity', 0));
  v_server := app.free_waha_server();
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

-- ---------------------------------------------------------------------------
-- Pausa programada
-- ---------------------------------------------------------------------------
create table public.channel_pauses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  -- Sem FK: sobrevive à exclusão do usuário.
  created_by uuid,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  check (ends_at > starts_at)
);
comment on table public.channel_pauses is
  'Pausa programada do envio em todos os canais WhatsApp da clínica.';
create index channel_pauses_org_idx on public.channel_pauses (organization_id, ends_at);
create trigger zz_guard_immutable_keys
  before update on public.channel_pauses
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'starts_at', 'ends_at', 'created_by', 'created_at');
select app.enable_audit('public.channel_pauses');

revoke all on table public.channel_pauses from public, anon, authenticated, service_role;
grant select on table public.channel_pauses to authenticated, service_role;
alter table public.channel_pauses enable row level security;
create policy channel_pauses_select on public.channel_pauses for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.channels_connect'))
         or organization_id in (select app.orgs_with_permission('ai_channels.channels_disconnect'))
         or organization_id in (select app.orgs_with_permission('automations.whatsapp_view'))
         or organization_id in (select app.orgs_with_permission('ai_channels.conversations_view')));

create function public.schedule_channel_pause(
  p_org uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not coalesce(app.is_clinic_admin(p_org), false) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at or p_ends_at <= now() then
    raise exception using errcode = '22023', message = 'invalid_pause';
  end if;
  insert into public.channel_pauses (organization_id, starts_at, ends_at, created_by)
  values (p_org, p_starts_at, p_ends_at, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.schedule_channel_pause(uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.schedule_channel_pause(uuid, timestamptz, timestamptz)
  to authenticated;

create function public.cancel_channel_pause(p_org uuid, p_pause_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(app.is_clinic_admin(p_org), false) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.channel_pauses p set cancelled_at = now()
   where p.id = p_pause_id and p.organization_id = p_org and p.cancelled_at is null;
  if not found then
    raise exception using errcode = '22023', message = 'pause_not_found';
  end if;
end;
$$;
revoke all on function public.cancel_channel_pause(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.cancel_channel_pause(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Proteção de envio
-- ---------------------------------------------------------------------------
-- p_today = hoje no fuso da clínica. Janela ausente vale o padrão: resposta 7–22, iniciada 9–19.
create function app.channel_protection_valid(p jsonb, p_today date)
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
          ('delayMaxMs', 1200, 30000, true)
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
revoke all on function app.channel_protection_valid(jsonb, date)
  from public, anon, authenticated, service_role;

-- Substitui a proteção inteira; '{}' volta ao padrão. Auditoria: gatilho de channels.
create function public.set_channel_protection(p_org uuid, p_channel_id uuid, p_protection jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
begin
  if not coalesce(app.is_clinic_admin(p_org), false) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select o.timezone into v_tz
    from public.channels c
    join public.organizations o on o.id = c.organization_id
   where c.id = p_channel_id and c.organization_id = p_org and c.status <> 'disabled'
     and c.kind in ('whatsapp_waha', 'whatsapp_meta');
  if not found then
    raise exception using errcode = '22023', message = 'channel_not_found';
  end if;
  if not app.channel_protection_valid(p_protection, (now() at time zone v_tz)::date) then
    raise exception using errcode = '22023', message = 'invalid_protection';
  end if;
  update public.channels c set
    config = case when p_protection = '{}'::jsonb then c.config - 'protection'
                  else c.config || jsonb_build_object('protection', p_protection) end
   where c.id = p_channel_id and c.organization_id = p_org;
end;
$$;
revoke all on function public.set_channel_protection(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.set_channel_protection(uuid, uuid, jsonb) to authenticated;

-- Igual à 2.2, mais a pausa programada e a proteção por cima do ritmo do canal.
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
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select c.organization_id, c.status, c.paused_at, o.timezone,
         '{"replyGapMs":1200,"replyJitterMs":800,"initiatedGapSeconds":5,"maxPerHour":120,"maxInitiatedPerDay":50}'::jsonb
           || coalesce(c.config -> 'pacing', '{}'::jsonb),
         coalesce(c.config -> 'protection', '{}'::jsonb)
    into v_org, v_status, v_paused, v_tz, v_pacing, v_protection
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
revoke all on function public.reserve_send_slot(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_send_slot(uuid, boolean) to service_role;
