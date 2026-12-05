-- Painel do atendimento (tarefa 1.16).
--
--  - public.set_appointment_status: muda a situação como quem chama; o nível ("pelo prontuário" ou
--    livre) e o alcance são aplicados pelos gatilhos da 1.14, e a cobrança segue pelos da 1.15.
--  - public.move_appointment_to_sale: o atendimento passa a contar numa venda do paciente. A
--    cobrança avulsa pendente é apagada (ou vira o valor da sessão, no pacote "por atendimento");
--    já paga, nada muda ('charge_already_paid').
--  - public.register_sale ganha p_link_appointment_id: "vender um pacote novo — este atendimento
--    vira a 1ª sessão", na mesma transação.
--  - public.appointment_charge_status: Pendente ou Pago para quem vê o atendimento, sem valor.
--  - public.appointment_sale_options: as vendas que podem receber o atendimento; o valor da sessão
--    só vai para quem vê o financeiro.
--  - As recusas das funções que gravam: 'appointment_not_found', 'appointment_changed',
--    'appointment_cancelled', 'invalid_status', 'sale_not_found', 'forbidden'.
--  - Nada a semear: não mexe em app.seed_clinic_defaults.

-- ---------------------------------------------------------------------------
-- Situação. security invoker: quem não pode mexer na linha recebe appointment_not_found, sem
-- saber se ela existe.
-- ---------------------------------------------------------------------------
create or replace function public.set_appointment_status(
  p_org uuid, p_id uuid, p_status text, p_reason text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_status is null or p_status not in ('scheduled', 'done', 'cancelled', 'no_show') then
    raise exception using errcode = '22023', message = 'invalid_status';
  end if;

  -- A trava de linha passa pelas políticas de update.
  select a.status into v_status
    from public.appointments a
   where a.id = p_id and a.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'appointment_not_found';
  end if;
  if v_status = p_status then
    return;
  end if;

  update public.appointments a
     set status = p_status, status_reason = left(nullif(btrim(p_reason), ''), 200)
   where a.id = p_id and a.organization_id = p_org;
end;
$$;

revoke all on function public.set_appointment_status(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_appointment_status(uuid, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Tipo e responsável da venda de destino. security definer: quem edita a agenda nem sempre lê
-- vendas. Antes de ler, confere a clínica e agenda.edit.
-- ---------------------------------------------------------------------------
create or replace function app.appointment_sale_target(p_org uuid, p_sale_id uuid)
returns table (kind text, sales_owner_user_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select s.kind, s.sales_owner_user_id
      from public.sales s
     where s.id = p_sale_id and s.organization_id = p_org;
end;
$$;

revoke all on function app.appointment_sale_target(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app.appointment_sale_target(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Usar em um pacote. Como o chamador: RLS, guarda de edição, trava da cobrança paga
-- (appointments_paid_charge), regras da venda (appointments_sale_usage) e a cobrança
-- (appointments_charge_sync) valem. O responsável passa a ser o da venda, como no agendamento.
-- ---------------------------------------------------------------------------
create or replace function public.move_appointment_to_sale(
  p_org uuid, p_appointment_id uuid, p_sale_id uuid, p_seen_updated_at timestamptz default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale uuid;
  v_updated_at timestamptz;
  v_kind text;
  v_owner uuid;
begin
  select a.sale_id, a.updated_at into v_sale, v_updated_at
    from public.appointments a
   where a.id = p_appointment_id and a.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'appointment_not_found';
  end if;
  if v_sale = p_sale_id then
    return;
  end if;
  if p_seen_updated_at is not null and v_updated_at is distinct from p_seen_updated_at then
    raise exception using errcode = '22023', message = 'appointment_changed';
  end if;

  select t.kind, t.sales_owner_user_id into v_kind, v_owner
    from app.appointment_sale_target(p_org, p_sale_id) t;
  if v_kind is null then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;

  update public.appointments a
     set charge_kind = v_kind, price_cents = null, sale_id = p_sale_id,
         sales_owner_user_id = v_owner
   where a.id = p_appointment_id and a.organization_id = p_org;
end;
$$;

revoke all on function public.move_appointment_to_sale(uuid, uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.move_appointment_to_sale(uuid, uuid, uuid, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Registrar venda (1.19), agora podendo levar um atendimento já marcado como 1ª sessão. A função
-- é apagada e recriada: com um parâmetro a mais com padrão, as duas versões seriam ambíguas.
-- ---------------------------------------------------------------------------
drop function public.register_sale(uuid, jsonb, jsonb, jsonb);

create function public.register_sale(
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

revoke all on function public.register_sale(uuid, jsonb, jsonb, jsonb, uuid, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.register_sale(uuid, jsonb, jsonb, jsonb, uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Pendente ou Pago, sem valor, para quem vê o atendimento. security definer: quem vê a agenda nem
-- sempre lê lançamento. Antes de ler confere a clínica e agenda.view; com "só os meus", só o
-- atendimento da própria pessoa. Sem lançamento, ou fora do alcance: nulo.
-- ---------------------------------------------------------------------------
create or replace function public.appointment_charge_status(p_org uuid, p_appointment_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  v_scope := app.permission_scope(p_org, 'agenda.view');

  return (
    select e.status
      from public.appointments a
      join public.finance_entries e
        on e.appointment_id = a.id and e.organization_id = a.organization_id
     where a.id = p_appointment_id
       and a.organization_id = p_org
       and (v_scope = 'team' or a.professional_user_id = auth.uid()));
end;
$$;

revoke all on function public.appointment_charge_status(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.appointment_charge_status(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- As vendas que podem receber o atendimento: do mesmo paciente e serviço, não canceladas, com
-- sessão ainda sem agendar e válidas no dia dele; a venda em que já está fica de fora. security
-- definer: quem edita a agenda nem sempre lê vendas. Antes de ler confere a clínica e agenda.edit;
-- com "só os meus", só o atendimento da própria pessoa. O valor da sessão só vai para quem tem
-- finance.view ou patients.finance_view.
-- ---------------------------------------------------------------------------
create or replace function public.appointment_sale_options(p_org uuid, p_appointment_id uuid)
returns table (
  sale_id uuid, kind text, quantity integer, remaining integer, unscheduled integer,
  valid_until date, period_end date, sold_on date, payment_mode text, unit_price_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_scope text;
  v_money boolean;
  v_appt public.appointments;
  v_day date;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  v_scope := app.permission_scope(p_org, 'agenda.edit');

  select a.* into v_appt
    from public.appointments a
   where a.id = p_appointment_id
     and a.organization_id = p_org
     and (v_scope = 'team' or a.professional_user_id = auth.uid());
  if not found then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_money := app.has_permission(p_org, 'finance.view')
             or app.has_permission(p_org, 'patients.finance_view');
  select (v_appt.starts_at at time zone o.timezone)::date into v_day
    from public.organizations o where o.id = p_org;

  return query
    select s.id, s.kind, s.quantity,
           greatest(s.quantity - c.consumed, 0),
           greatest(s.quantity - c.consumed - c.scheduled, 0),
           s.valid_until, s.period_end, s.sold_on, s.payment_mode,
           case when v_money then s.unit_price_cents end
      from public.sales s
     cross join lateral (
       select (count(*) filter (where a.status in ('done', 'no_show')))::integer as consumed,
              (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
         from public.appointments a
        where a.organization_id = p_org and a.sale_id = s.id) c
     where s.organization_id = p_org
       and s.patient_id = v_appt.patient_id
       and s.service_id = v_appt.service_id
       and s.id is distinct from v_appt.sale_id
       and s.cancelled_at is null
       and s.quantity - c.consumed - c.scheduled > 0
       and (s.kind <> 'package' or s.valid_until is null or v_day <= s.valid_until)
       and (s.kind <> 'plan' or v_day between s.period_start and s.period_end)
     order by s.sold_on, s.id;
end;
$$;

revoke all on function public.appointment_sale_options(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.appointment_sale_options(uuid, uuid) to authenticated;
