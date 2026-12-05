-- Paciente com atendimento em aberto (agendado) não pode ser arquivado (regra do dono, 05/12/2026).
create function app.patients_block_archive_open()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Definer: conta também os atendimentos que quem arquiva não enxerga.
  if new.archived_at is not null and old.archived_at is null
     and new.organization_id in (select app.user_org_ids())
     and exists (
       select 1 from public.appointments a
        where a.organization_id = new.organization_id
          and a.patient_id = new.id
          and a.status = 'scheduled'
     ) then
    raise exception using errcode = '23514', message = 'patient_has_open_appointments';
  end if;
  return new;
end;
$$;

revoke all on function app.patients_block_archive_open() from public, anon, authenticated, service_role;

create trigger patients_block_archive_open
  before update of archived_at on public.patients
  for each row execute function app.patients_block_archive_open();
