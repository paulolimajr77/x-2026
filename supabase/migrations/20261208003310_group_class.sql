-- 1.18 Aula em grupo: serviço de aula em grupo exige sala em todo atendimento que ocupa vaga
-- (Agendado e Realizado, como a lotação). A lotação da turma continua sendo a da sala
-- (app.check_room_capacity) e as vagas do painel vêm de public.room_occupancy; por isso não há
-- public.group_sessions.
-- security definer: quem só agenda (sem services.view) também precisa ser barrado. O serviço é
-- lido com organization_id da linha (serviço de outra clínica não é visto: vale a chave estrangeira).
create or replace function app.check_group_requires_room()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.room_id is not null or new.status not in ('scheduled', 'done') then
    return new;
  end if;

  -- Nada relevante mudou (ex.: observação de atendimento antigo sem sala).
  if tg_op = 'UPDATE'
     and old.status in ('scheduled', 'done')
     and new.room_id is not distinct from old.room_id
     and new.service_id = old.service_id then
    return new;
  end if;

  if exists (
    select 1 from public.services s
     where s.id = new.service_id
       and s.organization_id = new.organization_id
       and s.is_group_class
  ) then
    raise exception using errcode = '23514', message = 'group_requires_room';
  end if;

  return new;
end;
$$;

revoke all on function app.check_group_requires_room() from public, anon, authenticated, service_role;

-- Ordem alfabética: depois de appointments_before_write, antes de appointments_guard_update.
create trigger appointments_group_requires_room
  before insert or update on public.appointments
  for each row execute function app.check_group_requires_room();
