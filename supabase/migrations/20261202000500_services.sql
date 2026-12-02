-- Serviços (tarefa 1.5): o que a clínica oferece, com duração e preço (doc 12 §31, §53, §63).
-- Um serviço guarda até 3 formas de venda: avulso, pacote (preço por faixa de quantidade) e
-- plano mensal (mensalidade por vigência). Dinheiro: bigint em centavos, na moeda da clínica.
--
--  - Leitura: membro ATIVO da clínica. Decisão: preço de serviço não é dado sensível (a agenda
--    e as vendas leem o catálogo); o dinheiro do paciente continua travado no banco (tarefa 1.21).
--  - Escrita: clinic_settings.services_edit NA clínica da linha (RLS, o app não tem atalho).
--  - IVA (Portugal): taxa em pontos-base (2300 = 23%) ou isenção com motivo. Clínica do Brasil
--    não guarda IVA (gatilho 'vat_not_applicable').
--  - save_service grava o serviço e troca faixas e vigências na MESMA transação, como o
--    chamador (security invoker): quem não pode escrever não passa pela função.

-- ---------------------------------------------------------------------------
-- Serviços
-- ---------------------------------------------------------------------------
create table public.services (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  duration_min integer not null check (duration_min between 5 and 600),
  description text check (length(description) <= 500),
  is_group_class boolean not null default false,
  sells_single boolean not null default false,
  sells_package boolean not null default false,
  sells_plan boolean not null default false,
  -- Valor avulso; também é o valor CHEIO do pacote (avulso x quantidade).
  single_price_cents bigint check (single_price_cents >= 0),
  package_discount_enabled boolean not null default false,
  plan_sessions_per_week smallint check (plan_sessions_per_week between 1 and 14),
  vat_mode text check (vat_mode in ('rate', 'exempt')),
  vat_rate_bp integer check (vat_rate_bp between 0 and 10000),
  vat_exemption_reason text check (length(vat_exemption_reason) <= 200),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Alvo das chaves estrangeiras compostas (faixas, vigências, e as tarefas seguintes).
  unique (id, organization_id),
  constraint services_sells_something
    check (sells_single or sells_package or sells_plan),
  constraint services_single_price_required
    check (not (sells_single or sells_package) or single_price_cents is not null),
  constraint services_plan_frequency_required
    check (not sells_plan or plan_sessions_per_week is not null),
  constraint services_vat_rate_required
    check (vat_mode is distinct from 'rate' or vat_rate_bp is not null),
  constraint services_vat_reason_required
    check (vat_mode is distinct from 'exempt' or length(btrim(coalesce(vat_exemption_reason, ''))) > 0),
  constraint services_vat_fields_need_mode
    check (vat_mode is not null or (vat_rate_bp is null and vat_exemption_reason is null))
);

create index services_org_idx on public.services (organization_id, status);

comment on table public.services is
  'Serviço da clínica: duração e até 3 formas de venda (avulso, pacote por faixas, plano mensal). Dinheiro em centavos.';

-- Mantém updated_at.
create or replace function app.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function app.touch_updated_at() from public, anon, authenticated, service_role;

create trigger services_touch
  before update on public.services
  for each row execute function app.touch_updated_at();

-- IVA só existe em Portugal: clínica do Brasil com qualquer campo de IVA é recusada.
create or replace function app.guard_service_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.vat_mode is not null or new.vat_rate_bp is not null or new.vat_exemption_reason is not null then
    if (select o.country from public.organizations o where o.id = new.organization_id) = 'BR' then
      raise exception using errcode = '23514', message = 'vat_not_applicable';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function app.guard_service_vat() from public, anon, authenticated, service_role;

create trigger services_guard_vat
  before insert or update on public.services
  for each row execute function app.guard_service_vat();

create trigger zz_guard_immutable_keys
  before update on public.services
  for each row execute function app.guard_immutable_keys('id', 'organization_id');

select app.enable_audit('public.services');

-- ---------------------------------------------------------------------------
-- Faixas do pacote: a partir de min_qty atendimentos, cada um custa unit_price_cents
-- ---------------------------------------------------------------------------
create table public.service_package_tiers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  service_id uuid not null,
  min_qty integer not null check (min_qty between 2 and 999),
  unit_price_cents bigint not null check (unit_price_cents > 0),
  unique (service_id, min_qty),
  unique (id, organization_id),
  foreign key (service_id, organization_id)
    references public.services (id, organization_id) on delete cascade
);

comment on table public.service_package_tiers is
  'Faixa de preço do pacote de um serviço (a faixa 1 é o valor avulso, não é gravada).';

create trigger zz_guard_immutable_keys
  before update on public.service_package_tiers
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'service_id');

select app.enable_audit('public.service_package_tiers');

-- ---------------------------------------------------------------------------
-- Vigências do plano mensal: mensalidade para 1 a 12 meses
-- ---------------------------------------------------------------------------
create table public.service_plan_terms (
  organization_id uuid not null,
  service_id uuid not null,
  months smallint not null check (months between 1 and 12),
  monthly_price_cents bigint not null check (monthly_price_cents > 0),
  primary key (service_id, months),
  foreign key (service_id, organization_id)
    references public.services (id, organization_id) on delete cascade
);

comment on table public.service_plan_terms is
  'Vigência oferecida do plano mensal de um serviço, com a mensalidade dessa vigência.';

create trigger zz_guard_immutable_keys
  before update on public.service_plan_terms
  for each row execute function app.guard_immutable_keys('organization_id', 'service_id', 'months');

select app.enable_audit('public.service_plan_terms');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
revoke all on table public.services, public.service_package_tiers, public.service_plan_terms
  from public, anon, authenticated, service_role;
grant select, insert, update, delete
  on table public.services, public.service_package_tiers, public.service_plan_terms to authenticated;
grant select
  on table public.services, public.service_package_tiers, public.service_plan_terms to service_role;

alter table public.services enable row level security;
alter table public.service_package_tiers enable row level security;
alter table public.service_plan_terms enable row level security;

create policy services_select_member on public.services
  for select to authenticated
  using (organization_id in (select app.user_org_ids()));
create policy services_insert_editor on public.services
  for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy services_update_editor on public.services
  for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy services_delete_editor on public.services
  for delete to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'));

create policy service_package_tiers_select_member on public.service_package_tiers
  for select to authenticated
  using (organization_id in (select app.user_org_ids()));
create policy service_package_tiers_insert_editor on public.service_package_tiers
  for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_package_tiers_update_editor on public.service_package_tiers
  for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_package_tiers_delete_editor on public.service_package_tiers
  for delete to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'));

create policy service_plan_terms_select_member on public.service_plan_terms
  for select to authenticated
  using (organization_id in (select app.user_org_ids()));
create policy service_plan_terms_insert_editor on public.service_plan_terms
  for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_plan_terms_update_editor on public.service_plan_terms
  for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_plan_terms_delete_editor on public.service_plan_terms
  for delete to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'));

-- ---------------------------------------------------------------------------
-- save_service: grava o serviço (cria, ou atualiza se p_service traz "id") e SUBSTITUI faixas e
-- vigências, tudo na mesma transação. Security invoker: a RLS de quem chama decide.
-- A clínica é sempre p_org; qualquer organization_id dentro dos jsonb é ignorado.
-- Erros: plan_requires_monthly_term, tiers_require_discount, terms_require_plan, service_not_found.
-- ---------------------------------------------------------------------------
create or replace function public.save_service(
  p_org uuid,
  p_service jsonb,
  p_tiers jsonb default '[]'::jsonb,
  p_terms jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid := nullif(p_service ->> 'id', '')::uuid;
  v_sells_package boolean := coalesce((p_service ->> 'sells_package')::boolean, false);
  v_sells_plan boolean := coalesce((p_service ->> 'sells_plan')::boolean, false);
  v_discount boolean := coalesce((p_service ->> 'package_discount_enabled')::boolean, false);
  v_tiers jsonb := coalesce(nullif(p_tiers, 'null'::jsonb), '[]'::jsonb);
  v_terms jsonb := coalesce(nullif(p_terms, 'null'::jsonb), '[]'::jsonb);
begin
  if p_org is null then
    raise exception using errcode = '22023', message = 'organization_required';
  end if;

  if jsonb_array_length(v_tiers) > 0 and not (v_sells_package and v_discount) then
    raise exception using errcode = '23514', message = 'tiers_require_discount';
  end if;
  if jsonb_array_length(v_terms) > 0 and not v_sells_plan then
    raise exception using errcode = '23514', message = 'terms_require_plan';
  end if;
  if v_sells_plan and not exists (
    select 1 from jsonb_to_recordset(v_terms) as t (months smallint) where t.months = 1
  ) then
    raise exception using errcode = '23514', message = 'plan_requires_monthly_term';
  end if;

  if v_id is null then
    insert into public.services (
      organization_id, name, duration_min, description, is_group_class,
      sells_single, sells_package, sells_plan, single_price_cents, package_discount_enabled,
      plan_sessions_per_week, vat_mode, vat_rate_bp, vat_exemption_reason, status
    ) values (
      p_org,
      p_service ->> 'name',
      (p_service ->> 'duration_min')::integer,
      nullif(p_service ->> 'description', ''),
      coalesce((p_service ->> 'is_group_class')::boolean, false),
      coalesce((p_service ->> 'sells_single')::boolean, false),
      v_sells_package,
      v_sells_plan,
      (p_service ->> 'single_price_cents')::bigint,
      v_discount,
      (p_service ->> 'plan_sessions_per_week')::smallint,
      nullif(p_service ->> 'vat_mode', ''),
      (p_service ->> 'vat_rate_bp')::integer,
      nullif(p_service ->> 'vat_exemption_reason', ''),
      coalesce(p_service ->> 'status', 'active')
    )
    returning id into v_id;
  else
    update public.services s set
      name = p_service ->> 'name',
      duration_min = (p_service ->> 'duration_min')::integer,
      description = nullif(p_service ->> 'description', ''),
      is_group_class = coalesce((p_service ->> 'is_group_class')::boolean, false),
      sells_single = coalesce((p_service ->> 'sells_single')::boolean, false),
      sells_package = v_sells_package,
      sells_plan = v_sells_plan,
      single_price_cents = (p_service ->> 'single_price_cents')::bigint,
      package_discount_enabled = v_discount,
      plan_sessions_per_week = (p_service ->> 'plan_sessions_per_week')::smallint,
      vat_mode = nullif(p_service ->> 'vat_mode', ''),
      vat_rate_bp = (p_service ->> 'vat_rate_bp')::integer,
      vat_exemption_reason = nullif(p_service ->> 'vat_exemption_reason', ''),
      status = coalesce(p_service ->> 'status', s.status)
    where s.id = v_id and s.organization_id = p_org;
    -- A RLS que não acha a linha (outra clínica, sem permissão) também cai aqui.
    if not found then
      raise exception using errcode = 'P0002', message = 'service_not_found';
    end if;
  end if;

  delete from public.service_package_tiers where service_id = v_id and organization_id = p_org;
  insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
  select p_org, v_id, t.min_qty, t.unit_price_cents
    from jsonb_to_recordset(v_tiers) as t (min_qty integer, unit_price_cents bigint);

  delete from public.service_plan_terms where service_id = v_id and organization_id = p_org;
  insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
  select p_org, v_id, t.months, t.monthly_price_cents
    from jsonb_to_recordset(v_terms) as t (months smallint, monthly_price_cents bigint);

  return v_id;
end;
$$;

revoke all on function public.save_service(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_service(uuid, jsonb, jsonb, jsonb) to authenticated;
