-- Tarefa 1.10c (pedido da GO4, vale para todas as clínicas):
--
--  - (A) patients.insurance_number: número do beneficiário / da carteirinha. Só existe com um
--    seguro escolhido; até 40 caracteres (letras, números, espaço, '-', '/', '.').
--  - (C) public.service_packs: packs prontos de um serviço de pacote (sessões e valor). Um pack
--    nunca custa mais que avulso x sessões; até 10 ativos por serviço; pack não se apaga (venda
--    antiga aponta para ele), só se desliga. save_service ganha p_packs (nulo = não mexe; lista =
--    os que valem, chave pelas sessões; o que sumiu da lista é desligado).
--  - sales.service_pack_id: o pack escolhido na venda. Só pacote, do mesmo serviço, ativo e com a
--    quantidade igual às sessões; não muda depois ('sale_amount_locked').
--  - (D) appointments.charge_kind 'pending' ("Cobrança a definir"): sem preço, sem venda, sem
--    lançamento. Resolve-se no painel (usar em um pacote, cortesia ou, se o serviço vende avulso,
--    cobrar avulso). Avulso em serviço só de pacote é recusado ao resolver ('single_not_sold').
--  - Nada a semear.

-- ---------------------------------------------------------------------------
-- (A) Número do seguro
-- ---------------------------------------------------------------------------
alter table public.patients add column insurance_number text;
alter table public.patients
  add constraint patients_insurance_number_format
    check (insurance_number is null or insurance_number ~ '^[A-Za-z0-9 ./-]{1,40}$'),
  add constraint patients_insurance_number_requires_insurance
    check (insurance_number is null or insurance_id is not null);

comment on column public.patients.insurance_number is
  'Número do beneficiário (PT) / da carteirinha (BR) no seguro escolhido em insurance_id.';

-- ---------------------------------------------------------------------------
-- (C) Packs prontos
-- ---------------------------------------------------------------------------
create table public.service_packs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  service_id uuid not null,
  sessions integer not null check (sessions between 2 and 999),
  total_cents bigint not null check (total_cents > 0),
  active boolean not null default true,
  sort integer not null default 0 check (sort between 0 and 999),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (service_id, sessions),
  unique (id, organization_id),
  foreign key (service_id, organization_id)
    references public.services (id, organization_id) on delete cascade
);

create index service_packs_org_service_idx on public.service_packs (organization_id, service_id);

comment on table public.service_packs is
  'Pack pronto de um serviço de pacote: N sessões por um valor fechado (centavos). Desliga-se, não se apaga.';

-- Regras do pack ativo. Security invoker: lê só o serviço da própria linha (a RLS já deixou
-- gravar) e os outros packs do mesmo serviço.
create or replace function app.service_packs_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_sells_package boolean;
  v_single bigint;
begin
  if not new.active then
    return new;
  end if;
  select s.sells_package, s.single_price_cents into v_sells_package, v_single
    from public.services s
   where s.id = new.service_id and s.organization_id = new.organization_id;
  if not found then
    return new;
  end if;
  if not v_sells_package then
    raise exception using errcode = '23514', message = 'pack_requires_package';
  end if;
  if new.total_cents > coalesce(v_single, 0) * new.sessions then
    raise exception using errcode = '23514', message = 'pack_above_full_price';
  end if;
  if (select count(*) from public.service_packs p
       where p.service_id = new.service_id and p.organization_id = new.organization_id
         and p.active and p.id <> new.id) >= 10 then
    raise exception using errcode = '23514', message = 'too_many_packs';
  end if;
  return new;
end;
$$;

revoke all on function app.service_packs_guard() from public, anon, authenticated, service_role;

create trigger service_packs_guard
  before insert or update on public.service_packs
  for each row execute function app.service_packs_guard();

create trigger service_packs_touch
  before update on public.service_packs
  for each row execute function app.touch_updated_at();

create trigger zz_guard_immutable_keys
  before update on public.service_packs
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'service_id', 'sessions', 'created_at');

select app.enable_audit('public.service_packs');

revoke all on table public.service_packs from public, anon, authenticated, service_role;
grant select, insert, update on table public.service_packs to authenticated;
grant select on table public.service_packs to service_role;

alter table public.service_packs enable row level security;

create policy service_packs_select_member on public.service_packs
  for select to authenticated
  using (organization_id in (select app.user_org_ids()));
create policy service_packs_insert_editor on public.service_packs
  for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_packs_update_editor on public.service_packs
  for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));

-- ---------------------------------------------------------------------------
-- save_service com os packs. Apagada e recriada: um parâmetro a mais com padrão deixaria as duas
-- versões ambíguas. p_packs nulo = não mexe nos packs (chamadas antigas).
-- Erros novos: pack_above_full_price, pack_requires_package, too_many_packs, invalid_packs.
-- ---------------------------------------------------------------------------
drop function public.save_service(uuid, jsonb, jsonb, jsonb);

create function public.save_service(
  p_org uuid,
  p_service jsonb,
  p_tiers jsonb default '[]'::jsonb,
  p_terms jsonb default '[]'::jsonb,
  p_packs jsonb default null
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
  v_packs jsonb := nullif(p_packs, 'null'::jsonb);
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
  if v_packs is not null then
    if jsonb_typeof(v_packs) <> 'array' then
      raise exception using errcode = '22023', message = 'invalid_packs';
    end if;
    if jsonb_array_length(v_packs) > 10 then
      raise exception using errcode = '23514', message = 'too_many_packs';
    end if;
    if (select count(distinct p.sessions) <> count(*)
             from jsonb_to_recordset(v_packs) as p (sessions integer)) then
      raise exception using errcode = '22023', message = 'invalid_packs';
    end if;
    if jsonb_array_length(v_packs) > 0 and not v_sells_package then
      raise exception using errcode = '23514', message = 'pack_requires_package';
    end if;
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

  if v_packs is not null then
    -- Primeiro desliga o que saiu da lista (ou foi desligado), depois grava os que valem: o teto
    -- de 10 ativos conta já sem os que saíram.
    update public.service_packs p
       set active = false
     where p.service_id = v_id and p.organization_id = p_org and p.active
       and not exists (
         select 1 from jsonb_to_recordset(v_packs) as n (sessions integer, active boolean)
          where n.sessions = p.sessions and coalesce(n.active, true));
    insert into public.service_packs (organization_id, service_id, sessions, total_cents, active, sort)
    select p_org, v_id, n.sessions, n.total_cents, coalesce(n.active, true), coalesce(n.sort, 0)
      from jsonb_to_recordset(v_packs) as n (sessions integer, total_cents bigint, active boolean, sort integer)
     order by coalesce(n.sort, 0)
    on conflict (service_id, sessions) do update
      set total_cents = excluded.total_cents, active = excluded.active, sort = excluded.sort;
  end if;

  return v_id;
end;
$$;

revoke all on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Venda com pack
-- ---------------------------------------------------------------------------
alter table public.sales add column service_pack_id uuid;
alter table public.sales
  add constraint sales_service_pack_fkey
  foreign key (service_pack_id, organization_id) references public.service_packs (id, organization_id);

-- O pack da venda: do mesmo serviço, ativo, só em pacote e com a quantidade das sessões. Security
-- invoker: o pack lido é o que a RLS de quem vende deixa ver (pack de outra clínica não acha).
create or replace function app.sales_check_pack()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.service_pack_id is null then
    return new;
  end if;
  if new.kind <> 'package' or not exists (
    select 1 from public.service_packs p
     where p.id = new.service_pack_id and p.organization_id = new.organization_id
       and p.service_id = new.service_id and p.active and p.sessions = new.quantity) then
    raise exception using errcode = '23514', message = 'pack_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function app.sales_check_pack() from public, anon, authenticated, service_role;

create trigger sales_check_pack
  before insert on public.sales
  for each row execute function app.sales_check_pack();

-- O pack também não muda depois de criada a venda. Security definer como na correção 001310
-- (a sessão do app não executa app.is_trusted_db_role).
create or replace function app.sales_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cancel boolean;
  v_edit boolean;
begin
  if new.sold_on is distinct from old.sold_on then
    raise exception using errcode = '23514', message = 'sale_date_locked';
  end if;
  if (new.patient_id, new.service_id, new.kind, new.quantity, new.plan_months, new.period_start,
      new.period_end, new.full_price_cents, new.discount_cents, new.total_cents,
      new.unit_price_cents, new.payment_mode, new.payment_method, new.service_pack_id)
     is distinct from
     (old.patient_id, old.service_id, old.kind, old.quantity, old.plan_months, old.period_start,
      old.period_end, old.full_price_cents, old.discount_cents, old.total_cents,
      old.unit_price_cents, old.payment_mode, old.payment_method, old.service_pack_id) then
    raise exception using errcode = '23514', message = 'sale_amount_locked';
  end if;
  -- Venda cancelada não muda mais.
  if old.cancelled_at is not null then
    if to_jsonb(new) is distinct from to_jsonb(old) then
      raise exception using errcode = '23514', message = 'sale_cancelled';
    end if;
    return new;
  end if;

  v_cancel := new.cancelled_at is distinct from old.cancelled_at
              or new.cancel_reason is distinct from old.cancel_reason;
  v_edit := new.sales_owner_user_id is distinct from old.sales_owner_user_id
            or new.valid_until is distinct from old.valid_until;
  if not app.is_trusted_db_role() then
    if v_cancel and not app.has_permission(old.organization_id, 'sales.cancel') then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
    if v_edit and not app.has_permission(old.organization_id, 'sales.edit') then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
    if new.cancelled_at is not null then
      new.cancelled_at := now();
    end if;
  end if;
  return new;
end;
$$;

revoke all on function app.sales_before_update() from public, anon, authenticated, service_role;

-- register_sale passa o pack (mesma assinatura da 1.16; só a lista de colunas cresce).
create or replace function public.register_sale(
  p_org uuid, p_sale jsonb, p_installments jsonb, p_appointments jsonb,
  p_link_appointment_id uuid default null, p_link_seen_updated_at timestamptz default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_inst jsonb := coalesce(nullif(p_installments, 'null'::jsonb), '[]'::jsonb);
  v_appts jsonb := coalesce(nullif(p_appointments, 'null'::jsonb), '[]'::jsonb);
  v_request uuid;
  v_sale_id uuid;
  v_mode text;
  v_sale public.sales;
begin
  if p_org is null or p_sale is null or jsonb_typeof(p_sale) <> 'object'
     or jsonb_typeof(v_inst) <> 'array' or jsonb_typeof(v_appts) <> 'array' then
    raise exception using errcode = '22023', message = 'invalid_sale';
  end if;
  v_request := nullif(p_sale ->> 'client_request_id', '')::uuid;
  if v_request is null then
    raise exception using errcode = '22023', message = 'invalid_sale';
  end if;

  -- Um envio por vez de cada pedido: quem esperou já enxerga o que o outro gravou.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sale_request:' || p_org::text || ':' || v_request::text, 0));
  select s.id into v_sale_id
    from public.sales s
   where s.organization_id = p_org and s.client_request_id = v_request;
  if found then
    return v_sale_id;
  end if;

  v_mode := p_sale ->> 'payment_mode';
  if v_mode = 'per_session' and jsonb_array_length(v_inst) > 0 then
    raise exception using errcode = '22023', message = 'installments_mismatch';
  end if;

  insert into public.sales (
    organization_id, patient_id, service_id, kind, quantity, plan_months, period_start,
    period_end, valid_until, full_price_cents, discount_cents, total_cents, unit_price_cents,
    payment_mode, payment_method, sales_owner_user_id, client_request_id, service_pack_id)
  select p_org, s.patient_id, s.service_id, s.kind, s.quantity, s.plan_months, s.period_start,
         s.period_end, s.valid_until, s.full_price_cents, coalesce(s.discount_cents, 0),
         s.total_cents, s.unit_price_cents, s.payment_mode, s.payment_method,
         s.sales_owner_user_id, s.client_request_id, s.service_pack_id
    from jsonb_to_record(p_sale) as s (
      patient_id uuid, service_id uuid, kind text, quantity integer, plan_months smallint,
      period_start date, period_end date, valid_until date, full_price_cents bigint,
      discount_cents bigint, total_cents bigint, unit_price_cents bigint, payment_mode text,
      payment_method text, sales_owner_user_id uuid, client_request_id uuid, service_pack_id uuid)
  returning id into v_sale_id;

  if v_mode in ('upfront', 'installments') then
    perform app.create_sale_entries(
      p_org, v_sale_id, v_inst, coalesce((p_sale ->> 'first_paid')::boolean, false));
  end if;

  -- Antes dos novos horários: o atendimento ligado já ocupa uma sessão quando eles são contados.
  if p_link_appointment_id is not null then
    if exists (select 1 from public.appointments a
                where a.id = p_link_appointment_id and a.organization_id = p_org
                  and a.status = 'cancelled') then
      raise exception using errcode = '22023', message = 'appointment_cancelled';
    end if;
    -- Com o instante que a tela viu: se outra pessoa já mexeu, nada é vendido.
    perform public.move_appointment_to_sale(
      p_org, p_link_appointment_id, v_sale_id, p_link_seen_updated_at);
  end if;

  if jsonb_array_length(v_appts) > 0 then
    select s.* into v_sale from public.sales s where s.id = v_sale_id and s.organization_id = p_org;
    insert into public.appointments (
      organization_id, patient_id, service_id, room_id, professional_user_id, starts_at,
      duration_min, charge_kind, sale_id, sales_owner_user_id)
    select p_org, v_sale.patient_id, v_sale.service_id, a.room_id, a.professional_user_id,
           a.starts_at, sv.duration_min, v_sale.kind, v_sale.id, v_sale.sales_owner_user_id
      from jsonb_to_recordset(v_appts) as a (
        room_id uuid, professional_user_id uuid, starts_at timestamptz)
      join public.services sv
        on sv.id = v_sale.service_id and sv.organization_id = p_org;
  end if;

  return v_sale_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- (D) Cobrança a definir
-- ---------------------------------------------------------------------------
alter table public.appointments drop constraint appointments_charge_kind_check;
alter table public.appointments
  add constraint appointments_charge_kind_check
    check (charge_kind in ('single', 'courtesy', 'package', 'plan', 'pending')),
  add constraint appointments_pending_without_sale
    check (charge_kind <> 'pending' or sale_id is null);

-- Resolver a cobrança a definir como avulso só vale se o serviço vende avulso. Security invoker:
-- lê só o serviço da própria linha.
create or replace function app.appointments_resolve_pending()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.charge_kind = 'pending' and new.charge_kind = 'single'
     and not exists (select 1 from public.services s
                      where s.id = new.service_id and s.organization_id = new.organization_id
                        and s.sells_single) then
    raise exception using errcode = '23514', message = 'single_not_sold';
  end if;
  return new;
end;
$$;

revoke all on function app.appointments_resolve_pending() from public, anon, authenticated, service_role;

create trigger appointments_resolve_pending
  before update on public.appointments
  for each row
  when (old.charge_kind = 'pending' and new.charge_kind = 'single')
  execute function app.appointments_resolve_pending();

-- ---------------------------------------------------------------------------
-- (A) O recibo do lançamento leva o seguro e o número do paciente (payer.insurance), para quem
-- fatura a consulta. Mesma função da 1.21c; só o JSON cresce.
-- ---------------------------------------------------------------------------
create or replace function public.finance_receipt(p_org uuid, p_entry_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid;
  v_result jsonb;
begin
  if p_org is null or p_entry_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'finance.view')
             or app.has_permission(p_org, 'patients.finance_view')) then
    raise exception using errcode = '22023', message = 'receipt_unavailable';
  end if;

  select p.id,
         jsonb_build_object(
           'clinic', jsonb_build_object(
             'name', coalesce(nullif(btrim(cp.trade_name), ''), nullif(btrim(cp.legal_name), ''), o.name),
             'tax_id', cp.tax_id,
             'email', cp.email,
             'city', cp.city,
             'address', nullif(concat_ws(', ',
               nullif(btrim(cp.street), ''), nullif(btrim(cp.street_number), ''),
               nullif(btrim(cp.complement), ''), nullif(btrim(cp.district), ''),
               nullif(btrim(cp.city), ''), nullif(btrim(cp.state), ''),
               nullif(btrim(cp.postal_code), '')), '')),
           'payer', case
             when nullif(btrim(p.billing_name), '') is not null
               then jsonb_build_object('name', p.billing_name, 'tax_id', p.billing_tax_id)
             else jsonb_build_object('name', p.full_name, 'tax_id', p.tax_id)
           end || jsonb_build_object('insurance', case when i.id is not null
             then jsonb_build_object('name', i.name, 'number', p.insurance_number) end),
           'description', e.description,
           'amount_cents', e.amount_cents,
           'currency', o.currency,
           'timezone', o.timezone,
           'paid_at', e.paid_at,
           'paid_method', e.paid_method,
           'method_name', m.name)
    into v_patient, v_result
    from public.finance_entries e
    join public.organizations o on o.id = e.organization_id
    join public.patients p
      on p.id = e.patient_id and p.organization_id = e.organization_id
    left join public.insurances i
      on i.id = p.insurance_id and i.organization_id = p.organization_id
    left join public.clinic_profiles cp on cp.organization_id = e.organization_id
    left join public.org_payment_methods m
      on m.organization_id = e.organization_id and m.method_key = e.paid_method
   where e.id = p_entry_id and e.organization_id = p_org
     and e.kind = 'income' and e.status = 'paid';
  if not found then
    raise exception using errcode = '22023', message = 'receipt_unavailable';
  end if;

  perform public.log_event(p_org, 'print', 'public.finance_entries', p_entry_id::text, v_patient,
                           jsonb_build_object('event', 'finance.receipt_print'));
  return v_result;
end;
$$;

revoke all on function public.finance_receipt(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.finance_receipt(uuid, uuid) to authenticated;
