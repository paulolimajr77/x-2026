-- Financeiro › ações do lançamento (tarefa 1.21c).
--
--  - public.reopen_entry: "Voltar para pendente". Como o chamador (security invoker): passa pela
--    política de update, então quem não pode editar o lançamento recebe entry_not_found, sem saber
--    se ele existe. O antes e o depois ficam no registro de atividades, pelo gatilho de sempre.
--  - public.finance_month_summary: passa a devolver também os vencidos por tipo (em centavos).
--  - public.finance_entry_contact e public.finance_receipt: security definer, porque quem cobra e
--    quem emite recibo nem sempre lê o cadastro do paciente nem os dados da clínica. Antes de
--    ler QUALQUER coisa conferem a clínica de quem chama e a permissão; o que não cabe devolve
--    vazio (contato) ou receipt_unavailable (recibo), sem dizer se o lançamento existe.
--    Leitura sensível é registrada (§15b): public.log_event aceita só 'read', 'export' e 'print',
--    então o tipo do evento vai em metadata.event (finance.charge_whatsapp, finance.receipt_print).
--  - public.sale_summary: resumo da venda para o painel "Ver venda". security definer; sem
--    finance.view as parcelas vêm sem valor nem data.

-- ---------------------------------------------------------------------------
-- Voltar para pendente
-- ---------------------------------------------------------------------------
create or replace function public.reopen_entry(
  p_org uuid, p_entry_id uuid, p_seen_updated_at timestamptz
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_updated_at timestamptz;
begin
  -- A trava de linha passa pela política de update: só acha quem pode editar.
  select e.status, e.updated_at into v_status, v_updated_at
    from public.finance_entries e
   where e.id = p_entry_id and e.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'entry_not_found';
  end if;
  if v_status <> 'paid' then
    raise exception using errcode = '22023', message = 'entry_not_paid';
  end if;
  -- Mudou depois que a tela o leu (outra edição, outro estorno): não grava por cima.
  if v_updated_at is distinct from p_seen_updated_at then
    raise exception using errcode = '22023', message = 'entry_changed';
  end if;

  update public.finance_entries e
     set status = 'pending', paid_at = null, paid_method = null
   where e.id = p_entry_id and e.organization_id = p_org;
end;
$$;

revoke all on function public.reopen_entry(uuid, uuid, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.reopen_entry(uuid, uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Resumo do mês, agora com os vencidos por tipo. O tipo de retorno muda: apaga e cria de novo.
-- Vencido: pendente com vencimento antes de hoje, no fuso da clínica, dentro do mês escolhido.
-- Como o chamador: soma só o que ele lê.
-- ---------------------------------------------------------------------------
drop function public.finance_month_summary(uuid, date);

create function public.finance_month_summary(p_org uuid, p_month date)
returns table (
  receivable_cents bigint, payable_cents bigint, result_cents bigint, overdue_count integer,
  overdue_receivable_cents bigint, overdue_payable_cents bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    coalesce(sum(e.amount_cents) filter (where e.kind = 'income' and e.status = 'pending'), 0)::bigint,
    coalesce(sum(e.amount_cents) filter (where e.kind = 'expense' and e.status = 'pending'), 0)::bigint,
    coalesce(sum(case when e.kind = 'income' then e.amount_cents else -e.amount_cents end), 0)::bigint,
    (count(e.id) filter (
       where e.status = 'pending' and e.due_date < (now() at time zone o.timezone)::date))::integer,
    coalesce(sum(e.amount_cents) filter (
      where e.kind = 'income' and e.status = 'pending'
        and e.due_date < (now() at time zone o.timezone)::date), 0)::bigint,
    coalesce(sum(e.amount_cents) filter (
      where e.kind = 'expense' and e.status = 'pending'
        and e.due_date < (now() at time zone o.timezone)::date), 0)::bigint
    from public.organizations o
    left join public.finance_entries e
      on e.organization_id = o.id
     and e.organization_id = p_org
     and e.due_date >= date_trunc('month', p_month::timestamp)::date
     and e.due_date < (date_trunc('month', p_month::timestamp) + interval '1 month')::date
   where o.id = p_org
$$;

revoke all on function public.finance_month_summary(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.finance_month_summary(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Contato para cobrar pelo WhatsApp. Só receita pendente com paciente que tenha telefone.
-- O telefone é o de cobrança, quando preenchido, senão o do cadastro. Devolve só o primeiro nome:
-- a descrição do lançamento nunca sai daqui.
-- ---------------------------------------------------------------------------
create or replace function public.finance_entry_contact(p_org uuid, p_entry_id uuid)
returns table (first_name text, phone_e164 text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_patient uuid;
  v_first text;
  v_phone text;
begin
  -- Clínica e permissão ANTES de ler qualquer coisa.
  if p_org is null or p_entry_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'finance.view')
             or app.has_permission(p_org, 'patients.finance_view')) then
    return;
  end if;

  select p.id,
         split_part(btrim(coalesce(nullif(btrim(p.preferred_name), ''), p.full_name)), ' ', 1),
         coalesce(p.billing_phone_e164, p.phone_e164)
    into v_patient, v_first, v_phone
    from public.finance_entries e
    join public.patients p
      on p.id = e.patient_id and p.organization_id = e.organization_id
   where e.id = p_entry_id and e.organization_id = p_org
     and e.kind = 'income' and e.status = 'pending';
  if not found or v_phone is null then
    return;
  end if;

  perform public.log_event(p_org, 'read', 'public.finance_entries', p_entry_id::text, v_patient,
                           jsonb_build_object('event', 'finance.charge_whatsapp'));
  return query select v_first, v_phone;
end;
$$;

revoke all on function public.finance_entry_contact(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.finance_entry_contact(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Dados do recibo: só receita PAGA com paciente. Qualquer outra situação (inclusive sem
-- permissão, outra clínica ou lançamento que não existe) é receipt_unavailable.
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
           end,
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

-- ---------------------------------------------------------------------------
-- Resumo da venda (painel "Ver venda"; a 1.20 reaproveita). Sem permissão, outra clínica ou
-- venda que não existe: nulo. Parcelas: "n/N" e a situação; valor e vencimento só com finance.view.
-- ---------------------------------------------------------------------------
create or replace function public.sale_summary(p_org uuid, p_sale_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_money boolean;
  v_today date;
  v_sale jsonb;
  v_balance jsonb;
  v_installments jsonb;
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'sales.view')
             or app.has_permission(p_org, 'patients.packages_view')) then
    return null;
  end if;

  select jsonb_build_object(
           'sale_id', s.id,
           'patient_id', s.patient_id,
           'patient_name', p.full_name,
           'service_id', s.service_id,
           'service_name', sv.name,
           'kind', s.kind,
           'quantity', s.quantity,
           'total_cents', s.total_cents,
           'payment_mode', s.payment_mode,
           'sold_on', s.sold_on,
           'cancelled_at', s.cancelled_at)
    into v_sale
    from public.sales s
    join public.patients p on p.id = s.patient_id and p.organization_id = s.organization_id
    join public.services sv on sv.id = s.service_id and sv.organization_id = s.organization_id
   where s.id = p_sale_id and s.organization_id = p_org;
  if not found then
    return null;
  end if;

  v_money := app.has_permission(p_org, 'finance.view');
  select (now() at time zone o.timezone)::date into v_today
    from public.organizations o where o.id = p_org;

  select jsonb_build_object(
           'quantity', b.quantity, 'consumed', b.consumed, 'scheduled', b.scheduled,
           'remaining', b.remaining, 'unscheduled', b.unscheduled)
    into v_balance
    from public.sale_balances(p_org, array[p_sale_id]) b;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'n', coalesce(e.installment_number, 1),
             'count', coalesce(e.installment_count, 1),
             'state', case
               when e.status = 'paid' then 'paid'
               when e.due_date < v_today then 'overdue'
               else 'upcoming'
             end)
           || case when v_money
                then jsonb_build_object('amount_cents', e.amount_cents, 'due_date', e.due_date)
                else '{}'::jsonb end
           order by coalesce(e.installment_number, 1), e.due_date, e.id), '[]'::jsonb)
    into v_installments
    from public.finance_entries e
   where e.organization_id = p_org and e.sale_id = p_sale_id;

  return v_sale || jsonb_build_object('balance', v_balance, 'installments', v_installments);
end;
$$;

revoke all on function public.sale_summary(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.sale_summary(uuid, uuid) to authenticated;
