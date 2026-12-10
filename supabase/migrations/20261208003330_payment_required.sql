-- Tarefa 1.35: marcar só com pagamento confirmado (cheio ou sinal).
--
-- A regra da clínica (org_settings.booking_payment_mode/percent/hold/forfeit, public.set_booking_payment)
-- e a marcação "Aguardando pagamento" (appointments.status = 'pending_payment'): nasce, guarda o horário,
-- é confirmada (pending_payment -> scheduled) ou vence (-> cancelled, motivo de sistema payment_expired)
-- SEMPRE pelo banco. A tela nunca decide a situação inicial nem a promoção.
--
--  - finance_entries.appointment_part ('full' | 'deposit' | 'balance'): o atendimento passa a ter 1 lançamento
--    (cheio) ou 2 (sinal + restante); unique (appointment_id) vira unique (appointment_id, appointment_part).
--  - Permissão agenda.book_without_payment ("Marcar sem pagamento"): só o Administrador (perfil protegido, que
--    tem tudo); nenhum perfil comum ganha, e a semeadura não a dá a ninguém.
--  - Gatilho app.appointments_booking_payment (antes de gravar): decide a situação, grava a espera, exige a
--    permissão e a justificativa (5 a 200) da exceção e o próprio banco grava quem. Pré-marcação não vira
--    Realizado nem Falta (payment_pending). Reabrir um Desmarcado volta a exigir o pagamento.
--  - Gatilho app.finance_entries_confirm_booking: receber o sinal (ou o cheio) confirma; numa venda de pacote
--    sem lançamento próprio, receber a 1.ª entrada da venda confirma as sessões dela.
--  - app.expire_payment_holds (só service_role: o cron da VPS) e public.expire_payment_holds_for (membro da
--    clínica, só a própria): vencida vira Desmarcado com o motivo de sistema; os pendentes somem, o sinal pago
--    nunca é apagado; nunca vira "fora do prazo". Quem confirma ou vence é o banco, com a senha
--    app.payment_system_tokens (como a da troca de profissional), não um marcador forjável.
--
-- Decisões do construtor (o dono pode mudar):
--  - Chaves do JSON de create_appointment: paid_now_method e without_payment_note. A situação do JSON
--    ("scheduled" ou "pending_payment") vira o PEDIDO "banco, decida": create_appointment grava
--    'pending_payment' e o gatilho resolve.
--  - Gravar 'scheduled' direto na tabela com pagamento devido: recusado (23514 payment_required) no avulso;
--    em sessão de pacote (a venda aberta pelo Agendar, register_sale) vira pré-marcação até a 1.ª entrada.
--  - Desmarcar uma pré-marcação nunca é "fora do prazo" (nada foi pago): o gatilho da 1.34 não marca.
--  - Remarcar (mover) pré-marcação só move, sem a pergunta "quem pediu".
--  - Ajuste de venda "por atendimento" com sinal/restante em aberto é recusado (sale_has_part_payments).
--  - O Início (home_overview) não é tocado nesta tarefa.
--
-- 'scheduled' (grep -n "'scheduled'" supabase/migrations): FUNÇÕES TRATADAS (pending_payment vale como Agendado):
--   app.appointments_before_write            (autoria da situação: pré-marcação não é troca de situação)
--   app.guard_appointment_update             (inserir pré-marcação não exige agenda.change_status; senha do banco)
--   app.appointment_write_covered            (as colunas novas acompanham a mudança de situação)
--   app.appointments_late_cancel             (pré-marcação nunca perde a sessão; mover não pergunta "quem pediu")
--   app.check_room_capacity                  (a pré-marcação guarda a vaga da sala)
--   app.check_group_requires_room            (aula em grupo: a pré-marcação também exige sala)
--   public.room_occupancy                    (vagas da sala contam a pré-marcação)
--   app.appointments_status_reason           (pré-marcação não pede motivo; motivo payment_expired)
--   app.appointments_block_archived_patient  (paciente arquivado não ganha pré-marcação)
--   app.patients_block_archive_open          (pré-marcação é atendimento em aberto: bloqueia arquivar)
--   public.archive_patient_cancelling        (excluir paciente desmarca as pré-marcações também)
--   public.cancel_sale / sale_future_appointments_count (cancelar venda desmarca e conta as pré-marcações)
--   public.sale_balances, sales_month, sales_month_summary, appointment_sale_options, charge_options,
--     patient_summary (2 pontos)               (a sessão pré-marcada ocupa o saldo do pacote)
--   app.patient_list_rows (tem próxima marcação), app.return_queue_rows (já tem marcação futura)
--   public.create_appointment, public.reschedule_appointment, public.appointment_charge_status
--   app.appointments_charge_sync / appointments_paid_charge / appointment_create_charge (sinal + restante)
--   app.sale_session_amount, app.apply_session_charges, public.adjust_sale (1 sessão = N lançamentos)
-- DISPENSADAS (com o motivo):
--   app.appointment_occupies_sale / appointment_uses_session / check_sale_usage: já contam pending_payment como
--     ocupando a venda (status <> 'cancelled') e nunca como sessão usada (só done, no_show, fora do prazo).
--   public.set_appointment_status: pending_payment nunca é destino pedido pela tela; de pré-marcação para
--     Realizado/Falta/Agendado quem decide é o gatilho; Desmarcado passa.
--   public.agenda_day_counts: usa status <> 'cancelled' (já inclui a pré-marcação).
--   public.home_overview (Início, 1.22): fica para depois (contrato: não mexer no Início); a pré-marcação não
--     aparece no contador "agendados" até a tarefa do Início.
--   app.seed_default_roles: o Administrador tem tudo e nenhum perfil de fábrica ganha a exceção.
--   app.appointment_charge_amount (3320): pré-marcação não é 'cancelled', cobra como Agendado.
--   Os demais 'scheduled' do grep são cópias antigas, já substituídas por funções posteriores.

-- ---------------------------------------------------------------------------
-- 1. Regra da clínica
-- ---------------------------------------------------------------------------
alter table public.org_settings
  add column booking_payment_mode text not null default 'off'
    constraint org_settings_booking_payment_mode_check
    check (booking_payment_mode in ('off', 'deposit', 'full')),
  add column booking_deposit_percent smallint
    constraint org_settings_booking_deposit_percent_check
    check (booking_deposit_percent between 1 and 100),
  add column booking_hold_minutes integer not null default 120
    constraint org_settings_booking_hold_minutes_check
    check (booking_hold_minutes between 15 and 4320),
  add column late_cancel_forfeit text not null default 'full'
    constraint org_settings_late_cancel_forfeit_check
    check (late_cancel_forfeit in ('deposit', 'full')),
  add constraint org_settings_booking_deposit_needs_percent
    check (booking_payment_mode <> 'deposit' or booking_deposit_percent is not null);

-- Só a função grava (a tabela não tem GRANT de escrita). Mesmo molde de set_cancel_deadline.
create or replace function public.set_booking_payment(
  p_org uuid, p_mode text, p_percent integer, p_hold_minutes integer, p_forfeit text
)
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
  if p_mode is null or p_mode not in ('off', 'deposit', 'full') then
    raise exception using errcode = '22023', message = 'invalid_mode';
  end if;
  if p_mode = 'deposit' and (p_percent is null or p_percent not between 1 and 100) then
    raise exception using errcode = '22023', message = 'invalid_percent';
  end if;
  if p_hold_minutes is null or p_hold_minutes not between 15 and 4320 then
    raise exception using errcode = '22023', message = 'invalid_hold';
  end if;
  if p_forfeit is null or p_forfeit not in ('deposit', 'full') then
    raise exception using errcode = '22023', message = 'invalid_forfeit';
  end if;

  insert into public.org_settings (
    organization_id, booking_payment_mode, booking_deposit_percent, booking_hold_minutes,
    late_cancel_forfeit)
  values (p_org, p_mode, case when p_mode = 'deposit' then p_percent::smallint end, p_hold_minutes,
          p_forfeit)
  on conflict (organization_id) do update
    set booking_payment_mode = excluded.booking_payment_mode,
        booking_deposit_percent = excluded.booking_deposit_percent,
        booking_hold_minutes = excluded.booking_hold_minutes,
        late_cancel_forfeit = excluded.late_cancel_forfeit;
end;
$$;

revoke all on function public.set_booking_payment(uuid, text, integer, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_booking_payment(uuid, text, integer, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Atendimento: a situação nova e as colunas da espera e da exceção
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column payment_hold_until timestamptz,
  add column booked_without_payment_note text,
  add column booked_without_payment_by uuid,
  add constraint appointments_booked_without_payment_note_check
    check (booked_without_payment_note is null
           or length(booked_without_payment_note) between 5 and 200);

-- Um check só mexe na situação: Aguardando pagamento exige o prazo da espera.
alter table public.appointments drop constraint appointments_status_check;
alter table public.appointments
  add constraint appointments_status_check
    check (status in ('scheduled', 'pending_payment', 'done', 'cancelled', 'no_show')
           and (status <> 'pending_payment' or payment_hold_until is not null));

comment on column public.appointments.payment_hold_until is
  'Até quando o horário fica guardado à espera do pagamento (status pending_payment). Só o banco grava.';
comment on column public.appointments.booked_without_payment_by is
  'Quem marcou sem pagamento (exceção agenda.book_without_payment). Só o banco grava.';

-- A sessão lê da tabela só colunas sem valor (1.32c): as três novas entram no grant.
grant select (payment_hold_until, booked_without_payment_note, booked_without_payment_by)
  on public.appointments to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Lançamento: sinal e restante
-- ---------------------------------------------------------------------------
alter table public.finance_entries
  add column appointment_part text not null default 'full'
    constraint finance_entries_appointment_part_check
    check (appointment_part in ('full', 'deposit', 'balance')),
  add constraint finance_entries_part_needs_appointment
    check (appointment_id is not null or appointment_part = 'full');
alter table public.finance_entries drop constraint finance_entries_appointment_id_key;
alter table public.finance_entries
  add constraint finance_entries_appointment_part_key unique (appointment_id, appointment_part);

-- A parte (sinal, restante, cheio) é do banco: a sessão do app não a troca.
create or replace function app.finance_entries_part_lock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.appointment_part is distinct from old.appointment_part
     and current_user in ('authenticated', 'anon') then
    raise exception using errcode = '23514', message = 'appointment_part_locked';
  end if;
  return new;
end;
$$;

revoke all on function app.finance_entries_part_lock() from public, anon, authenticated, service_role;

create trigger finance_entries_part_lock
  before update on public.finance_entries
  for each row execute function app.finance_entries_part_lock();

-- ---------------------------------------------------------------------------
-- 4. Permissão nova: só o Administrador (perfil protegido, que tem tudo)
-- ---------------------------------------------------------------------------
insert into public.permission_catalog (key, area, label_key, depends_on, restricted, has_scope, levels, sort) values
  ('agenda.book_without_payment', 'agenda', 'permissions.agenda.book_without_payment', '{agenda.create}', false, false, null, 101);

-- ---------------------------------------------------------------------------
-- 5. Motivo de sistema "Pagamento não confirmado a tempo"
-- ---------------------------------------------------------------------------
alter table public.appointment_status_reasons
  drop constraint appointment_status_reasons_system_key_check;
alter table public.appointment_status_reasons
  add constraint appointment_status_reasons_system_key_check
  check (system_key in ('patient_archived', 'sale_cancelled', 'payment_expired'));

-- Cópia de app.seed_org_appointment_status_reasons da 20261208002400 (idioma da clínica), com o terceiro
-- motivo de sistema: entra em toda clínica que ainda não o tem (retroativo e idempotente); nome repetido
-- recebe "(sistema)".
create or replace function app.seed_org_appointment_status_reasons(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text := 'Venda cancelada';
  v_n integer := 0;
  v_no_contact text;
begin
  if not exists (select 1 from public.appointment_status_reasons r where r.organization_id = p_org) then
    select case when o.locale = 'pt-PT' then 'Não avisou / sem contacto'
                else 'Não avisou / sem contato' end
      into v_no_contact
      from public.organizations o where o.id = p_org;
    insert into public.appointment_status_reasons
      (organization_id, sort, label, applies_no_show, applies_cancelled, system_key)
    values
      (p_org, 1, 'Esqueceu', true, false, null),
      (p_org, 2, coalesce(v_no_contact, 'Não avisou / sem contato'), true, false, null),
      (p_org, 3, 'Imprevisto pessoal ou familiar', true, true, null),
      (p_org, 4, 'Problema de saúde', true, true, null),
      (p_org, 5, 'Trabalho ou compromisso', true, true, null),
      (p_org, 6, 'Trânsito, transporte ou clima', true, true, null),
      (p_org, 7, 'Desistiu do tratamento', true, true, null),
      (p_org, 8, 'Outro', true, true, null),
      (p_org, 1000, 'Paciente excluído', false, true, 'patient_archived');
  end if;

  if not exists (select 1 from public.appointment_status_reasons r
                  where r.organization_id = p_org and r.system_key = 'sale_cancelled') then
    while exists (select 1 from public.appointment_status_reasons r
                   where r.organization_id = p_org and r.active and lower(r.label) = lower(v_label)) loop
      v_n := v_n + 1;
      v_label := 'Venda cancelada (sistema' || case when v_n > 1 then ' ' || v_n else '' end || ')';
    end loop;
    insert into public.appointment_status_reasons
      (organization_id, sort, label, applies_no_show, applies_cancelled, system_key)
    values (p_org, 1001, v_label, false, true, 'sale_cancelled');
  end if;

  if not exists (select 1 from public.appointment_status_reasons r
                  where r.organization_id = p_org and r.system_key = 'payment_expired') then
    v_label := 'Pagamento não confirmado a tempo';
    v_n := 0;
    while exists (select 1 from public.appointment_status_reasons r
                   where r.organization_id = p_org and r.active and lower(r.label) = lower(v_label)) loop
      v_n := v_n + 1;
      v_label := 'Pagamento não confirmado a tempo (sistema' || case when v_n > 1 then ' ' || v_n else '' end || ')';
    end loop;
    insert into public.appointment_status_reasons
      (organization_id, sort, label, applies_no_show, applies_cancelled, system_key)
    values (p_org, 1002, v_label, false, true, 'payment_expired');
  end if;
end;
$$;

revoke all on function app.seed_org_appointment_status_reasons(uuid)
  from public, anon, authenticated, service_role;

select app.seed_org_appointment_status_reasons(id) from public.organizations;

-- ---------------------------------------------------------------------------
-- 6. Senha do banco para confirmar e vencer pré-marcações (como app.sale_adjust_tokens): só as funções
-- do dono gravam aqui, na própria transação; a sessão do app não lê nem grava.
-- ---------------------------------------------------------------------------
create table app.payment_system_tokens (
  appointment_id uuid not null,
  txid bigint not null,
  primary key (appointment_id, txid)
);
revoke all on table app.payment_system_tokens from public, anon, authenticated, service_role;
alter table app.payment_system_tokens enable row level security;

create or replace function app.payment_system_token_ok(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.payment_system_tokens t
                  where t.appointment_id = p_id and t.txid = txid_current())
$$;

revoke all on function app.payment_system_token_ok(uuid) from public, anon, authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 7. A decisão do banco: o pagamento é devido? E quem pode abrir a exceção?
-- ---------------------------------------------------------------------------
-- Devido = regra ligada, a cobrança é de verdade (não cortesia nem plano mensal) e ainda não há o
-- recebimento que a confirma: o sinal ou o cheio do próprio atendimento (avulso e pacote por
-- atendimento), ou alguma entrada recebida da venda (pacote à vista ou parcelado). "Cobrança a
-- definir" com a regra ligada só passa com a exceção. Só gatilhos do banco chamam (leem sempre a
-- clínica da linha).
create or replace function app.appointment_payment_due(a public.appointments)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_mode text;
  v_sale public.sales;
begin
  select o.booking_payment_mode into v_mode
    from public.org_settings o where o.organization_id = a.organization_id;
  if coalesce(v_mode, 'off') = 'off' then
    return false;
  end if;
  if a.charge_kind in ('courtesy', 'plan') then
    return false;
  end if;
  if a.charge_kind = 'pending' then
    return true;
  end if;
  if a.charge_kind = 'package' then
    select s.* into v_sale
      from public.sales s where s.id = a.sale_id and s.organization_id = a.organization_id;
    if not found then
      return false;
    end if;
    if v_sale.payment_mode <> 'per_session' then
      return not exists (
        select 1 from public.finance_entries e
         where e.organization_id = a.organization_id and e.sale_id = a.sale_id
           and e.appointment_id is null and e.status = 'paid');
    end if;
  end if;
  if app.appointment_charge_amount(a) is null then
    return false;
  end if;
  return not exists (
    select 1 from public.finance_entries e
     where e.organization_id = a.organization_id and e.appointment_id = a.id
       and e.status = 'paid' and e.appointment_part in ('full', 'deposit'));
end;
$$;

revoke all on function app.appointment_payment_due(public.appointments)
  from public, anon, authenticated, service_role;

-- A exceção "Marcar sem pagamento": pessoa logada com a permissão e justificativa de 5 a 200. Devolve
-- quem usou (o banco grava; a tela nunca informa).
create or replace function app.booking_exception_author(p_org uuid, p_note text)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
begin
  if auth.uid() is null or not app.has_permission(p_org, 'agenda.book_without_payment') then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_note is null or char_length(p_note) not between 5 and 200 then
    raise exception using errcode = '23514', message = 'invalid_payment_note';
  end if;
  return auth.uid();
end;
$$;

revoke all on function app.booking_exception_author(uuid, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Gatilho: a situação inicial, a espera, a exceção e a promoção são do banco.
--  - Insert: 'pending_payment' é o PEDIDO "banco, decida" (create_appointment o grava assim). Sem
--    pagamento devido nasce Agendado; devido: pré-marcação com a espera da clínica; com a exceção:
--    Agendado, com a justificativa e quem usou. Gravar 'scheduled' direto com pagamento devido: avulso é
--    recusado (payment_required); sessão de pacote vira pré-marcação até a 1.ª entrada.
--  - Update: espera, justificativa e autor não mudam pela sessão. De Aguardando pagamento só sai para
--    Desmarcado (ou Agendado com a exceção); Realizado e Falta são recusados (payment_pending).
--    Reabrir um Desmarcado volta a exigir o pagamento. A senha do banco (confirmação pelo recebimento,
--    vencimento) passa.
--  - Papel de confiança (manutenção, service_role): só garante a espera de uma pré-marcação inserida.
-- Ordem alfabética: depois de appointments_before_write e antes das conferências.
-- ---------------------------------------------------------------------------
create or replace function app.appointments_booking_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(btrim(new.booked_without_payment_note), '');
  v_hold integer;
begin
  select o.booking_hold_minutes into v_hold
    from public.org_settings o where o.organization_id = new.organization_id;
  v_hold := coalesce(v_hold, 120);

  if app.is_trusted_db_role() then
    if tg_op = 'INSERT' and new.status = 'pending_payment' and new.payment_hold_until is null then
      new.payment_hold_until := now() + make_interval(mins => v_hold);
    end if;
    return new;
  end if;

  -- Quem não é da clínica é recusado pelas outras regras, sem saber nada da regra de pagamento.
  if new.organization_id not in (select app.user_org_ids()) then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if app.payment_system_token_ok(old.id) then
      return new;
    end if;
    new.payment_hold_until := old.payment_hold_until;
    new.booked_without_payment_note := old.booked_without_payment_note;
    new.booked_without_payment_by := old.booked_without_payment_by;
    -- Realizado ou Falta que acaba no futuro seguraria o horário sem pagar (a trava de hora da 1.34 não
    -- vale com o prazo desligado): vale a regra do pagamento sobre o estado final, seja pela hora, pela
    -- duração ou pela troca de situação (de Agendado e Aguardando pagamento não se conta: já passaram
    -- pelo pagamento ou pela exceção).
    if new.status in ('done', 'no_show') and old.status <> 'pending_payment'
       and old.booked_without_payment_note is null
       and ((new.status is distinct from old.status and old.status <> 'scheduled' and new.starts_at > now())
         or (new.status is not distinct from old.status and new.ends_at > now()
             and (new.starts_at is distinct from old.starts_at or new.duration_min is distinct from old.duration_min)))
       and app.appointment_payment_due(new) then
      raise exception using errcode = '23514', message = 'payment_required';
    end if;
    if new.status is not distinct from old.status then
      return new;
    end if;
    if new.status = 'pending_payment' then
      raise exception using errcode = '23514', message = 'payment_pending_locked';
    end if;
    if old.status = 'pending_payment' then
      if new.status in ('done', 'no_show') then
        raise exception using errcode = '23514', message = 'payment_pending';
      end if;
      if new.status = 'scheduled' then
        if v_note is null then
          raise exception using errcode = '23514', message = 'payment_required';
        end if;
        new.booked_without_payment_by := app.booking_exception_author(new.organization_id, v_note);
        new.booked_without_payment_note := v_note;
      end if;
      return new;
    end if;
    -- Toda entrada em Agendado volta a exigir o pagamento (o que nunca foi pago não vira Agendado de
    -- graça, nem por Desmarcado, nem por Realizado ou Falta). Realizado ou Falta que já foi confirmado
    -- (pago, ou pela exceção) volta a Agendado sem nova cobrança; sem isso, é recusado.
    if new.status <> 'scheduled' then
      return new;
    end if;
    if old.status in ('done', 'no_show') and v_note is null
       and old.booked_without_payment_note is null and app.appointment_payment_due(new) then
      raise exception using errcode = '23514', message = 'payment_required';
    end if;
  else
    new.payment_hold_until := null;
    new.booked_without_payment_by := null;
    new.booked_without_payment_note := null;
    -- Realizado ou Falta só passam sem a regra se já aconteceram ou se não há pagamento devido; numa
    -- hora futura com pagamento devido valem como pedido (não seguram o horário sem pagar).
    if new.status not in ('scheduled', 'pending_payment')
       and (new.starts_at <= now() or not app.appointment_payment_due(new)) then
      return new;
    end if;
  end if;

  if not app.appointment_payment_due(new) then
    new.status := 'scheduled';
    return new;
  end if;
  if v_note is not null then
    new.booked_without_payment_by := app.booking_exception_author(new.organization_id, v_note);
    new.booked_without_payment_note := v_note;
    new.status := 'scheduled';
    return new;
  end if;
  if new.charge_kind = 'pending' then
    raise exception using errcode = '22023', message = 'pending_charge_needs_exception';
  end if;
  if tg_op = 'INSERT' and new.status = 'scheduled' and new.charge_kind = 'single' then
    raise exception using errcode = '23514', message = 'payment_required';
  end if;
  new.status := 'pending_payment';
  new.payment_hold_until := now() + make_interval(mins => v_hold);
  return new;
end;
$$;

revoke all on function app.appointments_booking_payment() from public, anon, authenticated, service_role;

create trigger appointments_booking_payment
  before insert or update on public.appointments
  for each row execute function app.appointments_booking_payment();

-- ---------------------------------------------------------------------------
-- 8. Cobrança: sinal + restante (ou cheio). Partem das versões vigentes (20261202001300 e 20261208003320).
-- ---------------------------------------------------------------------------
-- Um lançamento do atendimento (parte: full, deposit ou balance). O sinal vence hoje (ou no dia da
-- consulta, se for antes); o restante e o cheio, no dia da consulta, no fuso da clínica.
create or replace function app.appointment_insert_part(
  p_row public.appointments, p_part text, p_amount bigint
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_category uuid;
  v_method text;
  v_tz text;
  v_day date;
  v_tag text := case p_part when 'deposit' then ' (sinal)' when 'balance' then ' (restante)' else '' end;
begin
  select c.id into v_category
    from public.finance_categories c
   where c.organization_id = p_row.organization_id
     and c.kind = 'income' and c.default_key = 'sales';
  if v_category is null then
    raise exception using errcode = '22023', message = 'sales_category_missing';
  end if;

  -- A forma prevista é a da venda, se a clínica ainda a tiver.
  if p_row.sale_id is not null then
    select s.payment_method into v_method
      from public.sales s
     where s.id = p_row.sale_id and s.organization_id = p_row.organization_id;
    if v_method is not null
       and not app.is_org_payment_method(p_row.organization_id, v_method) then
      v_method := null;
    end if;
  end if;

  select o.timezone into v_tz from public.organizations o where o.id = p_row.organization_id;
  if v_tz is null then
    return;
  end if;
  v_day := (p_row.starts_at at time zone v_tz)::date;

  insert into public.finance_entries (
    organization_id, kind, description, amount_cents, due_date, category_id, planned_method,
    patient_id, appointment_id, sale_id, appointment_part)
  values (p_row.organization_id, 'income',
          left(app.appointment_charge_description(p_row), 120 - char_length(v_tag)) || v_tag,
          p_amount,
          case p_part when 'deposit' then least((now() at time zone v_tz)::date, v_day) else v_day end,
          v_category, v_method, p_row.patient_id, p_row.id, p_row.sale_id, p_part)
  -- Já existe um (pago) para esta parte: não cobra duas vezes.
  on conflict (appointment_id, appointment_part) do nothing;
end;
$$;

revoke all on function app.appointment_insert_part(public.appointments, text, bigint)
  from public, anon, authenticated, service_role;

-- Pré-marcação com Sinal: sinal = % do valor, arredondado para baixo, no mínimo 1 centavo; o restante
-- é outro lançamento. Sinal que alcança o valor todo, ou qualquer outro caso: um lançamento só.
create or replace function app.appointment_create_charge(p_row public.appointments, p_amount bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_mode text;
  v_pct smallint;
  v_dep bigint;
begin
  select o.booking_payment_mode, o.booking_deposit_percent into v_mode, v_pct
    from public.org_settings o where o.organization_id = p_row.organization_id;
  if p_row.status = 'pending_payment' and v_mode = 'deposit' and v_pct is not null then
    v_dep := greatest(p_amount * v_pct / 100, 1);
    if v_dep < p_amount then
      perform app.appointment_insert_part(p_row, 'deposit', v_dep);
      perform app.appointment_insert_part(p_row, 'balance', p_amount - v_dep);
      return;
    end if;
  end if;
  perform app.appointment_insert_part(p_row, 'full', p_amount);
end;
$$;

revoke all on function app.appointment_create_charge(public.appointments, bigint)
  from public, anon, authenticated, service_role;

-- Cobrança paga não se mexe (qualquer parte paga), e excluir leva o pendente junto.
create or replace function app.appointments_paid_charge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text;
  v_paid boolean;
begin
  if tg_op = 'UPDATE' then
    if new.charge_kind is not distinct from old.charge_kind
       and new.price_cents is not distinct from old.price_cents
       and new.sale_id is not distinct from old.sale_id then
      return new;
    end if;
    if not app.appointment_write_covered(tg_op, old, new) then
      return new;
    end if;
  else
    -- Exclusão da clínica inteira: tudo vai junto.
    if not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    if not app.is_trusted_db_role() then
      v_scope := app.permission_scope(old.organization_id, 'agenda.delete');
      if (v_scope = 'team' or (v_scope = 'own' and old.professional_user_id = auth.uid()))
         is not true then
        return old;
      end if;
    end if;
  end if;

  -- Trava os lançamentos: ninguém marca como pago no meio da mudança.
  select coalesce(bool_or(x.status = 'paid'), false) into v_paid
    from (select e.status
            from public.finance_entries e
           where e.organization_id = old.organization_id and e.appointment_id = old.id
             for update) x;
  if v_paid then
    raise exception using errcode = '23514', message = 'charge_already_paid';
  end if;

  if tg_op = 'DELETE' then
    delete from public.finance_entries e
     where e.organization_id = old.organization_id and e.appointment_id = old.id
       and e.status = 'pending';
    return old;
  end if;
  return new;
end;
$$;

-- Mantém os lançamentos em dia com o atendimento (1 cheio, ou sinal + restante).
create or replace function app.appointments_charge_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_amount bigint;
  v_charge_changed boolean;
  v_status_flip boolean;
  v_tz text;
  v_full public.finance_entries;
  v_dep public.finance_entries;
  v_bal public.finance_entries;
  v_rest bigint;
begin
  if tg_op = 'INSERT' then
    v_amount := app.appointment_charge_amount(new);
    if v_amount is not null then
      perform app.appointment_create_charge(new, v_amount);
    end if;
    return null;
  end if;

  v_charge_changed := new.charge_kind is distinct from old.charge_kind
                      or new.price_cents is distinct from old.price_cents
                      or new.sale_id is distinct from old.sale_id;
  v_status_flip := (new.status = 'cancelled') is distinct from (old.status = 'cancelled');

  if not v_charge_changed and not v_status_flip
     and new.service_id = old.service_id and new.starts_at = old.starts_at then
    return null;
  end if;

  select e.* into v_full from public.finance_entries e
   where e.organization_id = new.organization_id and e.appointment_id = new.id
     and e.appointment_part = 'full' for update;
  select e.* into v_dep from public.finance_entries e
   where e.organization_id = new.organization_id and e.appointment_id = new.id
     and e.appointment_part = 'deposit' for update;
  select e.* into v_bal from public.finance_entries e
   where e.organization_id = new.organization_id and e.appointment_id = new.id
     and e.appointment_part = 'balance' for update;

  if v_charge_changed or v_status_flip then
    v_amount := app.appointment_charge_amount(new);
    if v_amount is null then
      -- O que foi recebido (sinal ou cheio) nunca é apagado: só o pendente some.
      delete from public.finance_entries e
       where e.organization_id = new.organization_id and e.appointment_id = new.id
         and e.status = 'pending';
    elsif v_full.id is null and v_dep.id is null and v_bal.id is null then
      perform app.appointment_create_charge(new, v_amount);
    elsif v_full.id is not null then
      -- Pago não é tocado (a mudança de cobrança já foi recusada antes).
      if v_full.status = 'pending' then
        if v_full.sale_id is distinct from new.sale_id then
          -- A ligação com a venda não muda num lançamento: troca por outro.
          delete from public.finance_entries e
           where e.organization_id = new.organization_id and e.id = v_full.id;
          perform app.appointment_create_charge(new, v_amount);
          return null;
        end if;
        update public.finance_entries e
           set amount_cents = v_amount
         where e.organization_id = new.organization_id and e.id = v_full.id;
      end if;
    elsif new.status = 'cancelled' and new.late_cancel
          and coalesce((select o.late_cancel_forfeit from public.org_settings o
                         where o.organization_id = new.organization_id), 'full') = 'deposit' then
      -- Fora do prazo, a clínica escolheu perder só o sinal: o restante pendente some, o sinal fica.
      delete from public.finance_entries e
       where e.organization_id = new.organization_id and e.id = v_bal.id and e.status = 'pending';
    elsif v_dep.status = 'paid' then
      -- Sinal recebido: o restante acompanha o valor (o que já foi pago fica).
      v_rest := v_amount - v_dep.amount_cents;
      if v_bal.id is null then
        if v_rest > 0 then
          perform app.appointment_insert_part(new, 'balance', v_rest);
        end if;
      elsif v_bal.status = 'pending' then
        if v_rest > 0 then
          update public.finance_entries e
             set amount_cents = v_rest
           where e.organization_id = new.organization_id and e.id = v_bal.id;
        else
          delete from public.finance_entries e
           where e.organization_id = new.organization_id and e.id = v_bal.id;
        end if;
      end if;
    elsif v_bal.status = 'paid' then
      null; -- restante recebido antes do sinal: não se mexe
    else
      -- Nada recebido: refaz a divisão com o valor novo.
      delete from public.finance_entries e
       where e.organization_id = new.organization_id and e.appointment_id = new.id
         and e.status = 'pending';
      perform app.appointment_create_charge(new, v_amount);
    end if;
  end if;

  select o.timezone into v_tz from public.organizations o where o.id = new.organization_id;
  update public.finance_entries e
     set description = case when new.service_id <> old.service_id then
           left(app.appointment_charge_description(new),
                120 - char_length(case e.appointment_part when 'deposit' then ' (sinal)'
                                                          when 'balance' then ' (restante)' else '' end))
           || case e.appointment_part when 'deposit' then ' (sinal)'
                                      when 'balance' then ' (restante)' else '' end
         else e.description end,
         -- O vencimento acompanha o dia, a menos que alguém o tenha escolhido à parte (o sinal vence na
         -- hora de marcar e não anda).
         due_date = case when e.appointment_part <> 'deposit'
                          and e.due_date = (old.starts_at at time zone v_tz)::date
                         then (new.starts_at at time zone v_tz)::date else e.due_date end
   where e.organization_id = new.organization_id and e.appointment_id = new.id
     and e.status = 'pending'
     and (new.service_id <> old.service_id
          or (new.starts_at at time zone v_tz)::date <> (old.starts_at at time zone v_tz)::date);

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Receber confirma; vencer desmarca
-- ---------------------------------------------------------------------------
-- Confirma a pré-marcação (só o banco, com a senha da transação).
create or replace function app.confirm_booking(p_org uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.appointments a
                  where a.id = p_id and a.organization_id = p_org and a.status = 'pending_payment') then
    return;
  end if;
  insert into app.payment_system_tokens (appointment_id, txid) values (p_id, txid_current())
  on conflict do nothing;
  update public.appointments a
     set status = 'scheduled'
   where a.id = p_id and a.organization_id = p_org and a.status = 'pending_payment';
  delete from app.payment_system_tokens t where t.appointment_id = p_id and t.txid = txid_current();
end;
$$;

revoke all on function app.confirm_booking(uuid, uuid) from public, anon, authenticated, service_role;

-- Receber o sinal (ou o cheio) do atendimento confirma a marcação; numa venda de pacote sem lançamento
-- próprio por sessão, receber a 1.ª entrada confirma as sessões pré-marcadas dela. O restante não confirma.
create or replace function app.finance_entries_confirm_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if new.appointment_id is not null then
    if new.appointment_part in ('deposit', 'full') then
      perform app.confirm_booking(new.organization_id, new.appointment_id);
    end if;
  elsif new.sale_id is not null then
    for v_id in
      select a.id
        from public.appointments a
        join public.sales s on s.id = a.sale_id and s.organization_id = a.organization_id
       where a.organization_id = new.organization_id and a.sale_id = new.sale_id
         and a.status = 'pending_payment' and s.payment_mode <> 'per_session'
    loop
      perform app.confirm_booking(new.organization_id, v_id);
    end loop;
  end if;
  return null;
end;
$$;

revoke all on function app.finance_entries_confirm_booking() from public, anon, authenticated, service_role;

create trigger finance_entries_confirm_booking
  after update of status on public.finance_entries
  for each row
  when (new.status = 'paid' and old.status is distinct from 'paid')
  execute function app.finance_entries_confirm_booking();

-- Desmarca as pré-marcações vencidas (da clínica pedida, ou de todas sem p_org): motivo de sistema,
-- nunca "fora do prazo"; o lançamento pendente some pelo gatilho da cobrança e o sinal recebido fica.
-- Só o service_role executa (o cron da VPS); devolve quantas.
create or replace function app.expire_payment_holds(p_org uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a record;
  v_reason uuid;
  v_count integer := 0;
begin
  for v_a in
    select a.id, a.organization_id
      from public.appointments a
     where a.status = 'pending_payment' and a.payment_hold_until <= now()
       and (p_org is null or a.organization_id = p_org)
     order by a.payment_hold_until, a.id
       for update skip locked
  loop
    select r.id into v_reason
      from public.appointment_status_reasons r
     where r.organization_id = v_a.organization_id and r.system_key = 'payment_expired';
    -- Clínica sem o motivo de sistema: pula, para não derrubar a rodada das outras (o cron varre todas).
    continue when v_reason is null;
    insert into app.payment_system_tokens (appointment_id, txid) values (v_a.id, txid_current())
    on conflict do nothing;
    update public.appointments a
       set status = 'cancelled', status_reason_id = v_reason, status_reason = null
     where a.id = v_a.id and a.organization_id = v_a.organization_id;
    delete from app.payment_system_tokens t where t.appointment_id = v_a.id and t.txid = txid_current();
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function app.expire_payment_holds(uuid) from public, anon, authenticated, service_role;
grant execute on function app.expire_payment_holds(uuid) to service_role;

-- A mesma função para a própria clínica (a agenda chama antes de ler e de marcar): qualquer membro ativo.
create or replace function public.expire_payment_holds_for(p_org uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return app.expire_payment_holds(p_org);
end;
$$;

revoke all on function public.expire_payment_holds_for(uuid) from public, anon, authenticated, service_role;
grant execute on function public.expire_payment_holds_for(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Agendar (cópia de 20261208003320): o pedido de situação, "Receber agora" e a exceção.
-- O JSON não manda a situação final nem o autor da exceção: 'scheduled' e 'pending_payment' viram o
-- pedido "banco, decida"; paid_now_method (forma de pagamento) recebe o sinal ou o cheio na mesma
-- transação, como o chamador (a RLS do financeiro vale: sem permissão, a marcação toda é desfeita);
-- without_payment_note é a justificativa da exceção.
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
  v_method text;
  v_rows integer;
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
  v_method := nullif(btrim(p_appointment ->> 'paid_now_method'), '');
  if v_method is not null and not app.is_org_payment_method(p_org, v_method) then
    raise exception using errcode = '22023', message = 'invalid_payment_method';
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
    sales_owner_user_id, notes, status_reason_id, status_reason, price_note,
    booked_without_payment_note)
  select v_id, p_org, v_request, a.patient_id, a.service_id, a.room_id, a.professional_user_id,
         a.starts_at, a.duration_min,
         case when a.status is null or a.status in ('scheduled', 'pending_payment')
              then 'pending_payment' else a.status end,
         a.charge_kind, a.price_cents, a.sale_id, a.sales_owner_user_id, a.notes, a.status_reason_id,
         left(a.status_reason, 200), a.price_note,
         nullif(btrim(p_appointment ->> 'without_payment_note'), '')
    from jsonb_to_record(p_appointment) as a (
      patient_id uuid, service_id uuid, room_id uuid, professional_user_id uuid,
      starts_at timestamptz, duration_min integer, status text, charge_kind text,
      price_cents bigint, sale_id uuid, sales_owner_user_id uuid, notes text,
      status_reason_id uuid, status_reason text, price_note text);

  if v_method is not null then
    -- Recebe o sinal (ou o cheio) agora; o gatilho do recebimento confirma a marcação.
    update public.finance_entries e
       set status = 'paid', paid_at = now(), paid_method = v_method
     where e.organization_id = p_org and e.appointment_id = v_id
       and e.status = 'pending' and e.appointment_part in ('deposit', 'full');
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception using errcode = '42501', message = 'payment_not_received';
    end if;
  end if;
  return v_id;
end;
$$;


-- ---------------------------------------------------------------------------
-- 11. Cópias das versões vigentes, tratando pending_payment como Agendado ("em aberto").
-- ---------------------------------------------------------------------------

-- (cópia de 20261208000700_status_authorship.sql:9)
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
      new.status_changed_at := case when new.status not in ('scheduled', 'pending_payment') then now() end;
      new.status_changed_by := case when new.status not in ('scheduled', 'pending_payment') then v_by end;
      new.status_changed_origin := case when new.status not in ('scheduled', 'pending_payment') then v_actor.origin end;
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

-- (cópia de 20261208003320_late_cancel.sql:269)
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
  -- Confirmar ou vencer a pré-marcação é do banco (senha da transação), não da permissão de quem recebeu.
  if tg_op = 'UPDATE' then
    if app.payment_system_token_ok(old.id) then
      return new;
    end if;
  end if;

  if tg_op = 'INSERT' then
    v_org := new.organization_id;
    v_status_changes := new.status not in ('scheduled', 'pending_payment');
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
                                'late_cancel', 'late_cancel_waived_by', 'late_cancel_waiver_note',
                                'payment_hold_until', 'booked_without_payment_note', 'booked_without_payment_by'];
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

-- (cópia de 20261208003320_late_cancel.sql:336)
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
                                'late_cancel', 'late_cancel_waived_by', 'late_cancel_waiver_note',
                                'payment_hold_until', 'booked_without_payment_note', 'booked_without_payment_by'];
  end if;
  v_other_changes := (to_jsonb(p_new) - v_ignored) is distinct from (to_jsonb(p_old) - v_ignored);

  if not v_status_changes and not v_other_changes then
    return v_edit or v_status;
  end if;
  return (not v_status_changes or v_status) and (not v_other_changes or v_edit);
end;
$$;

-- (cópia de 20261208003320_late_cancel.sql:137)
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
     and old.status <> 'pending_payment'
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
    and now() - old.created_at > interval '15 minutes'
    -- Pré-marcação nunca foi paga: desmarcar não é perder a sessão.
    and old.status <> 'pending_payment';
  return new;
end;
$$;

-- (cópia de 20261202001000_appointments.sql:310)
create or replace function app.check_room_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity integer;
  v_taken integer;
begin
  if new.room_id is null or new.status not in ('scheduled', 'pending_payment', 'done') then
    return new;
  end if;

  -- Nada que mexa na ocupação mudou (ex.: observação, ou de Agendado para Realizado).
  if tg_op = 'UPDATE'
     and old.status in ('scheduled', 'pending_payment', 'done')
     and new.room_id is not distinct from old.room_id
     and new.starts_at = old.starts_at
     and new.duration_min = old.duration_min then
    return new;
  end if;

  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  -- Um por vez em cada sala, até o fim da transação: quem esperou conta já com o que o outro
  -- gravou.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('appointment_room:' || new.room_id::text, 0));

  select r.capacity into v_capacity
    from public.rooms r
   where r.id = new.room_id and r.organization_id = new.organization_id;
  -- Sem limite, ou sala que não é da clínica (a chave estrangeira recusa).
  if v_capacity is null then
    return new;
  end if;

  -- Pico de atendimentos ao mesmo tempo dentro do intervalo novo. A ocupação só sobe quando um
  -- começa: basta contar no início do novo e em cada início dentro dele.
  with others as (
    select a.starts_at, a.ends_at
      from public.appointments a
     where a.organization_id = new.organization_id
       and a.room_id = new.room_id
       and a.id <> new.id
       and a.status in ('scheduled', 'pending_payment', 'done')
       and a.starts_at < new.ends_at
       -- Nenhum atendimento dura mais de 720 minutos: limita o trecho do índice.
       and a.starts_at > new.starts_at - interval '720 minutes'
       and a.ends_at > new.starts_at
  ),
  instants as (
    select new.starts_at as at
    union
    select o.starts_at from others o where o.starts_at > new.starts_at
  )
  select max((select count(*) from others o where o.starts_at <= i.at and o.ends_at > i.at))
    into v_taken
    from instants i;

  if v_taken >= v_capacity then
    raise exception using errcode = '23514', message = 'room_full';
  end if;

  return new;
end;
$$;

-- (cópia de 20261208003310_group_class.sql:7)
create or replace function app.check_group_requires_room()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.room_id is not null or new.status not in ('scheduled', 'pending_payment', 'done') then
    return new;
  end if;

  -- Nada relevante mudou (ex.: observação de atendimento antigo sem sala).
  if tg_op = 'UPDATE'
     and old.status in ('scheduled', 'pending_payment', 'done')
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

-- (cópia de 20261202001300_appointment_charges.sql:399)
create or replace function public.room_occupancy(
  p_org uuid, p_starts timestamptz, p_ends timestamptz
)
returns table (room_id uuid, used integer, capacity integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if (p_ends > p_starts and p_ends - p_starts <= interval '720 minutes') is not true then
    raise exception using errcode = '22023', message = 'invalid_period';
  end if;

  return query
    with busy as (
      select a.room_id, a.starts_at, a.ends_at
        from public.appointments a
       where a.organization_id = p_org
         and a.room_id is not null
         and a.status in ('scheduled', 'pending_payment', 'done')
         and a.starts_at < p_ends
         and a.starts_at > p_starts - interval '720 minutes'
         and a.ends_at > p_starts
    ),
    instants as (
      select b.room_id, greatest(b.starts_at, p_starts) as at from busy b
    ),
    peaks as (
      select i.room_id,
             max((select count(*) from busy b
                   where b.room_id = i.room_id and b.starts_at <= i.at and b.ends_at > i.at)) as used
        from instants i
       group by i.room_id
    )
    select r.id, coalesce(p.used, 0)::integer, r.capacity
      from public.rooms r
      left join peaks p on p.room_id = r.id
     where r.organization_id = p_org
       and r.archived_at is null
     order by r.name, r.id;
end;
$$;

-- (cópia de 20261208001760_security_fixes.sql:1288)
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
  if new.status in ('scheduled', 'pending_payment', 'done') then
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
     -- Os de sistema só valem dentro da exclusão do próprio paciente ou do cancelamento da
     -- própria venda.
     or (v_reason.system_key = 'patient_archived'
         and current_setting('app.archiving_patient', true) is distinct from new.patient_id::text)
     or (v_reason.system_key = 'sale_cancelled'
         and (new.sale_id is null
              or current_setting('app.cancelling_sale', true) is distinct from new.sale_id::text))
     -- "Pagamento não confirmado a tempo" só vale vencendo uma pré-marcação (senha do banco).
     or (v_reason.system_key = 'payment_expired'
         and (tg_op <> 'UPDATE' or old.status <> 'pending_payment'
              or not app.payment_system_token_ok(new.id)))
     or (v_reason.system_key is not null
         and v_reason.system_key not in ('patient_archived', 'sale_cancelled', 'payment_expired')) then
    raise exception using errcode = '23514', message = 'status_reason_invalid';
  end if;
  return new;
end;
$$;

-- (cópia de 20261202001900_patient_archive_open.sql:69)
create or replace function app.appointments_block_archived_patient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_archived timestamptz;
begin
  if new.status not in ('scheduled', 'pending_payment') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status in ('scheduled', 'pending_payment') and new.patient_id = old.patient_id then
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

-- (cópia de 20261202001900_patient_archive_open.sql:2)
create or replace function app.patients_block_archive_open()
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
          and a.status in ('scheduled', 'pending_payment')
     ) then
    raise exception using errcode = '23514', message = 'patient_has_open_appointments';
  end if;
  return new;
end;
$$;

-- (cópia de 20261208000800_appointment_status_reasons.sql:443)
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
   where organization_id = p_org and patient_id = p_patient_id and status in ('scheduled', 'pending_payment');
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

-- (cópia de 20261208001760_security_fixes.sql:1387)
create or replace function public.cancel_sale(p_org uuid, p_sale_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cancelled timestamptz;
  v_reason uuid;
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.cancel') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select s.cancelled_at into v_cancelled
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if v_cancelled is not null then
    raise exception using errcode = '22023', message = 'sale_already_cancelled';
  end if;

  select r.id into v_reason
    from public.appointment_status_reasons r
   where r.organization_id = p_org and r.system_key = 'sale_cancelled';

  perform set_config('app.cancelling_sale', p_sale_id::text, true);
  update public.appointments a
     set status = 'cancelled', status_reason_id = v_reason, status_reason = null
   where a.organization_id = p_org and a.sale_id = p_sale_id
     and a.status in ('scheduled', 'pending_payment') and a.starts_at > now();
  perform set_config('app.cancelling_sale', '', true);

  update public.sales s
     set cancelled_at = now(), cancel_reason = left(nullif(btrim(p_reason), ''), 200)
   where s.id = p_sale_id and s.organization_id = p_org;
end;
$$;

-- (cópia de 20261208001760_security_fixes.sql:1354)
create or replace function public.sale_future_appointments_count(p_org uuid, p_sale_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.cancel') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return (select count(*)::integer
            from public.appointments a
           where a.organization_id = p_org and a.sale_id = p_sale_id
             and a.status in ('scheduled', 'pending_payment') and a.starts_at > now());
end;
$$;

-- (cópia de 20261208003320_late_cancel.sql:604)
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
              (count(*) filter (where a.status in ('scheduled', 'pending_payment')))::integer as scheduled
         from public.appointments a
        where a.organization_id = s.organization_id and a.sale_id = s.id) c
     where s.organization_id = p_org
       and s.id = any (p_sale_ids);
end;
$$;

-- (cópia de 20261208003320_late_cancel.sql:1338)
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
        (count(*) filter (where a.status in ('scheduled', 'pending_payment')))::integer as scheduled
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

-- (cópia de 20261208003320_late_cancel.sql:1487)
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
        (count(*) filter (where a.status in ('scheduled', 'pending_payment')))::integer as scheduled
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

-- (cópia de 20261208003320_late_cancel.sql:1572)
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
              (count(*) filter (where a.status in ('scheduled', 'pending_payment')))::integer as scheduled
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

-- (cópia de 20261208003320_late_cancel.sql:1633)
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
              (count(*) filter (where a.status in ('scheduled', 'pending_payment')))::integer as scheduled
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

-- (cópia de 20261208003320_late_cancel.sql:696)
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
       and a.status in ('scheduled', 'pending_payment')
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
                where a.organization_id = p_org and a.sale_id = s.id and a.status in ('scheduled', 'pending_payment')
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

-- (cópia de 20261208003320_late_cancel.sql:824)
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
           and a.status in ('scheduled', 'pending_payment')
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

-- (cópia de 20261208003320_late_cancel.sql:1023)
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
         and f.status in ('scheduled', 'pending_payment')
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

-- (cópia de 20261208003320_late_cancel.sql:1946)
create or replace function public.reschedule_appointment(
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
  if v_a.status not in ('scheduled', 'pending_payment') then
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
  v_in_window := v_a.status = 'scheduled' and v_deadline > 0 and now() > v_a.starts_at - make_interval(hours => v_deadline);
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

-- (cópia de 20261202001400_appointment_panel.sql:242)
create or replace function public.appointment_charge_status(p_org uuid, p_appointment_id uuid)
returns text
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
  v_scope := app.permission_scope(p_org, 'agenda.view');

  return (
    select case when count(e.id) = 0 then null
                when bool_and(e.status = 'paid') then 'paid' else 'pending' end
      from public.appointments a
      join public.finance_entries e
        on e.appointment_id = a.id and e.organization_id = a.organization_id
     where a.id = p_appointment_id
       and a.organization_id = p_org
       and (v_scope = 'team' or a.professional_user_id = auth.uid()));
end;
$$;

-- (cópia de 20261208002300_pack_only.sql:373)
create or replace function app.sale_session_amount(p_org uuid, p_sale_id uuid, p_appointment_id uuid)
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_others integer;
  v_sum bigint;
begin
  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     and s.payment_mode = 'per_session' and s.cancelled_at is null;
  if not found then
    return null;
  end if;
  select count(distinct e.appointment_id)::integer, coalesce(sum(e.amount_cents), 0)::bigint
    into v_others, v_sum
    from public.finance_entries e
   where e.organization_id = p_org and e.sale_id = p_sale_id
     and e.appointment_id is not null
     and e.appointment_id is distinct from p_appointment_id;
  if v_others >= v_sale.quantity - 1 then
    return nullif(greatest(v_sale.total_cents - v_sum, 0), 0);
  end if;
  return nullif(greatest(least(v_sale.unit_price_cents, v_sale.total_cents - v_sum), 0), 0);
end;
$$;

-- (cópia de 20261208002300_pack_only.sql:440)
create or replace function app.apply_session_charges(
  p_org uuid, p_sale_id uuid, p_unit bigint, p_total bigint, p_qty integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paid bigint;
  v_all integer;
  v_pending integer;
  v_last uuid;
begin
  -- Sessão com sinal ou restante em aberto: o ajuste não sabe repartir (o dono resolve antes).
  if exists (select 1 from public.finance_entries e
              where e.organization_id = p_org and e.sale_id = p_sale_id
                and e.appointment_id is not null and e.appointment_part <> 'full'
                and e.status = 'pending') then
    raise exception using errcode = '23514', message = 'sale_has_part_payments';
  end if;

  select coalesce(sum(e.amount_cents) filter (where e.status = 'paid'), 0),
         (count(distinct e.appointment_id) filter (where e.status in ('paid', 'pending')))::integer,
         (count(distinct e.appointment_id) filter (where e.status = 'pending'))::integer
    into v_paid, v_all, v_pending
    from public.finance_entries e
   where e.organization_id = p_org and e.sale_id = p_sale_id and e.appointment_id is not null;
  if v_pending = 0 then
    return;
  end if;
  if p_unit <= 0 then
    delete from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
       and e.appointment_id is not null;
    return;
  end if;

  update public.finance_entries e
     set amount_cents = p_unit
   where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
     and e.appointment_id is not null and e.amount_cents <> p_unit;

  if v_all >= p_qty then
    select e.id into v_last
      from public.finance_entries e
      join public.appointments a on a.id = e.appointment_id and a.organization_id = e.organization_id
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
     order by e.due_date desc, a.starts_at desc, e.created_at desc, e.id desc
     limit 1;
    if p_total - v_paid - p_unit * (v_pending - 1) <= 0 then
      raise exception using errcode = '23514', message = 'pending_too_small';
    end if;
    update public.finance_entries e
       set amount_cents = p_total - v_paid - p_unit * (v_pending - 1)
     where e.id = v_last and e.organization_id = p_org;
  end if;
end;
$$;

-- (cópia de 20261208003320_late_cancel.sql:1760)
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
    select coalesce(sum(e.amount_cents), 0), count(distinct e.appointment_id)::integer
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
