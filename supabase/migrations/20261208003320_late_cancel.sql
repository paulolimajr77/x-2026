-- Tarefa 1.34: prazo para desmarcar ou remarcar sem perder a sessão.
--
--  - org_settings.cancel_deadline_hours (de fábrica 24, 0 desliga, máximo 168) e
--    public.set_cancel_deadline (só clinic_settings.hours_edit; o registro de atividades guarda).
--  - public.appointments: cancel_requested_by (quem pediu), late_cancel (Desmarcado fora do prazo,
--    status = 'cancelled' com a marca), late_cancel_waived_by e late_cancel_waiver_note (perdão).
--    Quem grava a marca é só o gatilho app.appointments_late_cancel; o que a tela mandar é ignorado.
--  - Permissão agenda.waive_late_cancel (só o Administrador, que tem tudo; nenhum perfil comum ganha).
--  - app.appointment_uses_session / app.appointment_occupies_sale: as duas regras de contagem, usadas
--    em todas as contas de sessão (saldo, número da sessão, ficha, vendas, lista de pacientes...).
--  - public.reschedule_appointment: remarcar com a pergunta "quem pediu"; mudar a hora direto dentro
--    da janela do prazo é recusado (late_reschedule_needs_choice).
--  - public.set_appointment_status ganha p_requested_by e p_waiver_note (padrão nulo, no fim).
--  - public.create_appointment recusa late_cancel no JSON (late_cancel_not_allowed).
--  - app.appointment_charge_amount: desmarcado fora do prazo cobra como se tivesse acontecido.

-- ---------------------------------------------------------------------------
-- 1. Prazo da clínica
-- ---------------------------------------------------------------------------
alter table public.org_settings
  add column cancel_deadline_hours smallint not null default 24
    constraint org_settings_cancel_deadline_hours_check
    check (cancel_deadline_hours between 0 and 168);

-- Só a função grava (a tabela não tem GRANT de escrita). Mesmo molde de confirm_business_hours.
create or replace function public.set_cancel_deadline(p_org uuid, p_hours integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'clinic_settings.hours_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_hours is null or p_hours < 0 or p_hours > 168 then
    raise exception using errcode = '22023', message = 'invalid_hours';
  end if;

  insert into public.org_settings (organization_id, cancel_deadline_hours)
  values (p_org, p_hours)
  on conflict (organization_id) do update set cancel_deadline_hours = excluded.cancel_deadline_hours;
end;
$$;

revoke all on function public.set_cancel_deadline(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.set_cancel_deadline(uuid, integer) to authenticated;

-- Prazo vigente da clínica (24 se ainda não houver linha).
create or replace function app.cancel_deadline_hours(p_org uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select o.cancel_deadline_hours from public.org_settings o
                    where o.organization_id = p_org), 24)::integer
$$;

revoke all on function app.cancel_deadline_hours(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Colunas novas do atendimento
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column cancel_requested_by text,
  add column late_cancel boolean not null default false,
  add column late_cancel_waived_by uuid,
  add column late_cancel_waiver_note text,
  add constraint appointments_cancel_requested_by_check
    check (cancel_requested_by in ('patient', 'clinic')),
  add constraint appointments_late_cancel_status_check
    check (not late_cancel or status = 'cancelled'),
  add constraint appointments_late_cancel_waiver_check
    check ((late_cancel_waived_by is null) = (late_cancel_waiver_note is null)
           and (late_cancel_waiver_note is null or length(late_cancel_waiver_note) between 5 and 200));

comment on column public.appointments.late_cancel is
  'Desmarcado fora do prazo (status cancelled): conta como sessão usada e a cobrança continua. Só o gatilho grava.';

-- A sessão lê da tabela só colunas sem valor (1.32c): as quatro novas entram no grant.
grant select (cancel_requested_by, late_cancel, late_cancel_waived_by, late_cancel_waiver_note)
  on public.appointments to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Permissão nova: só o Administrador (perfil protegido, que tem tudo) a tem; nenhum perfil comum
-- ganha por retroativo e a semeadura de clínica nova não a dá a ninguém.
-- ---------------------------------------------------------------------------
insert into public.permission_catalog (key, area, label_key, depends_on, restricted, has_scope, levels, sort) values
  ('agenda.waive_late_cancel', 'agenda', 'permissions.agenda.waive_late_cancel', '{agenda.edit}', false, false, null, 100);

-- ---------------------------------------------------------------------------
-- 4. As duas regras de contagem (uma função só decide, todas as contas usam)
-- ---------------------------------------------------------------------------
create or replace function app.appointment_uses_session(a public.appointments)
returns boolean
language sql
stable
set search_path = ''
as $$
  select a.status in ('done', 'no_show') or (a.status = 'cancelled' and a.late_cancel)
$$;

-- Ocupa uma sessão (ou vaga) da venda: Agendado, Realizado, Falta e Desmarcado fora do prazo.
create or replace function app.appointment_occupies_sale(a public.appointments)
returns boolean
language sql
stable
set search_path = ''
as $$
  select a.status <> 'cancelled' or a.late_cancel
$$;

revoke all on function app.appointment_uses_session(public.appointments)
  from public, anon, authenticated, service_role;
revoke all on function app.appointment_occupies_sale(public.appointments)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Gatilho: quem decide a perda é o banco
-- ---------------------------------------------------------------------------
-- Antes de gravar (ordem alfabética: depois do guarda de permissão e antes de appointments_sale_usage
-- e appointments_status_reason).
--  - Insert: a sessão nunca grava a marca nem o perdão.
--  - Update com a hora atual dentro da janela do prazo: mudar a hora de Agendado (ou levar qualquer
--    outra para uma hora futura) só passa por public.reschedule_appointment (token app.rescheduling).
--  - Update sem mudar a situação: as quatro colunas não mudam.
--  - Update que sai de Desmarcado: zera tudo.
--  - Update para Desmarcado: motivo de sistema (excluir paciente, cancelar venda) nunca perde e não
--    pede "quem pediu"; senão "quem pediu" é obrigatório; justificativa de perdão exige
--    agenda.waive_late_cancel (e pessoa logada) e o banco grava quem perdoou; a marca é calculada.
-- Só a manutenção direta no banco (sem pessoa, agente nem assistente) fica de fora, como na 1.27.
create or replace function app.appointments_late_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_origin text;
  v_maintenance boolean;
  v_deadline integer;
  v_system text;
  v_note text;
begin
  select w.origin into v_origin from app.write_actor() w;
  v_maintenance := auth.uid() is null
    and coalesce(nullif(current_setting('role', true), 'none'), session_user::text)
        in ('postgres', 'supabase_admin')
    and v_origin is distinct from 'ai_agent' and v_origin is distinct from 'assistant';

  if tg_op = 'INSERT' then
    if not v_maintenance then
      new.late_cancel := false;
      new.late_cancel_waived_by := null;
      new.late_cancel_waiver_note := null;
      if new.status <> 'cancelled' then
        new.cancel_requested_by := null;
      end if;
    end if;
    return new;
  end if;

  -- Quem não é da clínica é recusado pelas outras regras, sem saber nada daqui.
  if auth.uid() is not null and new.organization_id not in (select app.user_org_ids()) then
    return new;
  end if;

  -- Vale mudando a situação junto ou não. Fora de Agendado só a hora futura é travada (senão
  -- bastaria marcar Realizado ou Desmarcado, mudar a hora e voltar); corrigir no passado segue livre.
  if not v_maintenance and new.starts_at is distinct from old.starts_at
     and (old.status = 'scheduled' or new.starts_at > now())
     and current_setting('app.rescheduling', true) is distinct from old.id::text then
    v_deadline := app.cancel_deadline_hours(old.organization_id);
    if v_deadline > 0 and now() > old.starts_at - make_interval(hours => v_deadline) then
      raise exception using errcode = '23514', message = 'late_reschedule_needs_choice';
    end if;
  end if;

  if new.status is not distinct from old.status then
    if v_maintenance then
      return new;
    end if;
    new.cancel_requested_by := old.cancel_requested_by;
    new.late_cancel := old.late_cancel;
    -- Só a remarcação com perdão (public.reschedule_appointment, com o token) grava o perdão numa
    -- marcação Agendada; o banco grava quem perdoou. Qualquer outra gravação mantém o que havia.
    if new.late_cancel_waiver_note is distinct from old.late_cancel_waiver_note
       and current_setting('app.rescheduling', true) is not distinct from old.id::text then
      new.late_cancel_waived_by := auth.uid();
    else
      new.late_cancel_waived_by := old.late_cancel_waived_by;
      new.late_cancel_waiver_note := old.late_cancel_waiver_note;
    end if;
    return new;
  end if;

  if new.status <> 'cancelled' then
    new.cancel_requested_by := null;
    new.late_cancel := false;
    -- O perdão gravado na remarcação continua como registro; só sair de Desmarcado zera.
    if old.status = 'cancelled' then
      new.late_cancel_waived_by := null;
      new.late_cancel_waiver_note := null;
    else
      new.late_cancel_waived_by := old.late_cancel_waived_by;
      new.late_cancel_waiver_note := old.late_cancel_waiver_note;
    end if;
    return new;
  end if;

  if v_maintenance then
    return new;
  end if;

  select r.system_key into v_system
    from public.appointment_status_reasons r
   where r.id = new.status_reason_id and r.organization_id = new.organization_id;
  if v_system is not null then
    new.late_cancel := false;
    new.late_cancel_waived_by := null;
    new.late_cancel_waiver_note := null;
    return new;
  end if;

  if new.cancel_requested_by is null then
    raise exception using errcode = '23514', message = 'cancel_requester_required';
  end if;

  v_note := nullif(btrim(new.late_cancel_waiver_note), '');
  if v_note is not null then
    if auth.uid() is null
       or not app.has_permission(new.organization_id, 'agenda.waive_late_cancel') then
      raise exception using errcode = '42501', message = 'waive_not_allowed';
    end if;
    new.late_cancel_waived_by := auth.uid();
  else
    new.late_cancel_waived_by := null;
  end if;
  new.late_cancel_waiver_note := v_note;

  v_deadline := app.cancel_deadline_hours(new.organization_id);
  -- O prazo conta do início original; marcação feita há menos de 15 minutos não perde (erro de
  -- digitação na hora de marcar).
  new.late_cancel := new.cancel_requested_by = 'patient'
    and v_note is null
    and v_deadline > 0
    and now() > old.starts_at - make_interval(hours => v_deadline)
    and now() - old.created_at > interval '15 minutes';
  return new;
end;
$$;

revoke all on function app.appointments_late_cancel() from public, anon, authenticated, service_role;

create trigger appointments_late_cancel
  before insert or update on public.appointments
  for each row execute function app.appointments_late_cancel();

-- ---------------------------------------------------------------------------
-- 6. As quatro colunas novas acompanham a situação (cópia de 20261208000800): quem só muda a
-- situação não é barrado como editor.
-- ---------------------------------------------------------------------------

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
      v_ignored := v_ignored || array['status_reason', 'status_reason_id', 'cancel_requested_by',
                                'late_cancel', 'late_cancel_waived_by', 'late_cancel_waiver_note'];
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
    v_ignored := v_ignored || array['status_reason', 'status_reason_id', 'cancel_requested_by',
                                'late_cancel', 'late_cancel_waived_by', 'late_cancel_waiver_note'];
  end if;
  v_other_changes := (to_jsonb(p_new) - v_ignored) is distinct from (to_jsonb(p_old) - v_ignored);

  if not v_status_changes and not v_other_changes then
    return v_edit or v_status;
  end if;
  return (not v_status_changes or v_status) and (not v_other_changes or v_edit);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Troca de situação com "quem pediu" e a justificativa do perdão (substitui a de 5 parâmetros).
-- ---------------------------------------------------------------------------
drop function public.set_appointment_status(uuid, uuid, text, uuid, text);

create function public.set_appointment_status(
  p_org uuid, p_id uuid, p_status text, p_reason_id uuid, p_note text,
  p_requested_by text default null, p_waiver_note text default null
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

  -- A marca de fora do prazo não vem daqui: o gatilho calcula com "quem pediu" e o perdão.
  update public.appointments a
     set status = p_status,
         status_reason_id = p_reason_id,
         status_reason = left(nullif(btrim(p_note), ''), 200),
         cancel_requested_by = case when p_status = 'cancelled' then p_requested_by end,
         late_cancel_waiver_note = case when p_status = 'cancelled' then p_waiver_note end
   where a.id = p_id and a.organization_id = p_org;
end;
$$;

revoke all on function public.set_appointment_status(uuid, uuid, text, uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_appointment_status(uuid, uuid, text, uuid, text, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Agendar (cópia de 20261208001760): late_cancel no JSON é recusado.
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
  -- A marca de fora do prazo é só do gatilho: pelo JSON ela é recusada.
  if p_appointment ? 'late_cancel' then
    raise exception using errcode = '23514', message = 'late_cancel_not_allowed';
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
    sales_owner_user_id, notes, status_reason_id, status_reason, price_note)
  select v_id, p_org, v_request, a.patient_id, a.service_id, a.room_id, a.professional_user_id,
         a.starts_at, a.duration_min, coalesce(a.status, 'scheduled'), a.charge_kind,
         a.price_cents, a.sale_id, a.sales_owner_user_id, a.notes, a.status_reason_id,
         left(a.status_reason, 200), a.price_note
    from jsonb_to_record(p_appointment) as a (
      patient_id uuid, service_id uuid, room_id uuid, professional_user_id uuid,
      starts_at timestamptz, duration_min integer, status text, charge_kind text,
      price_cents bigint, sale_id uuid, sales_owner_user_id uuid, notes text,
      status_reason_id uuid, status_reason text, price_note text);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Cobrança (cópia de 20261208002300): Desmarcado fora do prazo cobra como se tivesse acontecido.
-- ---------------------------------------------------------------------------

create or replace function app.appointment_charge_amount(p_row public.appointments)
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  v_amount bigint;
begin
  if p_row.status = 'cancelled' and not p_row.late_cancel then
    return null;
  end if;
  if p_row.charge_kind = 'single' then
    v_amount := p_row.price_cents;
  elsif p_row.sale_id is not null then
    v_amount := app.sale_session_amount(p_row.organization_id, p_row.sale_id, p_row.id);
  end if;
  return nullif(v_amount, 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Contagens de sessão: cópias das versões vigentes, trocando só a regra de contagem.
-- ---------------------------------------------------------------------------

create or replace function app.check_sale_usage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_new_use boolean := true;
  v_consuming boolean := app.appointment_occupies_sale(new);
  v_taken integer;
  v_day date;
begin
  if new.sale_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    v_new_use := new.sale_id is distinct from old.sale_id
                 or new.starts_at is distinct from old.starts_at
                 or (old.status = 'cancelled' and new.status <> 'cancelled');
    if not v_new_use
       and new.patient_id = old.patient_id and new.service_id = old.service_id
       and new.charge_kind = old.charge_kind then
      return new;
    end if;
  end if;

  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  -- Trava a venda: um por vez, e quem esperou conta já com o que o outro gravou.
  select s.* into v_sale
    from public.sales s
   where s.id = new.sale_id and s.organization_id = new.organization_id
     for update;
  -- Venda de outra clínica ou que não existe: a chave estrangeira recusa.
  if not found then
    return new;
  end if;

  if v_new_use and v_consuming and v_sale.cancelled_at is not null then
    raise exception using errcode = '23514', message = 'sale_cancelled';
  end if;
  if new.patient_id <> v_sale.patient_id then
    raise exception using errcode = '23514', message = 'sale_patient_mismatch';
  end if;
  if new.service_id <> v_sale.service_id then
    raise exception using errcode = '23514', message = 'sale_service_mismatch';
  end if;
  if new.charge_kind <> v_sale.kind then
    raise exception using errcode = '23514', message = 'sale_charge_mismatch';
  end if;

  if v_new_use and v_consuming then
    select count(*)::integer into v_taken
      from public.appointments a
     where a.organization_id = new.organization_id
       and a.sale_id = new.sale_id
       and a.id <> new.id
       and app.appointment_occupies_sale(a);
    if v_taken >= v_sale.quantity then
      raise exception using errcode = '23514', message = 'sale_exhausted';
    end if;

    v_day := (new.starts_at at time zone (
      select o.timezone from public.organizations o where o.id = new.organization_id))::date;
    if v_sale.kind = 'package' and v_sale.valid_until is not null and v_day > v_sale.valid_until then
      raise exception using errcode = '23514', message = 'sale_expired';
    end if;
    if v_sale.kind = 'plan' and (v_day < v_sale.period_start or v_day > v_sale.period_end) then
      raise exception using errcode = '23514', message = 'sale_out_of_period';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.sale_balances(p_org uuid, p_sale_ids uuid[])
returns table (
  sale_id uuid, quantity integer, consumed integer, scheduled integer, remaining integer,
  unscheduled integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'sales.view')
             or app.has_permission(p_org, 'patients.packages_view')
             or app.has_permission(p_org, 'agenda.create')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select s.id, s.quantity, c.consumed, c.scheduled,
           greatest(s.quantity - c.consumed, 0),
           greatest(s.quantity - c.consumed - c.scheduled, 0)
      from public.sales s
     cross join lateral (
       select (count(*) filter (where app.appointment_uses_session(a)))::integer as consumed,
              (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
         from public.appointments a
        where a.organization_id = s.organization_id and a.sale_id = s.id) c
     where s.organization_id = p_org
       and s.id = any (p_sale_ids);
end;
$$;

create or replace function public.session_numbers(p_org uuid, p_appointment_ids uuid[])
returns table (appointment_id uuid, session_number integer, session_total integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_appointment_ids is not null and cardinality(p_appointment_ids) > 1000 then
    raise exception using errcode = '22023', message = 'too_many_ids';
  end if;

  if not (app.has_permission(p_org, 'sales.view')
          or app.has_permission(p_org, 'patients.packages_view')
          or app.has_permission(p_org, 'agenda.create')) then
    return;
  end if;

  v_scope := app.permission_scope(p_org, 'agenda.view');

  return query
    with mine as (
      select a.id, a.sale_id
        from public.appointments a
       where a.organization_id = p_org
         and a.id = any (p_appointment_ids)
         and a.charge_kind = 'package'
         and a.sale_id is not null
         and (v_scope = 'team' or a.professional_user_id = auth.uid())
    ),
    ranked as (
      select a.id,
             row_number() over (
               partition by a.sale_id
               order by a.starts_at, a.created_at, a.id) as n,
             s.quantity
        from public.appointments a
        join public.sales s
          on s.id = a.sale_id and s.organization_id = p_org
       where a.organization_id = p_org
         and a.charge_kind = 'package'
         and app.appointment_occupies_sale(a)
         and a.sale_id in (select m.sale_id from mine m)
    )
    select r.id, r.n::integer, r.quantity
      from ranked r
     where r.id in (select m.id from mine m)
     order by r.n, r.id;
end;
$$;

create or replace function public.patient_summary(p_org uuid, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_zone text;
  v_today date;
  v_result jsonb := '{}'::jsonb;
  v_next jsonb;
  v_last_visit timestamptz;
  v_sales jsonb;
  v_open_cents bigint;
  v_overdue_cents bigint;
  v_overdue_count integer;
begin
  if p_org is null or p_id is null then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if app.permission_scope(p_org, 'patients.view') = 'own'
     and not app.is_my_patient(p_org, p_id) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not exists (
    select 1 from public.patients p
     where p.organization_id = p_org and p.id = p_id and p.archived_at is null
  ) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := (now() at time zone v_zone)::date;

  -- Próximo atendimento e última visita: só com patients.appointments_view.
  if app.has_permission(p_org, 'patients.appointments_view') then
    select jsonb_build_object(
             'starts_at', a.starts_at,
             'service', s.name,
             'professional_user_id', a.professional_user_id,
             'room', r.name
           )
      into v_next
      from public.appointments a
      left join public.services s on s.id = a.service_id and s.organization_id = p_org
      left join public.rooms r on r.id = a.room_id and r.organization_id = p_org
     where a.organization_id = p_org
       and a.patient_id = p_id
       and a.status = 'scheduled'
       and a.starts_at > now()
     order by a.starts_at asc
     limit 1;
    if v_next is not null then
      v_result := v_result || jsonb_build_object('next_appointment', v_next);
    else
      v_result := v_result || jsonb_build_object('next_appointment', null);
    end if;

    select max(a.starts_at) into v_last_visit
      from public.appointments a
     where a.organization_id = p_org
       and a.patient_id = p_id
       and a.status = 'done';
    v_result := v_result || jsonb_build_object('last_visit', v_last_visit);
  end if;

  -- Saldos das vendas: só com patients.packages_view.
  if app.has_permission(p_org, 'patients.packages_view') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'sale_id', s.id,
             'service', sv.name,
             'kind', s.kind,
             'sold_on', s.sold_on,
             'total_cents', s.total_cents,
             'quantity', s.quantity,
             'remaining', greatest(s.quantity - (
               select count(*) from public.appointments a
                where a.organization_id = p_org and a.sale_id = s.id
                  and app.appointment_uses_session(a)
             ), 0),
             'done', (
               select count(*) from public.appointments a
                where a.organization_id = p_org and a.sale_id = s.id and a.status = 'done'
             ),
             'scheduled', (
               select count(*) from public.appointments a
                where a.organization_id = p_org and a.sale_id = s.id and a.status = 'scheduled'
             ),
             'valid_until', coalesce(s.valid_until, s.period_end)
           ) order by s.sold_on desc, s.created_at desc, s.id desc), '[]'::jsonb)
      into v_sales
      from public.sales s
      join public.services sv on sv.id = s.service_id and sv.organization_id = p_org
     where s.organization_id = p_org
       and s.patient_id = p_id
       and s.cancelled_at is null;
    v_result := v_result || jsonb_build_object('sales', v_sales);
  end if;

  -- Financeiro em aberto e vencido: só com patients.finance_view.
  if app.has_permission(p_org, 'patients.finance_view') then
    select coalesce(sum(e.amount_cents) filter (where e.status = 'pending'), 0)::bigint,
           coalesce(sum(e.amount_cents) filter (where e.status = 'pending' and e.due_date < v_today), 0)::bigint,
           (count(*) filter (where e.status = 'pending' and e.due_date < v_today))::integer
      into v_open_cents, v_overdue_cents, v_overdue_count
      from public.finance_entries e
     where e.organization_id = p_org
       and e.patient_id = p_id
       and e.kind = 'income';
    v_result := v_result || jsonb_build_object(
      'finance_open_cents', v_open_cents,
      'finance_overdue_cents', v_overdue_cents,
      'finance_overdue_count', v_overdue_count
    );
  end if;

  return v_result;
end;
$$;

create or replace function app.patient_list_rows(p_org uuid, p_filter text, p_query text)
returns table (
  id uuid,
  full_name text,
  preferred_name text,
  phone_e164 text,
  email text,
  status text,
  last_visit_at timestamptz,
  has_appointments boolean,
  sessions_remaining integer,
  sessions_total integer,
  plan_name text,
  plan_sold_on date,
  plan_others integer,
  plan_kind text,
  plan_quantity integer,
  needs_return boolean,
  new_this_month boolean,
  has_overdue boolean,
  has_upcoming boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_scope text;
  v_packages boolean;
  v_finance boolean;
  v_zone text;
  v_today date;
  v_query text;
  v_pattern text;
  v_phone text;
begin
  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := (now() at time zone v_zone)::date;
  v_scope := app.permission_scope(p_org, 'patients.view');
  v_packages := app.has_permission(p_org, 'patients.packages_view');
  v_finance := app.has_permission(p_org, 'patients.finance_view');

  -- O que a pessoa digita é texto, não curinga; telefone vale só com dígitos.
  v_query := btrim(coalesce(p_query, ''));
  if v_query <> '' then
    if v_query ~ '^[0-9[:space:]()+.-]+$' and v_query ~ '[0-9]' then
      v_phone := regexp_replace(v_query, '[^0-9]', '', 'g');
    else
      v_pattern := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    end if;
  end if;

  return query
  with base as (
    select
      p.id,
      p.full_name,
      p.preferred_name,
      p.phone_e164,
      p.email,
      p.status,
      lv.last_visit_at,
      exists (
        select 1
          from public.appointments a
         where a.organization_id = p_org
           and a.patient_id = p.id
           and a.status <> 'cancelled'
      ) as has_appointments,
      (
        p.status = 'active'
        and lv.last_visit_at is not null
        and v_today - (lv.last_visit_at at time zone v_zone)::date >= 60
      ) as needs_return,
      app.in_clinic_month(p.created_at, now(), v_zone) as new_this_month,
      -- Sem a permissão a consulta nem acontece e o valor é nulo (não "false").
      case when v_finance then exists (
        select 1
          from public.finance_entries f
         where f.organization_id = p_org
           and f.patient_id = p.id
           and f.kind = 'income'
           and f.status = 'pending'
           and f.due_date < v_today
      ) end as has_overdue,
      exists (
        select 1
          from public.appointments a
         where a.organization_id = p_org
           and a.patient_id = p.id
           and a.status = 'scheduled'
           and (a.starts_at at time zone v_zone)::date between v_today and v_today + 30
      ) as has_upcoming,
      agg.sale_count,
      agg.total_qty,
      agg.remaining_qty,
      latest.plan_name,
      latest.plan_sold_on,
      latest.plan_kind,
      latest.plan_quantity
    from public.patients p
    left join lateral (
      select max(a.starts_at) as last_visit_at
        from public.appointments a
       where a.organization_id = p_org
         and a.patient_id = p.id
         and a.status = 'done'
         and a.starts_at <= now()
    ) lv on true
    left join lateral (
      select
        count(*)::integer as sale_count,
        coalesce(sum(s.quantity), 0)::integer as total_qty,
        coalesce(sum(greatest(s.quantity - (
          select count(*)
            from public.appointments a
           where a.organization_id = p_org
             and a.sale_id = s.id
             and app.appointment_uses_session(a)
        ), 0)), 0)::integer as remaining_qty
        from public.sales s
       where s.organization_id = p_org
         and s.patient_id = p.id
         and s.cancelled_at is null
    ) agg on true
    left join lateral (
      select sv.name as plan_name, s.sold_on as plan_sold_on,
             s.kind as plan_kind, s.quantity::integer as plan_quantity
        from public.sales s
        join public.services sv
          on sv.id = s.service_id and sv.organization_id = p_org
       where s.organization_id = p_org
         and s.patient_id = p.id
         and s.cancelled_at is null
       order by s.sold_on desc, s.created_at desc, s.id desc
       limit 1
    ) latest on true
    where p.organization_id = p_org
      and p.archived_at is null
      and (v_scope = 'team' or app.is_my_patient(p_org, p.id))
      and (
        v_query = ''
        or (v_phone is not null and p.phone_e164 like '%' || v_phone || '%')
        or (v_phone is null
            and case
                  when position('@' in v_query) > 0 then p.email ilike v_pattern
                  else p.full_name ilike v_pattern
                end)
      )
  )
  select
    b.id,
    b.full_name,
    b.preferred_name,
    b.phone_e164,
    b.email,
    b.status,
    b.last_visit_at,
    b.has_appointments,
    case when v_packages and b.sale_count > 0 then b.remaining_qty end,
    case when v_packages and b.sale_count > 0 then b.total_qty end,
    case when v_packages and b.sale_count > 0 then b.plan_name end,
    case when v_packages and b.sale_count > 0 then b.plan_sold_on end,
    case when v_packages and b.sale_count > 0 then b.sale_count - 1 end,
    case when v_packages and b.sale_count > 0 then b.plan_kind end,
    case when v_packages and b.sale_count > 0 then b.plan_quantity end,
    b.needs_return,
    b.new_this_month,
    b.has_overdue,
    b.has_upcoming
    from base b
   -- Filtro nulo = a base inteira (os cartões contam todos de uma vez só).
   where p_filter is null
      or case p_filter
           when 'active' then b.status = 'active'
           when 'inactive' then b.status = 'inactive'
           when 'with_appointments' then b.has_appointments
           when 'without_appointments' then not b.has_appointments
           when 'need_return' then b.needs_return
           when 'new_this_month' then b.new_this_month
           when 'upcoming' then b.has_upcoming
           -- A ligação MAIS NOVA do paciente não foi preenchida; quem nunca teve pedido não entra.
           when 'intake_pending' then exists (
             select 1
               from (select l.used_at
                       from public.patient_intake_links l
                      where l.organization_id = p_org
                        and l.patient_id = b.id
                      order by l.created_at desc, l.id desc
                      limit 1) last_link
              where last_link.used_at is null)
           else false
         end;
end;
$$;

create or replace function app.return_queue_rows(
  p_org uuid,
  p_professional uuid,
  p_chip text,
  p_query text
)
returns table (
  patient_id uuid,
  full_name text,
  phone_e164 text,
  last_visit_at timestamptz,
  days_since integer,
  bucket text,
  has_future_appointment boolean,
  last_professional_id uuid,
  next_contact_on date,
  last_contact_at timestamptz,
  ended_package_service text,
  ended_package_last_on date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_scope text;
  v_can_sales boolean;
  v_zone text;
  v_today date;
  v_query text;
  v_pattern text;
  v_phone text;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_chip is not null
     and p_chip not in ('queue', 'ended_package', '90_plus', '60_90', '30_60', '0_30', 'inactive') then
    raise exception using errcode = '22023', message = 'invalid_chip';
  end if;

  v_scope := app.permission_scope(p_org, 'patients.view');
  v_can_sales := app.has_permission(p_org, 'sales.view');
  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := (now() at time zone v_zone)::date;

  -- O que a pessoa digita é texto, não curinga; telefone vale só com dígitos.
  v_query := btrim(coalesce(p_query, ''));
  if v_query <> '' then
    if v_query ~ '^[0-9[:space:]()+.-]+$' and v_query ~ '[0-9]' then
      v_phone := regexp_replace(v_query, '[^0-9]', '', 'g');
    else
      v_pattern := '%' || translate(lower(
        replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_')),
        'áàâãäåéèêëíìîïóòôõöúùûüçñ',
        'aaaaaaeeeeiiiiooooouuuucn') || '%';
    end if;
  end if;

  return query
  with visits as (
    select
      p.id as id,
      p.full_name as name,
      p.phone_e164 as phone,
      p.status as status,
      p.next_contact_on as next_contact,
      lv.last_visit_at as last_visit_at,
      lv.professional as professional,
      ep.service as ended_service,
      ep.last_on as ended_last_on
      from public.patients p
      join lateral (
        select a.starts_at as last_visit_at, a.professional_user_id as professional
          from public.appointments a
         where a.organization_id = p_org
           and a.patient_id = p.id
           and a.status = 'done'
           and a.starts_at <= now()
         order by a.starts_at desc, a.id desc
         limit 1
      ) lv on true
      -- Pacote todo usado, última sessão há 60 dias ou mais e sem venda mais nova do serviço.
      -- Só é lido para quem vê as vendas; para os outros os dois campos ficam nulos.
      left join lateral (
        select sv.name as service,
               (u.last_used_at at time zone v_zone)::date as last_on
          from public.sales s
          join public.services sv
            on sv.id = s.service_id and sv.organization_id = s.organization_id
          join lateral (
            select max(a.starts_at) as last_used_at
              from public.appointments a
             where a.organization_id = s.organization_id
               and a.sale_id = s.id
               and app.appointment_uses_session(a)
          ) u on true
         where v_can_sales
           and s.organization_id = p_org
           and s.patient_id = p.id
           and s.kind = 'package'
           and s.cancelled_at is null
           and u.last_used_at is not null
           and greatest(s.quantity - (
             select count(*)
               from public.appointments c
              where c.organization_id = p_org
                and c.sale_id = s.id
                and app.appointment_uses_session(c)
           ), 0) = 0
           and v_today - (u.last_used_at at time zone v_zone)::date >= 60
           and not exists (
             select 1
               from public.sales n
              where n.organization_id = p_org
                and n.patient_id = s.patient_id
                and n.service_id = s.service_id
                and n.cancelled_at is null
                and (n.sold_on, n.id) > (s.sold_on, s.id)
           )
         order by u.last_used_at desc, s.sold_on desc, s.id desc
         limit 1
      ) ep on true
     where p.organization_id = p_org
       and p.archived_at is null
       and (v_scope = 'team' or app.is_my_patient(p_org, p.id))
  ),
  dated as (
    select v.*, (v_today - (v.last_visit_at at time zone v_zone)::date) as days
      from visits v
  ),
  shaped as (
    select
      d.*,
      case
        when d.status = 'inactive' then 'inactive'
        when d.days >= 90 then '90_plus'
        when d.days >= 60 then '60_90'
        when d.days >= 30 then '30_60'
        else '0_30'
      end as bucket_name
      from dated d
  )
  select
    s.id,
    s.name,
    s.phone,
    s.last_visit_at,
    s.days,
    s.bucket_name,
    exists (
      select 1
        from public.appointments f
       where f.organization_id = p_org
         and f.patient_id = s.id
         and f.status = 'scheduled'
         and f.starts_at > now()
    ),
    s.professional,
    s.next_contact,
    (
      select max(c.contacted_at)
        from public.patient_contact_logs c
       where c.organization_id = p_org
         and c.patient_id = s.id
    ),
    s.ended_service,
    s.ended_last_on
    from shaped s
   where (p_professional is null or s.professional = p_professional)
     and (
       p_chip is null
       or (p_chip = 'queue' and s.bucket_name in ('60_90', '90_plus'))
       or (p_chip = 'ended_package' and s.ended_service is not null)
       or (p_chip = s.bucket_name)
     )
     and (
       v_query = ''
       or (v_phone is not null
           and regexp_replace(coalesce(s.phone, ''), '[^0-9]', '', 'g') like '%' || v_phone || '%')
       or (v_phone is null
           and translate(lower(s.name),
               'áàâãäåéèêëíìîïóòôõöúùûüçñ',
               'aaaaaaeeeeiiiiooooouuuucn') like v_pattern)
     )
   order by s.days desc, s.name, s.id;
end;
$$;

create or replace function public.ending_sales(p_org uuid, p_today date)
returns table (
  sale_id uuid,
  patient_id uuid,
  patient_name text,
  service_name text,
  kind text,
  quantity integer,
  remaining integer,
  period_end date,
  valid_until date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_patients boolean;
  v_scope text;
  v_zone text;
  v_today date;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := coalesce(p_today, (now() at time zone v_zone)::date);

  v_patients := app.has_permission(p_org, 'patients.view');
  v_scope := app.permission_scope(p_org, 'patients.view');

  return query
  with sale_rows as (
    select
      s.id as sale_id,
      case
        when v_patients
         and (v_scope <> 'own'
              or p.created_by = (select auth.uid())
              or app.is_my_patient(p_org, p.id))
        then s.patient_id
      end as patient_id,
      case
        when v_patients
         and (v_scope <> 'own'
              or p.created_by = (select auth.uid())
              or app.is_my_patient(p_org, p.id))
        then p.full_name
      end as patient_name,
      sv.name as service_name,
      s.kind,
      s.quantity,
      greatest(s.quantity - coalesce(b.consumed, 0), 0) as remaining,
      s.period_end,
      s.valid_until,
      u.last_used_at
    from public.sales s
    join public.patients p
      on p.id = s.patient_id and p.organization_id = s.organization_id
    join public.services sv
      on sv.id = s.service_id and sv.organization_id = s.organization_id
    left join lateral (
      select (count(*) filter (where app.appointment_uses_session(a)))::integer as consumed
      from public.appointments a
      where a.organization_id = s.organization_id
        and a.sale_id = s.id
    ) b on true
    left join lateral (
      select max(a.starts_at) as last_used_at
      from public.appointments a
      where a.organization_id = s.organization_id
        and a.sale_id = s.id
        and app.appointment_uses_session(a)
    ) u on true
    where s.organization_id = p_org
      and s.cancelled_at is null
      and not exists (
        select 1
        from public.sales n
        where n.organization_id = p_org
          and n.patient_id = s.patient_id
          and n.service_id = s.service_id
          and n.cancelled_at is null
          and (n.sold_on, n.id) > (s.sold_on, s.id)
      )
      and not (
        s.kind = 'package'
        and greatest(s.quantity - coalesce(b.consumed, 0), 0) = 0
        and u.last_used_at is not null
        and v_today - (u.last_used_at at time zone v_zone)::date >= 60
      )
      and (
        (s.kind = 'plan'
         and s.period_end between v_today - 14 and v_today + 14)
        or (s.kind = 'package'
            and (s.valid_until between v_today - 14 and v_today + 14
                 or greatest(s.quantity - coalesce(b.consumed, 0), 0) <= 1))
      )
  )
  select
    r.sale_id,
    r.patient_id,
    r.patient_name,
    r.service_name,
    r.kind,
    r.quantity,
    r.remaining,
    r.period_end,
    r.valid_until
  from sale_rows r
  order by abs(coalesce(r.period_end, r.valid_until) - v_today) asc nulls last, r.sale_id;
end;
$$;

create or replace function public.sales_month(
  p_org uuid, p_month date, p_kind text default null, p_query text default null
)
returns table (
  sale_id uuid,
  patient_id uuid,
  patient_name text,
  service_name text,
  kind text,
  quantity integer,
  remaining integer,
  unscheduled integer,
  total_cents bigint,
  open_cents bigint,
  status text,
  sold_on date,
  owner_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_money boolean;
  v_patients boolean;
  v_scope text;
  v_pattern text;
  v_zone text;
  v_first date;
  v_next date;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_kind is not null and p_kind not in ('package', 'plan') then
    raise exception using errcode = '22023', message = 'invalid_kind';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_first := date_trunc('month',
    coalesce(p_month, (now() at time zone v_zone)::date)::timestamp)::date;
  v_next := (v_first + interval '1 month')::date;

  v_money := app.has_permission(p_org, 'sales.finance_view');
  v_patients := app.has_permission(p_org, 'patients.view');
  v_scope := app.permission_scope(p_org, 'patients.view');

  -- O que a pessoa digita é texto, não curinga.
  if btrim(coalesce(p_query, '')) <> '' then
    v_pattern := '%' || replace(replace(replace(btrim(p_query),
                   '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  with sale_rows as (
    select
      s.id as sale_id,
      case
        when v_patients
         and (v_scope <> 'own'
              or p.created_by = (select auth.uid())
              or app.is_my_patient(p_org, p.id))
        then s.patient_id
      end as patient_id,
      case
        when v_patients
         and (v_scope <> 'own'
              or p.created_by = (select auth.uid())
              or app.is_my_patient(p_org, p.id))
        then p.full_name
      end as patient_name,
      sv.name as service_name,
      s.kind,
      s.quantity,
      greatest(s.quantity - coalesce(b.consumed, 0), 0) as remaining,
      greatest(s.quantity - coalesce(b.consumed, 0) - coalesce(b.scheduled, 0), 0) as unscheduled,
      s.cancelled_at,
      s.payment_mode,
      case when v_money then s.total_cents end as total_cents,
      coalesce(e.pending_count, 0) as pending_count,
      coalesce(e.paid_count, 0) as paid_count,
      coalesce(e.pending_cents, 0) as pending_cents,
      s.sold_on,
      d.display_name as owner_name
    from public.sales s
    join public.patients p
      on p.id = s.patient_id and p.organization_id = s.organization_id
    join public.services sv
      on sv.id = s.service_id and sv.organization_id = s.organization_id
    left join lateral (
      select
        (count(*) filter (where app.appointment_uses_session(a)))::integer as consumed,
        (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
      from public.appointments a
      where a.organization_id = s.organization_id
        and a.sale_id = s.id
    ) b on true
    left join lateral (
      select
        count(*) filter (where f.status = 'pending') as pending_count,
        count(*) filter (where f.status = 'paid') as paid_count,
        coalesce(sum(f.amount_cents) filter (where f.status = 'pending'), 0)::bigint as pending_cents
      from public.finance_entries f
      where f.organization_id = s.organization_id
        and f.sale_id = s.id
    ) e on true
    left join lateral (
      select m.display_name
      from public.org_directory(p_org) m
      where m.user_id = s.sales_owner_user_id
    ) d on true
    where s.organization_id = p_org
      and s.sold_on >= v_first
      and s.sold_on < v_next
      and (p_kind is null or s.kind = p_kind)
  )
  select
    r.sale_id,
    r.patient_id,
    r.patient_name,
    r.service_name,
    r.kind,
    r.quantity,
    r.remaining,
    r.unscheduled,
    r.total_cents,
    case
      when v_money then
        case
          when r.cancelled_at is not null then 0::bigint
          else r.pending_cents
        end
    end as open_cents,
    app.sale_payment_status(p_org, r.sale_id) as status,
    r.sold_on,
    r.owner_name
  from sale_rows r
  where v_pattern is null or r.patient_name ilike v_pattern
  order by r.sold_on desc, r.patient_name, r.sale_id
  limit 1000;
end;
$$;

create or replace function public.sales_month_summary(p_org uuid, p_month date)
returns table (
  sold_cents bigint,
  sold_count integer,
  open_cents bigint,
  paid_count integer,
  paid_cents bigint,
  unscheduled_sessions integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_money boolean;
  v_zone text;
  v_first date;
  v_next date;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_first := date_trunc('month',
    coalesce(p_month, (now() at time zone v_zone)::date)::timestamp)::date;
  v_next := (v_first + interval '1 month')::date;

  v_money := app.has_permission(p_org, 'sales.finance_view');

  return query
  with sale_rows as (
    select
      s.total_cents,
      s.payment_mode,
      greatest(s.quantity - coalesce(b.consumed, 0) - coalesce(b.scheduled, 0), 0)
        as unscheduled,
      coalesce(e.pending_count, 0) as pending_count,
      coalesce(e.paid_count, 0) as paid_count,
      coalesce(e.pending_cents, 0) as pending_cents
    from public.sales s
    left join lateral (
      select
        (count(*) filter (where app.appointment_uses_session(a)))::integer as consumed,
        (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
      from public.appointments a
      where a.organization_id = s.organization_id
        and a.sale_id = s.id
    ) b on true
    left join lateral (
      select
        count(*) filter (where f.status = 'pending') as pending_count,
        count(*) filter (where f.status = 'paid') as paid_count,
        coalesce(sum(f.amount_cents) filter (where f.status = 'pending'), 0)::bigint as pending_cents
      from public.finance_entries f
      where f.organization_id = s.organization_id
        and f.sale_id = s.id
    ) e on true
    where s.organization_id = p_org
      and s.cancelled_at is null
      and s.sold_on >= v_first
      and s.sold_on < v_next
  )
  select
    case when v_money then coalesce(sum(r.total_cents), 0)::bigint end,
    count(*)::integer,
    case when v_money then coalesce(sum(r.pending_cents), 0)::bigint end,
    (count(*) filter (
       where r.pending_count = 0
         and (r.payment_mode = 'per_session' or r.paid_count > 0)))::integer,
    case
      when v_money then coalesce(sum(r.total_cents) filter (
        where r.pending_count = 0
          and (r.payment_mode = 'per_session' or r.paid_count > 0)), 0)::bigint
    end,
    coalesce(sum(r.unscheduled), 0)::integer
  from sale_rows r;
end;
$$;

create or replace function public.appointment_sale_options(p_org uuid, p_appointment_id uuid)
returns table (
  sale_id uuid, kind text, quantity integer, remaining integer, unscheduled integer,
  valid_until date, period_end date, sold_on date, payment_mode text, unit_price_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_scope text;
  v_money boolean;
  v_appt public.appointments;
  v_day date;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  v_scope := app.permission_scope(p_org, 'agenda.edit');

  select a.* into v_appt
    from public.appointments a
   where a.id = p_appointment_id
     and a.organization_id = p_org
     and (v_scope = 'team' or a.professional_user_id = auth.uid());
  if not found then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_money := app.has_permission(p_org, 'finance.view')
             or app.has_permission(p_org, 'patients.finance_view');
  select (v_appt.starts_at at time zone o.timezone)::date into v_day
    from public.organizations o where o.id = p_org;

  return query
    select s.id, s.kind, s.quantity,
           greatest(s.quantity - c.consumed, 0),
           greatest(s.quantity - c.consumed - c.scheduled, 0),
           s.valid_until, s.period_end, s.sold_on, s.payment_mode,
           case when v_money then s.unit_price_cents end
      from public.sales s
     cross join lateral (
       select (count(*) filter (where app.appointment_uses_session(a)))::integer as consumed,
              (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
         from public.appointments a
        where a.organization_id = p_org and a.sale_id = s.id) c
     where s.organization_id = p_org
       and s.patient_id = v_appt.patient_id
       and s.service_id = v_appt.service_id
       and s.id is distinct from v_appt.sale_id
       and s.cancelled_at is null
       and s.quantity - c.consumed - c.scheduled > 0
       and (s.kind <> 'package' or s.valid_until is null or v_day <= s.valid_until)
       and (s.kind <> 'plan' or v_day between s.period_start and s.period_end)
     order by s.sold_on, s.id;
end;
$$;

create or replace function public.charge_options(
  p_org uuid, p_patient_id uuid, p_service_id uuid, p_day date
)
returns table (
  sale_id uuid, kind text, quantity integer, remaining integer, unscheduled integer,
  valid_until date, period_end date, sold_on date, sales_owner_user_id uuid,
  professional_user_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.create') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select s.id, s.kind, s.quantity,
           greatest(s.quantity - c.consumed, 0),
           greatest(s.quantity - c.consumed - c.scheduled, 0),
           s.valid_until, s.period_end, s.sold_on, s.sales_owner_user_id,
           case when app.service_priced_per_professional(p_org, s.service_id)
                then s.professional_user_id end
      from public.sales s
     cross join lateral (
       select (count(*) filter (where app.appointment_uses_session(a)))::integer as consumed,
              (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
         from public.appointments a
        where a.organization_id = p_org and a.sale_id = s.id) c
     where s.organization_id = p_org
       and s.patient_id = p_patient_id
       and s.service_id = p_service_id
       and s.cancelled_at is null
       and s.quantity - c.consumed - c.scheduled > 0
       and (s.kind <> 'package' or s.valid_until is null or p_day <= s.valid_until)
       and (s.kind <> 'plan' or p_day between s.period_start and s.period_end)
     order by s.sold_on, s.id;
end;
$$;

create or replace function public.patient_sales(p_org uuid, p_patient_id uuid)
returns table (
  sale_id uuid,
  sold_on date,
  service_name text,
  kind text,
  quantity integer,
  remaining integer,
  total_cents bigint,
  open_cents bigint,
  status text,
  owner_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_money boolean;
  v_scope text;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  -- O paciente tem de ser visível a quem chama (alcance de patients.view); senão, nada.
  if not app.has_permission(p_org, 'patients.view') then
    return;
  end if;
  v_scope := app.permission_scope(p_org, 'patients.view');
  if not exists (
    select 1 from public.patients p
     where p.id = p_patient_id and p.organization_id = p_org
       and (v_scope <> 'own'
            or p.created_by = (select auth.uid())
            or app.is_my_patient(p_org, p.id))) then
    return;
  end if;

  v_money := app.has_permission(p_org, 'sales.finance_view');

  return query
  select
    s.id,
    s.sold_on,
    sv.name,
    s.kind,
    s.quantity,
    greatest(s.quantity - coalesce(b.consumed, 0), 0),
    case when v_money then s.total_cents end,
    case when v_money then
      case when s.cancelled_at is not null then 0::bigint else coalesce(e.pending_cents, 0) end
    end,
    app.sale_payment_status(p_org, s.id),
    d.display_name
  from public.sales s
  join public.services sv
    on sv.id = s.service_id and sv.organization_id = s.organization_id
  left join lateral (
    select (count(*) filter (where app.appointment_uses_session(a)))::integer as consumed
      from public.appointments a
     where a.organization_id = s.organization_id and a.sale_id = s.id
  ) b on true
  left join lateral (
    select coalesce(sum(f.amount_cents) filter (where f.status = 'pending'), 0)::bigint as pending_cents
      from public.finance_entries f
     where f.organization_id = s.organization_id and f.sale_id = s.id
  ) e on true
  left join lateral (
    select m.display_name from public.org_directory(p_org) m
     where m.user_id = s.sales_owner_user_id
  ) d on true
  where s.organization_id = p_org
    and s.patient_id = p_patient_id
  order by s.sold_on desc, s.id
  limit 1000;
end;
$$;

create or replace function public.adjust_sale(
  p_org uuid, p_sale_id uuid, p_total_cents bigint, p_quantity integer, p_reason text,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_total bigint;
  v_qty integer;
  v_unit bigint;
  v_used integer;
  v_paid bigint;
  v_paid_count integer;
  v_full bigint;
  v_adjustment uuid;
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.edit')
     or (p_total_cents is not null and not app.has_permission(p_org, 'sales.finance_view')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_reason) not between 5 and 200 then
    raise exception using errcode = '22023', message = 'reason_required';
  end if;
  if p_total_cents is not null and p_total_cents <= 0 then
    raise exception using errcode = '22023', message = 'invalid_total';
  end if;
  if p_quantity is not null and (p_quantity <= 0 or p_quantity > 1000) then
    raise exception using errcode = '22023', message = 'invalid_quantity';
  end if;

  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if v_sale.cancelled_at is not null then
    raise exception using errcode = '23514', message = 'sale_cancelled';
  end if;
  if p_expected_updated_at is null or v_sale.updated_at <> p_expected_updated_at then
    raise exception using errcode = '22023', message = 'sale_changed';
  end if;

  v_total := coalesce(p_total_cents, v_sale.total_cents);
  v_qty := coalesce(p_quantity, v_sale.quantity);
  if v_sale.kind = 'plan' and v_qty <> v_sale.quantity then
    raise exception using errcode = '23514', message = 'plan_quantity_locked';
  end if;
  if v_total = v_sale.total_cents and v_qty = v_sale.quantity then
    raise exception using errcode = '22023', message = 'nothing_to_change';
  end if;

  if v_qty <> v_sale.quantity then
    select count(*)::integer into v_used
      from public.appointments a
     where a.organization_id = p_org and a.sale_id = p_sale_id
       and app.appointment_occupies_sale(a);
    if v_qty < v_used then
      raise exception using errcode = '23514', message = 'quantity_below_used';
    end if;
  end if;

  v_unit := v_sale.unit_price_cents;

  insert into app.sale_adjust_tokens (sale_id, txid) values (p_sale_id, txid_current())
  on conflict do nothing;

  if v_sale.payment_mode = 'per_session' then
    -- Só os lançamentos das sessões (ligados a atendimento); lançamento à mão na venda (taxa,
    -- "Novo lançamento") não é sessão paga nem tem o valor reescrito.
    select coalesce(sum(e.amount_cents), 0), count(*)::integer
      into v_paid, v_paid_count
      from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'paid'
       and e.appointment_id is not null;
    if v_qty < v_paid_count then
      raise exception using errcode = '23514', message = 'quantity_below_used';
    end if;
    if v_total <> v_sale.total_cents then
      -- Total novo: o que falta pagar é repartido pelas sessões ainda não pagas (o total fica
      -- exato; a sobra da divisão vai para a última sessão).
      if v_total < v_paid then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
      if v_qty - v_paid_count <= 0 then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
      v_unit := (v_total - v_paid) / (v_qty - v_paid_count);
      if v_unit <= 0 then
        raise exception using errcode = '23514', message = 'pending_too_small';
      end if;
    else
      -- Só as sessões mudaram: cada uma vale o mesmo e o total acompanha. Se as que sobram já
      -- estão todas pagas, o total é o recebido: não há sessão onde cobrar os centavos.
      v_total := case when v_qty = v_paid_count then v_paid
                      else v_sale.total_cents + v_unit * (v_qty - v_sale.quantity) end;
      if v_total < v_paid or v_total <= 0 then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
    end if;
  else
    if v_total <> v_sale.total_cents then
      perform app.redistribute_sale_pending(p_org, p_sale_id, v_total);
    end if;
    v_unit := v_total / v_qty;
  end if;

  -- Mudar as sessões leva o cheio na mesma proporção (senão +1 sessão zeraria o desconto e
  -- -1 sessão criaria um desconto falso). Só o total: o cheio fica.
  if v_qty <> v_sale.quantity then
    v_full := round(v_sale.full_price_cents::numeric * v_qty / v_sale.quantity)::bigint;
  else
    v_full := v_sale.full_price_cents;
  end if;
  -- Total novo até o cheio: o cheio fica e a diferença é desconto; acima dele, o cheio
  -- passa a ser o total e o desconto zera (1.32, conferência de tela da 1.29).
  v_full := greatest(v_full, v_total);

  update public.sales s
     set total_cents = v_total,
         full_price_cents = v_full,
         discount_cents = v_full - v_total,
         quantity = v_qty,
         unit_price_cents = v_unit
   where s.id = p_sale_id and s.organization_id = p_org;

  if v_sale.payment_mode = 'per_session'
     and (v_unit <> v_sale.unit_price_cents or v_total <> v_sale.total_cents) then
    perform app.apply_session_charges(p_org, p_sale_id, v_unit, v_total, v_qty);
  end if;

  insert into public.sale_adjustments (organization_id, sale_id, kind, before, after, reason)
  values (p_org, p_sale_id,
          case when v_qty <> v_sale.quantity then 'quantity' else 'price' end,
          jsonb_build_object('quantity', v_sale.quantity,
                             'total_cents', v_sale.total_cents,
                             'unit_price_cents', v_sale.unit_price_cents),
          jsonb_build_object('quantity', v_qty,
                             'total_cents', v_total,
                             'unit_price_cents', v_unit),
          v_reason)
  returning id into v_adjustment;

  delete from app.sale_adjust_tokens t where t.sale_id = p_sale_id and t.txid = txid_current();
  return v_adjustment;
end;
$$;

create or replace function app.sales_after_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.finance_entries e
   where e.organization_id = new.organization_id
     and e.sale_id = new.id
     and e.status = 'pending'
     and not exists (
       select 1 from public.appointments a
        where a.id = e.appointment_id
          and a.organization_id = e.organization_id
          and app.appointment_uses_session(a));
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Remarcar com a pergunta "quem pediu".
-- Dentro da janela do prazo, a pedido do paciente e sem perdão (e marcação com mais de 15 minutos):
-- a original vira Desmarcada fora do prazo (sessão usada) e nasce outra marcação, outra sessão, com
-- o mesmo serviço, profissional, sala, venda, cobrança e observação. Clínica, perdão ou fora da
-- janela: só move.
-- Security definer (como pede o plano): o alcance de agenda.edit é conferido aqui; os gatilhos da
-- agenda (permissão de mudar a situação, preço, venda, cobrança) seguem valendo com a pessoa logada.
-- p_new_professional e p_new_room nulos = não mudam. Devolve o id da marcação nova, ou o da movida.
-- ---------------------------------------------------------------------------
create function public.reschedule_appointment(
  p_org uuid, p_id uuid, p_new_starts_at timestamptz, p_new_professional uuid, p_new_room uuid,
  p_requested_by text, p_waiver_note text, p_expected_updated_at timestamptz,
  p_reason_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.appointments;
  v_scope text;
  v_create text;
  v_pro uuid;
  v_deadline integer;
  v_note text := nullif(btrim(p_waiver_note), '');
  v_in_window boolean;
  v_new uuid;
begin
  if p_org is null or p_id is null or p_new_starts_at is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select a.* into v_a
    from public.appointments a
   where a.id = p_id and a.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'appointment_not_found';
  end if;

  v_scope := app.permission_scope(p_org, 'agenda.edit');
  v_pro := coalesce(p_new_professional, v_a.professional_user_id);
  if not coalesce(v_scope = 'team'
                  or (v_scope = 'own' and v_a.professional_user_id = auth.uid()
                      and v_pro = auth.uid()), false) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_expected_updated_at is not null and v_a.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = '22023', message = 'appointment_changed';
  end if;
  if v_a.status <> 'scheduled' then
    raise exception using errcode = '22023', message = 'invalid_status';
  end if;
  if p_requested_by is not null and p_requested_by not in ('patient', 'clinic') then
    raise exception using errcode = '22023', message = 'invalid_requested_by';
  end if;

  if v_note is not null then
    if not app.has_permission(p_org, 'agenda.waive_late_cancel') then
      raise exception using errcode = '42501', message = 'waive_not_allowed';
    end if;
    if length(v_note) not between 5 and 200 then
      raise exception using errcode = '23514', message = 'invalid_waiver_note';
    end if;
  end if;

  v_deadline := app.cancel_deadline_hours(p_org);
  v_in_window := v_deadline > 0 and now() > v_a.starts_at - make_interval(hours => v_deadline);
  if v_in_window and p_requested_by is null then
    raise exception using errcode = '23514', message = 'cancel_requester_required';
  end if;

  if v_in_window and p_requested_by = 'patient' and v_note is null
     and now() - v_a.created_at > interval '15 minutes' then
    -- Nasce outra marcação: a função é definer e passa por cima do RLS, então confere aqui o que a
    -- política appointments_insert_creator conferiria (agenda.create, mesmo alcance).
    v_create := app.permission_scope(p_org, 'agenda.create');
    if not coalesce(v_create = 'team' or (v_create = 'own' and v_pro = auth.uid()), false) then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;

    -- A original perde a sessão (o gatilho calcula a marca; o motivo é obrigatório como na 1.27).
    update public.appointments a
       set status = 'cancelled', status_reason_id = p_reason_id, cancel_requested_by = 'patient'
     where a.id = p_id and a.organization_id = p_org;

    v_new := gen_random_uuid();
    insert into public.appointments (
      id, organization_id, patient_id, service_id, room_id, professional_user_id, starts_at,
      duration_min, status, charge_kind, price_cents, price_note, sale_id, sales_owner_user_id, notes)
    values (v_new, p_org, v_a.patient_id, v_a.service_id, coalesce(p_new_room, v_a.room_id), v_pro,
            p_new_starts_at, v_a.duration_min, 'scheduled', v_a.charge_kind, v_a.price_cents,
            v_a.price_note, v_a.sale_id, v_a.sales_owner_user_id, v_a.notes);
    return v_new;
  end if;

  perform set_config('app.rescheduling', p_id::text, true);
  -- Perdão fora do prazo: a justificativa fica na marcação (o gatilho grava quem perdoou).
  update public.appointments a
     set starts_at = p_new_starts_at, professional_user_id = v_pro,
         room_id = coalesce(p_new_room, a.room_id),
         late_cancel_waiver_note = case when v_in_window then coalesce(v_note, a.late_cancel_waiver_note)
                                        else a.late_cancel_waiver_note end
   where a.id = p_id and a.organization_id = p_org;
  perform set_config('app.rescheduling', '', true);
  return p_id;
end;
$$;

revoke all on function public.reschedule_appointment(
  uuid, uuid, timestamptz, uuid, uuid, text, text, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.reschedule_appointment(
  uuid, uuid, timestamptz, uuid, uuid, text, text, timestamptz, uuid) to authenticated;
