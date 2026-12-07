-- Motivo obrigatório em toda falta e desmarcação (1.27).
--
--  - public.appointment_status_reasons: a lista de motivos de cada clínica. Quem vê a agenda lê;
--    quem tem clinic_settings.hours_edit cria e edita. Não se apaga (o histórico aponta para ela).
--    O motivo de sistema ('patient_archived') não se escolhe nem se edita.
--  - appointments.status_reason_id: ao entrar em Falta ou Desmarcado o banco exige um motivo ativo
--    que valha para aquela situação ('status_reason_required' / 'status_reason_invalid'); ao voltar
--    para Agendado ou Realizado, limpa o motivo e a observação (status_reason).
--  - Linhas antigas ficam sem motivo e continuam editáveis.
--  - Só a manutenção direta no banco (sem pessoa, agente ou assistente) fica fora da exigência.
--
-- Na produção este arquivo roda depois do 000900: nada aqui depende da ordem entre os dois.

create table public.appointment_status_reasons (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  label text not null check (label = btrim(label) and length(label) between 1 and 60),
  applies_no_show boolean not null default false,
  applies_cancelled boolean not null default false,
  active boolean not null default true,
  sort integer not null default 0 check (sort between 0 and 9999),
  system_key text check (system_key in ('patient_archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  constraint appointment_status_reasons_applies check (applies_no_show or applies_cancelled)
);

create unique index appointment_status_reasons_label_unique
  on public.appointment_status_reasons (organization_id, lower(label)) where active;
create unique index appointment_status_reasons_system_unique
  on public.appointment_status_reasons (organization_id, system_key) where system_key is not null;
create index appointment_status_reasons_org_sort_idx
  on public.appointment_status_reasons (organization_id, sort);

comment on table public.appointment_status_reasons is
  'Motivos de falta e desmarcação da clínica. Arquiva-se (active = false), não se apaga.';

-- Até 30 motivos ativos por clínica, sem contar o de sistema. A trava por clínica evita que duas
-- gravações ao mesmo tempo passem do limite.
create or replace function app.appointment_status_reasons_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.active or new.system_key is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.active then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'appointment_status_reasons:' || new.organization_id::text, 0));
  if (select count(*) from public.appointment_status_reasons r
       where r.organization_id = new.organization_id and r.active and r.system_key is null
         and r.id <> new.id) >= 30 then
    raise exception using errcode = '23514', message = 'too_many_reasons';
  end if;
  return new;
end;
$$;

revoke all on function app.appointment_status_reasons_guard()
  from public, anon, authenticated, service_role;

create trigger appointment_status_reasons_guard
  before insert or update on public.appointment_status_reasons
  for each row execute function app.appointment_status_reasons_guard();

create trigger appointment_status_reasons_touch
  before update on public.appointment_status_reasons
  for each row execute function app.touch_updated_at();

create trigger zz_guard_immutable_keys
  before update on public.appointment_status_reasons
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'system_key', 'created_at');

select app.enable_audit('public.appointment_status_reasons');

revoke all on table public.appointment_status_reasons from public, anon, authenticated, service_role;
grant select, insert, update on table public.appointment_status_reasons to authenticated;
grant select on table public.appointment_status_reasons to service_role;

alter table public.appointment_status_reasons enable row level security;

-- Quem edita a lista também a lê, mesmo sem agenda (senão não conseguiria alterar linha nenhuma).
create policy appointment_status_reasons_select on public.appointment_status_reasons
  for select to authenticated
  using (organization_id in (select app.user_org_ids())
         and (app.has_permission(organization_id, 'agenda.view')
              or app.has_permission(organization_id, 'clinic_settings.hours_edit')));
create policy appointment_status_reasons_insert on public.appointment_status_reasons
  for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.hours_edit')
              and system_key is null);
create policy appointment_status_reasons_update on public.appointment_status_reasons
  for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.hours_edit')
         and system_key is null)
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.hours_edit')
              and system_key is null);

-- ---------------------------------------------------------------------------
-- Padrões: os 8 motivos e o de sistema. Só em clínica sem nenhum: semear de novo não devolve o que
-- a clínica renomeou.
-- ---------------------------------------------------------------------------
create or replace function app.seed_org_appointment_status_reasons(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.appointment_status_reasons r where r.organization_id = p_org) then
    return;
  end if;
  insert into public.appointment_status_reasons
    (organization_id, sort, label, applies_no_show, applies_cancelled, system_key)
  values
    (p_org, 1, 'Esqueceu', true, false, null),
    (p_org, 2, 'Não avisou / sem contato', true, false, null),
    (p_org, 3, 'Imprevisto pessoal ou familiar', true, true, null),
    (p_org, 4, 'Problema de saúde', true, true, null),
    (p_org, 5, 'Trabalho ou compromisso', true, true, null),
    (p_org, 6, 'Trânsito, transporte ou clima', true, true, null),
    (p_org, 7, 'Desistiu do tratamento', true, true, null),
    (p_org, 8, 'Outro', true, true, null),
    (p_org, 1000, 'Paciente excluído', false, true, 'patient_archived');
end;
$$;

revoke all on function app.seed_org_appointment_status_reasons(uuid)
  from public, anon, authenticated, service_role;

select app.seed_clinic_defaults(id) from public.organizations;

-- ---------------------------------------------------------------------------
-- O motivo no atendimento
-- ---------------------------------------------------------------------------
alter table public.appointments add column status_reason_id uuid;
alter table public.appointments
  add constraint appointments_status_reason_fk
  foreign key (status_reason_id, organization_id)
  references public.appointment_status_reasons (id, organization_id);

-- Pelo nome, roda depois da permissão (guard_update) e das regras de paciente. Definer: quem grava
-- nem sempre lê a lista; só consulta a clínica da própria linha, e só para quem é membro dela.
create or replace function app.appointments_status_reason()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason record;
  v_origin text;
begin
  if new.status in ('scheduled', 'done') then
    new.status_reason_id := null;
    new.status_reason := null;
    return new;
  end if;

  new.status_reason := nullif(btrim(new.status_reason), '');

  if tg_op = 'UPDATE' and new.status = old.status
     and new.status_reason_id is not distinct from old.status_reason_id then
    return new;
  end if;

  -- Manutenção direta no banco (migração, ajuste à mão): sem pessoa, agente nem assistente.
  select w.origin into v_origin from app.write_actor() w;
  if auth.uid() is null
     and coalesce(nullif(current_setting('role', true), 'none'), session_user::text)
         in ('postgres', 'supabase_admin')
     and v_origin is distinct from 'ai_agent' and v_origin is distinct from 'assistant' then
    return new;
  end if;
  -- Quem não é da clínica é recusado pelas outras regras, sem saber nada da lista.
  if auth.uid() is not null and new.organization_id not in (select app.user_org_ids()) then
    return new;
  end if;

  if new.status_reason_id is null then
    raise exception using errcode = '23514', message = 'status_reason_required';
  end if;
  select r.active, r.applies_no_show, r.applies_cancelled, r.system_key into v_reason
    from public.appointment_status_reasons r
   where r.id = new.status_reason_id and r.organization_id = new.organization_id;
  if not found
     or not v_reason.active
     or not (case new.status when 'no_show' then v_reason.applies_no_show
                             else v_reason.applies_cancelled end)
     -- O de sistema só vale dentro da exclusão do próprio paciente.
     or (v_reason.system_key is not null
         and current_setting('app.archiving_patient', true) is distinct from new.patient_id::text) then
    raise exception using errcode = '23514', message = 'status_reason_invalid';
  end if;
  return new;
end;
$$;

revoke all on function app.appointments_status_reason()
  from public, anon, authenticated, service_role;

create trigger appointments_status_reason
  before insert or update on public.appointments
  for each row execute function app.appointments_status_reason();

-- A coluna nova acompanha a situação, como a observação: sem isto, quem só muda a situação seria
-- barrado como editor. Mudar o motivo sem mudar a situação continua sendo edição.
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
    -- O motivo e a observação acompanham a mudança de situação; sozinhos, são edição.
    if v_status_changes then
      v_ignored := v_ignored || array['status_reason', 'status_reason_id'];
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
    v_ignored := v_ignored || array['status_reason', 'status_reason_id'];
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

-- ---------------------------------------------------------------------------
-- Troca de situação com o motivo (substitui a de 4 parâmetros).
-- ---------------------------------------------------------------------------
drop function public.set_appointment_status(uuid, uuid, text, text);

create function public.set_appointment_status(
  p_org uuid, p_id uuid, p_status text, p_reason_id uuid, p_note text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_status is null or p_status not in ('scheduled', 'done', 'cancelled', 'no_show') then
    raise exception using errcode = '22023', message = 'invalid_status';
  end if;

  -- A trava de linha passa pelas políticas de update.
  select a.status into v_status
    from public.appointments a
   where a.id = p_id and a.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'appointment_not_found';
  end if;
  if v_status = p_status then
    return;
  end if;

  update public.appointments a
     set status = p_status,
         status_reason_id = p_reason_id,
         status_reason = left(nullif(btrim(p_note), ''), 200)
   where a.id = p_id and a.organization_id = p_org;
end;
$$;

revoke all on function public.set_appointment_status(uuid, uuid, text, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_appointment_status(uuid, uuid, text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Agendar já como Falta ou Desmarcado leva o motivo.
-- ---------------------------------------------------------------------------
create or replace function public.create_appointment(p_org uuid, p_appointment jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_request uuid;
  v_id uuid;
begin
  if p_org is null or p_appointment is null or jsonb_typeof(p_appointment) <> 'object' then
    raise exception using errcode = '22023', message = 'invalid_appointment';
  end if;
  v_request := nullif(p_appointment ->> 'client_request_id', '')::uuid;
  if v_request is null then
    raise exception using errcode = '22023', message = 'invalid_appointment';
  end if;

  -- Um envio por vez de cada pedido: quem esperou já enxerga o que o outro gravou.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'appointment_request:' || p_org::text || ':' || v_request::text, 0));
  select a.id into v_id
    from public.appointments a
   where a.organization_id = p_org and a.client_request_id = v_request;
  if found then
    return v_id;
  end if;

  v_id := gen_random_uuid();
  insert into public.appointments (
    id, organization_id, client_request_id, patient_id, service_id, room_id,
    professional_user_id, starts_at, duration_min, status, charge_kind, price_cents, sale_id,
    sales_owner_user_id, notes, status_reason_id, status_reason)
  select v_id, p_org, v_request, a.patient_id, a.service_id, a.room_id, a.professional_user_id,
         a.starts_at, a.duration_min, coalesce(a.status, 'scheduled'), a.charge_kind,
         a.price_cents, a.sale_id, a.sales_owner_user_id, a.notes, a.status_reason_id,
         left(a.status_reason, 200)
    from jsonb_to_record(p_appointment) as a (
      patient_id uuid, service_id uuid, room_id uuid, professional_user_id uuid,
      starts_at timestamptz, duration_min integer, status text, charge_kind text,
      price_cents bigint, sale_id uuid, sales_owner_user_id uuid, notes text,
      status_reason_id uuid, status_reason text);
  return v_id;
end;
$$;

revoke all on function public.create_appointment(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.create_appointment(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Excluir paciente: os atendimentos em aberto saem com o motivo de sistema.
-- ---------------------------------------------------------------------------
create or replace function public.archive_patient_cancelling(
  p_org uuid, p_patient_id uuid, p_seen timestamptz, p_expected integer, p_reason text
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_reason uuid;
begin
  select r.id into v_reason
    from public.appointment_status_reasons r
   where r.organization_id = p_org and r.system_key = 'patient_archived';

  perform set_config('app.archiving_patient', p_patient_id::text, true);
  update public.appointments
     set status = 'cancelled', status_reason_id = v_reason, status_reason = left(p_reason, 200)
   where organization_id = p_org and patient_id = p_patient_id and status = 'scheduled';
  get diagnostics v_count = row_count;
  perform set_config('app.archiving_patient', '', true);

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
