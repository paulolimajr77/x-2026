-- 1.11-fix: atendimento desmarcado de paciente excluído (arquivado) some da agenda.
-- Nada se apaga: a linha continua no banco e na ficha do paciente. Esta função diz à agenda
-- quais pacientes, entre os que ela está desenhando, estão arquivados.
-- Definer porque o escopo "só os meus" pode esconder a ficha; devolve só ids que a própria agenda
-- já mostra (têm atendimento na clínica) e só a quem é da clínica.
create function public.archived_patient_ids(p_org uuid, p_ids uuid[])
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select p.id
      from public.patients p
     where p.organization_id = p_org
       and p.id = any (p_ids)
       and p.archived_at is not null
       and exists (
         select 1 from public.appointments a
          where a.organization_id = p_org and a.patient_id = p.id
       );
end;
$$;

revoke all on function public.archived_patient_ids(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.archived_patient_ids(uuid, uuid[]) to authenticated;
