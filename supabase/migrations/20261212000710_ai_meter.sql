-- Tarefa 2.7: medidor e orçamento da IA.
--
--  - Toda chamada de modelo vira uma linha em public.ai_usage (nunca o texto do pedido nem da
--    resposta). Valores em micros de US$ (1 centavo = 10.000 micros).
--  - A cota (organizations.ai_monthly_allowance_cents) vale só para a IA incluída: reserva antes,
--    acerto depois, uma fila por clínica (pg_advisory_xact_lock 'ai_budget:<clínica>').
--  - Preço por modelo é global e quem cadastra é a plataforma. A IA incluída só aceita modelo com
--    preço; chave da clínica sem preço fica com custo nulo.

-- ---------------------------------------------------------------------------
-- Preços (US$ em micros por 1 milhão de tokens). A faixa de contexto longo vale por passo.
-- ---------------------------------------------------------------------------
create table app.ai_model_prices (
  provider text not null
    check (provider in ('anthropic', 'openai', 'google', 'openrouter', 'deepseek', 'custom')),
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  input_micros_per_mtok bigint not null check (input_micros_per_mtok between 0 and 10000000000),
  output_micros_per_mtok bigint not null check (output_micros_per_mtok between 0 and 10000000000),
  cached_input_micros_per_mtok bigint
    check (cached_input_micros_per_mtok between 0 and 10000000000),
  long_threshold_tokens integer check (long_threshold_tokens > 0),
  long_input_micros_per_mtok bigint
    check (long_input_micros_per_mtok between 0 and 10000000000),
  long_output_micros_per_mtok bigint
    check (long_output_micros_per_mtok between 0 and 10000000000),
  long_cached_input_micros_per_mtok bigint
    check (long_cached_input_micros_per_mtok between 0 and 10000000000),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (provider, model),
  check ((long_threshold_tokens is null) = (long_input_micros_per_mtok is null)
     and (long_threshold_tokens is null) = (long_output_micros_per_mtok is null)
     and (long_threshold_tokens is not null or long_cached_input_micros_per_mtok is null))
);
alter table app.ai_model_prices enable row level security;
revoke all on table app.ai_model_prices from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Uso
-- ---------------------------------------------------------------------------
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  occurred_at timestamptz not null default now(),
  point text not null check (app.ai_point_module(point) is not null),
  module_key text not null,
  purpose text not null check (purpose in
    ('turn', 'preview', 'classify', 'summarize', 'test', 'kb_index', 'kb_search')),
  source text not null check (source in ('included', 'own')),
  provider text,
  model text check (length(model) <= 120),
  agent_id uuid,
  conversation_id uuid,
  turn_id uuid,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cached_tokens integer not null default 0 check (cached_tokens >= 0),
  cost_micros bigint check (cost_micros >= 0),
  latency_ms integer check (latency_ms >= 0),
  status text not null check (status in ('ok', 'error', 'blocked')),
  error_code text check (error_code ~ '^[a-z_]{1,40}$'),
  fallback_from text check (fallback_from in ('included', 'own')),
  fallback_reason text check (fallback_reason ~ '^[a-z_]{1,40}$'),
  unique (id, organization_id),
  foreign key (conversation_id, organization_id)
    references public.conversations (id, organization_id) on delete set null (conversation_id)
);
create index ai_usage_org_month_idx on public.ai_usage (organization_id, occurred_at);
create trigger zz_guard_immutable_keys
  before update on public.ai_usage
  for each row execute function app.guard_immutable_keys('id', 'organization_id');
alter table public.ai_usage enable row level security;
create policy ai_usage_select on public.ai_usage for select to authenticated
  using (app.has_permission(organization_id, 'ai_channels.usage_view'));
revoke all on table public.ai_usage from public, anon, authenticated, service_role;
grant select on table public.ai_usage to authenticated, service_role;
comment on table public.ai_usage is
  'Chamadas de IA: tokens e custo (micros de US$). Só ai_settle grava; nunca guarda texto.';

create table app.ai_reservations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  estimate_micros bigint not null check (estimate_micros >= 0),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index ai_reservations_open_idx on app.ai_reservations (organization_id)
  where settled_at is null;
create trigger zz_guard_immutable_keys
  before update on app.ai_reservations
  for each row execute function app.guard_immutable_keys('id', 'organization_id');
alter table app.ai_reservations enable row level security;
revoke all on table app.ai_reservations from public, anon, authenticated, service_role;

-- Um aviso de 80% e um de 100% por mês.
create table app.ai_budget_alerts (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  month date not null,
  threshold integer not null check (threshold in (80, 100)),
  created_at timestamptz not null default now(),
  primary key (organization_id, month, threshold)
);
create trigger zz_guard_immutable_keys
  before update on app.ai_budget_alerts
  for each row execute function app.guard_immutable_keys('organization_id');
alter table app.ai_budget_alerts enable row level security;
revoke all on table app.ai_budget_alerts from public, anon, authenticated, service_role;

-- Queda por falha de conta: uma por dia e fonte; fica acesa até a fonte voltar a responder.
create table app.ai_fallback_notices (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  day date not null,
  source text not null check (source in ('included', 'own')),
  reason text not null check (reason ~ '^[a-z_]{1,40}$'),
  credential_label text,
  updated_at timestamptz not null default now(),
  cleared_at timestamptz,
  primary key (organization_id, day, source)
);
create trigger zz_guard_immutable_keys
  before update on app.ai_fallback_notices
  for each row execute function app.guard_immutable_keys('organization_id');
alter table app.ai_fallback_notices enable row level security;
revoke all on table app.ai_fallback_notices from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Contas do mês (no fuso da clínica)
-- ---------------------------------------------------------------------------
create function app.ai_month_of(p_org uuid, p_at timestamptz)
returns table (month date, starts timestamptz, ends timestamptz)
language sql
stable
set search_path = ''
as $$
  select m.local::date, m.local at time zone o.timezone,
         (m.local + interval '1 month') at time zone o.timezone
    from public.organizations o
   cross join lateral (select date_trunc('month', p_at at time zone o.timezone) as local) m
   where o.id = p_org
$$;
revoke all on function app.ai_month_of(uuid, timestamptz)
  from public, anon, authenticated, service_role;

create function app.ai_month_used(p_org uuid, p_at timestamptz default now())
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(u.cost_micros), 0)::bigint
    from app.ai_month_of(p_org, p_at) m
    join public.ai_usage u
      on u.organization_id = p_org and u.source = 'included'
     and u.occurred_at >= m.starts and u.occurred_at < m.ends
$$;
revoke all on function app.ai_month_used(uuid, timestamptz)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Reserva e acerto (só o servidor do app)
-- ---------------------------------------------------------------------------
create function public.ai_reserve(p_org uuid, p_estimate_micros bigint)
returns table (reservation_id uuid, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_cents bigint;
  v_open bigint;
  v_id uuid;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_estimate_micros is null or p_estimate_micros < 0 then
    raise exception using errcode = '22023', message = 'invalid_estimate';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_budget:' || p_org::text, 0));

  select o.ai_monthly_allowance_cents into v_cents
    from public.organizations o where o.id = p_org;
  if coalesce(v_cents, 0) = 0 then
    return query select null::uuid, 'no_allowance';
    return;
  end if;
  -- Reserva esquecida (processo que caiu) deixa de contar em 10 minutos.
  select coalesce(sum(r.estimate_micros), 0) into v_open
    from app.ai_reservations r
   where r.organization_id = p_org and r.settled_at is null
     and r.created_at > now() - interval '10 minutes';
  if app.ai_month_used(p_org) + v_open + p_estimate_micros > v_cents * 10000 then
    return query select null::uuid, 'budget_exhausted';
    return;
  end if;
  insert into app.ai_reservations (organization_id, estimate_micros)
  values (p_org, p_estimate_micros)
  returning id into v_id;
  return query select v_id, 'ok';
end;
$$;
revoke all on function public.ai_reserve(uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_reserve(uuid, bigint) to service_role;

-- Grava o uso, fecha a reserva e diz se um aviso de 80% ou 100% é devido agora.
create function public.ai_settle(p_org uuid, p_reservation uuid, p_usage jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source text := p_usage ->> 'source';
  v_status text := p_usage ->> 'status';
  v_id uuid;
  v_cents bigint;
  v_used bigint;
  v_month date;
  v_threshold integer;
  v_alert integer;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  -- A mesma fila da reserva: o gasto entra e a reserva sai de uma vez.
  perform pg_advisory_xact_lock(hashtextextended('ai_budget:' || p_org::text, 0));

  insert into public.ai_usage
    (organization_id, point, module_key, purpose, source, provider, model, agent_id,
     conversation_id, turn_id, input_tokens, output_tokens, cached_tokens, cost_micros,
     latency_ms, status, error_code, fallback_from, fallback_reason)
  values
    (p_org, p_usage ->> 'point', app.ai_point_module(p_usage ->> 'point'), p_usage ->> 'purpose',
     v_source, p_usage ->> 'provider', p_usage ->> 'model', (p_usage ->> 'agent_id')::uuid,
     (p_usage ->> 'conversation_id')::uuid, (p_usage ->> 'turn_id')::uuid,
     coalesce((p_usage ->> 'input_tokens')::integer, 0),
     coalesce((p_usage ->> 'output_tokens')::integer, 0),
     coalesce((p_usage ->> 'cached_tokens')::integer, 0),
     (p_usage ->> 'cost_micros')::bigint, (p_usage ->> 'latency_ms')::integer, v_status,
     p_usage ->> 'error_code', p_usage ->> 'fallback_from', p_usage ->> 'fallback_reason')
  returning id into v_id;

  if p_reservation is not null then
    update app.ai_reservations r set settled_at = now()
     where r.id = p_reservation and r.organization_id = p_org and r.settled_at is null;
  end if;
  if v_status = 'ok' then
    update app.ai_fallback_notices n set cleared_at = now()
     where n.organization_id = p_org and n.source = v_source and n.cleared_at is null;
  end if;

  select o.ai_monthly_allowance_cents into v_cents
    from public.organizations o where o.id = p_org;
  v_used := app.ai_month_used(p_org);
  if v_source = 'included' and coalesce(v_cents, 0) > 0 then
    -- Cota "acabada" é gastar tudo, ou já passar de 80% e a próxima chamada não caber.
    if v_used >= v_cents * 10000
       or (p_usage ->> 'error_code' = 'budget_exhausted' and v_used >= v_cents * 8000) then
      v_threshold := 100;
    elsif v_used >= v_cents * 8000 then
      v_threshold := 80;
    end if;
    if v_threshold is not null then
      select m.month into v_month from app.ai_month_of(p_org, now()) m;
      insert into app.ai_budget_alerts (organization_id, month, threshold)
      values (p_org, v_month, v_threshold)
      on conflict do nothing
      returning threshold into v_alert;
      if v_alert = 100 then
        -- Quem pulou direto para 100% não recebe o de 80% depois.
        insert into app.ai_budget_alerts (organization_id, month, threshold)
        values (p_org, v_month, 80)
        on conflict do nothing;
      end if;
      if v_alert is not null then
        perform app.log_event(p_org, 'update', 'public.ai_usage', 'budget', null,
          jsonb_build_object('threshold', v_alert, 'used_micros', v_used,
                             'allowance_usd_cents', v_cents), null);
      end if;
    end if;
  end if;

  return jsonb_build_object('usage_id', v_id, 'alert', v_alert, 'used_micros', v_used,
                            'allowance_usd_cents', v_cents);
end;
$$;
revoke all on function public.ai_settle(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_settle(uuid, uuid, jsonb) to service_role;

-- Queda por falha de conta. `first_today` = a primeira do dia daquela fonte (é a que manda e-mail).
create function public.ai_note_fallback(
  p_org uuid, p_source text, p_reason text, p_credential uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date;
  v_label text;
  v_first boolean;
  v_cents bigint;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select (now() at time zone o.timezone)::date, o.ai_monthly_allowance_cents
    into v_day, v_cents
    from public.organizations o where o.id = p_org;
  -- O nome só da chave DA CLÍNICA; o da incluída a clínica nunca vê.
  if p_source = 'own' then
    select c.label into v_label from public.ai_credentials c
     where c.id = p_credential and c.organization_id = p_org;
  end if;

  insert into app.ai_fallback_notices as n
    (organization_id, day, source, reason, credential_label)
  values (p_org, v_day, p_source, p_reason, v_label)
  on conflict (organization_id, day, source) do update
    set reason = excluded.reason, credential_label = excluded.credential_label,
        updated_at = now(), cleared_at = null
  returning (n.xmax = 0) into v_first;
  if v_first then
    perform app.log_event(p_org, 'update', 'public.ai_usage', 'fallback', null,
      jsonb_build_object('source', p_source, 'reason', p_reason), null);
  end if;

  return jsonb_build_object('first_today', v_first, 'label', v_label,
                            'used_micros', app.ai_month_used(p_org),
                            'allowance_usd_cents', v_cents);
end;
$$;
revoke all on function public.ai_note_fallback(uuid, text, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_note_fallback(uuid, text, text, uuid) to service_role;

-- Quem recebe os avisos: administradores ativos da clínica.
create function public.ai_alert_recipients(p_org uuid)
returns table (email text, locale text, clinic_name text)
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
    select u.email::text, o.locale, o.name::text
      from public.memberships m
      join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
      join public.organizations o on o.id = m.organization_id
      join auth.users u on u.id = m.user_id
     where m.organization_id = p_org and m.status = 'active' and r.is_protected
       and u.email is not null;
end;
$$;
revoke all on function public.ai_alert_recipients(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_alert_recipients(uuid) to service_role;

create function public.ai_price_of(p_provider text, p_model text)
returns table (
  input_micros_per_mtok bigint, output_micros_per_mtok bigint,
  cached_input_micros_per_mtok bigint, long_threshold_tokens integer,
  long_input_micros_per_mtok bigint, long_output_micros_per_mtok bigint,
  long_cached_input_micros_per_mtok bigint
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
    select p.input_micros_per_mtok, p.output_micros_per_mtok, p.cached_input_micros_per_mtok,
           p.long_threshold_tokens, p.long_input_micros_per_mtok, p.long_output_micros_per_mtok,
           p.long_cached_input_micros_per_mtok
      from app.ai_model_prices p
     where p.provider = p_provider and p.model = p_model;
end;
$$;
revoke all on function public.ai_price_of(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_price_of(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- O mês de uma clínica, para as telas
-- ---------------------------------------------------------------------------
create function app.ai_month_stats(p_org uuid)
returns table (
  allowance_usd_cents bigint, included_used_micros bigint, own_used_micros bigint,
  unpriced_calls bigint, blocked_calls bigint, fallback_calls bigint,
  avg_turn_input_tokens bigint, notice_source text, notice_reason text, notice_label text
)
language sql
stable
set search_path = ''
as $$
  select o.ai_monthly_allowance_cents, app.ai_month_used(o.id), t.own_used, t.unpriced,
         t.blocked, t.fallbacks, t.avg_turn, n.source, n.reason, n.credential_label
    from public.organizations o
   cross join lateral (
     select coalesce(sum(u.cost_micros) filter (where u.source = 'own'), 0)::bigint as own_used,
            count(*) filter (where u.status = 'ok' and u.cost_micros is null) as unpriced,
            count(*) filter (where u.status = 'blocked') as blocked,
            count(*) filter (where u.status = 'ok' and u.fallback_from is not null) as fallbacks,
            coalesce(avg(u.input_tokens) filter (where u.status = 'ok' and u.purpose = 'turn'),
                     0)::bigint as avg_turn
       from app.ai_month_of(o.id, now()) m
       join public.ai_usage u
         on u.organization_id = o.id and u.occurred_at >= m.starts and u.occurred_at < m.ends
   ) t
    left join lateral (
      select x.source, x.reason, x.credential_label
        from app.ai_fallback_notices x
       where x.organization_id = o.id and x.cleared_at is null
       order by (x.source = 'own') desc, x.updated_at desc
       limit 1
    ) n on true
   where o.id = p_org
$$;
revoke all on function app.ai_month_stats(uuid)
  from public, anon, authenticated, service_role;

-- Valores em US$: quem tem usage_view ou é administrador.
create function public.ai_budget_status(p_org uuid)
returns table (
  allowance_usd_cents bigint, included_used_micros bigint, own_used_micros bigint,
  unpriced_calls bigint, blocked_calls bigint, fallback_calls bigint,
  avg_turn_input_tokens bigint, notice_source text, notice_reason text, notice_label text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission(p_org, 'ai_channels.usage_view') or app.is_clinic_admin(p_org)) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  -- A queda da IA incluída é assunto da plataforma: a clínica só recebe o aviso da chave dela.
  return query
    select s.allowance_usd_cents, s.included_used_micros, s.own_used_micros, s.unpriced_calls,
           s.blocked_calls, s.fallback_calls, s.avg_turn_input_tokens,
           case when s.notice_source = 'own' then s.notice_source end,
           case when s.notice_source = 'own' then s.notice_reason end,
           case when s.notice_source = 'own' then s.notice_label end
      from app.ai_month_stats(p_org) s;
end;
$$;
revoke all on function public.ai_budget_status(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_budget_status(uuid) to authenticated;

create function public.platform_ai_usage(p_org uuid)
returns table (
  allowance_usd_cents bigint, included_used_micros bigint, own_used_micros bigint,
  unpriced_calls bigint, blocked_calls bigint, fallback_calls bigint,
  avg_turn_input_tokens bigint, notice_source text, notice_reason text, notice_label text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query select * from app.ai_month_stats(p_org);
end;
$$;
revoke all on function public.platform_ai_usage(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_ai_usage(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Preços: só a plataforma
-- ---------------------------------------------------------------------------
create function public.platform_set_ai_price(
  p_provider text, p_model text, p_input bigint, p_output bigint, p_cached bigint,
  p_long_threshold integer, p_long_input bigint, p_long_output bigint, p_long_cached bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  insert into app.ai_model_prices
    (provider, model, input_micros_per_mtok, output_micros_per_mtok,
     cached_input_micros_per_mtok, long_threshold_tokens, long_input_micros_per_mtok,
     long_output_micros_per_mtok, long_cached_input_micros_per_mtok, updated_by)
  values (p_provider, p_model, p_input, p_output, p_cached, p_long_threshold, p_long_input,
          p_long_output, p_long_cached, auth.uid())
  on conflict (provider, model) do update
    set input_micros_per_mtok = excluded.input_micros_per_mtok,
        output_micros_per_mtok = excluded.output_micros_per_mtok,
        cached_input_micros_per_mtok = excluded.cached_input_micros_per_mtok,
        long_threshold_tokens = excluded.long_threshold_tokens,
        long_input_micros_per_mtok = excluded.long_input_micros_per_mtok,
        long_output_micros_per_mtok = excluded.long_output_micros_per_mtok,
        long_cached_input_micros_per_mtok = excluded.long_cached_input_micros_per_mtok,
        updated_at = now(), updated_by = excluded.updated_by;
  perform app.log_event(null, 'update', 'app.ai_model_prices', p_provider || ':' || p_model, null,
    jsonb_build_object('input', p_input, 'output', p_output, 'cached', p_cached,
                       'long_threshold', p_long_threshold), null);
end;
$$;
revoke all on function public.platform_set_ai_price(
  text, text, bigint, bigint, bigint, integer, bigint, bigint, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_ai_price(
  text, text, bigint, bigint, bigint, integer, bigint, bigint, bigint) to authenticated;

create function public.platform_delete_ai_price(p_provider text, p_model text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  delete from app.ai_model_prices p where p.provider = p_provider and p.model = p_model;
  if found then
    perform app.log_event(null, 'delete', 'app.ai_model_prices', p_provider || ':' || p_model,
      null, '{}'::jsonb, null);
  end if;
end;
$$;
revoke all on function public.platform_delete_ai_price(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_delete_ai_price(text, text) to authenticated;

create function public.platform_list_ai_prices()
returns table (
  provider text, model text, input_micros_per_mtok bigint, output_micros_per_mtok bigint,
  cached_input_micros_per_mtok bigint, long_threshold_tokens integer,
  long_input_micros_per_mtok bigint, long_output_micros_per_mtok bigint,
  long_cached_input_micros_per_mtok bigint, updated_at timestamptz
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
           p.long_output_micros_per_mtok, p.long_cached_input_micros_per_mtok, p.updated_at
      from app.ai_model_prices p
     order by p.provider, p.model;
end;
$$;
revoke all on function public.platform_list_ai_prices()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_list_ai_prices() to authenticated;

-- ---------------------------------------------------------------------------
-- IA incluída (2.6c): escolher exige preço; guarda quando o modelo foi verificado
-- ---------------------------------------------------------------------------
alter table app.org_platform_ai_choices add column verified_at timestamptz;

drop function public.platform_set_ai_choice(uuid, text, uuid, text);
create function public.platform_set_ai_choice(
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
    if not exists (select 1 from app.ai_model_prices p
                    where p.provider = v_provider and p.model = p_model) then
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
revoke all on function public.platform_set_ai_choice(uuid, text, uuid, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_ai_choice(uuid, text, uuid, text, boolean)
  to authenticated;

drop function public.platform_ai_choices_of(uuid);
create function public.platform_ai_choices_of(p_org uuid)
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
           exists (select 1 from app.ai_model_prices p
                    where p.provider = c.provider and p.model = k.model)
      from app.org_platform_ai_choices k
      join app.org_platform_ai_credentials c
        on c.id = k.credential_id and c.organization_id = k.organization_id
     where k.organization_id = p_org
     order by k.point nulls first;
end;
$$;
revoke all on function public.platform_ai_choices_of(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_ai_choices_of(uuid) to authenticated;

drop function public.ai_included_overview(uuid);
create function public.ai_included_overview(p_org uuid)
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
           exists (select 1 from app.ai_model_prices p
                    where p.provider = c.provider and p.model = k.model)
      from public.organizations o
      left join app.org_platform_ai_choices k on k.organization_id = o.id and k.point is null
      left join app.org_platform_ai_credentials c
        on c.id = k.credential_id and c.organization_id = k.organization_id
     where o.id = p_org;
end;
$$;
revoke all on function public.ai_included_overview(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_included_overview(uuid) to authenticated;
