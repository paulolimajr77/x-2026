-- Tarefa 1.45: horário de atendimento de cada profissional de saúde.
--
--  - public.professional_schedules: uma linha = o profissional tem horário próprio ligado. Sem a linha,
--    ele atende em qualquer hora. Com a linha e sem períodos, não atende em dia nenhum.
--  - public.professional_hours: os períodos (dia da semana ISO + início e fim, no fuso da clínica).
--  - Sem escrita direta: só public.save_professional_hours / public.clear_professional_hours
--    (clinic_settings.professional_hours_edit). Leitura: qualquer membro da clínica (RLS).
--  - app.fits_professional_hours: regra única "a marcação cabe no horário?".
--  - Gatilho appointments_professional_hours: recusa marcação fora do horário (papéis confiáveis também).
--    Só confere quando muda hora, duração ou profissional: atendimento antigo continua editável.

-- ---------------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------------
create table public.professional_schedules (
  organization_id uuid not null,
  user_id uuid not null,
  primary key (organization_id, user_id),
  -- Sem chave estrangeira para memberships: o teste 020 esvazia memberships e uma chave composta apontando
  -- para ela impede esse esvaziamento. Quem é profissional da clínica é conferido em save_professional_hours.
  foreign key (organization_id) references public.organizations (id) on delete cascade
);

comment on table public.professional_schedules is
  'Profissional com horário de atendimento próprio ligado. Sem a linha, atende em qualquer hora.';

create table public.professional_hours (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  weekday smallint not null check (weekday between 1 and 7),
  opens_at time not null,
  closes_at time not null,
  check (closes_at > opens_at),
  foreign key (organization_id, user_id)
    references public.professional_schedules (organization_id, user_id) on delete cascade
);

comment on table public.professional_hours is
  'Períodos de atendimento do profissional (dia ISO, 1 = segunda), na hora local da clínica.';

create index professional_hours_user_idx on public.professional_hours (organization_id, user_id);

create trigger zz_guard_immutable_keys
  before update on public.professional_schedules
  for each row execute function app.guard_immutable_keys('organization_id', 'user_id');
create trigger zz_guard_immutable_keys
  before update on public.professional_hours
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'user_id');

select app.enable_audit('public.professional_schedules');
select app.enable_audit('public.professional_hours');

revoke all on table public.professional_schedules from public, anon, authenticated, service_role;
revoke all on table public.professional_hours from public, anon, authenticated, service_role;
grant select on table public.professional_schedules to authenticated, service_role;
grant select on table public.professional_hours to authenticated, service_role;

alter table public.professional_schedules enable row level security;
alter table public.professional_hours enable row level security;

create policy professional_schedules_select_member
  on public.professional_schedules for select to authenticated
  using (organization_id in (select app.user_org_ids()));
create policy professional_hours_select_member
  on public.professional_hours for select to authenticated
  using (organization_id in (select app.user_org_ids()));

-- ---------------------------------------------------------------------------
-- Permissão nova: nenhum perfil recebe; o Administrador (protegido) já tem tudo
-- ---------------------------------------------------------------------------
insert into public.permission_catalog (key, area, label_key, depends_on, restricted, has_scope, levels, sort) values
  ('clinic_settings.professional_hours_edit', 'clinic_settings',
   'permissions.clinic_settings.professional_hours_edit', '{clinic_settings.team_view}', false, false, null, 102);

-- ---------------------------------------------------------------------------
-- Gravar e limpar. security definer porque ninguém escreve direto nas tabelas; a conferência de
-- clínica e de permissão é feita aqui, antes de qualquer escrita.
-- ---------------------------------------------------------------------------
create or replace function public.save_professional_hours(p_org uuid, p_user uuid, p_periods jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p jsonb;
  v_weekday smallint;
  v_opens time;
  v_closes time;
  v_time_re constant text := '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$';
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'clinic_settings.professional_hours_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if not exists (select 1 from public.memberships m
                  where m.organization_id = p_org and m.user_id = p_user
                    and m.status = 'active' and m.collaborator_type = 'health_professional') then
    raise exception using errcode = '22023', message = 'not_health_professional';
  end if;

  if p_periods is null or jsonb_typeof(p_periods) <> 'array' then
    raise exception using errcode = '22023', message = 'invalid_period';
  end if;

  for v_p in select e from jsonb_array_elements(p_periods) e loop
    if jsonb_typeof(v_p) <> 'object'
       or (v_p ->> 'weekday') is null or (v_p ->> 'weekday') !~ '^[1-7]$'
       or (v_p ->> 'opens') is null or (v_p ->> 'opens') !~ v_time_re
       or (v_p ->> 'closes') is null or (v_p ->> 'closes') !~ v_time_re
       or (v_p ->> 'closes')::time <= (v_p ->> 'opens')::time then
      raise exception using errcode = '22023', message = 'invalid_period';
    end if;
  end loop;

  if exists (select 1 from jsonb_array_elements(p_periods) e
              group by e ->> 'weekday' having count(*) > 8) then
    raise exception using errcode = '22023', message = 'too_many_periods';
  end if;

  -- Sobreposição ou encosto (fim de um = início do outro) no mesmo dia.
  if exists (
    select 1
      from jsonb_array_elements(p_periods) with ordinality a(e, i)
      join jsonb_array_elements(p_periods) with ordinality b(e, i)
        on a.i < b.i and a.e ->> 'weekday' = b.e ->> 'weekday'
       and (a.e ->> 'opens')::time <= (b.e ->> 'closes')::time
       and (b.e ->> 'opens')::time <= (a.e ->> 'closes')::time
  ) then
    raise exception using errcode = '22023', message = 'periods_overlap';
  end if;

  insert into public.professional_schedules (organization_id, user_id)
  values (p_org, p_user)
  on conflict do nothing;

  delete from public.professional_hours h where h.organization_id = p_org and h.user_id = p_user;

  for v_p in select e from jsonb_array_elements(p_periods) e loop
    v_weekday := (v_p ->> 'weekday')::smallint;
    v_opens := (v_p ->> 'opens')::time;
    v_closes := (v_p ->> 'closes')::time;
    insert into public.professional_hours (organization_id, user_id, weekday, opens_at, closes_at)
    values (p_org, p_user, v_weekday, v_opens, v_closes);
  end loop;
end;
$$;

revoke all on function public.save_professional_hours(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_professional_hours(uuid, uuid, jsonb) to authenticated;

create or replace function public.clear_professional_hours(p_org uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'clinic_settings.professional_hours_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  -- Os períodos saem junto (chave estrangeira em cascata).
  delete from public.professional_schedules s where s.organization_id = p_org and s.user_id = p_user;
end;
$$;

revoke all on function public.clear_professional_hours(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.clear_professional_hours(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Regra única: a marcação cabe no horário do profissional? Sem horário próprio, cabe sempre.
-- Compara em hora local da clínica; início e fim têm de cair no mesmo dia local e dentro de um período.
-- ---------------------------------------------------------------------------
create or replace function app.fits_professional_hours(
  p_org uuid, p_user uuid, p_starts timestamptz, p_ends timestamptz
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_start timestamp;
  v_end timestamp;
begin
  if not exists (select 1 from public.professional_schedules s
                  where s.organization_id = p_org and s.user_id = p_user) then
    return true;
  end if;

  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_start := p_starts at time zone v_tz;
  v_end := p_ends at time zone v_tz;
  if v_start::date <> v_end::date then
    return false;
  end if;

  return exists (select 1 from public.professional_hours h
                  where h.organization_id = p_org and h.user_id = p_user
                    and h.weekday = extract(isodow from v_start)::smallint
                    and h.opens_at <= v_start::time and h.closes_at >= v_end::time);
end;
$$;

revoke all on function app.fits_professional_hours(uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

create or replace function app.check_appointment_professional_hours()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.starts_at is not distinct from old.starts_at
     and new.duration_min is not distinct from old.duration_min
     and new.professional_user_id is not distinct from old.professional_user_id then
    return new;
  end if;

  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  if not app.fits_professional_hours(new.organization_id, new.professional_user_id, new.starts_at,
       new.starts_at + make_interval(mins => new.duration_min)) then
    raise exception using errcode = '23514', message = 'outside_professional_hours';
  end if;

  return new;
end;
$$;

revoke all on function app.check_appointment_professional_hours()
  from public, anon, authenticated, service_role;

create trigger appointments_professional_hours
  before insert or update of starts_at, duration_min, professional_user_id on public.appointments
  for each row execute function app.check_appointment_professional_hours();
