-- Vendas de pacote e de plano (tarefa 1.19).
--
--  - public.sales: a venda. Valores, quantidade e forma de cobrança não mudam depois de criada;
--    muda só o responsável e a validade (sales.edit) e o cancelamento (sales.cancel). A data da
--    venda é a de hoje no fuso da clínica e não muda.
--  - Leitura: sales.view ou patients.packages_view. Criar: sales.create.
--  - public.register_sale grava, na mesma transação, a venda, os lançamentos (receita, categoria
--    padrão "sales") e, se pedido, os atendimentos. Como o chamador (security invoker): quem não
--    pode agendar não agenda, e a venda inteira é desfeita. Os lançamentos nascem por
--    app.create_sale_entries (security definer), porque quem vende nem sempre lê o financeiro.
--  - Saldo: consumidas = atendimentos Realizado ou Falta (a falta consome); agendadas =
--    Agendado; restantes = quantidade - consumidas; sem agendar = restantes - agendadas.
--  - app.check_sale_usage: o atendimento ligado a uma venda respeita paciente, serviço, saldo,
--    validade e período. Trava a venda (for update): duas pessoas marcando a última sessão ao
--    mesmo tempo, só uma passa.
--  - Troca as travas provisórias appointments_sale_id_pending e finance_entries_sale_id_pending
--    pelas chaves estrangeiras compostas.
--  - Cancelar apaga os lançamentos pendentes da venda e mantém os pagos.
--  - Nada a semear: não mexe em app.seed_clinic_defaults.

-- ---------------------------------------------------------------------------
-- Vendas
-- ---------------------------------------------------------------------------
create table public.sales (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  patient_id uuid not null,
  service_id uuid not null,
  kind text not null check (kind in ('package', 'plan')),
  -- Pacote: as sessões vendidas. Plano: as sessões do período.
  quantity integer not null check (quantity between 1 and 999),
  plan_months smallint check (plan_months between 1 and 12),
  period_start date,
  period_end date,
  -- Só pacote; vazio = não vence.
  valid_until date,
  -- Centavos, na moeda da clínica.
  full_price_cents bigint not null check (full_price_cents > 0),
  discount_cents bigint not null check (discount_cents >= 0),
  total_cents bigint not null check (total_cents > 0),
  -- Preço de cada sessão: o valor de cada cobrança no modo "por atendimento".
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  payment_mode text not null check (payment_mode in ('upfront', 'installments', 'per_session')),
  payment_method text,
  -- Sem FK: o histórico sobrevive à saída do usuário. O gatilho confere o vínculo.
  sales_owner_user_id uuid,
  -- Dia civil de hoje no fuso da clínica, preenchido pelo banco.
  sold_on date not null,
  cancelled_at timestamptz,
  cancel_reason text check (char_length(cancel_reason) <= 200),
  client_request_id uuid not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, client_request_id),
  constraint sales_total check (total_cents = full_price_cents - discount_cents),
  constraint sales_kind_fields check (
    (kind = 'package' and plan_months is null and period_start is null and period_end is null)
    or (kind = 'plan' and plan_months is not null and period_start is not null
        and period_end is not null and period_end >= period_start and valid_until is null)),
  constraint sales_per_session_package check (payment_mode <> 'per_session' or kind = 'package'),
  constraint sales_valid_until check (valid_until is null or valid_until >= sold_on),
  constraint sales_cancel_reason check (cancel_reason is null or cancelled_at is not null),
  foreign key (patient_id, organization_id)
    references public.patients (id, organization_id),
  foreign key (service_id, organization_id)
    references public.services (id, organization_id)
);

create index sales_org_patient_idx on public.sales (organization_id, patient_id, sold_on desc);
create index sales_org_service_idx on public.sales (organization_id, service_id);

comment on table public.sales is
  'Venda de pacote ou de plano mensal. Valores em centavos; não mudam depois de criada.';

-- ---------------------------------------------------------------------------
-- Troca das travas provisórias pelas chaves compostas
-- ---------------------------------------------------------------------------
alter table public.appointments drop constraint appointments_sale_id_pending;
alter table public.appointments
  add constraint appointments_sale_fkey
  foreign key (sale_id, organization_id) references public.sales (id, organization_id);
create index appointments_sale_idx on public.appointments (sale_id) where sale_id is not null;

alter table public.finance_entries drop constraint finance_entries_sale_id_pending;
alter table public.finance_entries
  add constraint finance_entries_sale_fkey
  foreign key (sale_id, organization_id) references public.sales (id, organization_id);
create index finance_entries_sale_idx on public.finance_entries (sale_id) where sale_id is not null;

-- ---------------------------------------------------------------------------
-- Antes de gravar: autoria, data da venda, serviço e forma de pagamento
-- ---------------------------------------------------------------------------
create or replace function app.sales_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_sells_package boolean;
  v_sells_plan boolean;
  v_status text;
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
    new.created_at := now();
    -- Venda nasce ativa: cancelar é outro ato.
    new.cancelled_at := null;
    new.cancel_reason := null;
  end if;
  -- Hoje no fuso da clínica; a sessão do app não escolhe a data.
  if auth.uid() is not null or new.sold_on is null then
    new.sold_on := (now() at time zone coalesce(
      (select o.timezone from public.organizations o where o.id = new.organization_id), 'UTC'))::date;
  end if;

  select s.sells_package, s.sells_plan, s.status
    into v_sells_package, v_sells_plan, v_status
    from public.services s
   where s.id = new.service_id and s.organization_id = new.organization_id;
  if found then
    if (new.kind = 'package' and not v_sells_package) or (new.kind = 'plan' and not v_sells_plan) then
      raise exception using errcode = '23514', message = 'service_not_sold';
    end if;
    if v_status <> 'active' then
      raise exception using errcode = '23514', message = 'service_inactive';
    end if;
  end if;

  if new.payment_method is not null
     and not app.is_org_payment_method(new.organization_id, new.payment_method) then
    raise exception using errcode = '22023', message = 'invalid_payment_method';
  end if;
  return new;
end;
$$;

revoke all on function app.sales_before_insert() from public, anon, authenticated, service_role;

-- O que não muda e quem muda o quê. Vale também para papéis confiáveis (valor e data), menos a
-- conferência de permissão.
create or replace function app.sales_before_update()
returns trigger
language plpgsql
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
      new.unit_price_cents, new.payment_mode, new.payment_method)
     is distinct from
     (old.patient_id, old.service_id, old.kind, old.quantity, old.plan_months, old.period_start,
      old.period_end, old.full_price_cents, old.discount_cents, old.total_cents,
      old.unit_price_cents, old.payment_mode, old.payment_method) then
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

-- Responsável pela venda é membro ativo da clínica. security definer porque lê vínculos; só olha
-- alguma coisa para quem pode gravar a linha (sales.create no insert, sales.edit na troca).
create or replace function app.check_sale_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sales_owner_user_id is null
     or (tg_op = 'UPDATE' and new.sales_owner_user_id is not distinct from old.sales_owner_user_id) then
    return new;
  end if;

  if not app.is_trusted_db_role()
     and ((new.organization_id in (select app.user_org_ids())) is not true
          or not app.has_permission(new.organization_id,
                                    case tg_op when 'INSERT' then 'sales.create' else 'sales.edit' end)) then
    return new;
  end if;

  if not exists (select 1 from public.memberships m
                  where m.organization_id = new.organization_id
                    and m.user_id = new.sales_owner_user_id
                    and m.status = 'active') then
    raise exception using errcode = '23514', message = 'invalid_sales_owner';
  end if;
  return new;
end;
$$;

revoke all on function app.check_sale_owner() from public, anon, authenticated, service_role;

-- Cancelada: some o que ainda não foi pago. Roda só depois de o update ter passado pela RLS e
-- pelas travas acima; security definer porque quem cancela nem sempre apaga lançamento.
create or replace function app.sales_after_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.finance_entries e
   where e.organization_id = new.organization_id
     and e.sale_id = new.id
     and e.status = 'pending';
  return null;
end;
$$;

revoke all on function app.sales_after_cancel() from public, anon, authenticated, service_role;

create trigger sales_before_insert
  before insert on public.sales
  for each row execute function app.sales_before_insert();

create trigger sales_before_update
  before update on public.sales
  for each row execute function app.sales_before_update();

create trigger sales_check_owner
  before insert or update on public.sales
  for each row execute function app.check_sale_owner();

create trigger sales_lock_currency
  after insert on public.sales
  for each row execute function app.lock_currency_after_insert();

create trigger sales_after_cancel
  after update on public.sales
  for each row
  when (old.cancelled_at is null and new.cancelled_at is not null)
  execute function app.sales_after_cancel();

create trigger zz_guard_immutable_keys
  before update on public.sales
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'client_request_id', 'created_at', 'created_by');

select app.enable_audit('public.sales');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
revoke all on table public.sales from public, anon, authenticated, service_role;
grant select, insert, update on table public.sales to authenticated;
grant select on table public.sales to service_role;

alter table public.sales enable row level security;

create policy sales_select_viewer
  on public.sales for select to authenticated
  using (organization_id in (select app.orgs_with_permission('sales.view'))
         or organization_id in (select app.orgs_with_permission('patients.packages_view')));

create policy sales_insert_creator
  on public.sales for insert to authenticated
  with check (organization_id in (select app.orgs_with_permission('sales.create')));

-- Entra quem edita OU cancela; o gatilho separa o que cada um pode mudar.
create policy sales_update_editor
  on public.sales for update to authenticated
  using (organization_id in (select app.orgs_with_permission('sales.edit'))
         or organization_id in (select app.orgs_with_permission('sales.cancel')))
  with check (organization_id in (select app.orgs_with_permission('sales.edit'))
              or organization_id in (select app.orgs_with_permission('sales.cancel')));

-- ---------------------------------------------------------------------------
-- Uso da venda pelos atendimentos. security definer: quem agenda nem sempre lê vendas. Só olha
-- a venda quem pode gravar o atendimento (os erros contam o estado dela); para os demais quem
-- recusa é a RLS. Cancelado (Desmarcado) não consome nada; mudar só observação não passa aqui.
-- ---------------------------------------------------------------------------
create or replace function app.check_sale_usage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_new_use boolean := true;
  v_consuming boolean := new.status in ('scheduled', 'done', 'no_show');
  v_taken integer;
  v_day date;
begin
  if new.sale_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    v_new_use := new.sale_id is distinct from old.sale_id
                 or new.starts_at is distinct from old.starts_at
                 or (old.status = 'cancelled' and new.status <> 'cancelled');
    if not v_new_use
       and new.patient_id = old.patient_id and new.service_id = old.service_id
       and new.charge_kind = old.charge_kind then
      return new;
    end if;
  end if;

  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  -- Trava a venda: um por vez, e quem esperou conta já com o que o outro gravou.
  select s.* into v_sale
    from public.sales s
   where s.id = new.sale_id and s.organization_id = new.organization_id
     for update;
  -- Venda de outra clínica ou que não existe: a chave estrangeira recusa.
  if not found then
    return new;
  end if;

  if v_new_use and v_consuming and v_sale.cancelled_at is not null then
    raise exception using errcode = '23514', message = 'sale_cancelled';
  end if;
  if new.patient_id <> v_sale.patient_id then
    raise exception using errcode = '23514', message = 'sale_patient_mismatch';
  end if;
  if new.service_id <> v_sale.service_id then
    raise exception using errcode = '23514', message = 'sale_service_mismatch';
  end if;
  if new.charge_kind <> v_sale.kind then
    raise exception using errcode = '23514', message = 'sale_charge_mismatch';
  end if;

  if v_new_use and v_consuming then
    select count(*)::integer into v_taken
      from public.appointments a
     where a.organization_id = new.organization_id
       and a.sale_id = new.sale_id
       and a.id <> new.id
       and a.status in ('scheduled', 'done', 'no_show');
    if v_taken >= v_sale.quantity then
      raise exception using errcode = '23514', message = 'sale_exhausted';
    end if;

    v_day := (new.starts_at at time zone (
      select o.timezone from public.organizations o where o.id = new.organization_id))::date;
    if v_sale.kind = 'package' and v_sale.valid_until is not null and v_day > v_sale.valid_until then
      raise exception using errcode = '23514', message = 'sale_expired';
    end if;
    if v_sale.kind = 'plan' and (v_day < v_sale.period_start or v_day > v_sale.period_end) then
      raise exception using errcode = '23514', message = 'sale_out_of_period';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function app.check_sale_usage() from public, anon, authenticated, service_role;

create trigger appointments_sale_usage
  before insert or update on public.appointments
  for each row execute function app.check_sale_usage();

-- ---------------------------------------------------------------------------
-- Saldo das vendas. security definer porque a agenda lê o saldo sem ler a venda.
-- ---------------------------------------------------------------------------
create or replace function public.sale_balances(p_org uuid, p_sale_ids uuid[])
returns table (
  sale_id uuid, quantity integer, consumed integer, scheduled integer, remaining integer,
  unscheduled integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'sales.view')
             or app.has_permission(p_org, 'patients.packages_view')
             or app.has_permission(p_org, 'agenda.create')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select s.id, s.quantity, c.consumed, c.scheduled,
           greatest(s.quantity - c.consumed, 0),
           greatest(s.quantity - c.consumed - c.scheduled, 0)
      from public.sales s
     cross join lateral (
       select (count(*) filter (where a.status in ('done', 'no_show')))::integer as consumed,
              (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
         from public.appointments a
        where a.organization_id = s.organization_id and a.sale_id = s.id) c
     where s.organization_id = p_org
       and s.id = any (p_sale_ids);
end;
$$;

revoke all on function public.sale_balances(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.sale_balances(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Lançamentos da venda. Chamada por register_sale (como o chamador, por isso o grant), mas só
-- serve a quem criou a venda, uma vez, e com parcelas que somam o total: não dá para acrescentar
-- lançamento a venda alheia. O reenvio do pedido não duplica (unique no pedido da venda).
-- ---------------------------------------------------------------------------
create or replace function app.create_sale_entries(
  p_org uuid, p_sale_id uuid, p_installments jsonb, p_first_paid boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_name text;
  v_category uuid;
  v_count integer;
  v_sum bigint;
  v_all_positive boolean;
begin
  if not app.is_trusted_db_role()
     and (p_org is null or (p_org in (select app.user_org_ids())) is not true
          or not app.has_permission(p_org, 'sales.create')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if not app.is_trusted_db_role() and v_sale.created_by is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if v_sale.cancelled_at is not null or v_sale.payment_mode = 'per_session'
     or exists (select 1 from public.finance_entries e
                 where e.organization_id = p_org and e.sale_id = p_sale_id) then
    raise exception using errcode = '22023', message = 'sale_entries_not_allowed';
  end if;

  if p_installments is null or jsonb_typeof(p_installments) <> 'array' then
    raise exception using errcode = '22023', message = 'installments_mismatch';
  end if;
  v_count := jsonb_array_length(p_installments);
  select coalesce(sum(i.amount_cents), 0), coalesce(bool_and(i.amount_cents > 0), false)
    into v_sum, v_all_positive
    from jsonb_to_recordset(p_installments) as i (amount_cents bigint);
  if v_count not between 1 and 60
     or (v_sale.payment_mode = 'upfront' and v_count <> 1)
     or not v_all_positive
     or v_sum <> v_sale.total_cents then
    raise exception using errcode = '22023', message = 'installments_mismatch';
  end if;

  select c.id into v_category
    from public.finance_categories c
   where c.organization_id = p_org and c.kind = 'income' and c.default_key = 'sales';
  if v_category is null then
    raise exception using errcode = '22023', message = 'sales_category_missing';
  end if;
  select s.name into v_name
    from public.services s
   where s.id = v_sale.service_id and s.organization_id = p_org;

  insert into public.finance_entries (
    organization_id, kind, description, amount_cents, due_date, category_id, planned_method,
    status, paid_at, paid_method, patient_id, sale_id, installment_number, installment_count,
    recurrence_group_id, recurrence_kind, client_request_id, request_seq)
  select p_org, 'income',
         case when v_count > 1 then v_name || ' · parcela ' || item.n || '/' || v_count else v_name end,
         i.amount_cents, i.due_date, v_category, v_sale.payment_method,
         case when p_first_paid and item.n = 1 then 'paid' else 'pending' end,
         case when p_first_paid and item.n = 1 then now() end,
         case when p_first_paid and item.n = 1 then v_sale.payment_method end,
         v_sale.patient_id, p_sale_id,
         case when v_count > 1 then item.n::smallint end,
         case when v_count > 1 then v_count::smallint end,
         case when v_count > 1 then p_sale_id end,
         case when v_count > 1 then 'installments' else 'single' end,
         v_sale.client_request_id, item.n::smallint
    from jsonb_array_elements(p_installments) with ordinality as item (value, n)
   cross join lateral jsonb_to_record(item.value) as i (amount_cents bigint, due_date date)
   order by item.n;
end;
$$;

revoke all on function app.create_sale_entries(uuid, uuid, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function app.create_sale_entries(uuid, uuid, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Registra a venda inteira. Como o chamador: RLS, travas e gatilhos valem para cada linha, e
-- uma recusa (inclusive do agendamento) desfaz tudo. A clínica é a do parâmetro. O pedido repetido
-- devolve a venda que já existe. p_sale: colunas da venda sem a data (o banco põe) e first_paid.
-- p_installments: [{amount_cents, due_date}]; p_appointments: [{starts_at, professional_user_id,
-- room_id}] (a duração é a do serviço).
-- ---------------------------------------------------------------------------
create or replace function public.register_sale(
  p_org uuid, p_sale jsonb, p_installments jsonb, p_appointments jsonb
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
    payment_mode, payment_method, sales_owner_user_id, client_request_id)
  select p_org, s.patient_id, s.service_id, s.kind, s.quantity, s.plan_months, s.period_start,
         s.period_end, s.valid_until, s.full_price_cents, coalesce(s.discount_cents, 0),
         s.total_cents, s.unit_price_cents, s.payment_mode, s.payment_method,
         s.sales_owner_user_id, s.client_request_id
    from jsonb_to_record(p_sale) as s (
      patient_id uuid, service_id uuid, kind text, quantity integer, plan_months smallint,
      period_start date, period_end date, valid_until date, full_price_cents bigint,
      discount_cents bigint, total_cents bigint, unit_price_cents bigint, payment_mode text,
      payment_method text, sales_owner_user_id uuid, client_request_id uuid)
  returning id into v_sale_id;

  if v_mode in ('upfront', 'installments') then
    perform app.create_sale_entries(
      p_org, v_sale_id, v_inst, coalesce((p_sale ->> 'first_paid')::boolean, false));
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

revoke all on function public.register_sale(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.register_sale(uuid, jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Cancela a venda. Como o chamador, e exige sales.cancel (a RLS de update cobre também
-- sales.edit, que só muda responsável e validade). Os lançamentos pendentes somem pelo gatilho.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_sale(p_org uuid, p_sale_id uuid, p_reason text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cancelled timestamptz;
begin
  if p_org is null or p_sale_id is null or not app.has_permission(p_org, 'sales.cancel') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select s.cancelled_at into v_cancelled
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if v_cancelled is not null then
    raise exception using errcode = '22023', message = 'sale_already_cancelled';
  end if;

  update public.sales s
     set cancelled_at = now(), cancel_reason = left(nullif(btrim(p_reason), ''), 200)
   where s.id = p_sale_id and s.organization_id = p_org;
end;
$$;

revoke all on function public.cancel_sale(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.cancel_sale(uuid, uuid, text) to authenticated;
