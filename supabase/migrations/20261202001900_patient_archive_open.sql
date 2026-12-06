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

-- Desmarca todos os atendimentos em aberto e arquiva, numa só transação. Invoker: valem as regras
-- de quem pede; se houver atendimento que a pessoa não pode desmarcar, a trava acima desfaz tudo.
-- `p_expected` é a quantidade que a pessoa confirmou: se mudou nesse meio tempo, nada é desmarcado.
create function public.archive_patient_cancelling(
  p_org uuid, p_patient_id uuid, p_seen timestamptz, p_expected integer, p_reason text
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.appointments
     set status = 'cancelled', status_reason = left(p_reason, 200)
   where organization_id = p_org and patient_id = p_patient_id and status = 'scheduled';
  get diagnostics v_count = row_count;
  if v_count is distinct from p_expected then
    raise exception using errcode = '23514', message = 'patient_open_changed';
  end if;
  update public.patients
     set archived_at = now()
   where organization_id = p_org and id = p_patient_id and archived_at is null
     and updated_at = p_seen;
  if not found then
    raise exception using errcode = '23514', message = 'patient_changed';
  end if;
  return v_count;
end;
$$;

revoke all on function public.archive_patient_cancelling(uuid, uuid, timestamptz, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.archive_patient_cancelling(uuid, uuid, timestamptz, integer, text)
  to authenticated;

-- O outro lado da trava: paciente arquivado não ganha atendimento nem reabre um desmarcado.
-- O `for share` espera um arquivamento em andamento (e o faz esperar), fechando a corrida.
create function app.appointments_block_archived_patient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_archived timestamptz;
begin
  if new.status <> 'scheduled' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'scheduled' and new.patient_id = old.patient_id then
    return new;
  end if;
  -- Quem não pode gravar é recusado pelas outras regras, sem saber se o paciente foi arquivado.
  if auth.uid() is not null
     and (new.organization_id not in (select app.user_org_ids())
          or not app.appointment_write_covered(tg_op, old, new)) then
    return new;
  end if;
  select p.archived_at into v_archived
    from public.patients p
   where p.organization_id = new.organization_id and p.id = new.patient_id
     for share;
  if v_archived is not null then
    raise exception using errcode = '23514', message = 'patient_archived';
  end if;
  return new;
end;
$$;

revoke all on function app.appointments_block_archived_patient()
  from public, anon, authenticated, service_role;

-- Pela ordem alfabética roda depois da permissão e da regra de paciente visível.
create trigger appointments_patient_visible_archived
  before insert or update on public.appointments
  for each row execute function app.appointments_block_archived_patient();
