-- Onda 1 / tarefa 1.30 (resto): bloqueios em série e venda sem cobrança.
--
--  - 1.17-b: agenda_blocks ganha updated_at; editar confere a versão vista.
--  - 1.17-a: "toda a série" muda ou apaga tudo ou nada. Quem não alcança um dos bloqueios (de
--    colega, por exemplo) recebe series_partial e nada é gravado.
--  - 1.20-d: venda que não é "por atendimento" e ficou sem lançamento nenhum (excluído no
--    Financeiro) é 'no_charge' ("Sem cobrança"), não "Em aberto" com 0,00 a receber. A regra fica
--    em app.sale_payment_status, a mesma função que a 1.29 usa.
--
-- Nada de tabela nova nem de política nova. Nenhuma migration anterior foi editada.

-- ---------------------------------------------------------------------------
-- Versão do bloqueio
-- ---------------------------------------------------------------------------
alter table public.agenda_blocks add column updated_at timestamptz not null default now();

create trigger agenda_blocks_touch
  before update on public.agenda_blocks
  for each row execute function app.touch_updated_at();

-- Quantos bloqueios a série tem, mesmo os que a RLS de quem chama esconde. security definer: só
-- responde a quem é da clínica e pode editar ou apagar bloqueios; para os demais, zero.
create function app.agenda_series_size(p_org uuid, p_series uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
    from public.agenda_blocks b
   where b.organization_id = p_org
     and b.series_id = p_series
     and p_org in (select app.user_org_ids())
     and (app.has_permission(p_org, 'agenda.blocks_edit')
          or app.has_permission(p_org, 'agenda.blocks_delete'))
$$;

revoke all on function app.agenda_series_size(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app.agenda_series_size(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Editar um bloqueio ou a série (p_series): ou mudam todos, ou nenhum.
-- ---------------------------------------------------------------------------
drop function public.update_agenda_blocks(uuid, jsonb);

create function public.update_agenda_blocks(p_org uuid, p_blocks jsonb, p_series uuid default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_asked integer;
  v_size integer;
begin
  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' or jsonb_array_length(p_blocks) = 0
     or jsonb_array_length(p_blocks) > 366 then
    raise exception using errcode = '22023', message = 'invalid_blocks';
  end if;
  v_asked := jsonb_array_length(p_blocks);

  if p_series is not null then
    v_size := app.agenda_series_size(p_org, p_series);
    -- Quem não enxerga a série inteira nem chega a mandar todos.
    if v_asked < v_size then
      raise exception using errcode = '23514', message = 'series_partial';
    end if;
  end if;

  -- Antes de gravar (depois, as linhas já teriam a versão nova): todo pedido é de um bloqueio
  -- que existe, é da série e ainda está na versão que a tela viu.
  if exists (
    select 1
      from jsonb_to_recordset(p_blocks) as b(id uuid, updated_at timestamptz)
      left join public.agenda_blocks a on a.id = b.id and a.organization_id = p_org
     where a.id is null
        or a.updated_at is distinct from b.updated_at
        or (p_series is not null and a.series_id is distinct from p_series)
  ) then
    raise exception using errcode = 'P0002', message = 'block_changed';
  end if;

  update public.agenda_blocks a
     set professional_user_id = b.professional_user_id,
         starts_at = b.starts_at,
         ends_at = b.ends_at,
         reason = b.reason
    from jsonb_to_recordset(p_blocks) as b(
      id uuid, professional_user_id uuid, starts_at timestamptz, ends_at timestamptz, reason text,
      updated_at timestamptz)
   where a.id = b.id
     and a.organization_id = p_org
     and a.updated_at = b.updated_at
     and (p_series is null or a.series_id = p_series);
  get diagnostics v_count = row_count;

  if v_count <> v_asked then
    -- Na série, o que ficou de fora é o que a pessoa vê mas não pode mudar.
    if p_series is not null then
      raise exception using errcode = '23514', message = 'series_partial';
    end if;
    raise exception using errcode = 'P0002', message = 'block_changed';
  end if;
  return v_count;
end;
$$;

revoke all on function public.update_agenda_blocks(uuid, jsonb, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.update_agenda_blocks(uuid, jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Apagar a série: tudo ou nada. security invoker: a RLS de quem chama decide o que sai, e a
-- contagem diz se saiu tudo.
-- ---------------------------------------------------------------------------
create function public.delete_agenda_series(p_org uuid, p_series uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_size integer;
begin
  v_size := app.agenda_series_size(p_org, p_series);

  delete from public.agenda_blocks a
   where a.organization_id = p_org and a.series_id = p_series;
  get diagnostics v_count = row_count;

  if v_count <> v_size then
    raise exception using errcode = '23514', message = 'series_partial';
  end if;
  if v_count = 0 then
    raise exception using errcode = 'P0002', message = 'block_changed';
  end if;
  return v_count;
end;
$$;

revoke all on function public.delete_agenda_series(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.delete_agenda_series(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- A situação do pagamento da venda, num lugar só. Chamada de dentro de funções que já conferiram
-- quem pergunta; não é chamável pela sessão.
-- ---------------------------------------------------------------------------
create or replace function app.sale_payment_status(p_org uuid, p_sale_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when s.cancelled_at is not null then 'cancelled'
           when e.pending = 0 and (s.payment_mode = 'per_session' or e.paid > 0) then 'paid'
           when e.pending = 0 then 'no_charge'
           else 'open'
         end
    from public.sales s
   cross join lateral (
     select count(*) filter (where f.status = 'pending') as pending,
            count(*) filter (where f.status = 'paid') as paid
       from public.finance_entries f
      where f.organization_id = s.organization_id and f.sale_id = s.id
   ) e
   where s.organization_id = p_org and s.id = p_sale_id
$$;

revoke all on function app.sale_payment_status(uuid, uuid)
  from public, anon, authenticated, service_role;

-- A lista do mês passa a usar a função (o resto é igual à 20261208000500).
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

revoke all on function public.sales_month(uuid, date, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.sales_month(uuid, date, text, text) to authenticated;
