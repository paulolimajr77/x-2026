-- Tarefa 1.48 (ORDENS 43 a 46): horário bloqueado, fora do horário da clínica e dia fechado recusam.
--
--  - app.check_appointment_slot: ao lado da trava do horário do profissional (1.45), com a mesma
--    dispensa (app.appointment_write_covered). Só confere quando muda hora, duração ou profissional:
--    atendimento antigo fora da regra continua editável.
--  - Feriado e profissional ocupado não entram no banco: só avisam na tela.
--  - Clínica sem nenhuma linha em business_hours não é recusada (ninguém configurou).
--  - Quem tem horário próprio segue só o dele nos dias em que a clínica abre (a 1.45 confere).
--  - Atendimento e bloqueio do mesmo profissional esperam um pelo outro (advisory lock).

create or replace function app.lock_professional_slot(p_org uuid, p_user uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('appointment_professional:' || p_org::text || ':' || p_user::text, 0));
$$;

revoke all on function app.lock_professional_slot(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function app.check_appointment_slot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_ends timestamptz;
  v_start timestamp;
  v_end timestamp;
  v_day public.business_hours%rowtype;
begin
  if tg_op = 'UPDATE'
     and new.starts_at is not distinct from old.starts_at
     and new.duration_min is not distinct from old.duration_min
     and new.professional_user_id is not distinct from old.professional_user_id then
    return new;
  end if;

  -- Vale também para desmarcado: movê-lo e reabrir depois furaria a regra.
  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  perform app.lock_professional_slot(new.organization_id, new.professional_user_id);

  -- ends_at é coluna gerada: ainda vazia no gatilho "before".
  v_ends := new.starts_at + make_interval(mins => new.duration_min);

  if exists (select 1 from public.business_hours h where h.organization_id = new.organization_id) then
    select o.timezone into v_tz from public.organizations o where o.id = new.organization_id;
    v_start := new.starts_at at time zone v_tz;
    v_end := v_ends at time zone v_tz;
    select * into v_day from public.business_hours h
     where h.organization_id = new.organization_id
       and h.weekday = extract(isodow from v_start)::smallint;
    if v_day.is_open is not true then
      raise exception using errcode = '23514', message = 'clinic_closed_day';
    end if;
    if not exists (select 1 from public.professional_schedules s
                    where s.organization_id = new.organization_id
                      and s.user_id = new.professional_user_id)
       and (v_start::date <> v_end::date
            or v_start::time < v_day.opens_at or v_end::time > v_day.closes_at) then
      raise exception using errcode = '23514', message = 'outside_clinic_hours';
    end if;
  end if;

  if exists (select 1 from public.agenda_blocks b
              where b.organization_id = new.organization_id
                and b.professional_user_id = new.professional_user_id
                and b.starts_at < v_ends and b.ends_at > new.starts_at) then
    raise exception using errcode = '23514', message = 'slot_blocked';
  end if;

  return new;
end;
$$;

revoke all on function app.check_appointment_slot() from public, anon, authenticated, service_role;

create trigger appointments_slot
  before insert or update of starts_at, duration_min, professional_user_id on public.appointments
  for each row execute function app.check_appointment_slot();

-- security definer: authenticated não executa app.lock_professional_slot.
create or replace function app.lock_agenda_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.lock_professional_slot(new.organization_id, new.professional_user_id);
  return new;
end;
$$;

revoke all on function app.lock_agenda_block() from public, anon, authenticated, service_role;

create trigger agenda_blocks_slot_lock
  before insert or update on public.agenda_blocks
  for each row execute function app.lock_agenda_block();
