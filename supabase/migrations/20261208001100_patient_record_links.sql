-- Ficha do paciente: linhas que abrem, impressão e painel da venda completo (tarefa 1.29).
--
--  - app.sale_payment_status: a situação da venda (cancelled / paid / open) numa função só, a
--    regra da 1.20. A lista de vendas (public.sales_month) e a ficha (public.patient_sales)
--    usam a mesma, para nunca mais divergirem (a ficha mostrava "Ativa" para venda paga).
--  - public.patient_sales: as vendas de um paciente para a aba Vendas da ficha, com situação,
--    restantes, total e o que falta receber (dinheiro só com sales.finance_view).
--  - public.adjust_sale: muda o total e/ou as sessões da venda pelo painel, com justificativa,
--    na versão que a tela viu, e grava public.sale_adjustments (1.10d). O recebido nunca muda.
--  - app.sales_before_update: a senha de ajuste (1.10d) passa a deixar mudar a quantidade.
--  - public.record_print: registra cada impressão da ficha e do painel da venda (§15b).
--  - public.sale_installments devolve também o id do lançamento.
--  - Lançamento ligado a uma venda ("Novo lançamento" do painel) tem de ser do mesmo paciente
--    e, ao nascer, de venda não cancelada (app.finance_entries_sale_match).
-- Nenhuma tabela nova.

-- ---------------------------------------------------------------------------
-- Situação da venda
-- ---------------------------------------------------------------------------
create or replace function app.sale_payment_status(p_org uuid, p_sale_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cancelled timestamptz;
  v_mode text;
  v_pending integer;
  v_paid integer;
begin
  -- Quem não é da clínica ou não vê vendas não descobre a situação de nenhuma.
  if not app.is_trusted_db_role()
     and (p_org is null
          or (p_org in (select app.user_org_ids())) is not true
          or not app.has_permission(p_org, 'sales.view')) then
    return null;
  end if;

  select s.cancelled_at, s.payment_mode into v_cancelled, v_mode
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org;
  if not found then
    return null;
  end if;
  if v_cancelled is not null then
    return 'cancelled';
  end if;

  select (count(*) filter (where f.status = 'pending'))::integer,
         (count(*) filter (where f.status = 'paid'))::integer
    into v_pending, v_paid
    from public.finance_entries f
   where f.organization_id = p_org and f.sale_id = p_sale_id;
  if v_pending = 0 and (v_mode = 'per_session' or v_paid > 0) then
    return 'paid';
  end if;
  return 'open';
end;
$$;

comment on function app.sale_payment_status(uuid, uuid) is
  'Situação da venda (cancelled, paid ou open), a mesma na lista de vendas e na ficha.';

revoke all on function app.sale_payment_status(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.sale_payment_status(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Lista de vendas: a mesma da 1.20, com a situação vinda de app.sale_payment_status
-- ---------------------------------------------------------------------------
create or replace function public.sales_month(
  p_org uuid, p_month date, p_kind text default null, p_query text default null
)
returns table (
  sale_id uuid,
  patient_id uuid,
  patient_name text,
  service_name text,
  kind text,
  quantity integer,
  remaining integer,
  unscheduled integer,
  total_cents bigint,
  open_cents bigint,
  status text,
  sold_on date,
  owner_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_money boolean;
  v_patients boolean;
  v_scope text;
  v_pattern text;
  v_zone text;
  v_first date;
  v_next date;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_kind is not null and p_kind not in ('package', 'plan') then
    raise exception using errcode = '22023', message = 'invalid_kind';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_first := date_trunc('month',
    coalesce(p_month, (now() at time zone v_zone)::date)::timestamp)::date;
  v_next := (v_first + interval '1 month')::date;

  v_money := app.has_permission(p_org, 'sales.finance_view');
  v_patients := app.has_permission(p_org, 'patients.view');
  v_scope := app.permission_scope(p_org, 'patients.view');

  -- O que a pessoa digita é texto, não curinga.
  if btrim(coalesce(p_query, '')) <> '' then
    v_pattern := '%' || replace(replace(replace(btrim(p_query),
                   '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  with sale_rows as (
    select
      s.id as sale_id,
      case
        when v_patients
         and (v_scope <> 'own'
              or p.created_by = (select auth.uid())
              or app.is_my_patient(p_org, p.id))
        then s.patient_id
      end as patient_id,
      case
        when v_patients
         and (v_scope <> 'own'
              or p.created_by = (select auth.uid())
              or app.is_my_patient(p_org, p.id))
        then p.full_name
      end as patient_name,
      sv.name as service_name,
      s.kind,
      s.quantity,
      greatest(s.quantity - coalesce(b.consumed, 0), 0) as remaining,
      greatest(s.quantity - coalesce(b.consumed, 0) - coalesce(b.scheduled, 0), 0) as unscheduled,
      s.cancelled_at,
      s.payment_mode,
      case when v_money then s.total_cents end as total_cents,
      coalesce(e.pending_count, 0) as pending_count,
      coalesce(e.paid_count, 0) as paid_count,
      coalesce(e.pending_cents, 0) as pending_cents,
      s.sold_on,
      d.display_name as owner_name
    from public.sales s
    join public.patients p
      on p.id = s.patient_id and p.organization_id = s.organization_id
    join public.services sv
      on sv.id = s.service_id and sv.organization_id = s.organization_id
    left join lateral (
      select
        (count(*) filter (where a.status in ('done', 'no_show')))::integer as consumed,
        (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
      from public.appointments a
      where a.organization_id = s.organization_id
        and a.sale_id = s.id
    ) b on true
    left join lateral (
      select
        count(*) filter (where f.status = 'pending') as pending_count,
        count(*) filter (where f.status = 'paid') as paid_count,
        coalesce(sum(f.amount_cents) filter (where f.status = 'pending'), 0)::bigint as pending_cents
      from public.finance_entries f
      where f.organization_id = s.organization_id
        and f.sale_id = s.id
    ) e on true
    left join lateral (
      select m.display_name
      from public.org_directory(p_org) m
      where m.user_id = s.sales_owner_user_id
    ) d on true
    where s.organization_id = p_org
      and s.sold_on >= v_first
      and s.sold_on < v_next
      and (p_kind is null or s.kind = p_kind)
  )
  select
    r.sale_id,
    r.patient_id,
    r.patient_name,
    r.service_name,
    r.kind,
    r.quantity,
    r.remaining,
    r.unscheduled,
    r.total_cents,
    case
      when v_money then
        case
          when r.cancelled_at is not null then 0::bigint
          else r.pending_cents
        end
    end as open_cents,
    app.sale_payment_status(p_org, r.sale_id) as status,
    r.sold_on,
    r.owner_name
  from sale_rows r
  where v_pattern is null or r.patient_name ilike v_pattern
  order by r.sold_on desc, r.patient_name, r.sale_id
  limit 1000;
end;
$$;

comment on function public.sales_month(uuid, date, text, text) is
  'Vendas do mês civil de p_month, por sold_on: saldo, situação e valores (valores só com sales.finance_view).';

revoke all on function public.sales_month(uuid, date, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.sales_month(uuid, date, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Vendas de um paciente (aba Vendas da ficha)
-- ---------------------------------------------------------------------------
create or replace function public.patient_sales(p_org uuid, p_patient_id uuid)
returns table (
  sale_id uuid,
  sold_on date,
  service_name text,
  kind text,
  quantity integer,
  remaining integer,
  total_cents bigint,
  open_cents bigint,
  status text,
  owner_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_money boolean;
  v_scope text;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  -- O paciente tem de ser visível a quem chama (alcance de patients.view); senão, nada.
  if not app.has_permission(p_org, 'patients.view') then
    return;
  end if;
  v_scope := app.permission_scope(p_org, 'patients.view');
  if not exists (
    select 1 from public.patients p
     where p.id = p_patient_id and p.organization_id = p_org
       and (v_scope <> 'own'
            or p.created_by = (select auth.uid())
            or app.is_my_patient(p_org, p.id))) then
    return;
  end if;

  v_money := app.has_permission(p_org, 'sales.finance_view');

  return query
  select
    s.id,
    s.sold_on,
    sv.name,
    s.kind,
    s.quantity,
    greatest(s.quantity - coalesce(b.consumed, 0), 0),
    case when v_money then s.total_cents end,
    case when v_money then
      case when s.cancelled_at is not null then 0::bigint else coalesce(e.pending_cents, 0) end
    end,
    app.sale_payment_status(p_org, s.id),
    d.display_name
  from public.sales s
  join public.services sv
    on sv.id = s.service_id and sv.organization_id = s.organization_id
  left join lateral (
    select (count(*) filter (where a.status in ('done', 'no_show')))::integer as consumed
      from public.appointments a
     where a.organization_id = s.organization_id and a.sale_id = s.id
  ) b on true
  left join lateral (
    select coalesce(sum(f.amount_cents) filter (where f.status = 'pending'), 0)::bigint as pending_cents
      from public.finance_entries f
     where f.organization_id = s.organization_id and f.sale_id = s.id
  ) e on true
  left join lateral (
    select m.display_name from public.org_directory(p_org) m
     where m.user_id = s.sales_owner_user_id
  ) d on true
  where s.organization_id = p_org
    and s.patient_id = p_patient_id
  order by s.sold_on desc, s.id
  limit 1000;
end;
$$;

comment on function public.patient_sales(uuid, uuid) is
  'Vendas de um paciente para a ficha: situação, restantes e valores (valores só com sales.finance_view).';

revoke all on function public.patient_sales(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.patient_sales(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Gatilho de update da venda: o ajuste (senha da 1.10d) também muda a quantidade
-- ---------------------------------------------------------------------------
create or replace function app.sales_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cancel boolean;
  v_edit boolean;
  v_adjusting boolean;
begin
  if new.sold_on is distinct from old.sold_on then
    raise exception using errcode = '23514', message = 'sale_date_locked';
  end if;
  v_adjusting := exists (select 1 from app.sale_adjust_tokens t
                          where t.sale_id = old.id and t.txid = txid_current());
  if v_adjusting then
    -- 1.29: o ajuste da venda (public.adjust_sale) também muda a quantidade de sessões.
    if (new.patient_id, new.service_id, new.kind, new.plan_months,
        new.period_start, new.period_end, new.discount_cents, new.payment_mode,
        new.payment_method, new.service_pack_id)
       is distinct from
       (old.patient_id, old.service_id, old.kind, old.plan_months,
        old.period_start, old.period_end, old.discount_cents, old.payment_mode,
        old.payment_method, old.service_pack_id) then
      raise exception using errcode = '23514', message = 'sale_amount_locked';
    end if;
  elsif (new.patient_id, new.service_id, new.kind, new.quantity, new.plan_months, new.period_start,
         new.period_end, new.full_price_cents, new.discount_cents, new.total_cents,
         new.unit_price_cents, new.payment_mode, new.payment_method, new.service_pack_id,
         new.professional_user_id)
        is distinct from
        (old.patient_id, old.service_id, old.kind, old.quantity, old.plan_months, old.period_start,
         old.period_end, old.full_price_cents, old.discount_cents, old.total_cents,
         old.unit_price_cents, old.payment_mode, old.payment_method, old.service_pack_id,
         old.professional_user_id) then
    raise exception using errcode = '23514', message = 'sale_amount_locked';
  end if;
  -- Venda cancelada não muda mais.
  if old.cancelled_at is not null then
    if (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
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

-- ---------------------------------------------------------------------------
-- Ajuste do total e das sessões pelo painel da venda (decisão do dono, 07/12)
--  - Exige sales.edit; mudar o total exige também sales.finance_view.
--  - Justificativa de 5 a 200 letras; versão que a tela viu; venda ativa.
--  - Sessões nunca abaixo das usadas e agendadas; no plano só o total muda.
--  - Total novo vale só para o que falta pagar (app.redistribute_sale_pending), nunca abaixo do
--    recebido. Na venda "por atendimento": mais ou menos sessões mantêm o valor de cada uma e o
--    total acompanha; total novo muda o valor das sessões ainda não pagas (como na troca da 1.10d).
--  - Uma linha em public.sale_adjustments ('quantity' se as sessões mudaram, senão 'price').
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
    select coalesce(sum(e.amount_cents), 0), count(*)::integer
      into v_paid, v_paid_count
      from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'paid';
    if v_qty < v_paid_count then
      raise exception using errcode = '23514', message = 'quantity_below_used';
    end if;
    if v_total <> v_sale.total_cents then
      -- Total novo: o que falta pagar é repartido pelas sessões ainda não pagas.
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
      v_total := v_paid + v_unit * (v_qty - v_paid_count);
    else
      -- Só as sessões mudaram: cada uma vale o mesmo e o total acompanha.
      v_total := v_sale.total_cents + v_unit * (v_qty - v_sale.quantity);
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

  update public.sales s
     set total_cents = v_total,
         full_price_cents = v_total + s.discount_cents,
         quantity = v_qty,
         unit_price_cents = v_unit
   where s.id = p_sale_id and s.organization_id = p_org;

  if v_sale.payment_mode = 'per_session' and v_unit <> v_sale.unit_price_cents then
    update public.finance_entries e
       set amount_cents = v_unit
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
       and e.amount_cents <> v_unit;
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
-- Impressão registrada (§15b): quem imprimiu, o quê e de que paciente. A página de impressão
-- chama antes de mostrar; sem a permissão da aba, recusa.
-- ---------------------------------------------------------------------------
create or replace function public.record_print(p_org uuid, p_what text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed boolean;
  v_patient uuid;
  v_entity text;
begin
  if p_org is null or p_id is null or (p_org in (select app.user_org_ids())) is not true then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_allowed := case p_what
    when 'patient.appointments' then app.has_permission(p_org, 'agenda.view')
    when 'patient.finance' then app.has_permission(p_org, 'finance.view')
                                or app.has_permission(p_org, 'patients.finance_view')
    when 'patient.sales' then app.has_permission(p_org, 'sales.view')
    when 'sale' then app.has_permission(p_org, 'sales.view')
  end;
  if v_allowed is null then
    raise exception using errcode = '22023', message = 'invalid_print';
  end if;
  if not v_allowed then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_what = 'sale' then
    select s.patient_id into v_patient
      from public.sales s where s.id = p_id and s.organization_id = p_org;
    v_entity := 'public.sales';
  else
    select p.id into v_patient
      from public.patients p where p.id = p_id and p.organization_id = p_org;
    v_entity := 'public.patients';
  end if;
  if v_patient is null then
    raise exception using errcode = '22023', message = 'not_found';
  end if;

  perform app.log_event(p_org, 'print', v_entity, p_id::text, v_patient,
                        jsonb_build_object('event', p_what), auth.uid());
end;
$$;

comment on function public.record_print(uuid, text, uuid) is
  'Registra a impressão de uma aba da ficha ou de uma venda (exige a permissão da aba).';

revoke all on function public.record_print(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.record_print(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Parcelas da venda: a mesma da 1.20, mais o id do lançamento (tocar no pagamento abre o
-- lançamento; "Registrar" recebe a próxima parcela). Muda o tipo devolvido: apagada e recriada.
-- ---------------------------------------------------------------------------
drop function public.sale_installments(uuid, uuid);

create or replace function public.sale_installments(p_org uuid, p_sale_id uuid)
returns table (
  n integer,
  count integer,
  state text,
  amount_cents bigint,
  due_date date,
  entry_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_money boolean;
  v_today date;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_money := app.has_permission(p_org, 'sales.finance_view');
  select (now() at time zone o.timezone)::date into v_today
    from public.organizations o where o.id = p_org;

  return query
  select coalesce(e.installment_number, 1)::integer,
         coalesce(e.installment_count, 1)::integer,
         case
           when e.status = 'paid' then 'paid'
           when e.due_date < v_today then 'overdue'
           else 'upcoming'
         end,
         case when v_money then e.amount_cents end,
         case when v_money then e.due_date end,
         e.id
    from public.finance_entries e
    join public.sales s on s.id = e.sale_id and s.organization_id = e.organization_id
   where e.organization_id = p_org
     and e.sale_id = p_sale_id
   order by coalesce(e.installment_number, 1), e.due_date, e.id;
end;
$$;

comment on function public.sale_installments(uuid, uuid) is
  'Parcelas de uma venda para o painel da lista de vendas: sem nome do paciente nem total; valor e vencimento só com sales.finance_view.';

revoke all on function public.sale_installments(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.sale_installments(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Lançamento ligado a uma venda: mesmo paciente; venda cancelada não recebe lançamento novo.
-- security definer porque lê a venda, que nem todo mundo que lança no financeiro lê.
-- ---------------------------------------------------------------------------
create or replace function app.finance_entries_sale_match()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid;
  v_cancelled timestamptz;
begin
  if new.sale_id is null or app.is_trusted_db_role() then
    return new;
  end if;
  select s.patient_id, s.cancelled_at into v_patient, v_cancelled
    from public.sales s
   where s.id = new.sale_id and s.organization_id = new.organization_id;
  if not found then
    return new; -- a chave estrangeira composta recusa
  end if;
  if new.patient_id is distinct from v_patient then
    raise exception using errcode = '23514', message = 'sale_patient_mismatch';
  end if;
  if tg_op = 'INSERT' and v_cancelled is not null then
    raise exception using errcode = '23514', message = 'sale_cancelled';
  end if;
  return new;
end;
$$;

revoke all on function app.finance_entries_sale_match() from public, anon, authenticated, service_role;

create trigger finance_entries_sale_match
  before insert or update of patient_id, sale_id on public.finance_entries
  for each row execute function app.finance_entries_sale_match();

-- ---------------------------------------------------------------------------
-- Lançamentos novos: a mesma da 1.21, mais a venda ligada ("Novo lançamento" do painel da venda;
-- o gatilho acima confere paciente e venda ativa).
-- ---------------------------------------------------------------------------
create or replace function public.create_finance_entries(
  p_org uuid, p_entries jsonb, p_request_id uuid
)
returns setof uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_request_id is null or p_entries is null or jsonb_typeof(p_entries) <> 'array'
     or jsonb_array_length(p_entries) not between 1 and 60 then
    raise exception using errcode = '22023', message = 'invalid_entries';
  end if;

  -- Um envio por vez de cada pedido: quem esperou já enxerga o que o outro gravou.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'finance_request:' || p_org::text || ':' || p_request_id::text, 0));

  if exists (select 1 from public.finance_entries f
              where f.organization_id = p_org and f.client_request_id = p_request_id) then
    return query
      select f.id from public.finance_entries f
       where f.organization_id = p_org and f.client_request_id = p_request_id
       order by f.request_seq;
    return;
  end if;

  return query
    insert into public.finance_entries as f (
      organization_id, kind, description, amount_cents, due_date, category_id, planned_method,
      status, paid_at, paid_method, patient_id, supplier_name, installment_number,
      installment_count, recurrence_group_id, recurrence_kind, recurrence_interval, notes,
      client_request_id, request_seq, sale_id)
    select p_org, e.kind, e.description, e.amount_cents, e.due_date, e.category_id,
           e.planned_method, coalesce(e.status, 'pending'), e.paid_at, e.paid_method, e.patient_id,
           e.supplier_name, e.installment_number, e.installment_count, e.recurrence_group_id,
           coalesce(e.recurrence_kind, 'single'), e.recurrence_interval, e.notes,
           p_request_id, item.seq::smallint, e.sale_id
      from jsonb_array_elements(p_entries) with ordinality as item (value, seq)
     cross join lateral jsonb_to_record(item.value) as e (
        kind text, description text, amount_cents bigint, due_date date, category_id uuid,
        planned_method text, status text, paid_at timestamptz, paid_method text, patient_id uuid,
        supplier_name text, installment_number smallint, installment_count smallint,
        recurrence_group_id uuid, recurrence_kind text, recurrence_interval text, notes text,
        sale_id uuid)
     order by item.seq
    returning f.id;
end;
$$;

revoke all on function public.create_finance_entries(uuid, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_finance_entries(uuid, jsonb, uuid) to authenticated;
