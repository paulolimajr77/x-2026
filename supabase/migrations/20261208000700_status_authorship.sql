-- 1.26b: de que origem veio a troca de situação (pessoa, agente, assistente), ao lado de quem e
-- quando. As três colunas são escritas só pelo banco; o que a sessão mandar é ignorado. Linhas
-- antigas ficam sem origem.
alter table public.appointments
  add column status_changed_origin text
    constraint appointments_status_changed_origin
    check (status_changed_origin is null or app.is_audit_origin(status_changed_origin));

create or replace function app.appointments_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor record;
  v_by uuid := auth.uid();
begin
  new.ends_at := new.starts_at + make_interval(mins => new.duration_min);
  select * into v_actor from app.write_actor();
  -- Sem pessoa logada: o assistente grava em nome de quem confirmou; o agente, de ninguém.
  if v_by is null and v_actor.origin = 'assistant' then
    v_by := v_actor.confirmed_by;
  end if;

  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
      new.created_at := now();
      new.updated_at := now();
    end if;
    if auth.uid() is not null or v_actor.origin in ('ai_agent', 'assistant') then
      new.status_changed_at := case when new.status <> 'scheduled' then now() end;
      new.status_changed_by := case when new.status <> 'scheduled' then v_by end;
      new.status_changed_origin := case when new.status <> 'scheduled' then v_actor.origin end;
    end if;
  elsif new.status is distinct from old.status then
    new.status_changed_at := now();
    new.status_changed_by := v_by;
    new.status_changed_origin := v_actor.origin;
  elsif auth.uid() is not null then
    new.status_changed_at := old.status_changed_at;
    new.status_changed_by := old.status_changed_by;
    new.status_changed_origin := old.status_changed_origin;
  end if;

  return new;
end;
$$;

revoke all on function app.appointments_before_write() from public, anon, authenticated, service_role;

-- A coluna nova acompanha a situação: sem isto, quem só muda a situação seria barrado como editor.
create or replace function app.guard_appointment_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_status_changes boolean;
  v_other_changes boolean := false;
  v_old_professional uuid;
  v_level text;
  v_scope text;
  -- Colunas que acompanham a situação ou que o próprio banco calcula.
  v_ignored text[] := array['status', 'status_changed_at', 'status_changed_by', 'status_changed_origin', 'updated_at', 'ends_at'];
begin
  if app.is_trusted_db_role() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_org := new.organization_id;
    v_status_changes := new.status <> 'scheduled';
    v_old_professional := new.professional_user_id;
  else
    v_org := old.organization_id;
    if new.patient_id is distinct from old.patient_id then
      raise exception using errcode = '23514', message = 'patient_locked';
    end if;
    v_status_changes := new.status is distinct from old.status;
    v_old_professional := old.professional_user_id;
    -- O motivo acompanha a mudança de situação; sozinho, é edição.
    if v_status_changes then
      v_ignored := v_ignored || 'status_reason'::text;
    end if;
    v_other_changes := (to_jsonb(new) - v_ignored) is distinct from (to_jsonb(old) - v_ignored);
  end if;

  if v_status_changes then
    v_level := app.permission_level(v_org, 'agenda.change_status');
    if v_level = 'via_record' then
      raise exception using errcode = '42501', message = 'status_via_record';
    end if;
    v_scope := app.permission_scope(v_org, 'agenda.change_status');
    if v_level is distinct from 'free'
       or (v_scope is distinct from 'team'
           and (v_old_professional is distinct from auth.uid()
                or new.professional_user_id is distinct from auth.uid())) then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
  end if;

  if v_other_changes then
    v_scope := app.permission_scope(v_org, 'agenda.edit');
    if v_scope is null
       or (v_scope <> 'team'
           and (v_old_professional is distinct from auth.uid()
                or new.professional_user_id is distinct from auth.uid())) then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function app.guard_appointment_update() from public, anon, authenticated, service_role;

create or replace function app.appointment_write_covered(
  p_op text, p_old public.appointments, p_new public.appointments
)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_status_changes boolean;
  v_other_changes boolean;
  v_edit boolean;
  v_status boolean;
  v_ignored text[] := array['status', 'status_changed_at', 'status_changed_by', 'status_changed_origin', 'updated_at', 'ends_at'];
  v_scope text;
begin
  if app.is_trusted_db_role() then
    return true;
  end if;

  if p_op = 'INSERT' then
    v_scope := app.permission_scope(p_new.organization_id, 'agenda.create');
    return coalesce(
      v_scope = 'team' or (v_scope = 'own' and p_new.professional_user_id = auth.uid()), false);
  end if;

  -- Ninguém muda um atendimento de clínica.
  if p_new.organization_id is distinct from p_old.organization_id then
    return false;
  end if;

  v_scope := app.permission_scope(p_old.organization_id, 'agenda.edit');
  v_edit := coalesce(
    v_scope = 'team'
    or (v_scope = 'own' and p_old.professional_user_id = auth.uid()
        and p_new.professional_user_id = auth.uid()), false);
  v_scope := app.permission_scope(p_old.organization_id, 'agenda.change_status');
  v_status := coalesce(
    v_scope = 'team'
    or (v_scope = 'own' and p_old.professional_user_id = auth.uid()
        and p_new.professional_user_id = auth.uid()), false);

  v_status_changes := p_new.status is distinct from p_old.status;
  if v_status_changes then
    v_ignored := v_ignored || 'status_reason'::text;
  end if;
  v_other_changes := (to_jsonb(p_new) - v_ignored) is distinct from (to_jsonb(p_old) - v_ignored);

  if not v_status_changes and not v_other_changes then
    return v_edit or v_status;
  end if;
  return (not v_status_changes or v_status) and (not v_other_changes or v_edit);
end;
$$;

revoke all on function app.appointment_write_covered(text, public.appointments, public.appointments)
  from public, anon, authenticated, service_role;
