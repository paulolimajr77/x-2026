-- Tarefa 1.33: pacote fechado (só número de sessões e valor do pack).
--
-- Origem de cada função recriada (copiada da versão vigente na main e alterada):
--  - app.service_packs_guard:        20261208000900_packs_insurance_pending_charge.sql:55 (sem o teto)
--  - app.service_pack_prices_guard:  20261208001000_service_professionals.sql:154 (sem o teto)
--  - public.save_service (6 args):   20261208001000_service_professionals.sql:282 (mesma assinatura)
--  - app.sales_check_pack:           20261208000900_packs_insurance_pending_charge.sql:275 (nome e gatilho mantidos)
--  - app.sales_check_professional:   20261208001000_service_professionals.sql:489
--  - app.appointment_charge_amount:  20261202001300_appointment_charges.sql:34
--  - public.adjust_sale:             20261208001760_security_fixes.sql:1059
--  - public.change_sale_professional: 20261208001760_security_fixes.sql:1435
--  - app.redistribute_sale_pending (20261208001000:843) NÃO foi recriada: ela só cuida da venda
--    parcelada (lançamentos sem atendimento) e já entrega a sobra à última parcela; a regra por
--    atendimento mora em adjust_sale e change_sale_professional (via app.apply_session_charges).
--
-- Vendas antigas não mudam: as travas novas valem só ao inserir a venda.

-- ---------------------------------------------------------------------------
-- Serviço: preço avulso só é obrigatório quando vende avulso
-- ---------------------------------------------------------------------------
alter table public.services drop constraint services_single_price_required;
alter table public.services
  add constraint services_single_price_required
  check (not sells_single or single_price_cents is not null);

-- ---------------------------------------------------------------------------
-- Packs sem o teto "pack_above_full_price" (ficam pack_requires_package e too_many_packs)
-- ---------------------------------------------------------------------------
create or replace function app.service_packs_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_sells_package boolean;
begin
  if not new.active then
    return new;
  end if;
  select s.sells_package into v_sells_package
    from public.services s
   where s.id = new.service_id and s.organization_id = new.organization_id;
  if not found then
    return new;
  end if;
  if not v_sells_package then
    raise exception using errcode = '23514', message = 'pack_requires_package';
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

-- O profissional está na lista do serviço do pack (o teto de valor saiu).
create or replace function app.service_pack_prices_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.service_packs p
                  where p.id = new.pack_id and p.organization_id = new.organization_id) then
    return new;
  end if;
  if not exists (select 1 from public.service_professionals sp
                   join public.service_packs p
                     on p.service_id = sp.service_id and p.organization_id = sp.organization_id
                  where p.id = new.pack_id and sp.organization_id = new.organization_id
                    and sp.user_id = new.user_id) then
    raise exception using errcode = '23514', message = 'professional_not_in_service';
  end if;
  return new;
end;
$$;

revoke all on function app.service_pack_prices_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- save_service: não lê nem apaga as faixas antigas (p_tiers fica na assinatura e é ignorado);
-- package_discount_enabled passa a false; serviço de pacote precisa de >= 1 pack ativo na lista
-- (p_packs nulo = não mexe nos packs e não confere).
-- ---------------------------------------------------------------------------
create or replace function public.save_service(
  p_org uuid,
  p_service jsonb,
  p_tiers jsonb default '[]'::jsonb,
  p_terms jsonb default '[]'::jsonb,
  p_packs jsonb default null,
  p_professionals jsonb default null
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
  v_terms jsonb := coalesce(nullif(p_terms, 'null'::jsonb), '[]'::jsonb);
  v_packs jsonb := nullif(p_packs, 'null'::jsonb);
  v_profs jsonb := nullif(p_professionals, 'null'::jsonb);
begin
  if p_org is null then
    raise exception using errcode = '22023', message = 'organization_required';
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
    if v_sells_package and not exists (
      select 1 from jsonb_to_recordset(v_packs) as n (sessions integer, active boolean)
       where coalesce(n.active, true)) then
      raise exception using errcode = '23514', message = 'package_needs_pack';
    end if;
  end if;
  if v_profs is not null then
    if jsonb_typeof(v_profs) <> 'array' or jsonb_array_length(v_profs) > 200
       or exists (select 1 from jsonb_array_elements(v_profs) as e (v)
                   where jsonb_typeof(e.v) <> 'object' or nullif(e.v ->> 'user_id', '') is null
                      or (e.v ? 'packs' and jsonb_typeof(e.v -> 'packs') not in ('array', 'null')))
       or (select count(distinct x.user_id) <> count(*)
             from jsonb_to_recordset(v_profs) as x (user_id uuid)) then
      raise exception using errcode = '22023', message = 'invalid_professionals';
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
      false,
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
      package_discount_enabled = false,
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

  if v_profs is not null then
    -- Os valores de pack se regravam inteiros (depois dos preços avulsos, que são o teto deles).
    delete from public.service_pack_prices pp
     using public.service_packs p
     where pp.pack_id = p.id and pp.organization_id = p_org
       and p.service_id = v_id and p.organization_id = p_org;
    delete from public.service_professionals sp
     where sp.service_id = v_id and sp.organization_id = p_org
       and sp.user_id not in (select x.user_id from jsonb_to_recordset(v_profs) as x (user_id uuid));
    insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents)
    select p_org, v_id, x.user_id, x.single_price_cents
      from jsonb_to_recordset(v_profs) as x (user_id uuid, single_price_cents bigint)
    on conflict (service_id, user_id) do update
      set single_price_cents = excluded.single_price_cents;

    if exists (
      select 1
        from jsonb_to_recordset(v_profs) as x (user_id uuid, packs jsonb)
       cross join jsonb_to_recordset(coalesce(nullif(x.packs, 'null'::jsonb), '[]'::jsonb))
               as k (sessions integer, total_cents bigint)
       where not exists (select 1 from public.service_packs p
                          where p.service_id = v_id and p.organization_id = p_org
                            and p.active and p.sessions = k.sessions)) then
      raise exception using errcode = '22023', message = 'invalid_professionals';
    end if;
    insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents)
    select p_org, p.id, x.user_id, k.total_cents
      from jsonb_to_recordset(v_profs) as x (user_id uuid, packs jsonb)
     cross join jsonb_to_recordset(coalesce(nullif(x.packs, 'null'::jsonb), '[]'::jsonb))
             as k (sessions integer, total_cents bigint)
      join public.service_packs p
        on p.service_id = v_id and p.organization_id = p_org and p.active and p.sessions = k.sessions;
  end if;

  return v_id;
end;
$$;

revoke all on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Venda de pacote: o pack prende quantidade e valor, só ao criar a venda (insert). Security
-- invoker: o pack e o valor do profissional lidos são os que a RLS de quem vende deixa ver (pack
-- de outra clínica não acha). Valor esperado = valor do pack do profissional da venda
-- (service_pack_prices) ou, sem preço próprio (ou sem profissional), o valor do pack do serviço;
-- profissional que não faz o serviço também cai no valor do serviço e o gatilho do profissional
-- (sales_check_professional, depois deste por ordem de nome) levanta o erro dele.
-- ---------------------------------------------------------------------------
create or replace function app.sales_check_pack()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_pack public.service_packs;
  v_expected bigint;
begin
  if new.kind <> 'package' then
    if new.service_pack_id is not null then
      raise exception using errcode = '23514', message = 'pack_mismatch';
    end if;
    return new;
  end if;
  if new.service_pack_id is null then
    raise exception using errcode = '23514', message = 'pack_required';
  end if;
  select p.* into v_pack
    from public.service_packs p
   where p.id = new.service_pack_id and p.organization_id = new.organization_id
     and p.service_id = new.service_id and p.active;
  if not found or v_pack.sessions <> new.quantity then
    raise exception using errcode = '23514', message = 'pack_mismatch';
  end if;
  select pp.total_cents into v_expected
    from public.service_pack_prices pp
   where pp.pack_id = v_pack.id and pp.organization_id = new.organization_id
     and pp.user_id = new.professional_user_id;
  v_expected := coalesce(v_expected, v_pack.total_cents);
  if new.total_cents <> v_expected or new.discount_cents <> 0 then
    raise exception using errcode = '23514', message = 'pack_price_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function app.sales_check_pack() from public, anon, authenticated, service_role;

-- Venda de pacote com pack: o preço quem confere é app.sales_check_pack; sem pack (avulso e
-- plano não passam aqui) continua igual.
create or replace function app.sales_check_professional()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_single bigint;
  v_listed boolean;
begin
  if new.kind <> 'package'
     or not app.service_priced_per_professional(new.organization_id, new.service_id) then
    new.professional_user_id := null;
    return new;
  end if;
  if not app.is_trusted_db_role()
     and ((new.organization_id in (select app.user_org_ids())) is not true
          or not app.has_permission(new.organization_id, 'sales.create')) then
    return new;
  end if;
  if new.professional_user_id is null then
    raise exception using errcode = '23514', message = 'sale_professional_required';
  end if;

  select true, coalesce(sp.single_price_cents, s.single_price_cents, 0)
    into v_listed, v_single
    from public.services s
    left join public.service_professionals sp
      on sp.service_id = s.id and sp.organization_id = s.organization_id
     and sp.user_id = new.professional_user_id
   where s.id = new.service_id and s.organization_id = new.organization_id
     and sp.user_id is not null;
  if v_listed is not true then
    raise exception using errcode = '23514', message = 'professional_not_in_service';
  end if;
  if not exists (select 1 from public.memberships m
                  where m.organization_id = new.organization_id
                    and m.user_id = new.professional_user_id
                    and m.status = 'active'
                    and m.collaborator_type = 'health_professional') then
    raise exception using errcode = '23514', message = 'not_a_professional';
  end if;
  if new.service_pack_id is null and new.full_price_cents <> v_single * new.quantity then
    raise exception using errcode = '23514', message = 'price_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function app.sales_check_professional() from public, anon, authenticated, service_role;

create index sales_service_pack_id_idx on public.sales (service_pack_id);

-- ---------------------------------------------------------------------------
-- Valor da sessão na venda "por atendimento". O que falta = total - soma(outras), em que outras =
-- lançamentos da venda ligados a outros atendimentos (pendentes e pagos). A última sessão
-- (outras >= quantidade - 1) cobra o que falta, com os centavos que sobram; as demais cobram a
-- unidade da venda (sales.unit_price_cents, que o ajuste atualiza), nunca mais do que falta.
-- Nulo (não lança) se o valor for <= 0.
-- Só funções do banco e gatilhos chamam; lê sempre da clínica pedida.
-- ---------------------------------------------------------------------------
create or replace function app.sale_session_amount(p_org uuid, p_sale_id uuid, p_appointment_id uuid)
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_others integer;
  v_sum bigint;
begin
  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     and s.payment_mode = 'per_session' and s.cancelled_at is null;
  if not found then
    return null;
  end if;
  select count(*)::integer, coalesce(sum(e.amount_cents), 0)::bigint
    into v_others, v_sum
    from public.finance_entries e
   where e.organization_id = p_org and e.sale_id = p_sale_id
     and e.appointment_id is not null
     and e.appointment_id is distinct from p_appointment_id;
  if v_others >= v_sale.quantity - 1 then
    return nullif(greatest(v_sale.total_cents - v_sum, 0), 0);
  end if;
  return nullif(greatest(least(v_sale.unit_price_cents, v_sale.total_cents - v_sum), 0), 0);
end;
$$;

revoke all on function app.sale_session_amount(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- Cobrança do atendimento: venda por atendimento cobra app.sale_session_amount (não mais o
-- unit_price_cents puro, que perdia os centavos da divisão e podia passar do total).
create or replace function app.appointment_charge_amount(p_row public.appointments)
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  v_amount bigint;
begin
  if p_row.status = 'cancelled' then
    return null;
  end if;
  if p_row.charge_kind = 'single' then
    v_amount := p_row.price_cents;
  elsif p_row.sale_id is not null then
    v_amount := app.sale_session_amount(p_row.organization_id, p_row.sale_id, p_row.id);
  end if;
  return nullif(v_amount, 0);
end;
$$;

revoke all on function app.appointment_charge_amount(public.appointments)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Reparte o total da venda por atendimento nos lançamentos pendentes das sessões: cada um recebe
-- a unidade; se todas as sessões já têm lançamento, o último pendente (vencimento, depois hora do
-- atendimento e created_at) leva total - pago - unidade x (pendentes - 1); senão a sobra fica para a última
-- sessão (app.sale_session_amount). Só adjust_sale e change_sale_professional chamam, com a venda
-- travada por elas.
-- ---------------------------------------------------------------------------
create or replace function app.apply_session_charges(
  p_org uuid, p_sale_id uuid, p_unit bigint, p_total bigint, p_qty integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paid bigint;
  v_all integer;
  v_pending integer;
  v_last uuid;
begin
  select coalesce(sum(e.amount_cents) filter (where e.status = 'paid'), 0),
         (count(*) filter (where e.status in ('paid', 'pending')))::integer,
         (count(*) filter (where e.status = 'pending'))::integer
    into v_paid, v_all, v_pending
    from public.finance_entries e
   where e.organization_id = p_org and e.sale_id = p_sale_id and e.appointment_id is not null;
  if v_pending = 0 then
    return;
  end if;
  if p_unit <= 0 then
    delete from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
       and e.appointment_id is not null;
    return;
  end if;

  update public.finance_entries e
     set amount_cents = p_unit
   where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
     and e.appointment_id is not null and e.amount_cents <> p_unit;

  if v_all >= p_qty then
    select e.id into v_last
      from public.finance_entries e
      join public.appointments a on a.id = e.appointment_id and a.organization_id = e.organization_id
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
     order by e.due_date desc, a.starts_at desc, e.created_at desc, e.id desc
     limit 1;
    if p_total - v_paid - p_unit * (v_pending - 1) <= 0 then
      raise exception using errcode = '23514', message = 'pending_too_small';
    end if;
    update public.finance_entries e
       set amount_cents = p_total - v_paid - p_unit * (v_pending - 1)
     where e.id = v_last and e.organization_id = p_org;
  end if;
end;
$$;

revoke all on function app.apply_session_charges(uuid, uuid, bigint, bigint, integer)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Ajuste da venda (cópia de 20261208001760:1059): o total não é mais cortado para
-- pago + unidade x sessões; a unidade é floor((total - pago) / (sessões - pagas)) e a sobra vai
-- para o último pendente (ou para a última sessão a marcar).
-- ---------------------------------------------------------------------------
create or replace function public.adjust_sale(
  p_org uuid, p_sale_id uuid, p_total_cents bigint, p_quantity integer, p_reason text,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_total bigint;
  v_qty integer;
  v_unit bigint;
  v_used integer;
  v_paid bigint;
  v_paid_count integer;
  v_full bigint;
  v_adjustment uuid;
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.edit')
     or (p_total_cents is not null and not app.has_permission(p_org, 'sales.finance_view')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_reason) not between 5 and 200 then
    raise exception using errcode = '22023', message = 'reason_required';
  end if;
  if p_total_cents is not null and p_total_cents <= 0 then
    raise exception using errcode = '22023', message = 'invalid_total';
  end if;
  if p_quantity is not null and (p_quantity <= 0 or p_quantity > 1000) then
    raise exception using errcode = '22023', message = 'invalid_quantity';
  end if;

  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if v_sale.cancelled_at is not null then
    raise exception using errcode = '23514', message = 'sale_cancelled';
  end if;
  if p_expected_updated_at is null or v_sale.updated_at <> p_expected_updated_at then
    raise exception using errcode = '22023', message = 'sale_changed';
  end if;

  v_total := coalesce(p_total_cents, v_sale.total_cents);
  v_qty := coalesce(p_quantity, v_sale.quantity);
  if v_sale.kind = 'plan' and v_qty <> v_sale.quantity then
    raise exception using errcode = '23514', message = 'plan_quantity_locked';
  end if;
  if v_total = v_sale.total_cents and v_qty = v_sale.quantity then
    raise exception using errcode = '22023', message = 'nothing_to_change';
  end if;

  if v_qty <> v_sale.quantity then
    select count(*)::integer into v_used
      from public.appointments a
     where a.organization_id = p_org and a.sale_id = p_sale_id
       and a.status in ('done', 'no_show', 'scheduled');
    if v_qty < v_used then
      raise exception using errcode = '23514', message = 'quantity_below_used';
    end if;
  end if;

  v_unit := v_sale.unit_price_cents;

  insert into app.sale_adjust_tokens (sale_id, txid) values (p_sale_id, txid_current())
  on conflict do nothing;

  if v_sale.payment_mode = 'per_session' then
    -- Só os lançamentos das sessões (ligados a atendimento); lançamento à mão na venda (taxa,
    -- "Novo lançamento") não é sessão paga nem tem o valor reescrito.
    select coalesce(sum(e.amount_cents), 0), count(*)::integer
      into v_paid, v_paid_count
      from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'paid'
       and e.appointment_id is not null;
    if v_qty < v_paid_count then
      raise exception using errcode = '23514', message = 'quantity_below_used';
    end if;
    if v_total <> v_sale.total_cents then
      -- Total novo: o que falta pagar é repartido pelas sessões ainda não pagas (o total fica
      -- exato; a sobra da divisão vai para a última sessão).
      if v_total < v_paid then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
      if v_qty - v_paid_count <= 0 then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
      v_unit := (v_total - v_paid) / (v_qty - v_paid_count);
      if v_unit <= 0 then
        raise exception using errcode = '23514', message = 'pending_too_small';
      end if;
    else
      -- Só as sessões mudaram: cada uma vale o mesmo e o total acompanha. Se as que sobram já
      -- estão todas pagas, o total é o recebido: não há sessão onde cobrar os centavos.
      v_total := case when v_qty = v_paid_count then v_paid
                      else v_sale.total_cents + v_unit * (v_qty - v_sale.quantity) end;
      if v_total < v_paid or v_total <= 0 then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
    end if;
  else
    if v_total <> v_sale.total_cents then
      perform app.redistribute_sale_pending(p_org, p_sale_id, v_total);
    end if;
    v_unit := v_total / v_qty;
  end if;

  -- Mudar as sessões leva o cheio na mesma proporção (senão +1 sessão zeraria o desconto e
  -- -1 sessão criaria um desconto falso). Só o total: o cheio fica.
  if v_qty <> v_sale.quantity then
    v_full := round(v_sale.full_price_cents::numeric * v_qty / v_sale.quantity)::bigint;
  else
    v_full := v_sale.full_price_cents;
  end if;
  -- Total novo até o cheio: o cheio fica e a diferença é desconto; acima dele, o cheio
  -- passa a ser o total e o desconto zera (1.32, conferência de tela da 1.29).
  v_full := greatest(v_full, v_total);

  update public.sales s
     set total_cents = v_total,
         full_price_cents = v_full,
         discount_cents = v_full - v_total,
         quantity = v_qty,
         unit_price_cents = v_unit
   where s.id = p_sale_id and s.organization_id = p_org;

  if v_sale.payment_mode = 'per_session'
     and (v_unit <> v_sale.unit_price_cents or v_total <> v_sale.total_cents) then
    perform app.apply_session_charges(p_org, p_sale_id, v_unit, v_total, v_qty);
  end if;

  insert into public.sale_adjustments (organization_id, sale_id, kind, before, after, reason)
  values (p_org, p_sale_id,
          case when v_qty <> v_sale.quantity then 'quantity' else 'price' end,
          jsonb_build_object('quantity', v_sale.quantity,
                             'total_cents', v_sale.total_cents,
                             'unit_price_cents', v_sale.unit_price_cents),
          jsonb_build_object('quantity', v_qty,
                             'total_cents', v_total,
                             'unit_price_cents', v_unit),
          v_reason)
  returning id into v_adjustment;

  delete from app.sale_adjust_tokens t where t.sale_id = p_sale_id and t.txid = txid_current();
  return v_adjustment;
end;
$$;

comment on function public.adjust_sale(uuid, uuid, bigint, integer, text, timestamptz) is
  'Ajusta total e/ou sessões da venda com justificativa e histórico; o recebido não muda.';

revoke all on function public.adjust_sale(uuid, uuid, bigint, integer, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.adjust_sale(uuid, uuid, bigint, integer, text, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Troca de profissional (cópia de 20261208001760:1435): o total não é mais cortado; a sobra da
-- divisão fica no último pendente (ou na última sessão a marcar).
-- ---------------------------------------------------------------------------
create or replace function public.change_sale_professional(
  p_org uuid, p_sale_id uuid, p_new_user uuid, p_new_total_cents bigint, p_reason text,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_total bigint;
  v_unit bigint;
  v_paid bigint;
  v_paid_count integer;
  v_adjustment uuid;
begin
  if p_org is null or p_sale_id is null or p_new_user is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.change_professional')
     or (p_new_total_cents is not null and not app.has_permission(p_org, 'sales.finance_view')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_reason) not between 5 and 200 then
    raise exception using errcode = '22023', message = 'reason_required';
  end if;
  if p_new_total_cents is not null and p_new_total_cents <= 0 then
    raise exception using errcode = '22023', message = 'invalid_total';
  end if;

  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if v_sale.cancelled_at is not null then
    raise exception using errcode = '23514', message = 'sale_cancelled';
  end if;
  if p_expected_updated_at is null or v_sale.updated_at <> p_expected_updated_at then
    raise exception using errcode = '22023', message = 'sale_changed';
  end if;
  if v_sale.kind <> 'package' or not app.service_priced_per_professional(p_org, v_sale.service_id) then
    raise exception using errcode = '23514', message = 'sale_not_bound';
  end if;
  if not exists (select 1 from public.service_professionals sp
                  where sp.organization_id = p_org and sp.service_id = v_sale.service_id
                    and sp.user_id = p_new_user) then
    raise exception using errcode = '23514', message = 'professional_not_in_service';
  end if;
  if not exists (select 1 from public.memberships m
                  where m.organization_id = p_org and m.user_id = p_new_user
                    and m.status = 'active' and m.collaborator_type = 'health_professional') then
    raise exception using errcode = '23514', message = 'not_a_professional';
  end if;

  v_total := coalesce(p_new_total_cents, v_sale.total_cents);
  v_unit := v_sale.unit_price_cents;

  insert into app.sale_adjust_tokens (sale_id, txid) values (p_sale_id, txid_current())
  on conflict do nothing;

  if v_sale.payment_mode = 'per_session' then
    select coalesce(sum(e.amount_cents), 0), count(*)::integer
      into v_paid, v_paid_count
      from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'paid'
       and e.appointment_id is not null;
    if v_total < v_paid then
      raise exception using errcode = '23514', message = 'total_below_received';
    end if;
    if v_total <> v_sale.total_cents then
      if v_sale.quantity - v_paid_count <= 0 then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
      v_unit := (v_total - v_paid) / (v_sale.quantity - v_paid_count);
      -- Valor por sessão zerado deixaria as sessões restantes de graça sem ninguém ver.
      if v_unit <= 0 then
        raise exception using errcode = '23514', message = 'pending_too_small';
      end if;
    end if;
  elsif v_total <> v_sale.total_cents then
    -- Valor de cada sessão que o painel do atendimento mostra (como na venda nova).
    v_unit := v_total / v_sale.quantity;
  end if;

  update public.sales s
     set professional_user_id = p_new_user,
         total_cents = v_total,
         -- Mesma regra do ajuste (G1): até o cheio, o cheio fica e a diferença é desconto;
         -- acima dele, o cheio passa a ser o total e o desconto zera.
         full_price_cents = greatest(v_sale.full_price_cents, v_total),
         discount_cents = greatest(v_sale.full_price_cents, v_total) - v_total,
         unit_price_cents = v_unit
   where s.id = p_sale_id and s.organization_id = p_org;

  if v_sale.payment_mode = 'per_session' then
    if v_unit <> v_sale.unit_price_cents or v_total <> v_sale.total_cents then
      perform app.apply_session_charges(p_org, p_sale_id, v_unit, v_total, v_sale.quantity);
    end if;
  elsif v_total <> v_sale.total_cents then
    perform app.redistribute_sale_pending(p_org, p_sale_id, v_total);
  end if;

  -- Os futuros ainda Agendados passam para o novo profissional (como quem chama).
  update public.appointments a
     set professional_user_id = p_new_user
   where a.organization_id = p_org and a.sale_id = p_sale_id
     and a.status = 'scheduled' and a.starts_at > now()
     and a.professional_user_id <> p_new_user;

  insert into public.sale_adjustments (organization_id, sale_id, kind, before, after, reason)
  values (p_org, p_sale_id,
          case when p_new_user is distinct from v_sale.professional_user_id then 'professional' else 'price' end,
          jsonb_build_object('professional_user_id', v_sale.professional_user_id,
                             'total_cents', v_sale.total_cents,
                             'unit_price_cents', v_sale.unit_price_cents),
          jsonb_build_object('professional_user_id', p_new_user,
                             'total_cents', v_total,
                             'unit_price_cents', v_unit),
          v_reason)
  returning id into v_adjustment;

  delete from app.sale_adjust_tokens t where t.sale_id = p_sale_id and t.txid = txid_current();
  return v_adjustment;
end;
$$;

revoke all on function public.change_sale_professional(uuid, uuid, uuid, bigint, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.change_sale_professional(uuid, uuid, uuid, bigint, text, timestamptz)
  to authenticated;
