-- Selos e indicadores da lista de pacientes (tarefa 1.37).
--
--  - public.patient_list ganha plan_kind e plan_quantity (tipo e quantidade vendida, da mesma
--    venda de plan_name; nulos sem patients.packages_view e sem venda válida).
--  - public.patient_list ganha needs_return (a mesma regra de antes) e has_overdue: existe receita
--    pendente do paciente, na clínica pedida, vencida antes de hoje no fuso dela. Sem
--    patients.finance_view naquela clínica, has_overdue é nulo em todas as linhas.
--  - Filtro novo 'upcoming': atendimento agendado com dia civil, no fuso da clínica, de hoje a
--    hoje + 30.
--  - public.patient_indicators ganha registered (todos os não arquivados) e with_upcoming.
--  - O tipo de retorno muda, por isso as três funções são apagadas e recriadas, com os mesmos
--    privilégios: public só para authenticated; app.patient_list_rows sem grant.
--  - app.patient_list_rows parte da versão de 20261208000600 (retorno = fila inteira).

drop function public.patient_list(uuid, text, text, int, int);
drop function public.patient_indicators(uuid);
drop function app.patient_list_rows(uuid, text, text);

-- ---------------------------------------------------------------------------
-- Base comum da lista. security definer porque os cartões precisam ver o mesmo conjunto que a
-- lista, inclusive para quem tem alcance "só os meus"; por isso NÃO tem grant e quem recusa é
-- public.patient_list / public.patient_indicators, que a chamam depois de conferir a permissão.
-- ---------------------------------------------------------------------------
create function app.patient_list_rows(p_org uuid, p_filter text, p_query text)
returns table (
  id uuid,
  full_name text,
  preferred_name text,
  phone_e164 text,
  email text,
  status text,
  last_visit_at timestamptz,
  has_appointments boolean,
  sessions_remaining integer,
  sessions_total integer,
  plan_name text,
  plan_sold_on date,
  plan_others integer,
  plan_kind text,
  plan_quantity integer,
  needs_return boolean,
  new_this_month boolean,
  has_overdue boolean,
  has_upcoming boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_scope text;
  v_packages boolean;
  v_finance boolean;
  v_zone text;
  v_today date;
  v_query text;
  v_pattern text;
  v_phone text;
begin
  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := (now() at time zone v_zone)::date;
  v_scope := app.permission_scope(p_org, 'patients.view');
  v_packages := app.has_permission(p_org, 'patients.packages_view');
  v_finance := app.has_permission(p_org, 'patients.finance_view');

  -- O que a pessoa digita é texto, não curinga; telefone vale só com dígitos.
  v_query := btrim(coalesce(p_query, ''));
  if v_query <> '' then
    if v_query ~ '^[0-9[:space:]()+.-]+$' and v_query ~ '[0-9]' then
      v_phone := regexp_replace(v_query, '[^0-9]', '', 'g');
    else
      v_pattern := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    end if;
  end if;

  return query
  with base as (
    select
      p.id,
      p.full_name,
      p.preferred_name,
      p.phone_e164,
      p.email,
      p.status,
      lv.last_visit_at,
      exists (
        select 1
          from public.appointments a
         where a.organization_id = p_org
           and a.patient_id = p.id
           and a.status <> 'cancelled'
      ) as has_appointments,
      (
        p.status = 'active'
        and lv.last_visit_at is not null
        and v_today - (lv.last_visit_at at time zone v_zone)::date >= 60
      ) as needs_return,
      app.in_clinic_month(p.created_at, now(), v_zone) as new_this_month,
      -- Sem a permissão a consulta nem acontece e o valor é nulo (não "false").
      case when v_finance then exists (
        select 1
          from public.finance_entries f
         where f.organization_id = p_org
           and f.patient_id = p.id
           and f.kind = 'income'
           and f.status = 'pending'
           and f.due_date < v_today
      ) end as has_overdue,
      exists (
        select 1
          from public.appointments a
         where a.organization_id = p_org
           and a.patient_id = p.id
           and a.status = 'scheduled'
           and (a.starts_at at time zone v_zone)::date between v_today and v_today + 30
      ) as has_upcoming,
      agg.sale_count,
      agg.total_qty,
      agg.remaining_qty,
      latest.plan_name,
      latest.plan_sold_on,
      latest.plan_kind,
      latest.plan_quantity
    from public.patients p
    left join lateral (
      select max(a.starts_at) as last_visit_at
        from public.appointments a
       where a.organization_id = p_org
         and a.patient_id = p.id
         and a.status = 'done'
         and a.starts_at <= now()
    ) lv on true
    left join lateral (
      select
        count(*)::integer as sale_count,
        coalesce(sum(s.quantity), 0)::integer as total_qty,
        coalesce(sum(greatest(s.quantity - (
          select count(*)
            from public.appointments a
           where a.organization_id = p_org
             and a.sale_id = s.id
             and a.status in ('done', 'no_show')
        ), 0)), 0)::integer as remaining_qty
        from public.sales s
       where s.organization_id = p_org
         and s.patient_id = p.id
         and s.cancelled_at is null
    ) agg on true
    left join lateral (
      select sv.name as plan_name, s.sold_on as plan_sold_on,
             s.kind as plan_kind, s.quantity::integer as plan_quantity
        from public.sales s
        join public.services sv
          on sv.id = s.service_id and sv.organization_id = p_org
       where s.organization_id = p_org
         and s.patient_id = p.id
         and s.cancelled_at is null
       order by s.sold_on desc, s.created_at desc, s.id desc
       limit 1
    ) latest on true
    where p.organization_id = p_org
      and p.archived_at is null
      and (v_scope = 'team' or app.is_my_patient(p_org, p.id))
      and (
        v_query = ''
        or (v_phone is not null and p.phone_e164 like '%' || v_phone || '%')
        or (v_phone is null
            and case
                  when position('@' in v_query) > 0 then p.email ilike v_pattern
                  else p.full_name ilike v_pattern
                end)
      )
  )
  select
    b.id,
    b.full_name,
    b.preferred_name,
    b.phone_e164,
    b.email,
    b.status,
    b.last_visit_at,
    b.has_appointments,
    case when v_packages and b.sale_count > 0 then b.remaining_qty end,
    case when v_packages and b.sale_count > 0 then b.total_qty end,
    case when v_packages and b.sale_count > 0 then b.plan_name end,
    case when v_packages and b.sale_count > 0 then b.plan_sold_on end,
    case when v_packages and b.sale_count > 0 then b.sale_count - 1 end,
    case when v_packages and b.sale_count > 0 then b.plan_kind end,
    case when v_packages and b.sale_count > 0 then b.plan_quantity end,
    b.needs_return,
    b.new_this_month,
    b.has_overdue,
    b.has_upcoming
    from base b
   -- Filtro nulo = a base inteira (os cartões contam todos de uma vez só).
   where p_filter is null
      or case p_filter
           when 'active' then b.status = 'active'
           when 'inactive' then b.status = 'inactive'
           when 'with_appointments' then b.has_appointments
           when 'without_appointments' then not b.has_appointments
           when 'need_return' then b.needs_return
           when 'new_this_month' then b.new_this_month
           when 'upcoming' then b.has_upcoming
           else false
         end;
end;
$$;

revoke all on function app.patient_list_rows(uuid, text, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Uma página da lista. O total é contado depois do filtro e da busca, antes do limite, e vai em
-- todas as linhas; quando o deslocamento passa do fim, não vem linha nenhuma.
-- ---------------------------------------------------------------------------
create function public.patient_list(
  p_org uuid, p_filter text, p_query text, p_limit int, p_offset int
)
returns table (
  id uuid,
  full_name text,
  preferred_name text,
  phone_e164 text,
  email text,
  status text,
  last_visit_at timestamptz,
  has_appointments boolean,
  sessions_remaining integer,
  sessions_total integer,
  plan_name text,
  plan_sold_on date,
  plan_others integer,
  plan_kind text,
  plan_quantity integer,
  needs_return boolean,
  has_overdue boolean,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit integer;
  v_offset integer;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_filter is null
     or p_filter not in ('active', 'inactive', 'with_appointments', 'without_appointments',
                         'need_return', 'new_this_month', 'upcoming') then
    raise exception using errcode = '22023', message = 'invalid_filter';
  end if;

  v_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  return query
    select
      b.id,
      b.full_name,
      b.preferred_name,
      b.phone_e164,
      b.email,
      b.status,
      b.last_visit_at,
      b.has_appointments,
      b.sessions_remaining,
      b.sessions_total,
      b.plan_name,
      b.plan_sold_on,
      b.plan_others,
      b.plan_kind,
      b.plan_quantity,
      b.needs_return,
      b.has_overdue,
      count(*) over ()
      from app.patient_list_rows(p_org, p_filter, p_query) b
     order by b.full_name, b.id
     limit v_limit offset v_offset;
end;
$$;

revoke all on function public.patient_list(uuid, text, text, int, int)
  from public, anon, authenticated, service_role;
grant execute on function public.patient_list(uuid, text, text, int, int) to authenticated;

-- ---------------------------------------------------------------------------
-- Os números dos cartões, numa leitura só, sobre a mesma base comum, para nunca divergir do
-- total_count de public.patient_list. Sempre devolve uma linha.
-- ---------------------------------------------------------------------------
create function public.patient_indicators(p_org uuid)
returns table (
  active integer,
  need_return integer,
  with_appointments integer,
  new_this_month integer,
  registered integer,
  with_upcoming integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select
      (count(*) filter (where b.status = 'active'))::integer,
      (count(*) filter (where b.needs_return))::integer,
      (count(*) filter (where b.has_appointments))::integer,
      (count(*) filter (where b.new_this_month))::integer,
      count(*)::integer,
      (count(*) filter (where b.has_upcoming))::integer
      from app.patient_list_rows(p_org, null, null) b;
end;
$$;

revoke all on function public.patient_indicators(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.patient_indicators(uuid) to authenticated;
