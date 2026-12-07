-- Lista de vendas e planos acabando (tarefa 1.20).
--
--  - public.sales_month: uma página da lista do mês (teto de 1000 linhas): paciente, serviço,
--    tipo, sessões restantes e por marcar, total, a receber, situação e responsável.
--  - public.sales_month_summary: os quatro cartões do mês (vendido, em aberto, pagas, sem
--    agendar), sempre sobre vendas NÃO canceladas.
--  - public.ending_sales: planos e pacotes perto do fim (janela de 14 dias antes/depois), a
--    mesma regra de lib/sales/ending.ts (isEnding).
--
-- Regras comuns:
--  - Antes de ler qualquer tabela: p_org é clínica ativa de quem chama e a pessoa tem
--    sales.view; senão '42501 forbidden'. Toda tabela lida é limitada a p_org.
--  - Mês da venda = sales.sold_on (dia civil da clínica, preenchido pelo banco), não o da
--    agenda nem o de created_at.
--  - Saldo como em public.sale_balances: consumido = atendimentos done + no_show; agendado =
--    scheduled; restantes = max(quantity - consumido, 0); sem agendar = max(quantity -
--    consumido - agendado, 0). A conta é copiada aqui, não chamada.
--  - Situação: cancelled se cancelled_at não nulo; paid se não há lançamento pendente e há ao
--    menos um pago, ou se o modo é 'per_session' sem pendente; senão open.
--  - Dinheiro (total e a receber) só com sales.finance_view; sem ela vêm nulos e o resto da
--    linha continua. O resumo também esconde os valores em dinheiro, mas não as contagens.
--  - Nome e id do paciente seguem o alcance de patients.view: sem a permissão, ou com o alcance
--    "só os meus" e paciente de outra pessoa, os dois vêm nulos. A busca por nome só casa nos
--    nomes que a pessoa pode ver (senão a busca viraria oráculo).
--  - Nenhuma política nova e nenhuma tabela nova; só o índice do mês por clínica.

create index if not exists sales_org_sold_on_idx
  on public.sales (organization_id, sold_on);

-- ---------------------------------------------------------------------------
-- Uma página da lista do mês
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
    case
      when r.cancelled_at is not null then 'cancelled'
      when r.pending_count = 0
       and (r.payment_mode = 'per_session' or r.paid_count > 0) then 'paid'
      else 'open'
    end as status,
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
-- Os quatro cartões do mês
-- ---------------------------------------------------------------------------
create or replace function public.sales_month_summary(p_org uuid, p_month date)
returns table (
  sold_cents bigint,
  sold_count integer,
  open_cents bigint,
  paid_count integer,
  paid_cents bigint,
  unscheduled_sessions integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_money boolean;
  v_zone text;
  v_first date;
  v_next date;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_first := date_trunc('month',
    coalesce(p_month, (now() at time zone v_zone)::date)::timestamp)::date;
  v_next := (v_first + interval '1 month')::date;

  v_money := app.has_permission(p_org, 'sales.finance_view');

  return query
  with sale_rows as (
    select
      s.total_cents,
      s.payment_mode,
      greatest(s.quantity - coalesce(b.consumed, 0) - coalesce(b.scheduled, 0), 0)
        as unscheduled,
      coalesce(e.pending_count, 0) as pending_count,
      coalesce(e.paid_count, 0) as paid_count,
      coalesce(e.pending_cents, 0) as pending_cents
    from public.sales s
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
    where s.organization_id = p_org
      and s.cancelled_at is null
      and s.sold_on >= v_first
      and s.sold_on < v_next
  )
  select
    case when v_money then coalesce(sum(r.total_cents), 0)::bigint end,
    count(*)::integer,
    case when v_money then coalesce(sum(r.pending_cents), 0)::bigint end,
    (count(*) filter (
       where r.pending_count = 0
         and (r.payment_mode = 'per_session' or r.paid_count > 0)))::integer,
    case
      when v_money then coalesce(sum(r.total_cents) filter (
        where r.pending_count = 0
          and (r.payment_mode = 'per_session' or r.paid_count > 0)), 0)::bigint
    end,
    coalesce(sum(r.unscheduled), 0)::integer
  from sale_rows r;
end;
$$;

comment on function public.sales_month_summary(uuid, date) is
  'Cartões do mês (vendido, em aberto, pagas, sem agendar): vendas não canceladas; dinheiro só com sales.finance_view.';

revoke all on function public.sales_month_summary(uuid, date)
  from public, anon, authenticated, service_role;
grant execute on function public.sales_month_summary(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Planos e pacotes acabando (a mesma regra de lib/sales/ending.ts)
-- ---------------------------------------------------------------------------
create or replace function public.ending_sales(p_org uuid, p_today date)
returns table (
  sale_id uuid,
  patient_id uuid,
  patient_name text,
  service_name text,
  kind text,
  quantity integer,
  remaining integer,
  period_end date,
  valid_until date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_patients boolean;
  v_scope text;
  v_zone text;
  v_today date;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := coalesce(p_today, (now() at time zone v_zone)::date);

  v_patients := app.has_permission(p_org, 'patients.view');
  v_scope := app.permission_scope(p_org, 'patients.view');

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
      s.period_end,
      s.valid_until
    from public.sales s
    join public.patients p
      on p.id = s.patient_id and p.organization_id = s.organization_id
    join public.services sv
      on sv.id = s.service_id and sv.organization_id = s.organization_id
    left join lateral (
      select (count(*) filter (where a.status in ('done', 'no_show')))::integer as consumed
      from public.appointments a
      where a.organization_id = s.organization_id
        and a.sale_id = s.id
    ) b on true
    where s.organization_id = p_org
      and s.cancelled_at is null
      and not exists (
        select 1
        from public.sales n
        where n.organization_id = p_org
          and n.patient_id = s.patient_id
          and n.service_id = s.service_id
          and n.cancelled_at is null
          and (n.sold_on, n.id) > (s.sold_on, s.id)
      )
      and (
        (s.kind = 'plan'
         and s.period_end between v_today - 14 and v_today + 14)
        or (s.kind = 'package'
            and (s.valid_until between v_today - 14 and v_today + 14
                 or greatest(s.quantity - coalesce(b.consumed, 0), 0) <= 1))
      )
  )
  select
    r.sale_id,
    r.patient_id,
    r.patient_name,
    r.service_name,
    r.kind,
    r.quantity,
    r.remaining,
    r.period_end,
    r.valid_until
  from sale_rows r
  order by abs(coalesce(r.period_end, r.valid_until) - v_today) asc nulls last, r.sale_id;
end;
$$;

comment on function public.ending_sales(uuid, date) is
  'Planos e pacotes na janela de 14 dias antes/depois de p_today (ou de hoje na clínica), sem renovação mais nova.';

revoke all on function public.ending_sales(uuid, date)
  from public, anon, authenticated, service_role;
grant execute on function public.ending_sales(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Parcelas da venda para o painel da lista. Existe porque public.sale_summary (do Financeiro)
-- devolve também o nome do paciente e o total da venda, que quem só vê "Paciente restrito" ou
-- não tem sales.finance_view não pode receber. Aqui só saem as parcelas; valor e vencimento só
-- com sales.finance_view. Venda de outra clínica ou que não existe: nenhuma linha.
-- ---------------------------------------------------------------------------
create or replace function public.sale_installments(p_org uuid, p_sale_id uuid)
returns table (
  n integer,
  count integer,
  state text,
  amount_cents bigint,
  due_date date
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
         case when v_money then e.due_date end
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
