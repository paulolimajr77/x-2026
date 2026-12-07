-- Onda 1 / tarefas 1.13-b, 1.20-a (pacote terminado) e 1.20-a (saída dos planos acabando).
--
--  - app.return_queue_rows: a fila de retorno inteira, já recortada por profissional, chip e
--    busca; security definer com as MESMAS conferências da return_queue original (clínica ativa
--    de quem chama, patients.view e ao alcance "só os meus" só os pacientes de
--    app.is_my_patient). Não é chamável pelo app.
--  - public.return_queue: 50 por página (p_limit/p_offset), total_count da fila recortada e, por
--    linha, o pacote terminado (serviço e data da última sessão usada) quando a pessoa vê as
--    vendas (sales.view); senão os dois vêm nulos. Chip e busca são filtrados no banco para a
--    página ser do recorte inteiro, não só das linhas mostradas.
--  - public.return_queue_counts: as contagens dos chips, sempre sobre a fila inteira (respeita o
--    profissional, nunca a página nem o chip ligado).
--  - public.ending_sales: pacote todo usado sai da lista 60 dias depois da última sessão usada
--    (Realizado ou Falta), quando não há venda mais nova do mesmo serviço. 59 dias fica, 60 sai.
--    A validade dentro da janela não segura um pacote todo usado.
--
-- Nada de tabela nova nem de política nova. Nenhuma migration anterior foi editada.

-- ---------------------------------------------------------------------------
-- A fila inteira (uso interno das duas funções públicas)
-- ---------------------------------------------------------------------------
create function app.return_queue_rows(
  p_org uuid,
  p_professional uuid,
  p_chip text,
  p_query text
)
returns table (
  patient_id uuid,
  full_name text,
  phone_e164 text,
  last_visit_at timestamptz,
  days_since integer,
  bucket text,
  has_future_appointment boolean,
  last_professional_id uuid,
  next_contact_on date,
  last_contact_at timestamptz,
  ended_package_service text,
  ended_package_last_on date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_scope text;
  v_can_sales boolean;
  v_zone text;
  v_today date;
  v_query text;
  v_pattern text;
  v_phone text;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_chip is not null
     and p_chip not in ('queue', 'ended_package', '90_plus', '60_90', '30_60', '0_30', 'inactive') then
    raise exception using errcode = '22023', message = 'invalid_chip';
  end if;

  v_scope := app.permission_scope(p_org, 'patients.view');
  v_can_sales := app.has_permission(p_org, 'sales.view');
  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := (now() at time zone v_zone)::date;

  -- O que a pessoa digita é texto, não curinga; telefone vale só com dígitos.
  v_query := btrim(coalesce(p_query, ''));
  if v_query <> '' then
    if v_query ~ '^[0-9[:space:]()+.-]+$' and v_query ~ '[0-9]' then
      v_phone := regexp_replace(v_query, '[^0-9]', '', 'g');
    else
      v_pattern := '%' || translate(lower(
        replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_')),
        'áàâãäåéèêëíìîïóòôõöúùûüçñ',
        'aaaaaaeeeeiiiiooooouuuucn') || '%';
    end if;
  end if;

  return query
  with visits as (
    select
      p.id as id,
      p.full_name as name,
      p.phone_e164 as phone,
      p.status as status,
      p.next_contact_on as next_contact,
      lv.last_visit_at as last_visit_at,
      lv.professional as professional,
      ep.service as ended_service,
      ep.last_on as ended_last_on
      from public.patients p
      join lateral (
        select a.starts_at as last_visit_at, a.professional_user_id as professional
          from public.appointments a
         where a.organization_id = p_org
           and a.patient_id = p.id
           and a.status = 'done'
           and a.starts_at <= now()
         order by a.starts_at desc, a.id desc
         limit 1
      ) lv on true
      -- Pacote todo usado, última sessão há 60 dias ou mais e sem venda mais nova do serviço.
      -- Só é lido para quem vê as vendas; para os outros os dois campos ficam nulos.
      left join lateral (
        select sv.name as service,
               (u.last_used_at at time zone v_zone)::date as last_on
          from public.sales s
          join public.services sv
            on sv.id = s.service_id and sv.organization_id = s.organization_id
          join lateral (
            select max(a.starts_at) as last_used_at
              from public.appointments a
             where a.organization_id = s.organization_id
               and a.sale_id = s.id
               and a.status in ('done', 'no_show')
          ) u on true
         where v_can_sales
           and s.organization_id = p_org
           and s.patient_id = p.id
           and s.kind = 'package'
           and s.cancelled_at is null
           and u.last_used_at is not null
           and greatest(s.quantity - (
             select count(*)
               from public.appointments c
              where c.organization_id = p_org
                and c.sale_id = s.id
                and c.status in ('done', 'no_show')
           ), 0) = 0
           and v_today - (u.last_used_at at time zone v_zone)::date >= 60
           and not exists (
             select 1
               from public.sales n
              where n.organization_id = p_org
                and n.patient_id = s.patient_id
                and n.service_id = s.service_id
                and n.cancelled_at is null
                and (n.sold_on, n.id) > (s.sold_on, s.id)
           )
         order by u.last_used_at desc, s.sold_on desc, s.id desc
         limit 1
      ) ep on true
     where p.organization_id = p_org
       and p.archived_at is null
       and (v_scope = 'team' or app.is_my_patient(p_org, p.id))
  ),
  dated as (
    select v.*, (v_today - (v.last_visit_at at time zone v_zone)::date) as days
      from visits v
  ),
  shaped as (
    select
      d.*,
      case
        when d.status = 'inactive' then 'inactive'
        when d.days >= 90 then '90_plus'
        when d.days >= 60 then '60_90'
        when d.days >= 30 then '30_60'
        else '0_30'
      end as bucket_name
      from dated d
  )
  select
    s.id,
    s.name,
    s.phone,
    s.last_visit_at,
    s.days,
    s.bucket_name,
    exists (
      select 1
        from public.appointments f
       where f.organization_id = p_org
         and f.patient_id = s.id
         and f.status = 'scheduled'
         and f.starts_at > now()
    ),
    s.professional,
    s.next_contact,
    (
      select max(c.contacted_at)
        from public.patient_contact_logs c
       where c.organization_id = p_org
         and c.patient_id = s.id
    ),
    s.ended_service,
    s.ended_last_on
    from shaped s
   where (p_professional is null or s.professional = p_professional)
     and (
       p_chip is null
       or (p_chip = 'queue' and s.bucket_name in ('60_90', '90_plus'))
       or (p_chip = 'ended_package' and s.ended_service is not null)
       or (p_chip = s.bucket_name)
     )
     and (
       v_query = ''
       or (v_phone is not null
           and regexp_replace(coalesce(s.phone, ''), '[^0-9]', '', 'g') like '%' || v_phone || '%')
       or (v_phone is null
           and translate(lower(s.name),
               'áàâãäåéèêëíìîïóòôõöúùûüçñ',
               'aaaaaaeeeeiiiiooooouuuucn') like v_pattern)
     )
   order by s.days desc, s.name, s.id;
end;
$$;

comment on function app.return_queue_rows(uuid, uuid, text, text) is
  'Fila de retorno inteira, recortada por profissional, chip e busca; uso interno das funções públicas.';

revoke all on function app.return_queue_rows(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- A fila, agora paginada. Muda o retorno (total_count e o pacote terminado), então a função
-- antiga sai e a nova nasce com os mesmos grants explícitos.
-- ---------------------------------------------------------------------------
drop function if exists public.return_queue(uuid, uuid);

create function public.return_queue(
  p_org uuid,
  p_professional uuid default null,
  p_limit integer default 50,
  p_offset integer default 0,
  p_chip text default null,
  p_query text default null
)
returns table (
  patient_id uuid,
  full_name text,
  phone_e164 text,
  last_visit_at timestamptz,
  days_since integer,
  bucket text,
  has_future_appointment boolean,
  last_professional_id uuid,
  next_contact_on date,
  last_contact_at timestamptz,
  ended_package_service text,
  ended_package_last_on date,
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

  v_limit := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  return query
    select
      r.patient_id,
      r.full_name,
      r.phone_e164,
      r.last_visit_at,
      r.days_since,
      r.bucket,
      r.has_future_appointment,
      r.last_professional_id,
      r.next_contact_on,
      r.last_contact_at,
      r.ended_package_service,
      r.ended_package_last_on,
      count(*) over () as total_count
      from app.return_queue_rows(p_org, p_professional, p_chip, p_query) r
     order by r.days_since desc, r.full_name, r.patient_id
     limit v_limit
    offset v_offset;
end;
$$;

comment on function public.return_queue(uuid, uuid, integer, integer, text, text) is
  'Uma página da fila de retorno (50 por padrão) com o total da fila recortada e o pacote terminado de quem vê as vendas.';

revoke all on function public.return_queue(uuid, uuid, integer, integer, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.return_queue(uuid, uuid, integer, integer, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- As contagens dos chips: a fila inteira, nunca a página. Mesmas conferências da fila (a
-- função interna faz antes de ler qualquer tabela).
-- ---------------------------------------------------------------------------
create function public.return_queue_counts(p_org uuid, p_professional uuid default null)
returns table (
  queue integer,
  "90_plus" integer,
  "60_90" integer,
  "30_60" integer,
  "0_30" integer,
  inactive integer,
  ended_package integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select
      (count(*) filter (where r.bucket in ('60_90', '90_plus')))::integer,
      (count(*) filter (where r.bucket = '90_plus'))::integer,
      (count(*) filter (where r.bucket = '60_90'))::integer,
      (count(*) filter (where r.bucket = '30_60'))::integer,
      (count(*) filter (where r.bucket = '0_30'))::integer,
      (count(*) filter (where r.bucket = 'inactive'))::integer,
      (count(*) filter (where r.ended_package_service is not null))::integer
      from app.return_queue_rows(p_org, p_professional, null, null) r;
end;
$$;

comment on function public.return_queue_counts(uuid, uuid) is
  'Contagens dos chips da fila de retorno sobre a fila inteira, respeitando apenas o profissional.';

revoke all on function public.return_queue_counts(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.return_queue_counts(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Planos e pacotes acabando: o pacote todo usado sai 60 dias depois da última sessão usada
-- (Realizado ou Falta). O resto da regra é a mesma da 20261208000500.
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
      s.valid_until,
      u.last_used_at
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
    left join lateral (
      select max(a.starts_at) as last_used_at
      from public.appointments a
      where a.organization_id = s.organization_id
        and a.sale_id = s.id
        and a.status in ('done', 'no_show')
    ) u on true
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
      and not (
        s.kind = 'package'
        and greatest(s.quantity - coalesce(b.consumed, 0), 0) = 0
        and u.last_used_at is not null
        and v_today - (u.last_used_at at time zone v_zone)::date >= 60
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
  'Planos e pacotes na janela de 14 dias; pacote todo usado sai 60 dias depois da última sessão usada.';

revoke all on function public.ending_sales(uuid, date)
  from public, anon, authenticated, service_role;
grant execute on function public.ending_sales(uuid, date) to authenticated;
