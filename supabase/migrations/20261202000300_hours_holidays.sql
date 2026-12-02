-- Horários e feriados (tarefa 1.3).
--
--  - public.business_hours: um intervalo por dia da semana (ISO 1 = segunda ... 7 = domingo),
--    por clínica. As 7 linhas nascem com a clínica (app.seed_clinic_defaults); o app só
--    atualiza, por quem tem clinic_settings.hours_edit.
--  - public.org_settings: uma linha por clínica, com marcos de configuração. Sem escrita
--    direta: hours_confirmed_at só muda por public.confirm_business_hours.
--  - public.clinic_holidays: o que a clínica mudou no calendário do país:
--      national_off  = tirou um feriado nacional (holiday_key = key de lib/country)
--      suggested_on  = ligou um feriado sugerido (holiday_key)
--      custom        = feriado próprio (name, month, day)
--    Criar custom/suggested_on exige holidays_create; tirar um nacional (criar national_off)
--    exige holidays_delete; apagar custom/suggested_on exige holidays_delete; devolver um
--    nacional (apagar national_off) exige holidays_create.
--  - app.seed_clinic_defaults: refeita COMPLETA (parte da 1.1 + a desta tarefa).

-- ---------------------------------------------------------------------------
-- Horário de funcionamento
-- ---------------------------------------------------------------------------
create table public.business_hours (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  weekday smallint not null check (weekday between 1 and 7),
  is_open boolean not null default false,
  opens_at time,
  closes_at time,
  primary key (organization_id, weekday),
  -- Dia aberto tem início e fim, e o fim vem depois do início (um intervalo por dia).
  check (not is_open or (opens_at is not null and closes_at is not null and closes_at > opens_at))
);

comment on table public.business_hours is
  'Horário de funcionamento da clínica: um intervalo por dia da semana (ISO, 1 = segunda).';

create trigger zz_guard_immutable_keys
  before update on public.business_hours
  for each row execute function app.guard_immutable_keys('organization_id', 'weekday');

select app.enable_audit('public.business_hours');

revoke all on table public.business_hours from public, anon, authenticated, service_role;
grant select, update on table public.business_hours to authenticated;
grant select on table public.business_hours to service_role;

alter table public.business_hours enable row level security;

create policy business_hours_select_member
  on public.business_hours for select to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy business_hours_update_editor
  on public.business_hours for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.hours_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.hours_edit'));

-- ---------------------------------------------------------------------------
-- Marcos de configuração da clínica
-- ---------------------------------------------------------------------------
create table public.org_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  hours_confirmed_at timestamptz,
  import_skipped_at timestamptz
);

comment on table public.org_settings is
  'Marcos de configuração da clínica (uma linha por clínica). Sem escrita direta do app.';

create trigger zz_guard_immutable_keys
  before update on public.org_settings
  for each row execute function app.guard_immutable_keys('organization_id');

select app.enable_audit('public.org_settings');

revoke all on table public.org_settings from public, anon, authenticated, service_role;
grant select on table public.org_settings to authenticated, service_role;

alter table public.org_settings enable row level security;

create policy org_settings_select_member
  on public.org_settings for select to authenticated
  using (organization_id in (select app.user_org_ids()));

-- ---------------------------------------------------------------------------
-- Confirmar os horários (some a barra "Confirmar horários")
-- ---------------------------------------------------------------------------
create or replace function public.confirm_business_hours(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null
     or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'clinic_settings.hours_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  insert into public.org_settings (organization_id, hours_confirmed_at)
  values (p_org, now())
  on conflict (organization_id) do update set hours_confirmed_at = excluded.hours_confirmed_at;
end;
$$;

revoke all on function public.confirm_business_hours(uuid) from public, anon, authenticated, service_role;
grant execute on function public.confirm_business_hours(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Feriados da clínica
-- ---------------------------------------------------------------------------
create table public.clinic_holidays (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('national_off', 'suggested_on', 'custom')),
  holiday_key text check (length(holiday_key) between 1 and 60),
  name text check (length(btrim(name)) between 1 and 60),
  month smallint check (month between 1 and 12),
  day smallint check (day between 1 and 31),
  unique (id, organization_id),
  unique (organization_id, kind, holiday_key),
  -- national_off e suggested_on: só a chave. custom: nome, mês e dia (sem chave).
  check (
    (kind = 'custom' and holiday_key is null and name is not null
       and month is not null and day is not null)
    or (kind <> 'custom' and holiday_key is not null and name is null
          and month is null and day is null)
  ),
  -- Dia existe no mês (29/02 aceito; 30/02 e 31/04 não).
  check (kind <> 'custom'
         or day <= (array[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[month])
);

comment on table public.clinic_holidays is
  'Ajustes da clínica no calendário de feriados do país: tirar nacional, ligar sugerido, feriado próprio.';

-- Dois feriados próprios no mesmo dia seriam ruído na lista.
create unique index clinic_holidays_custom_day_uq
  on public.clinic_holidays (organization_id, month, day) where kind = 'custom';

create trigger zz_guard_immutable_keys
  before update on public.clinic_holidays
  for each row execute function app.guard_immutable_keys('id', 'organization_id');

select app.enable_audit('public.clinic_holidays');

revoke all on table public.clinic_holidays from public, anon, authenticated, service_role;
grant select, insert, delete on table public.clinic_holidays to authenticated;
grant select on table public.clinic_holidays to service_role;

alter table public.clinic_holidays enable row level security;

create policy clinic_holidays_select_member
  on public.clinic_holidays for select to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy clinic_holidays_insert
  on public.clinic_holidays for insert to authenticated
  with check (
    organization_id in (select app.user_org_ids())
    and app.has_permission(
      organization_id,
      case when kind = 'national_off' then 'clinic_settings.holidays_delete'
           else 'clinic_settings.holidays_create' end
    )
  );

create policy clinic_holidays_delete
  on public.clinic_holidays for delete to authenticated
  using (
    organization_id in (select app.user_org_ids())
    and app.has_permission(
      organization_id,
      case when kind = 'national_off' then 'clinic_settings.holidays_create'
           else 'clinic_settings.holidays_delete' end
    )
  );

-- ---------------------------------------------------------------------------
-- Padrões semeados por clínica (parte da 1.1 + horários e marcos desta tarefa).
-- Segunda a sexta 08:00-18:00; sábado e domingo fechados. Idempotente.
-- ---------------------------------------------------------------------------
create or replace function app.seed_clinic_defaults(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  -- 1.1: dados da clínica
  insert into public.clinic_profiles (organization_id) values (p_org)
  on conflict do nothing;

  -- 1.3: horários e marcos de configuração
  insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
  select p_org, d, d <= 5,
         case when d <= 5 then time '08:00' end,
         case when d <= 5 then time '18:00' end
    from generate_series(1, 7) as d
  on conflict do nothing;

  insert into public.org_settings (organization_id) values (p_org)
  on conflict do nothing;
end;
$$;

revoke all on function app.seed_clinic_defaults(uuid) from public, anon, authenticated, service_role;

-- Retroativo e idempotente.
select app.seed_clinic_defaults(id) from public.organizations;
