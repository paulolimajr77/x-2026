-- Agendar com a cobrança decidida no ato (tarefa 1.15).
--
--  - O lançamento do atendimento nasce do banco (funções security definer): avulso cobra o preço
--    do atendimento; venda "por atendimento" cobra o valor da sessão; cortesia e venda paga de
--    outro modo não cobram. Vale para quem agenda sem ver o financeiro.
--  - Mudar a cobrança atualiza o lançamento pendente (não cria outro); desmarcar apaga o pendente
--    e voltar da desmarcação recria; a falta mantém.
--  - Com o lançamento já pago, a cobrança não muda e o atendimento não se exclui
--    ('charge_already_paid').
--  - appointments.client_request_id + public.create_appointment: o mesmo pedido da tela não cria
--    dois atendimentos.
--  - public.charge_options: as vendas do paciente que podem cobrir o atendimento.
--  - public.room_occupancy: quantos há em cada sala no intervalo.
--  - Nada a semear: não mexe em app.seed_clinic_defaults. Nada é preenchido para atendimentos
--    que já existiam.

-- ---------------------------------------------------------------------------
-- O pedido da tela
-- ---------------------------------------------------------------------------
alter table public.appointments add column client_request_id uuid;
alter table public.appointments
  add constraint appointments_client_request_unique unique (organization_id, client_request_id);

drop trigger zz_guard_immutable_keys on public.appointments;
create trigger zz_guard_immutable_keys
  before update on public.appointments
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'client_request_id', 'created_at', 'created_by');

-- ---------------------------------------------------------------------------
-- Quanto o atendimento cobra agora (nulo = não gera lançamento) e como se descreve. Só os
-- gatilhos abaixo chamam: leem vendas e serviços sempre da clínica da linha.
-- ---------------------------------------------------------------------------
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
    select s.unit_price_cents into v_amount
      from public.sales s
     where s.id = p_row.sale_id
       and s.organization_id = p_row.organization_id
       and s.payment_mode = 'per_session'
       and s.cancelled_at is null;
  end if;
  return nullif(v_amount, 0);
end;
$$;

revoke all on function app.appointment_charge_amount(public.appointments)
  from public, anon, authenticated, service_role;

-- "<serviço> (atendimento avulso)", no vocabulário da clínica, cabendo nos 120 do lançamento.
create or replace function app.appointment_charge_description(p_row public.appointments)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_name text;
  v_locale text;
  v_suffix text;
begin
  select s.name into v_name
    from public.services s
   where s.id = p_row.service_id and s.organization_id = p_row.organization_id;
  select o.locale into v_locale
    from public.organizations o where o.id = p_row.organization_id;
  v_suffix := case
    when v_locale = 'pt-PT' and p_row.charge_kind = 'single' then ' (marcação avulsa)'
    when v_locale = 'pt-PT' then ' (marcação de pacote)'
    when p_row.charge_kind = 'single' then ' (atendimento avulso)'
    else ' (atendimento de pacote)'
  end;
  return left(coalesce(v_name, ''), 120 - char_length(v_suffix)) || v_suffix;
end;
$$;

revoke all on function app.appointment_charge_description(public.appointments)
  from public, anon, authenticated, service_role;

create or replace function app.appointment_create_charge(p_row public.appointments, p_amount bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_category uuid;
  v_method text;
begin
  select c.id into v_category
    from public.finance_categories c
   where c.organization_id = p_row.organization_id
     and c.kind = 'income' and c.default_key = 'sales';
  if v_category is null then
    raise exception using errcode = '22023', message = 'sales_category_missing';
  end if;

  -- A forma prevista é a da venda, se a clínica ainda a tiver.
  if p_row.sale_id is not null then
    select s.payment_method into v_method
      from public.sales s
     where s.id = p_row.sale_id and s.organization_id = p_row.organization_id;
    if v_method is not null
       and not app.is_org_payment_method(p_row.organization_id, v_method) then
      v_method := null;
    end if;
  end if;

  insert into public.finance_entries (
    organization_id, kind, description, amount_cents, due_date, category_id, planned_method,
    patient_id, appointment_id, sale_id)
  select p_row.organization_id, 'income', app.appointment_charge_description(p_row), p_amount,
         (p_row.starts_at at time zone o.timezone)::date, v_category, v_method,
         p_row.patient_id, p_row.id, p_row.sale_id
    from public.organizations o
   where o.id = p_row.organization_id
  -- Já existe um (pago) para este atendimento: não cobra duas vezes.
  on conflict (appointment_id) do nothing;
end;
$$;

revoke all on function app.appointment_create_charge(public.appointments, bigint)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Cobrança paga não se mexe, e excluir leva o pendente junto. security definer porque quem agenda
-- nem sempre vê o financeiro. O erro conta que há um pagamento: só lê o lançamento para quem pode
-- gravar a linha (agenda.edit / change_status no update, agenda.delete na exclusão); para os
-- demais quem recusa é a RLS ou a guarda de sempre.
-- ---------------------------------------------------------------------------
create or replace function app.appointments_paid_charge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text;
  v_status text;
begin
  if tg_op = 'UPDATE' then
    if new.charge_kind is not distinct from old.charge_kind
       and new.price_cents is not distinct from old.price_cents
       and new.sale_id is not distinct from old.sale_id then
      return new;
    end if;
    if not app.appointment_write_covered(tg_op, old, new) then
      return new;
    end if;
  else
    -- Exclusão da clínica inteira: tudo vai junto.
    if not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    if not app.is_trusted_db_role() then
      v_scope := app.permission_scope(old.organization_id, 'agenda.delete');
      if (v_scope = 'team' or (v_scope = 'own' and old.professional_user_id = auth.uid()))
         is not true then
        return old;
      end if;
    end if;
  end if;

  -- Trava o lançamento: ninguém marca como pago no meio da mudança.
  select e.status into v_status
    from public.finance_entries e
   where e.organization_id = old.organization_id and e.appointment_id = old.id
     for update;
  if v_status = 'paid' then
    raise exception using errcode = '23514', message = 'charge_already_paid';
  end if;

  if tg_op = 'DELETE' then
    delete from public.finance_entries e
     where e.organization_id = old.organization_id and e.appointment_id = old.id
       and e.status = 'pending';
    return old;
  end if;
  return new;
end;
$$;

revoke all on function app.appointments_paid_charge() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Mantém o lançamento em dia com o atendimento. AFTER: só roda depois de a linha ter passado pela
-- RLS e pelas travas. security definer pelo mesmo motivo de cima.
-- ---------------------------------------------------------------------------
create or replace function app.appointments_charge_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_amount bigint;
  v_charge_changed boolean;
  v_status_flip boolean;
  v_tz text;
  v_entry public.finance_entries;
begin
  if tg_op = 'INSERT' then
    v_amount := app.appointment_charge_amount(new);
    if v_amount is not null then
      perform app.appointment_create_charge(new, v_amount);
    end if;
    return null;
  end if;

  v_charge_changed := new.charge_kind is distinct from old.charge_kind
                      or new.price_cents is distinct from old.price_cents
                      or new.sale_id is distinct from old.sale_id;
  v_status_flip := (new.status = 'cancelled') is distinct from (old.status = 'cancelled');

  if not v_charge_changed and not v_status_flip
     and new.service_id = old.service_id and new.starts_at = old.starts_at then
    return null;
  end if;

  select e.* into v_entry
    from public.finance_entries e
   where e.organization_id = new.organization_id and e.appointment_id = new.id
     for update;

  -- Pago não é tocado (a mudança de cobrança já foi recusada antes).
  if v_entry.status = 'paid' then
    return null;
  end if;

  if v_charge_changed or v_status_flip then
    v_amount := app.appointment_charge_amount(new);
    if v_amount is null then
      delete from public.finance_entries e
       where e.organization_id = new.organization_id and e.id = v_entry.id;
    elsif v_entry.id is null then
      perform app.appointment_create_charge(new, v_amount);
    elsif v_entry.sale_id is distinct from new.sale_id then
      -- A ligação com a venda não muda num lançamento: troca por outro.
      delete from public.finance_entries e
       where e.organization_id = new.organization_id and e.id = v_entry.id;
      perform app.appointment_create_charge(new, v_amount);
      return null;
    else
      update public.finance_entries e
         set amount_cents = v_amount
       where e.organization_id = new.organization_id and e.id = v_entry.id;
    end if;
  end if;

  if v_entry.id is not null then
    select o.timezone into v_tz from public.organizations o where o.id = new.organization_id;
    update public.finance_entries e
       set description = case when new.service_id <> old.service_id
                              then app.appointment_charge_description(new) else e.description end,
           -- O vencimento acompanha o dia, a menos que alguém o tenha escolhido à parte.
           due_date = case when e.due_date = (old.starts_at at time zone v_tz)::date
                           then (new.starts_at at time zone v_tz)::date else e.due_date end
     where e.organization_id = new.organization_id and e.id = v_entry.id
       and (new.service_id <> old.service_id
            or (new.starts_at at time zone v_tz)::date <> (old.starts_at at time zone v_tz)::date);
  end if;

  return null;
end;
$$;

revoke all on function app.appointments_charge_sync() from public, anon, authenticated, service_role;

-- Entre os BEFORE (ordem alfabética), depois de appointments_guard_update.
create trigger appointments_paid_charge
  before update or delete on public.appointments
  for each row execute function app.appointments_paid_charge();

create trigger appointments_charge_sync
  after insert or update on public.appointments
  for each row execute function app.appointments_charge_sync();

-- ---------------------------------------------------------------------------
-- Cria o atendimento do pedido da tela. Como o chamador: RLS, travas e gatilhos valem. A clínica
-- é a do parâmetro. O pedido repetido devolve o atendimento que já existe, antes de qualquer
-- trava (senão o segundo clique esbarraria na sala ocupada pelo primeiro). Sem "returning": quem
-- cria nem sempre pode ler a linha.
-- ---------------------------------------------------------------------------
create or replace function public.create_appointment(p_org uuid, p_appointment jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_request uuid;
  v_id uuid;
begin
  if p_org is null or p_appointment is null or jsonb_typeof(p_appointment) <> 'object' then
    raise exception using errcode = '22023', message = 'invalid_appointment';
  end if;
  v_request := nullif(p_appointment ->> 'client_request_id', '')::uuid;
  if v_request is null then
    raise exception using errcode = '22023', message = 'invalid_appointment';
  end if;

  -- Um envio por vez de cada pedido: quem esperou já enxerga o que o outro gravou.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'appointment_request:' || p_org::text || ':' || v_request::text, 0));
  select a.id into v_id
    from public.appointments a
   where a.organization_id = p_org and a.client_request_id = v_request;
  if found then
    return v_id;
  end if;

  v_id := gen_random_uuid();
  insert into public.appointments (
    id, organization_id, client_request_id, patient_id, service_id, room_id,
    professional_user_id, starts_at, duration_min, status, charge_kind, price_cents, sale_id,
    sales_owner_user_id, notes)
  select v_id, p_org, v_request, a.patient_id, a.service_id, a.room_id, a.professional_user_id,
         a.starts_at, a.duration_min, coalesce(a.status, 'scheduled'), a.charge_kind,
         a.price_cents, a.sale_id, a.sales_owner_user_id, a.notes
    from jsonb_to_record(p_appointment) as a (
      patient_id uuid, service_id uuid, room_id uuid, professional_user_id uuid,
      starts_at timestamptz, duration_min integer, status text, charge_kind text,
      price_cents bigint, sale_id uuid, sales_owner_user_id uuid, notes text);
  return v_id;
end;
$$;

revoke all on function public.create_appointment(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.create_appointment(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- As vendas do paciente que podem cobrir um atendimento do serviço no dia: não canceladas, com
-- sessão ainda sem agendar e válidas (pacote até a validade; plano dentro do período). security
-- definer: quem agenda nem sempre lê vendas. Exige agenda.create na clínica pedida.
-- ---------------------------------------------------------------------------
create or replace function public.charge_options(
  p_org uuid, p_patient_id uuid, p_service_id uuid, p_day date
)
returns table (
  sale_id uuid, kind text, quantity integer, remaining integer, unscheduled integer,
  valid_until date, period_end date, sold_on date, sales_owner_user_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.create') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select s.id, s.kind, s.quantity,
           greatest(s.quantity - c.consumed, 0),
           greatest(s.quantity - c.consumed - c.scheduled, 0),
           s.valid_until, s.period_end, s.sold_on, s.sales_owner_user_id
      from public.sales s
     cross join lateral (
       select (count(*) filter (where a.status in ('done', 'no_show')))::integer as consumed,
              (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
         from public.appointments a
        where a.organization_id = p_org and a.sale_id = s.id) c
     where s.organization_id = p_org
       and s.patient_id = p_patient_id
       and s.service_id = p_service_id
       and s.cancelled_at is null
       and s.quantity - c.consumed - c.scheduled > 0
       and (s.kind <> 'package' or s.valid_until is null or p_day <= s.valid_until)
       and (s.kind <> 'plan' or p_day between s.period_start and s.period_end)
     order by s.sold_on, s.id;
end;
$$;

revoke all on function public.charge_options(uuid, uuid, uuid, date)
  from public, anon, authenticated, service_role;
grant execute on function public.charge_options(uuid, uuid, uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Ocupação de cada sala ativa no intervalo: o pico de atendimentos ao mesmo tempo, como a trava
-- da lotação conta. security definer: precisa contar os de todos os profissionais; devolve só
-- números. Exige agenda.view na clínica pedida; o intervalo é o de um atendimento (até 720 min).
-- ---------------------------------------------------------------------------
create or replace function public.room_occupancy(
  p_org uuid, p_starts timestamptz, p_ends timestamptz
)
returns table (room_id uuid, used integer, capacity integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if (p_ends > p_starts and p_ends - p_starts <= interval '720 minutes') is not true then
    raise exception using errcode = '22023', message = 'invalid_period';
  end if;

  return query
    with busy as (
      select a.room_id, a.starts_at, a.ends_at
        from public.appointments a
       where a.organization_id = p_org
         and a.room_id is not null
         and a.status in ('scheduled', 'done')
         and a.starts_at < p_ends
         and a.starts_at > p_starts - interval '720 minutes'
         and a.ends_at > p_starts
    ),
    instants as (
      select b.room_id, greatest(b.starts_at, p_starts) as at from busy b
    ),
    peaks as (
      select i.room_id,
             max((select count(*) from busy b
                   where b.room_id = i.room_id and b.starts_at <= i.at and b.ends_at > i.at)) as used
        from instants i
       group by i.room_id
    )
    select r.id, coalesce(p.used, 0)::integer, r.capacity
      from public.rooms r
      left join peaks p on p.room_id = r.id
     where r.organization_id = p_org
       and r.archived_at is null
     order by r.name, r.id;
end;
$$;

revoke all on function public.room_occupancy(uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.room_occupancy(uuid, timestamptz, timestamptz) to authenticated;
