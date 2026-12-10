-- 1.42-h/l: marcações em lote e serviço do atendimento Realizado.
--  - public.bulk_update_appointments: desmarcar, excluir ou trocar hora/profissional/sala de várias
--    marcações Agendadas e futuras, tudo ou nada. security invoker: a RLS de quem chama decide o que
--    vê e muda; os gatilhos de hoje (preço, sala, cobrança paga, saldo, auditoria) valem linha a linha.
--  - app.appointments_done_service_locked: atendimento Realizado não troca de serviço.

-- ---------------------------------------------------------------------------
-- Realizado não troca de serviço (qualquer perfil, qualquer caminho).
-- ---------------------------------------------------------------------------
create function app.appointments_done_service_locked()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'done' and new.service_id is distinct from old.service_id then
    raise exception using errcode = '23514', message = 'done_service_locked';
  end if;
  return new;
end;
$$;

revoke all on function app.appointments_done_service_locked()
  from public, anon, authenticated, service_role;

create trigger appointments_done_service_locked
  before update of service_id on public.appointments
  for each row execute function app.appointments_done_service_locked();

-- ---------------------------------------------------------------------------
-- Lote. p_items: [{ "id", "seen_updated_at" }], de 1 a 1.000.
-- ---------------------------------------------------------------------------
create function public.bulk_update_appointments(
  p_org uuid,
  p_items jsonb,
  p_action text,
  p_reason_id uuid default null,
  p_reason_note text default null,
  p_time text default null,
  p_professional uuid default null,
  p_room uuid default null
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_asked integer;
  v_found integer;
  v_count integer;
  v_tz text;
  v_time time;
begin
  if p_action is null or p_action not in ('cancel', 'delete', 'shift') then
    raise exception using errcode = '22023', message = 'invalid_action';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception using errcode = '22023', message = 'invalid_items';
  end if;
  v_asked := jsonb_array_length(p_items);
  if v_asked > 1000 then
    raise exception using errcode = '22023', message = 'too_many_items';
  end if;

  if p_action = 'shift' then
    if p_time is null and p_professional is null and p_room is null then
      raise exception using errcode = '22023', message = 'nothing_to_shift';
    end if;
    if p_time is not null then
      if p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception using errcode = '22023', message = 'invalid_time';
      end if;
      v_time := p_time::time;
    end if;
  end if;

  -- Antes de gravar (depois, as linhas já teriam a versão nova): toda linha existe, é desta clínica,
  -- o perfil a enxerga, não mudou desde que a tela a viu e segue Agendada e futura.
  select count(*) into v_found
    from jsonb_to_recordset(p_items) as i(id uuid)
    join public.appointments a on a.id = i.id and a.organization_id = p_org;
  if v_found <> v_asked or (select count(distinct i.id) from jsonb_to_recordset(p_items) as i(id uuid)) <> v_asked then
    raise exception using errcode = '22023', message = 'appointment_not_found';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(p_items) as i(id uuid, seen_updated_at timestamptz)
      join public.appointments a on a.id = i.id and a.organization_id = p_org
     where a.updated_at is distinct from i.seen_updated_at
  ) then
    raise exception using errcode = '22023', message = 'appointment_changed';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(p_items) as i(id uuid)
      join public.appointments a on a.id = i.id and a.organization_id = p_org
     where a.status <> 'scheduled' or a.starts_at <= now()
  ) then
    raise exception using errcode = '23514', message = 'bulk_not_scheduled';
  end if;

  if p_action = 'cancel' then
    -- Motivo obrigatório e da clínica: regras da 1.27 no gatilho. A clínica desmarcou: a sessão não se perde.
    update public.appointments a
       set status = 'cancelled',
           status_reason_id = p_reason_id,
           status_reason = left(nullif(btrim(p_reason_note), ''), 200),
           cancel_requested_by = 'clinic'
      from jsonb_to_recordset(p_items) as i(id uuid, seen_updated_at timestamptz)
     where a.id = i.id and a.organization_id = p_org and a.updated_at = i.seen_updated_at;
  elsif p_action = 'delete' then
    delete from public.appointments a
     using jsonb_to_recordset(p_items) as i(id uuid, seen_updated_at timestamptz)
     where a.id = i.id and a.organization_id = p_org and a.updated_at = i.seen_updated_at;
  else
    select o.timezone into v_tz from public.organizations o where o.id = p_org;
    -- Mantém o dia local de cada marcação; a hora local acompanha a troca de horário de verão.
    update public.appointments a
       set starts_at = case when v_time is null then a.starts_at
                            else ((a.starts_at at time zone v_tz)::date + v_time) at time zone v_tz end,
           professional_user_id = coalesce(p_professional, a.professional_user_id),
           room_id = coalesce(p_room, a.room_id)
      from jsonb_to_recordset(p_items) as i(id uuid, seen_updated_at timestamptz)
     where a.id = i.id and a.organization_id = p_org and a.updated_at = i.seen_updated_at;
  end if;
  get diagnostics v_count = row_count;

  -- A RLS esconde em silêncio o que o perfil não pode mudar: menos linhas que o pedido = recusa tudo.
  if v_count <> v_asked then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return v_count;
end;
$$;

revoke all on function public.bulk_update_appointments(uuid, jsonb, text, uuid, text, text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.bulk_update_appointments(uuid, jsonb, text, uuid, text, text, uuid, uuid)
  to authenticated;
