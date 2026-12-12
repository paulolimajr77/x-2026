-- Provedores, chaves e modelo de IA por ponto (Onda 2, tarefa 2.6, parte 1).
--
--  - A chave chega JÁ CIFRADA pelo app (AES-256-GCM, contexto ai:org:<clínica>:<provedor> ou
--    ai:platform:<provedor>). O cifrado mora no esquema app, fora das tabelas auditadas: nunca
--    vai ao registro de atividades. A tela só vê os 4 últimos caracteres.
--  - authenticated só LÊ (RLS). Quem grava são as funções abaixo; quem lê o cifrado é só o
--    service_role (servidor do app).
--  - Uma linha em ai_point_models = o ponto usa a chave própria. A cota da plataforma é o último
--    degrau (a assinatura, rank 1, vem na 2.6b).
--  - Escritas da clínica se enfileiram por clínica (pg_advisory_xact_lock): desligar a chave e
--    apontar um ponto para ela nunca passam os dois.

-- ---------------------------------------------------------------------------
-- Ajudantes
-- ---------------------------------------------------------------------------
-- Módulo de cada ponto. Nulo = ponto desconhecido. Espelha POINT_MODULE (lib/ai/catalog.ts).
create function app.ai_point_module(p_point text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_point in ('attendance', 'followup', 'classifier', 'embeddings') then 'ai_agent'
    when p_point = 'assistant' then 'internal_assistant'
    when p_point = 'records' then 'ai_records'
  end
$$;
revoke all on function app.ai_point_module(text) from public, anon, authenticated, service_role;

-- Endereço de provedor próprio: https, porta 443, sem usuário, query nem fragmento, host com ponto
-- que não seja IP nem nome interno. Só a forma: a defesa de verdade (para onde o nome resolve)
-- é lib/net/public-fetch.ts.
create function app.is_ai_base_url(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    length(p) <= 300
    and p ~* '^https://[^/:@?#\\[:space:]]+(:443)?(/[^@?#\\[:space:]]*)?$'
    and h.host ~ '^[a-z0-9_-]+(\.[a-z0-9_-]+)+$'
    and h.host !~ '\.(localhost|local|internal)$'
    and h.host !~ '\.([0-9]+|0x[0-9a-f]*)$',
    false)
    from (select rtrim(lower(substring(p from '^[^:]+://([^/:]+)')), '.') as host) h
$$;
revoke all on function app.is_ai_base_url(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Chave da clínica
-- ---------------------------------------------------------------------------
create table public.ai_credentials (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null
    check (provider in ('anthropic', 'openai', 'google', 'openrouter', 'deepseek', 'custom')),
  base_url text check (base_url is null or app.is_ai_base_url(base_url)),
  key_last4 text not null check (key_last4 ~ '^[^[:space:][:cntrl:]]{1,4}$'),
  enabled boolean not null default true,
  key_updated_at timestamptz,
  terms_ack_at timestamptz not null,
  -- Sem FK: sobrevive à exclusão do usuário.
  terms_ack_by uuid,
  last_test_at timestamptz,
  last_test_status text
    check (last_test_status in ('ok', 'invalid_key', 'unreachable', 'blocked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider),
  unique (id, organization_id),
  check ((provider = 'custom') = (base_url is not null))
);

comment on table public.ai_credentials is
  'Chave de IA própria da clínica (só metadados e os 4 últimos caracteres). O texto cifrado fica em app.ai_credential_secrets.';

create trigger zz_guard_immutable_keys
  before update on public.ai_credentials
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'provider');
create trigger ai_credentials_touch
  before update on public.ai_credentials
  for each row execute function app.touch_updated_at();
select app.enable_audit('public.ai_credentials');

alter table public.ai_credentials enable row level security;
create policy ai_credentials_select on public.ai_credentials
  for select to authenticated using (app.is_clinic_admin(organization_id));
revoke all on table public.ai_credentials from public, anon, authenticated, service_role;
grant select on table public.ai_credentials to authenticated, service_role;

create table app.ai_credential_secrets (
  credential_id uuid primary key,
  organization_id uuid not null,
  api_key_ciphertext text not null check (
    length(api_key_ciphertext) <= 2048
    and api_key_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  foreign key (credential_id, organization_id)
    references public.ai_credentials (id, organization_id) on delete cascade
);
create trigger zz_guard_immutable_keys
  before update on app.ai_credential_secrets
  for each row execute function app.guard_immutable_keys('credential_id', 'organization_id');
alter table app.ai_credential_secrets enable row level security;
revoke all on table app.ai_credential_secrets from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Modelo por ponto (com chave própria)
-- ---------------------------------------------------------------------------
create table public.ai_point_models (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  point text not null check (app.ai_point_module(point) is not null),
  provider text not null,
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (organization_id, point),
  unique (id, organization_id),
  foreign key (organization_id, provider)
    references public.ai_credentials (organization_id, provider),
  check (point <> 'embeddings' or provider in ('openai', 'google', 'custom'))
);

comment on table public.ai_point_models is
  'Uso de IA que a clínica roda com a chave própria, e o modelo. Sem linha, vale o padrão da plataforma.';

create trigger zz_guard_immutable_keys
  before update on public.ai_point_models
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'point');
create trigger ai_point_models_touch
  before update on public.ai_point_models
  for each row execute function app.touch_updated_at();
select app.enable_audit('public.ai_point_models');

alter table public.ai_point_models enable row level security;
create policy ai_point_models_select on public.ai_point_models
  for select to authenticated
  using (app.has_permission(organization_id, 'ai_channels.agents_view'));
revoke all on table public.ai_point_models from public, anon, authenticated, service_role;
grant select on table public.ai_point_models to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Chave e padrões da plataforma; limite de testes de chave
-- ---------------------------------------------------------------------------
create table app.platform_ai_credentials (
  provider text primary key
    check (provider in ('anthropic', 'openai', 'google', 'openrouter', 'deepseek', 'custom')),
  base_url text check (base_url is null or app.is_ai_base_url(base_url)),
  api_key_ciphertext text not null check (
    length(api_key_ciphertext) <= 2048
    and api_key_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  key_last4 text not null check (key_last4 ~ '^[^[:space:][:cntrl:]]{1,4}$'),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check ((provider = 'custom') = (base_url is not null))
);
alter table app.platform_ai_credentials enable row level security;
revoke all on table app.platform_ai_credentials from public, anon, authenticated, service_role;

create table app.platform_ai_point_defaults (
  point text primary key check (app.ai_point_module(point) is not null),
  provider text not null
    check (provider in ('anthropic', 'openai', 'google', 'openrouter', 'deepseek', 'custom')),
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check (point <> 'embeddings' or provider in ('openai', 'google', 'custom'))
);
alter table app.platform_ai_point_defaults enable row level security;
revoke all on table app.platform_ai_point_defaults from public, anon, authenticated, service_role;

create table app.ai_key_tests (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  requested_at timestamptz not null default now()
);
create index ai_key_tests_lookup_idx on app.ai_key_tests (organization_id, requested_at desc);
create trigger zz_guard_immutable_keys
  before update on app.ai_key_tests
  for each row execute function app.guard_immutable_keys('id', 'organization_id');
alter table app.ai_key_tests enable row level security;
revoke all on table app.ai_key_tests from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Escritas da clínica
-- ---------------------------------------------------------------------------
-- p_ciphertext nulo mantém a chave; exigido em linha nova e quando o endereço muda (a chave
-- guardada nunca segue para um endereço que quem a digitou não viu).
create function public.save_ai_credential(
  p_org uuid,
  p_provider text,
  p_ciphertext text,
  p_last4 text,
  p_base_url text,
  p_terms_ack boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_url text;
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  select c.id, c.base_url into v_id, v_url
    from public.ai_credentials c
   where c.organization_id = p_org and c.provider = p_provider;

  if v_id is null and not coalesce(p_terms_ack, false) then
    raise exception using errcode = '22023', message = 'terms_required';
  end if;
  if p_ciphertext is null then
    if v_id is null or v_url is distinct from p_base_url then
      raise exception using errcode = '22023', message = 'key_required';
    end if;
    return v_id;
  end if;

  if v_id is null then
    insert into public.ai_credentials
      (organization_id, provider, base_url, key_last4, key_updated_at, terms_ack_at, terms_ack_by)
    values (p_org, p_provider, p_base_url, p_last4, now(), now(), auth.uid())
    returning id into v_id;
  else
    update public.ai_credentials
       set base_url = p_base_url, key_last4 = p_last4, key_updated_at = now(),
           last_test_at = null, last_test_status = null
     where id = v_id;
  end if;

  insert into app.ai_credential_secrets (credential_id, organization_id, api_key_ciphertext)
  values (v_id, p_org, p_ciphertext)
  on conflict (credential_id) do update
    set api_key_ciphertext = excluded.api_key_ciphertext;
  return v_id;
end;
$$;
revoke all on function public.save_ai_credential(uuid, text, text, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.save_ai_credential(uuid, text, text, text, text, boolean)
  to authenticated;

create function public.set_ai_credential_enabled(p_org uuid, p_provider text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if not p_enabled and exists (select 1 from public.ai_point_models m
                                where m.organization_id = p_org and m.provider = p_provider) then
    raise exception using errcode = 'P0L40', message = 'credential_in_use';
  end if;
  update public.ai_credentials c set enabled = p_enabled
   where c.organization_id = p_org and c.provider = p_provider;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
end;
$$;
revoke all on function public.set_ai_credential_enabled(uuid, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_ai_credential_enabled(uuid, text, boolean) to authenticated;

create function public.delete_ai_credential(p_org uuid, p_provider text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if exists (select 1 from public.ai_point_models m
              where m.organization_id = p_org and m.provider = p_provider) then
    raise exception using errcode = 'P0L40', message = 'credential_in_use';
  end if;
  delete from public.ai_credentials c
   where c.organization_id = p_org and c.provider = p_provider;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
end;
$$;
revoke all on function public.delete_ai_credential(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.delete_ai_credential(uuid, text) to authenticated;

create function public.set_ai_point_model(p_org uuid, p_point text, p_provider text, p_model text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if not app.has_module(p_org, app.ai_point_module(p_point)) then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  select c.enabled into v_enabled
    from public.ai_credentials c
   where c.organization_id = p_org and c.provider = p_provider;
  if v_enabled is null then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
  if not v_enabled then
    raise exception using errcode = 'P0L41', message = 'credential_disabled';
  end if;

  insert into public.ai_point_models (organization_id, point, provider, model, updated_by)
  values (p_org, p_point, p_provider, p_model, auth.uid())
  on conflict (organization_id, point) do update
    set provider = excluded.provider, model = excluded.model, updated_by = excluded.updated_by;
end;
$$;
revoke all on function public.set_ai_point_model(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_ai_point_model(uuid, text, text, text) to authenticated;

create function public.reset_ai_point_model(p_org uuid, p_point text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  delete from public.ai_point_models m
   where m.organization_id = p_org and m.point = p_point;
end;
$$;
revoke all on function public.reset_ai_point_model(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.reset_ai_point_model(uuid, text) to authenticated;

-- Para a tela de quem vê agentes: sem final de chave nem endereço.
create function public.ai_point_overview(p_org uuid)
returns table (
  point text, module_on boolean, own_provider text, own_model text,
  platform_provider text, platform_ready boolean, own_providers text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select p.name, app.has_module(p_org, app.ai_point_module(p.name)),
           m.provider, m.model, d.provider, d.point is not null,
           array(select c.provider from public.ai_credentials c
                  where c.organization_id = p_org and c.enabled order by c.provider)
      from unnest(array['attendance', 'followup', 'assistant', 'records', 'classifier',
                        'embeddings']) with ordinality as p(name, ord)
      left join public.ai_point_models m on m.organization_id = p_org and m.point = p.name
      left join app.platform_ai_point_defaults d on d.point = p.name
     order by p.ord;
end;
$$;
revoke all on function public.ai_point_overview(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_point_overview(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Teste de chave: no máximo 10 por clínica por hora
-- ---------------------------------------------------------------------------
create function public.allow_ai_key_test(p_org uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  -- Pedidos simultâneos da mesma clínica se enfileiram: a contagem vale entre eles.
  perform pg_advisory_xact_lock(hashtextextended('ai_key_test:' || p_org::text, 0));
  delete from app.ai_key_tests t
   where t.organization_id = p_org and t.requested_at < now() - interval '1 day';

  if (select count(*) from app.ai_key_tests t
       where t.organization_id = p_org and t.requested_at > now() - interval '1 hour') >= 10 then
    return false;
  end if;
  insert into app.ai_key_tests (organization_id) values (p_org);
  return true;
end;
$$;
revoke all on function public.allow_ai_key_test(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.allow_ai_key_test(uuid) to authenticated;

create function public.record_ai_credential_test(p_org uuid, p_provider text, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.ai_credentials c set last_test_at = now(), last_test_status = p_status
   where c.organization_id = p_org and c.provider = p_provider;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
end;
$$;
revoke all on function public.record_ai_credential_test(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_ai_credential_test(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Servidor do app: texto cifrado e degraus da chamada. Só service_role.
-- ---------------------------------------------------------------------------
create function public.ai_credential_secret(p_org uuid, p_provider text)
returns table (api_key_ciphertext text, base_url text)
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
    select s.api_key_ciphertext, c.base_url
      from public.ai_credentials c
      join app.ai_credential_secrets s
        on s.credential_id = c.id and s.organization_id = c.organization_id
     where c.organization_id = p_org and c.provider = p_provider;
end;
$$;
revoke all on function public.ai_credential_secret(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_credential_secret(uuid, text) to service_role;

create function public.ai_config_for_call(p_org uuid, p_point text)
returns table (
  rank int, status text, source text, provider text, model text, base_url text,
  api_key_ciphertext text, module_key text, allowance_usd_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_module text := app.ai_point_module(p_point);
  v_allowance bigint;
  v_block text;
  v_own record;
  v_platform record;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_module is null then
    raise exception using errcode = '22023', message = 'invalid_point';
  end if;

  select o.ai_monthly_allowance_cents into v_allowance
    from public.organizations o
   where o.id = p_org and o.status in ('trial', 'active');
  if not found then
    v_block := 'org_inactive';
  elsif not exists (select 1 from public.org_modules om
                     where om.organization_id = p_org and om.module_key = v_module
                       and om.enabled) then
    v_block := 'module_off';
  end if;

  if v_block is null then
    select m.provider, m.model, c.enabled, c.base_url, s.api_key_ciphertext into v_own
      from public.ai_point_models m
      join public.ai_credentials c
        on c.organization_id = m.organization_id and c.provider = m.provider
      left join app.ai_credential_secrets s
        on s.credential_id = c.id and s.organization_id = c.organization_id
     where m.organization_id = p_org and m.point = p_point;
    if found then
      return query select 2,
        case when v_own.enabled then 'ok' else 'own_key_disabled' end, 'own',
        v_own.provider, v_own.model,
        case when v_own.enabled then v_own.base_url end,
        case when v_own.enabled then v_own.api_key_ciphertext end,
        v_module, v_allowance;
    end if;

    select d.provider, d.model, c.base_url, c.api_key_ciphertext into v_platform
      from app.platform_ai_point_defaults d
      left join app.platform_ai_credentials c on c.provider = d.provider
     where d.point = p_point;
    if found then
      return query select 3, 'ok', 'platform', v_platform.provider, v_platform.model,
        v_platform.base_url, v_platform.api_key_ciphertext, v_module, v_allowance;
      return;
    end if;

    if v_own.provider is not null then
      return;
    end if;
    v_block := 'not_configured';
  end if;

  return query select null::int, v_block, null::text, null::text, null::text, null::text,
    null::text, v_module, v_allowance;
end;
$$;
revoke all on function public.ai_config_for_call(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_config_for_call(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Plataforma (administrador com MFA). A leitura nunca devolve o texto cifrado.
-- ---------------------------------------------------------------------------
create function public.platform_get_ai_settings()
returns table (provider text, base_url text, key_last4 text, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select c.provider, c.base_url, c.key_last4, c.updated_at
      from app.platform_ai_credentials c
     order by c.provider;
end;
$$;
revoke all on function public.platform_get_ai_settings()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_get_ai_settings() to authenticated;

create function public.platform_set_ai_credential(
  p_provider text,
  p_ciphertext text,
  p_last4 text,
  p_base_url text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_exists boolean;
begin
  perform app.require_platform_admin();
  perform pg_advisory_xact_lock(hashtextextended('ai_platform:' || coalesce(p_provider, ''), 0));

  select c.base_url into v_url
    from app.platform_ai_credentials c where c.provider = p_provider;
  v_exists := found;

  if p_ciphertext is null then
    if not v_exists or v_url is distinct from p_base_url then
      raise exception using errcode = '22023', message = 'key_required';
    end if;
    return;
  end if;

  insert into app.platform_ai_credentials
    (provider, base_url, api_key_ciphertext, key_last4, updated_by)
  values (p_provider, p_base_url, p_ciphertext, p_last4, auth.uid())
  on conflict (provider) do update
    set base_url = excluded.base_url,
        api_key_ciphertext = excluded.api_key_ciphertext,
        key_last4 = excluded.key_last4,
        updated_at = now(),
        updated_by = excluded.updated_by;

  -- Sem o segredo.
  perform app.log_event(
    null, case when v_exists then 'update' else 'insert' end, 'app.platform_ai_credentials',
    p_provider, null, jsonb_build_object('key_changed', true, 'base_url', p_base_url), null
  );
end;
$$;
revoke all on function public.platform_set_ai_credential(text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_ai_credential(text, text, text, text)
  to authenticated;

create function public.platform_delete_ai_credential(p_provider text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  delete from app.platform_ai_credentials c where c.provider = p_provider;
  if found then
    perform app.log_event(
      null, 'delete', 'app.platform_ai_credentials', p_provider, null, '{}'::jsonb, null
    );
  end if;
end;
$$;
revoke all on function public.platform_delete_ai_credential(text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_delete_ai_credential(text) to authenticated;

create function public.platform_get_ai_point_defaults()
returns table (point text, provider text, model text, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select d.point, d.provider, d.model, d.updated_at
      from app.platform_ai_point_defaults d
     order by d.point;
end;
$$;
revoke all on function public.platform_get_ai_point_defaults()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_get_ai_point_defaults() to authenticated;

create function public.platform_set_ai_point_default(p_point text, p_provider text, p_model text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  if p_provider is null then
    delete from app.platform_ai_point_defaults d where d.point = p_point;
    if not found then
      return;
    end if;
  else
    insert into app.platform_ai_point_defaults (point, provider, model, updated_by)
    values (p_point, p_provider, p_model, auth.uid())
    on conflict (point) do update
      set provider = excluded.provider, model = excluded.model,
          updated_at = now(), updated_by = excluded.updated_by;
  end if;
  perform app.log_event(
    null, case when p_provider is null then 'delete' else 'update' end,
    'app.platform_ai_point_defaults', p_point, null,
    jsonb_build_object('provider', p_provider, 'model', p_model), null
  );
end;
$$;
revoke all on function public.platform_set_ai_point_default(text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_ai_point_default(text, text, text)
  to authenticated;

create function public.platform_ai_credential_secret(p_provider text)
returns table (api_key_ciphertext text, base_url text)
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
    select c.api_key_ciphertext, c.base_url
      from app.platform_ai_credentials c where c.provider = p_provider;
end;
$$;
revoke all on function public.platform_ai_credential_secret(text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_ai_credential_secret(text) to service_role;
