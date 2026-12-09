-- Tarefa 1.41 (achados do levantamento de qualidade): o que é do banco.
--  1. Atendimento avulso: trocar só o profissional (ou a hora, a sala) não mexe no preço, na
--     justificativa nem em quem/quando mudou o preço.
--  4. Parcela de venda e valor recebido: o valor da parcela de venda só muda (e ela só some) pelo
--     ajuste ou pelo cancelamento da venda; lançamento pago não muda de valor; reabrir um
--     recebimento pede motivo e respeita o prazo da clínica (org_settings.entry_reopen_days).
--  5. public.save_business_hours: os 7 dias numa transação só.

-- ---------------------------------------------------------------------------
-- 1. Preço do avulso (cópia de 20261208001760:203): mudou só quem atende, a hora ou a sala, o preço
-- e a justificativa ficam como estão (antes o autor e a data eram regravados).
-- ---------------------------------------------------------------------------
create or replace function app.appointments_price_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table bigint;
begin
  -- Quem mudou é sempre o banco que diz.
  if tg_op = 'UPDATE' then
    if (new.price_cents, new.service_id, new.charge_kind, new.price_note)
       is not distinct from
       (old.price_cents, old.service_id, old.charge_kind, old.price_note) then
      new.price_changed_by := old.price_changed_by;
      new.price_changed_at := old.price_changed_at;
      return new;
    end if;
  end if;
  if new.charge_kind is distinct from 'single' then
    new.price_note := null;
    new.price_changed_by := null;
    new.price_changed_at := null;
    return new;
  end if;
  if app.is_trusted_db_role() then
    return new;
  end if;
  -- Serviço de outra clínica: a chave estrangeira composta recusa com o erro certo.
  if not exists (select 1 from public.services s
                  where s.id = new.service_id and s.organization_id = new.organization_id) then
    return new;
  end if;

  v_table := app.table_single_price(new.organization_id, new.service_id, new.professional_user_id);
  if new.price_cents is not distinct from v_table then
    new.price_note := null;
    new.price_changed_by := null;
    new.price_changed_at := null;
    return new;
  end if;
  if not app.has_permission(new.organization_id, 'agenda.price_override') then
    raise exception using errcode = '42501', message = 'price_not_allowed';
  end if;
  new.price_note := nullif(btrim(coalesce(new.price_note, '')), '');
  if new.price_note is null then
    raise exception using errcode = '22023', message = 'price_note_required';
  end if;
  new.price_changed_by := auth.uid();
  new.price_changed_at := now();
  return new;
end;
$$;

revoke all on function app.appointments_price_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Prazo para reabrir um recebimento (da clínica) e o motivo guardado na linha
-- ---------------------------------------------------------------------------
alter table public.org_settings
  add column entry_reopen_days integer not null default 7
    check (entry_reopen_days between 0 and 90);

alter table public.finance_entries
  add column reopen_reason text,
  add column reopened_by uuid,
  add column reopened_at timestamptz,
  -- Hora real em que o recebimento foi registrado (o prazo de reabrir conta daqui, não do paid_at
  -- digitado). Só o gatilho grava; a API não.
  add column paid_recorded_at timestamptz;

update public.finance_entries set paid_recorded_at = updated_at where status = 'paid';

-- Só a sessão lê; quem grava é a função abaixo (a tabela não tem GRANT de escrita), e só o Administrador.
create or replace function public.set_entry_reopen_days(p_org uuid, p_days integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null
     or p_org not in (select app.user_org_ids())
     or not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_days is null or p_days < 0 or p_days > 90 then
    raise exception using errcode = '22023', message = 'invalid_days';
  end if;

  insert into public.org_settings (organization_id, entry_reopen_days)
  values (p_org, p_days)
  on conflict (organization_id) do update set entry_reopen_days = excluded.entry_reopen_days;
end;
$$;

revoke all on function public.set_entry_reopen_days(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.set_entry_reopen_days(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Trava: parcela de venda e lançamento pago. Os outros campos seguem editáveis.
-- Passam: o ajuste da venda (token de adjust_sale), o cancelamento (app.cancelling_sale e o que o
-- gatilho da venda cancelada apaga) e o que o próprio atendimento faz na cobrança da sessão
-- (app.appointments_charge_sync / appointments_paid_charge, security definer: current_user não
-- é a sessão do app).
-- ---------------------------------------------------------------------------
-- A tabela do token não é legível pela sessão: quem pergunta é esta função.
create or replace function app.sale_is_adjusting(p_sale_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.sale_adjust_tokens t
                  where t.sale_id = p_sale_id and t.txid = txid_current())
$$;

revoke all on function app.sale_is_adjusting(uuid) from public, anon, authenticated, service_role;
grant execute on function app.sale_is_adjusting(uuid) to authenticated, service_role;

create or replace function app.finance_entries_sale_lock()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_passes boolean;
begin
  -- Papel de confiança (como app.is_trusted_db_role, que a sessão não executa).
  if coalesce(nullif(current_setting('role', true), 'none'), session_user::text)
       in ('postgres', 'service_role', 'supabase_admin') then
    if tg_op <> 'DELETE' then
      new.paid_recorded_at := case when new.status = 'paid'
        then coalesce(new.paid_recorded_at, now()) end;
    end if;
    return case tg_op when 'DELETE' then old else new end;
  end if;
  -- Parcela nova presa a uma venda só nasce pela venda: as funções do banco (security definer, como
  -- create_sale_entries, redistribute_sale_pending e a cobrança do atendimento) rodam com outro
  -- current_user; o da API é sempre authenticated/anon e não se troca (nada de marcador forjável).
  -- O que é do banco (motivo e autor da reabertura, hora do registro) a API não grava: zera.
  if tg_op = 'INSERT' then
    if new.sale_id is not null and current_user in ('authenticated', 'anon') then
      raise exception using errcode = '23514', message = 'sale_entry_locked';
    end if;
    new.reopen_reason := null;
    new.reopened_by := null;
    new.reopened_at := null;
    new.paid_recorded_at := case when new.status = 'paid' then now() end;
    return new;
  end if;
  -- Voltar um recebimento a pendente (e gravar o motivo da reabertura) só pela public.reopen_entry,
  -- que confere motivo e prazo e liga este marcador; a API direta não contorna a regra (lei 2).
  if tg_op = 'UPDATE'
     and ((old.status = 'paid' and new.status is distinct from 'paid')
          or new.reopen_reason is distinct from old.reopen_reason
          or new.reopened_by is distinct from old.reopened_by
          or new.reopened_at is distinct from old.reopened_at)
     and current_setting('app.reopening_entry', true) is distinct from old.id::text then
    raise exception using errcode = '23514', message = 'reopen_required';
  end if;
  -- A hora do registro é do banco: nasce ao passar a pago, fica enquanto pago, some ao reabrir.
  if tg_op = 'UPDATE' then
    new.paid_recorded_at := case when new.status <> 'paid' then null
      when old.status = 'paid' then old.paid_recorded_at else now() end;
  end if;
  -- Lançamento já pago não muda a data do recebimento pela API (o prazo de reabrir conta dela).
  if tg_op = 'UPDATE' and old.status = 'paid' and new.status = 'paid'
     and new.paid_at is distinct from old.paid_at then
    raise exception using errcode = '23514', message = 'paid_entry_locked';
  end if;
  -- Ligar um avulso a uma venda pela API também é recusado (a parcela só nasce pela venda).
  if tg_op = 'UPDATE' and old.sale_id is null and new.sale_id is not null
     and current_user in ('authenticated', 'anon') then
    raise exception using errcode = '23514', message = 'sale_entry_locked';
  end if;
  -- Valor igual e mesma venda: nada que travar aqui (mudar de venda é como mudar o valor).
  if tg_op = 'UPDATE' and new.amount_cents is not distinct from old.amount_cents
     and new.sale_id is not distinct from old.sale_id then
    return new;
  end if;

  if old.sale_id is not null then
    v_passes := app.sale_is_adjusting(old.sale_id)
      or current_setting('app.cancelling_sale', true) is not distinct from old.sale_id::text
      -- gatilho da venda cancelada: apaga o que ainda não foi pago
      or (old.status = 'pending'
          and exists (select 1 from public.sales s
                       where s.id = old.sale_id and s.organization_id = old.organization_id
                         and s.cancelled_at is not null))
      -- cobrança da sessão mantida pelo atendimento (função security definer do banco)
      or (old.appointment_id is not null and current_user not in ('authenticated', 'anon'));
    if not v_passes then
      raise exception using errcode = '23514', message = 'sale_entry_locked';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.status = 'paid' then
    raise exception using errcode = '23514', message = 'paid_entry_locked';
  end if;
  return case tg_op when 'DELETE' then old else new end;
end;
$$;

revoke all on function app.finance_entries_sale_lock() from public, anon, authenticated, service_role;

create trigger finance_entries_sale_lock
  before insert or update or delete on public.finance_entries
  for each row execute function app.finance_entries_sale_lock();

-- ---------------------------------------------------------------------------
-- Reabrir um recebimento: motivo obrigatório e prazo da clínica (o Administrador reabre sempre).
-- A de 3 argumentos sai, para não ser caminho de fuga do motivo.
-- ---------------------------------------------------------------------------
drop function public.reopen_entry(uuid, uuid, timestamptz);

create function public.reopen_entry(
  p_org uuid, p_entry_id uuid, p_seen_updated_at timestamptz, p_reason text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_updated_at timestamptz;
  v_recorded_at timestamptz;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_days integer;
begin
  if v_reason = '' or length(v_reason) > 200 then
    raise exception using errcode = '22023', message = 'reason_required';
  end if;
  -- A trava de linha passa pela política de update: só acha quem pode editar.
  select e.status, e.updated_at, coalesce(e.paid_recorded_at, e.updated_at)
    into v_status, v_updated_at, v_recorded_at
    from public.finance_entries e
   where e.id = p_entry_id and e.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'entry_not_found';
  end if;
  if v_status <> 'paid' then
    raise exception using errcode = '22023', message = 'entry_not_paid';
  end if;
  -- Mudou depois que a tela o leu (outra edição, outro estorno): não grava por cima.
  if v_updated_at is distinct from p_seen_updated_at then
    raise exception using errcode = '22023', message = 'entry_changed';
  end if;

  select coalesce((select o.entry_reopen_days from public.org_settings o
                    where o.organization_id = p_org), 7) into v_days;
  if v_recorded_at < now() - make_interval(days => v_days) and not app.is_clinic_admin(p_org) then
    raise exception using errcode = '22023', message = 'reopen_window_closed';
  end if;

  perform set_config('app.reopening_entry', p_entry_id::text, true);
  update public.finance_entries e
     set status = 'pending', paid_at = null, paid_method = null, paid_recorded_at = null,
         reopen_reason = v_reason, reopened_by = auth.uid(), reopened_at = now()
   where e.id = p_entry_id and e.organization_id = p_org;
end;
$$;

revoke all on function public.reopen_entry(uuid, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function public.reopen_entry(uuid, uuid, timestamptz, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Horários da clínica: os 7 dias numa transação só (a RLS de business_hours continua valendo)
-- ---------------------------------------------------------------------------
create or replace function public.save_business_hours(p_org uuid, p_days jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_day jsonb;
  v_rows integer;
begin
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) <> 7
     or (select count(distinct d ->> 'weekday') from jsonb_array_elements(p_days) d
          where (d ->> 'weekday') in ('1', '2', '3', '4', '5', '6', '7')) <> 7 then
    raise exception using errcode = '22023', message = 'invalid_days';
  end if;

  for v_day in select d from jsonb_array_elements(p_days) d loop
    update public.business_hours h
       set is_open = (v_day ->> 'is_open')::boolean,
           opens_at = (v_day ->> 'opens_at')::time,
           closes_at = (v_day ->> 'closes_at')::time
     where h.organization_id = p_org and h.weekday = (v_day ->> 'weekday')::smallint;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
  end loop;
end;
$$;

revoke all on function public.save_business_hours(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_business_hours(uuid, jsonb) to authenticated;
