-- Tarefa 2.7p: catálogo de modelos com preço automático (porte do DeskcommCRM).
--
--  - Catálogo global, sem dado de clínica: OpenRouter e models.dev. Só o worker (service_role)
--    grava, por ai_catalog_apply. Modelo que some é depreciado, nunca apagado.
--  - O preço manual (app.ai_model_prices) vence o do catálogo. Preço desconhecido nunca vira zero.

create table app.ai_model_catalog (
  provider text not null
    check (provider in ('anthropic', 'openai', 'google', 'openrouter', 'deepseek', 'custom')),
  model_id text not null check (model_id ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  display_name text not null,
  context_window integer,
  input_micros_per_mtok bigint check (input_micros_per_mtok between 0 and 10000000000),
  output_micros_per_mtok bigint check (output_micros_per_mtok between 0 and 10000000000),
  cache_read_micros_per_mtok bigint check (cache_read_micros_per_mtok between 0 and 10000000000),
  supports_tools boolean not null,
  supports_vision boolean not null,
  source text not null check (source in ('openrouter', 'models.dev')),
  synced_at timestamptz not null default now(),
  deprecated_at timestamptz,
  primary key (provider, model_id),
  check ((source = 'openrouter') = (provider = 'openrouter'))
);
create index ai_model_catalog_model_idx on app.ai_model_catalog (model_id);
create trigger zz_guard_immutable_keys
  before update on app.ai_model_catalog
  for each row execute function app.guard_immutable_keys('provider', 'model_id');
alter table app.ai_model_catalog enable row level security;
revoke all on table app.ai_model_catalog from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Sincronização (worker)
-- ---------------------------------------------------------------------------
create function public.ai_catalog_existing(p_source text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('model_id', c.model_id, 'deprecated_at', c.deprecated_at))
      from app.ai_model_catalog c where c.source = p_source
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.ai_catalog_existing(text)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_catalog_existing(text) to service_role;

create function public.ai_catalog_apply(p_source text, p_rows jsonb, p_deprecate text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written integer;
  v_new integer;
  v_deprecated integer;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  with up as (
    insert into app.ai_model_catalog as c
      (provider, model_id, display_name, context_window, input_micros_per_mtok,
       output_micros_per_mtok, cache_read_micros_per_mtok, supports_tools, supports_vision, source)
    select r.provider, r.model_id, r.display_name, r.context_window, r.input_micros_per_mtok,
           r.output_micros_per_mtok, r.cache_read_micros_per_mtok, r.supports_tools,
           r.supports_vision, p_source
      from jsonb_to_recordset(p_rows) as r(
        provider text, model_id text, display_name text, context_window integer,
        input_micros_per_mtok bigint, output_micros_per_mtok bigint,
        cache_read_micros_per_mtok bigint, supports_tools boolean, supports_vision boolean)
    on conflict (provider, model_id) do update
      set display_name = excluded.display_name, context_window = excluded.context_window,
          input_micros_per_mtok = excluded.input_micros_per_mtok,
          output_micros_per_mtok = excluded.output_micros_per_mtok,
          cache_read_micros_per_mtok = excluded.cache_read_micros_per_mtok,
          supports_tools = excluded.supports_tools, supports_vision = excluded.supports_vision,
          synced_at = now(), deprecated_at = null
      where c.source = excluded.source
    returning (c.xmax = 0) as inserted
  )
  select count(*), count(*) filter (where up.inserted) into v_written, v_new from up;

  update app.ai_model_catalog c set deprecated_at = now()
   where c.source = p_source and c.model_id = any (p_deprecate) and c.deprecated_at is null;
  get diagnostics v_deprecated = row_count;

  -- Rodada sem novidade não enche o registro.
  if v_new > 0 or v_deprecated > 0 then
    perform app.log_event(null, 'update', 'app.ai_model_catalog', p_source, null,
      jsonb_build_object('new', v_new, 'deprecated', v_deprecated), null);
  end if;
  return jsonb_build_object('written', v_written, 'deprecated', v_deprecated);
end;
$$;
revoke all on function public.ai_catalog_apply(text, jsonb, text[])
  from public, anon, authenticated, service_role;
grant execute on function public.ai_catalog_apply(text, jsonb, text[]) to service_role;

create function public.ai_catalog_status()
returns table (source text, synced_at timestamptz, models bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- Catálogo é global e público; só quem tem sessão ou o worker lê.
  if auth.uid() is null and not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select c.source, max(c.synced_at), count(*) filter (where c.deprecated_at is null)
      from app.ai_model_catalog c
     group by c.source;
end;
$$;
revoke all on function public.ai_catalog_status()
  from public, anon, authenticated, service_role;
grant execute on function public.ai_catalog_status() to authenticated, service_role;

-- A lista do seletor. O preço manual é configuração da plataforma: só o admin dela o vê (por cima
-- do catálogo, mais o que só existe no manual); a clínica vê o catálogo.
create function public.ai_catalog_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'provider', coalesce(c.provider, p.provider),
             'model', coalesce(c.model_id, p.model),
             'name', coalesce(c.display_name, p.model),
             'input', case when p.provider is null then c.input_micros_per_mtok
                           else p.input_micros_per_mtok end,
             'output', case when p.provider is null then c.output_micros_per_mtok
                            else p.output_micros_per_mtok end,
             'tools', coalesce(c.supports_tools, true),
             'manual', p.provider is not null))
      from (select * from app.ai_model_catalog x where x.deprecated_at is null) c
      full join (select * from app.ai_model_prices y
                  where y.provider <> 'custom' and app.is_platform_admin()) p
        on p.provider = c.provider and p.model = c.model_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.ai_catalog_list()
  from public, anon, authenticated, service_role;
grant execute on function public.ai_catalog_list() to authenticated;

-- ---------------------------------------------------------------------------
-- O preço de um modelo (porte de candidatosDeId e pricing-do-catalogo do Deskcomm)
-- ---------------------------------------------------------------------------
-- Formas do id, do mais específico ao genérico. A variante do roteador (':beta') entra no fim;
-- ':free' não é recortado, para não herdar o preço da paga.
create function app.ai_model_candidates(p_model text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  with ids as (
    select p_model as id, 1 as grp
    union all
    select btrim(split_part(p_model, ':', 1)), 2
     where strpos(p_model, ':') > 0 and not 'free' = any ((string_to_array(p_model, ':'))[2:])
  ), forms as (
    select f.form, i.grp * 10 + f.ord as pos
      from ids i
     cross join lateral (
       select case when strpos(i.id, '/') > 0 then substr(i.id, strpos(i.id, '/') + 1)
                   else i.id end as bare
     ) b
     cross join lateral unnest(array[
       i.id,
       regexp_replace(regexp_replace(i.id, '-\d{8}$', ''), '-\d{4}-\d{2}-\d{2}$', ''),
       b.bare,
       regexp_replace(regexp_replace(b.bare, '-\d{8}$', ''), '-\d{4}-\d{2}-\d{2}$', ''),
       replace(b.bare, '.', '-'),
       regexp_replace(regexp_replace(replace(b.bare, '.', '-'), '-\d{8}$', ''),
                      '-\d{4}-\d{2}-\d{2}$', ''),
       replace(i.id, '.', '-')
     ]) with ordinality as f(form, ord)
  )
  select array_agg(u.form order by u.pos)
    from (select form, min(pos) as pos from forms where form <> '' group by form) u
$$;
revoke all on function app.ai_model_candidates(text)
  from public, anon, authenticated, service_role;

-- Só o catálogo. O primeiro candidato que tiver linha decide; entre as linhas dele valem as que têm
-- entrada E saída (o provedor da chamada primeiro, depois ordem de nome).
create function app.ai_catalog_price(p_provider text, p_model text)
returns table (input_micros_per_mtok bigint, output_micros_per_mtok bigint,
               cached_input_micros_per_mtok bigint)
language sql
stable
set search_path = ''
as $$
  with hit as (
    select c.id
      from unnest(app.ai_model_candidates(p_model)) with ordinality as c(id, ord)
     where exists (select 1 from app.ai_model_catalog m
                    where m.model_id = c.id and m.deprecated_at is null)
     order by c.ord
     limit 1
  )
  select m.input_micros_per_mtok, m.output_micros_per_mtok, m.cache_read_micros_per_mtok
    from hit
    join app.ai_model_catalog m on m.model_id = hit.id and m.deprecated_at is null
   where m.input_micros_per_mtok is not null and m.output_micros_per_mtok is not null
   order by (m.provider = p_provider) desc, m.provider
   limit 1
$$;
revoke all on function app.ai_catalog_price(text, text)
  from public, anon, authenticated, service_role;

-- O preço que vale: o manual exato; senão o do catálogo (sem faixa longa: o medidor a aplica).
create function app.ai_price_for(p_provider text, p_model text)
returns table (
  input_micros_per_mtok bigint, output_micros_per_mtok bigint,
  cached_input_micros_per_mtok bigint, long_threshold_tokens integer,
  long_input_micros_per_mtok bigint, long_output_micros_per_mtok bigint,
  long_cached_input_micros_per_mtok bigint, origin text
)
language sql
stable
set search_path = ''
as $$
  select p.input_micros_per_mtok, p.output_micros_per_mtok, p.cached_input_micros_per_mtok,
         p.long_threshold_tokens, p.long_input_micros_per_mtok, p.long_output_micros_per_mtok,
         p.long_cached_input_micros_per_mtok, 'manual'
    from app.ai_model_prices p
   where p.provider = p_provider and p.model = p_model
  union all
  select c.input_micros_per_mtok, c.output_micros_per_mtok, c.cached_input_micros_per_mtok,
         null::integer, null::bigint, null::bigint, null::bigint, 'catalog'
    from app.ai_catalog_price(p_provider, p_model) c
   where not exists (select 1 from app.ai_model_prices p
                      where p.provider = p_provider and p.model = p_model)
$$;
revoke all on function app.ai_price_for(text, text)
  from public, anon, authenticated, service_role;

drop function public.ai_price_of(text, text);
create function public.ai_price_of(p_provider text, p_model text)
returns table (
  input_micros_per_mtok bigint, output_micros_per_mtok bigint,
  cached_input_micros_per_mtok bigint, long_threshold_tokens integer,
  long_input_micros_per_mtok bigint, long_output_micros_per_mtok bigint,
  long_cached_input_micros_per_mtok bigint, origin text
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
  return query select * from app.ai_price_for(p_provider, p_model);
end;
$$;
revoke all on function public.ai_price_of(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_price_of(text, text) to service_role;

create function public.platform_ai_model_priced(p_provider text, p_model text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return exists (select 1 from app.ai_price_for(p_provider, p_model));
end;
$$;
revoke all on function public.platform_ai_model_priced(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_ai_model_priced(text, text) to authenticated;

drop function public.platform_list_ai_prices();
create function public.platform_list_ai_prices()
returns table (
  provider text, model text, input_micros_per_mtok bigint, output_micros_per_mtok bigint,
  cached_input_micros_per_mtok bigint, long_threshold_tokens integer,
  long_input_micros_per_mtok bigint, long_output_micros_per_mtok bigint,
  long_cached_input_micros_per_mtok bigint, updated_at timestamptz,
  catalog_input_micros_per_mtok bigint, catalog_output_micros_per_mtok bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select p.provider, p.model, p.input_micros_per_mtok, p.output_micros_per_mtok,
           p.cached_input_micros_per_mtok, p.long_threshold_tokens, p.long_input_micros_per_mtok,
           p.long_output_micros_per_mtok, p.long_cached_input_micros_per_mtok, p.updated_at,
           c.input_micros_per_mtok, c.output_micros_per_mtok
      from app.ai_model_prices p
      left join lateral app.ai_catalog_price(p.provider, p.model) c on true
     order by p.provider, p.model;
end;
$$;
revoke all on function public.platform_list_ai_prices()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_list_ai_prices() to authenticated;

-- ---------------------------------------------------------------------------
-- IA incluída: o preço do catálogo também vale
-- ---------------------------------------------------------------------------
create or replace function public.platform_set_ai_choice(
  p_org uuid, p_point text, p_credential uuid, p_model text, p_verified boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
  v_provider text;
begin
  perform app.require_platform_admin();
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if p_credential is null then
    delete from app.org_platform_ai_choices k
     where k.organization_id = p_org and k.point is not distinct from p_point;
    if not found then
      return;
    end if;
  else
    select c.enabled, c.provider into v_enabled, v_provider
      from app.org_platform_ai_credentials c
     where c.id = p_credential and c.organization_id = p_org;
    if not found then
      raise exception using errcode = '22023', message = 'credential_not_found';
    end if;
    if not v_enabled then
      raise exception using errcode = 'P0L41', message = 'credential_disabled';
    end if;
    if not app.ai_provider_serves(p_point, v_provider) then
      raise exception using errcode = '22023', message = 'provider_not_supported';
    end if;
    if not exists (select 1 from app.ai_price_for(v_provider, p_model)) then
      raise exception using errcode = '22023', message = 'price_required';
    end if;
    insert into app.org_platform_ai_choices
      (organization_id, point, credential_id, model, verified_at, updated_by)
    values (p_org, p_point, p_credential, p_model,
            case when p_verified then now() end, auth.uid())
    on conflict (organization_id, point) do update
      set credential_id = excluded.credential_id, model = excluded.model,
          verified_at = excluded.verified_at, updated_by = excluded.updated_by;
  end if;
  perform app.log_event(
    p_org, case when p_credential is null then 'delete' else 'update' end,
    'app.org_platform_ai_choices', coalesce(p_point, 'default'), null,
    jsonb_build_object('credential_id', p_credential, 'model', p_model), null
  );
end;
$$;

create or replace function public.platform_ai_choices_of(p_org uuid)
returns table (point text, credential_id uuid, model text, priced boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select k.point, k.credential_id, k.model,
           exists (select 1 from app.ai_price_for(c.provider, k.model))
      from app.org_platform_ai_choices k
      join app.org_platform_ai_credentials c
        on c.id = k.credential_id and c.organization_id = k.organization_id
     where k.organization_id = p_org
     order by k.point nulls first;
end;
$$;

create or replace function public.ai_included_overview(p_org uuid)
returns table (
  provider text, model text, ready boolean, allowance_usd_cents bigint, own_keys_first boolean,
  priced boolean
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
    select c.provider, k.model, coalesce(c.enabled and c.validated_at is not null, false),
           o.ai_monthly_allowance_cents::bigint, o.ai_own_keys_first,
           exists (select 1 from app.ai_price_for(c.provider, k.model))
      from public.organizations o
      left join app.org_platform_ai_choices k on k.organization_id = o.id and k.point is null
      left join app.org_platform_ai_credentials c
        on c.id = k.credential_id and c.organization_id = k.organization_id
     where o.id = p_org;
end;
$$;
