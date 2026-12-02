-- Tarefa 1.5a: e-mail da plataforma. O Auth (GoTrue) só lê SMTP do ambiente, então o APP envia
-- os e-mails (convite, redefinição de senha) pela API do Resend; o Auth só gera o link.
-- A chave do Resend e o remetente ficam numa tela do /admin:
--  - app.platform_email_settings: uma linha só; a chave vem JÁ CIFRADA pelo app (AES-256-GCM,
--    chave mestra APP_ENCRYPTION_KEY só no servidor). O banco guarda texto cifrado e o final
--    da chave (4 caracteres) para exibição. Esquema app: não exposto pela API.
--  - platform_get/set_email_settings: só administrador da plataforma com aal2. A leitura NUNCA
--    devolve o texto cifrado.
--  - email_settings_for_send: só service_role (o servidor do app), devolve o texto cifrado.
--  - allow_email_request: limite de 3 pedidos por e-mail (sha256), por tipo, por hora.
--  - log_auth_event passa a aceitar password_reset_requested, password_changed, invite_accepted.
-- Não usa enable_audit: o gatilho de linha copiaria o texto cifrado para o registro; a gravação
-- é registrada à mão (app.log_event), sem o segredo.

create table app.platform_email_settings (
  id boolean primary key default true check (id),
  provider text not null default 'resend' check (provider in ('resend')),
  api_key_ciphertext text check (api_key_ciphertext is null or api_key_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  api_key_last4 text check (api_key_last4 is null or api_key_last4 ~ '^[A-Za-z0-9_-]{1,4}$'),
  from_email text,
  from_name text,
  reply_to text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
revoke all on table app.platform_email_settings from public, anon, authenticated, service_role;
alter table app.platform_email_settings enable row level security;

create table app.email_requests (
  id bigint generated always as identity primary key,
  email_sha256 text not null check (email_sha256 ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('recovery', 'invite', 'magiclink')),
  requested_at timestamptz not null default now()
);
create index email_requests_lookup_idx on app.email_requests (email_sha256, kind, requested_at desc);
revoke all on table app.email_requests from public, anon, authenticated, service_role;
alter table app.email_requests enable row level security;

-- Validação simples de e-mail (sem espaço nem quebra de linha).
create or replace function app.is_valid_email(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null and length(p) <= 320 and p ~ '^[^\s@<>,;"'']+@[^\s@<>,;"'']+\.[^\s@<>,;"'']+$'
$$;
revoke all on function app.is_valid_email(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Leitura para a tela: sem o texto cifrado.
-- ---------------------------------------------------------------------------
create or replace function public.platform_get_email_settings()
returns table (
  provider text, api_key_last4 text, from_email text, from_name text, reply_to text,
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
    select s.provider, s.api_key_last4, s.from_email, s.from_name, s.reply_to, s.updated_at
      from app.platform_email_settings s;
end;
$$;
revoke all on function public.platform_get_email_settings() from public, anon, authenticated, service_role;
grant execute on function public.platform_get_email_settings() to authenticated;

-- ---------------------------------------------------------------------------
-- Gravação. p_api_key_ciphertext nulo mantém a chave atual.
-- ---------------------------------------------------------------------------
create or replace function public.platform_set_email_settings(
  p_api_key_ciphertext text,
  p_api_key_last4 text,
  p_from_email text,
  p_from_name text,
  p_reply_to text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(p_from_name), '');
  v_reply text := nullif(btrim(p_reply_to), '');
begin
  perform app.require_platform_admin();

  if not app.is_valid_email(btrim(p_from_email)) then
    raise exception using errcode = '22023', message = 'invalid_email';
  end if;
  if v_reply is not null and not app.is_valid_email(v_reply) then
    raise exception using errcode = '22023', message = 'invalid_email';
  end if;
  if v_name is not null and (length(v_name) > 100 or v_name ~ '[[:cntrl:]<>"]') then
    raise exception using errcode = '22023', message = 'invalid_name';
  end if;
  if p_api_key_ciphertext is not null and (
       length(p_api_key_ciphertext) > 2048
       or p_api_key_ciphertext !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
       or p_api_key_last4 is null
       or p_api_key_last4 !~ '^[A-Za-z0-9_-]{1,4}$'
     ) then
    raise exception using errcode = '22023', message = 'invalid_key';
  end if;

  insert into app.platform_email_settings as s
    (id, api_key_ciphertext, api_key_last4, from_email, from_name, reply_to, updated_at, updated_by)
  values
    (true, p_api_key_ciphertext, case when p_api_key_ciphertext is null then null else p_api_key_last4 end,
     btrim(p_from_email), v_name, v_reply, now(), auth.uid())
  on conflict (id) do update
    set api_key_ciphertext = coalesce(excluded.api_key_ciphertext, s.api_key_ciphertext),
        api_key_last4 = case when excluded.api_key_ciphertext is null then s.api_key_last4
                             else excluded.api_key_last4 end,
        from_email = excluded.from_email,
        from_name = excluded.from_name,
        reply_to = excluded.reply_to,
        updated_at = now(),
        updated_by = auth.uid();

  -- Sem o segredo: só diz se a chave mudou. Origem vem do contexto assinado (support).
  perform app.log_event(
    null, 'update', 'app.platform_email_settings', 'singleton', null,
    jsonb_build_object('key_changed', p_api_key_ciphertext is not null), null
  );
end;
$$;
revoke all on function public.platform_set_email_settings(text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_email_settings(text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Para o servidor enviar: devolve o texto cifrado. Só service_role.
-- ---------------------------------------------------------------------------
create or replace function public.email_settings_for_send()
returns table (
  provider text, api_key_ciphertext text, from_email text, from_name text, reply_to text
)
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
    select s.provider, s.api_key_ciphertext, s.from_email, s.from_name, s.reply_to
      from app.platform_email_settings s;
end;
$$;
revoke all on function public.email_settings_for_send() from public, anon, authenticated, service_role;
grant execute on function public.email_settings_for_send() to service_role;

-- ---------------------------------------------------------------------------
-- Limite de pedidos de e-mail: 3 por e-mail (sha256), por tipo, por hora. Só service_role.
-- ---------------------------------------------------------------------------
create or replace function public.allow_email_request(p_email_sha256 text, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_email_sha256 is null or p_email_sha256 !~ '^[0-9a-f]{64}$'
     or p_kind is null or p_kind not in ('recovery', 'invite', 'magiclink') then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;

  -- Pedidos simultâneos do mesmo e-mail se enfileiram: a contagem vale entre eles.
  perform pg_advisory_xact_lock(hashtextextended(p_email_sha256 || ':' || p_kind, 0));
  delete from app.email_requests where requested_at < now() - interval '1 day';

  if (select count(*) from app.email_requests r
       where r.email_sha256 = p_email_sha256 and r.kind = p_kind
         and r.requested_at > now() - interval '1 hour') >= 3 then
    return false;
  end if;
  insert into app.email_requests (email_sha256, kind) values (p_email_sha256, p_kind);
  return true;
end;
$$;
revoke all on function public.allow_email_request(text, text) from public, anon, authenticated, service_role;
grant execute on function public.allow_email_request(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Novos eventos de acesso (§15b).
-- ---------------------------------------------------------------------------
alter table app.audit_log drop constraint audit_log_action_check;
alter table app.audit_log add constraint audit_log_action_check
  check (action in ('insert', 'update', 'delete', 'read', 'login', 'logout', 'login_failed',
                    'export', 'print', 'password_reset_requested', 'password_changed',
                    'invite_accepted'));

-- log_auth_event: igual à da 0.7, só com as ações novas aceitas.
create or replace function public.log_auth_event(
  p_action text,
  p_email text,
  p_metadata jsonb,
  p_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_email_hash text;
  v_ip inet;
  v_ua text;
  v_meta jsonb := '{}';
  v_orgs uuid[];
  v_org uuid;
begin
  if p_action is null or p_action not in ('login', 'logout', 'login_failed', 'password_reset_requested', 'password_changed', 'invite_accepted') then
    raise exception using errcode = '22023', message = 'invalid_action';
  end if;
  if length(coalesce(p_email, '')) > 320
     or pg_column_size(coalesce(p_metadata, '{}')) > 8192
     or (p_metadata is not null and jsonb_typeof(p_metadata) <> 'object') then
    raise exception using errcode = '22023', message = 'invalid_event';
  end if;

  -- Usuário: o id da sessão (se existir de fato) ou o dono do e-mail.
  if p_user_id is not null then
    select u.id into v_user from auth.users u where u.id = p_user_id and u.deleted_at is null;
  elsif nullif(btrim(p_email), '') is not null then
    select u.id into v_user
      from auth.users u
     where lower(u.email) = lower(btrim(p_email))
       and u.deleted_at is null
     order by u.created_at
     limit 1;
  end if;

  if nullif(btrim(p_email), '') is not null then
    v_email_hash := encode(extensions.digest(lower(btrim(p_email)), 'sha256'), 'hex');
    v_meta := v_meta || jsonb_build_object('email_sha256', v_email_hash);
  end if;

  begin
    v_ip := nullif(btrim(p_metadata ->> 'ip'), '')::inet;
  exception when others then
    v_ip := null;
  end;
  if v_ip is not null then
    v_meta := v_meta || jsonb_build_object('client_ip_unverified', host(v_ip));
  end if;
  v_ua := left(nullif(p_metadata ->> 'user_agent', ''), 200);
  if (p_metadata ->> 'provider') in ('password', 'google') then
    v_meta := v_meta || jsonb_build_object('provider', p_metadata ->> 'provider');
  end if;

  if v_user is not null then
    select array_agg(m.organization_id order by m.created_at, m.organization_id)
      into v_orgs
      from public.memberships m
     where m.user_id = v_user
       and m.status = 'active';
  end if;

  if v_orgs is null or cardinality(v_orgs) = 0 then
    v_orgs := array[null::uuid];
  end if;

  if p_action = 'login_failed' and v_user is not null then
    v_meta := v_meta || jsonb_build_object('target_user_id', v_user);
  end if;

  -- Tentativas simultâneas do mesmo e-mail se enfileiram: o colapso vale também entre elas.
  if p_action = 'login_failed' and v_email_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_email_hash, 0));
  end if;

  foreach v_org in array v_orgs loop
    if p_action = 'login_failed' and v_email_hash is not null and exists (
      select 1 from app.audit_log l
       where l.action = 'login_failed'
         and (case when v_org is null then l.organization_id is null else l.organization_id = v_org end)
         and l.metadata ->> 'email_sha256' = v_email_hash
         and l.occurred_at > now() - interval '5 minutes'
    ) then
      continue;
    end if;
    insert into app.audit_log (
      organization_id, actor_user_id, origin, action, entity, entity_id,
      request_ip, user_agent, metadata
    ) values (
      v_org, case when p_action = 'login_failed' then null else v_user end,
      'ui', p_action, 'auth.session', null,
      null, v_ua, v_meta
    );
  end loop;
end;
$$;

revoke all on function public.log_auth_event(text, text, jsonb, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.log_auth_event(text, text, jsonb, uuid) to service_role;
