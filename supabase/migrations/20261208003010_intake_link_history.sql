-- Histórico do pedido de dados ao paciente (tarefa 1.38).
--
--  - patient_intake_links.channel ('whatsapp', 'copy' ou 'email'; nulo nas antigas), imutável.
--  - create_intake_link ganha o 4º argumento (canal); a versão de 3 parâmetros é apagada.
--  - public.patient_intake_history: os pedidos do paciente, mais novo primeiro, com a situação
--    calculada (filled, replaced, expired, open). Exige patients.edit e o alcance "só os meus".
--    Nunca devolve token nem hash.
--  - Filtro 'intake_pending' em public.patient_list (a ligação mais nova não foi preenchida;
--    exige patients.edit). Mesmos tipos de retorno de 20261208002200: create or replace.

alter table public.patient_intake_links
  add column channel text check (channel in ('whatsapp', 'copy', 'email'));

drop trigger zz_guard_immutable_keys on public.patient_intake_links;
create trigger zz_guard_immutable_keys
  before update on public.patient_intake_links
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'patient_id', 'token_sha256', 'expires_at', 'created_at', 'created_by',
    'channel');

-- ---------------------------------------------------------------------------
-- Criar com canal (revoga o aberto do paciente e cria o novo). Igual à de 20261208001720.
-- ---------------------------------------------------------------------------
drop function public.create_intake_link(uuid, uuid, text);

create function public.create_intake_link(
  p_org uuid, p_patient_id uuid, p_token_sha256 text, p_channel text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_view text;
  v_id uuid;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_token_sha256 is null or p_token_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;
  if p_channel is null or p_channel not in ('whatsapp', 'copy', 'email') then
    raise exception using errcode = '22023', message = 'invalid_channel';
  end if;

  v_view := app.permission_scope(p_org, 'patients.view');

  -- A trava na linha do paciente enfileira dois "criar" ao mesmo tempo.
  perform 1 from public.patients p
    where p.organization_id = p_org
      and p.id = p_patient_id
      and p.archived_at is null
      and (coalesce(v_view = 'team', false)
           or (coalesce(v_view = 'own', false) and app.is_my_patient(p_org, p.id)))
    for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'patient_not_found';
  end if;

  update public.patient_intake_links l
     set revoked_at = now()
   where l.organization_id = p_org
     and l.patient_id = p_patient_id
     and l.used_at is null
     and l.revoked_at is null;

  insert into public.patient_intake_links
    (organization_id, patient_id, token_sha256, expires_at, created_by, channel)
  values (p_org, p_patient_id, p_token_sha256, now() + interval '7 days', auth.uid(), p_channel)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.create_intake_link(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_intake_link(uuid, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Histórico. Situação: filled (used_at); replaced (cancelada antes de vencer, por um novo
-- pedido); expired (venceu, mesmo que depois outro pedido a tenha cancelada); open.
-- ---------------------------------------------------------------------------
create function public.patient_intake_history(p_org uuid, p_patient_id uuid)
returns table (
  id uuid,
  channel text,
  status text,
  created_at timestamptz,
  created_by_name text,
  used_at timestamptz,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_view text;
  v_team boolean := app.has_permission(p_org, 'clinic_settings.team_view');
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_view := app.permission_scope(p_org, 'patients.view');
  perform 1 from public.patients p
    where p.organization_id = p_org
      and p.id = p_patient_id
      and (coalesce(v_view = 'team', false)
           or (coalesce(v_view = 'own', false) and app.is_my_patient(p_org, p.id)));
  if not found then
    raise exception using errcode = 'P0002', message = 'patient_not_found';
  end if;

  return query
    select l.id,
           l.channel,
           case
             when l.used_at is not null then 'filled'
             when l.revoked_at is not null and l.revoked_at < l.expires_at then 'replaced'
             when l.expires_at <= now() then 'expired'
             else 'open'
           end,
           l.created_at,
           -- O mesmo nome que public.org_directory mostra (perfil, cadastro, parte do e-mail).
           coalesce(nullif(btrim(up.preferred_name), ''),
                    nullif(btrim(up.full_name), ''),
                    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                    nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                    -- a parte do e-mail só para quem vê a equipe ou é a própria pessoa (1.32-J2)
                    case when v_team or l.created_by = auth.uid()
                         then split_part(u.email::text, '@', 1) end),
           l.used_at,
           l.expires_at
      from public.patient_intake_links l
      left join public.user_profiles up on up.user_id = l.created_by
      left join auth.users u on u.id = l.created_by
     where l.organization_id = p_org
       and l.patient_id = p_patient_id
     order by l.created_at desc, l.id desc;
end;
$$;

revoke all on function public.patient_intake_history(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.patient_intake_history(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Lista de pacientes com o filtro 'intake_pending' (partindo de 20261208002200).
-- ---------------------------------------------------------------------------
create or replace function app.patient_list_rows(p_org uuid, p_filter text, p_query text)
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
           -- A ligação MAIS NOVA do paciente não foi preenchida; quem nunca teve pedido não entra.
           when 'intake_pending' then exists (
             select 1
               from (select l.used_at
                       from public.patient_intake_links l
                      where l.organization_id = p_org
                        and l.patient_id = b.id
                      order by l.created_at desc, l.id desc
                      limit 1) last_link
              where last_link.used_at is null)
           else false
         end;
end;
$$;


create or replace function public.patient_list(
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
                         'need_return', 'new_this_month', 'upcoming', 'intake_pending') then
    raise exception using errcode = '22023', message = 'invalid_filter';
  end if;
  -- Pedido de dados é de quem edita pacientes; quem só vê não filtra por ele.
  if p_filter = 'intake_pending' and not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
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


revoke all on function app.patient_list_rows(uuid, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.patient_list(uuid, text, text, int, int)
  from public, anon, authenticated, service_role;
grant execute on function public.patient_list(uuid, text, text, int, int) to authenticated;
