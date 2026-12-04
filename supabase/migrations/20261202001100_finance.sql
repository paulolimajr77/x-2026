-- Financeiro › Lançamentos (tarefa 1.21).
--
--  - finance_categories: as categorias de receita e de despesa da clínica. As padrão nascem da
--    semeadura (app.seed_org_finance), podem ser renomeadas e arquivadas; nada se apaga.
--  - finance_entries: receitas e despesas. Dinheiro em centavos, na moeda da clínica; o
--    vencimento é dia civil. A repetição (fixa ou parcelada) não muda depois de criada: editar
--    muda só aquela ocorrência.
--  - O primeiro lançamento trava país e moeda da clínica.
--  - Leitura: finance.view, ou patients.finance_view nos lançamentos com paciente. Criar e
--    editar: finance.create / finance.edit, ou patients.finance_edit nas receitas com paciente.
--    Apagar: finance.delete.
--  - Lançamentos de atendimento (1.15) e de venda (1.19) são criados por funções security
--    definer do esquema app: a sessão do app não liga lançamento a atendimento.

-- ---------------------------------------------------------------------------
-- Categorias
-- ---------------------------------------------------------------------------
create table public.finance_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('income', 'expense')),
  -- Categoria padrão: a chave diz o nome quando "name" é nulo. Própria: sem chave, com nome.
  default_key text,
  name text check (name is null or (name = btrim(name) and char_length(name) between 1 and 40)),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  -- Alvo da chave estrangeira dos lançamentos: categoria só serve ao mesmo tipo.
  unique (id, organization_id, kind),
  unique (organization_id, kind, default_key),
  constraint finance_categories_needs_name check (default_key is not null or name is not null),
  constraint finance_categories_default_key check (
    default_key is null
    or (kind = 'income' and default_key in ('loans', 'investments', 'refund', 'sales'))
    or (kind = 'expense'
        and default_key in ('operational', 'rent', 'payroll', 'taxes', 'supplies', 'marketing'))
  )
);

create unique index finance_categories_name_unique
  on public.finance_categories (organization_id, kind, lower(name))
  where name is not null;

comment on table public.finance_categories is
  'Categorias de receita e de despesa da clínica. Padrão: default_key; name nulo = nome padrão.';

create trigger zz_guard_immutable_keys
  before update on public.finance_categories
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'kind', 'default_key', 'created_at');

select app.enable_audit('public.finance_categories');

-- ---------------------------------------------------------------------------
-- Lançamentos
-- ---------------------------------------------------------------------------
create table public.finance_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('income', 'expense')),
  description text not null
    check (char_length(btrim(description)) >= 1 and char_length(description) <= 120),
  amount_cents bigint not null check (amount_cents > 0),
  due_date date not null,
  category_id uuid not null,
  planned_method text,
  status text not null default 'pending' check (status in ('pending', 'paid')),
  paid_at timestamptz,
  paid_method text,
  -- Só receita tem paciente; só despesa tem fornecedor.
  patient_id uuid,
  supplier_name text check (char_length(supplier_name) <= 120),
  appointment_id uuid,
  -- A venda entra na tarefa 1.19, que troca esta trava pela chave estrangeira composta.
  sale_id uuid constraint finance_entries_sale_id_pending check (sale_id is null),
  installment_number smallint,
  installment_count smallint,
  recurrence_group_id uuid,
  recurrence_kind text not null default 'single'
    check (recurrence_kind in ('single', 'fixed', 'installments')),
  recurrence_interval text check (recurrence_interval in (
    'weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'annual')),
  notes text check (char_length(notes) <= 100),
  -- O pedido da tela que criou o lançamento e a posição dele no lote: reenviar o mesmo pedido não
  -- grava de novo. Nulos nos lançamentos que o próprio banco cria (atendimento, venda).
  client_request_id uuid,
  request_seq smallint,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (appointment_id),
  unique (organization_id, client_request_id, request_seq),
  constraint finance_entries_request check ((client_request_id is null) = (request_seq is null)),
  constraint finance_entries_paid_at check ((status = 'paid') = (paid_at is not null)),
  constraint finance_entries_paid_method check (paid_method is null or status = 'paid'),
  constraint finance_entries_patient_income check (patient_id is null or kind = 'income'),
  constraint finance_entries_supplier_expense check (supplier_name is null or kind = 'expense'),
  constraint finance_entries_installment check (
    (installment_number is null and installment_count is null)
    or (installment_number is not null and installment_count is not null
        and installment_number between 1 and installment_count)),
  constraint finance_entries_recurrence check (
    (recurrence_kind <> 'fixed' or recurrence_interval is not null)
    and (recurrence_kind <> 'single'
         or (recurrence_interval is null and recurrence_group_id is null))),
  foreign key (category_id, organization_id, kind)
    references public.finance_categories (id, organization_id, kind),
  foreign key (patient_id, organization_id)
    references public.patients (id, organization_id),
  foreign key (appointment_id, organization_id)
    references public.appointments (id, organization_id)
);

create index finance_entries_org_due_idx
  on public.finance_entries (organization_id, due_date);
create index finance_entries_org_patient_idx
  on public.finance_entries (organization_id, patient_id, due_date)
  where patient_id is not null;

comment on table public.finance_entries is
  'Receitas e despesas da clínica, em centavos na moeda dela. due_date é dia civil.';

-- ---------------------------------------------------------------------------
-- Autoria, categoria arquivada e o que a sessão do app não pode ligar sozinha. Roda com os direitos de quem grava:
-- dentro de uma função security definer do dono, current_user é o dono.
-- ---------------------------------------------------------------------------
create or replace function app.finance_entries_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_category_chosen boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    v_category_chosen := new.category_id is distinct from old.category_id;
  end if;
  -- Categoria arquivada não se escolhe mais; quem já está nela fica. Só a sessão do app: o que o
  -- próprio banco cria (atendimento, venda) não falha porque a clínica arquivou a padrão.
  if v_category_chosen and current_user in ('anon', 'authenticated')
     and exists (select 1 from public.finance_categories c
                  where c.id = new.category_id and c.organization_id = new.organization_id
                    and c.archived_at is not null) then
    raise exception using errcode = '23514', message = 'category_archived';
  end if;

  if tg_op = 'INSERT' then
    if current_user in ('anon', 'authenticated') and new.appointment_id is not null then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
    if auth.uid() is not null then
      new.created_by := auth.uid();
      new.created_at := now();
      new.updated_at := now();
    end if;
  else
    -- Todo update avança updated_at, até dois na mesma transação: quem edita manda o valor que
    -- viu e não grava por cima de outra mudança (inclusive de um pagamento).
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  end if;
  return new;
end;
$$;

revoke all on function app.finance_entries_before_write() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Forma de pagamento prevista e usada: do país da clínica ou própria dela. security definer
-- porque o lançamento também nasce de quem não lê o financeiro; antes de olhar qualquer coisa,
-- quem age por sessão precisa ser membro ativo da clínica da linha.
-- ---------------------------------------------------------------------------
create or replace function app.check_finance_methods()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_planned boolean;
  v_paid boolean;
begin
  v_planned := new.planned_method is not null;
  v_paid := new.paid_method is not null;
  if tg_op = 'UPDATE' then
    v_planned := v_planned and new.planned_method is distinct from old.planned_method;
    v_paid := v_paid and new.paid_method is distinct from old.paid_method;
  end if;
  if not v_planned and not v_paid then
    return new;
  end if;

  if auth.uid() is not null
     and (new.organization_id in (select app.user_org_ids())) is not true then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if (v_planned and not app.is_org_payment_method(new.organization_id, new.planned_method))
     or (v_paid and not app.is_org_payment_method(new.organization_id, new.paid_method)) then
    raise exception using errcode = '22023', message = 'invalid_payment_method';
  end if;
  return new;
end;
$$;

revoke all on function app.check_finance_methods() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Trava da moeda: o primeiro valor em dinheiro fixa país e moeda da clínica. Usada aqui e nas
-- vendas (1.19), sempre por gatilho AFTER INSERT (só roda depois de a linha ter sido aceita).
-- ---------------------------------------------------------------------------
create or replace function app.lock_org_currency(p_org uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.organizations
     set currency_locked_at = now()
   where id = p_org
     and currency_locked_at is null
$$;

revoke all on function app.lock_org_currency(uuid) from public, anon, authenticated, service_role;

create or replace function app.lock_currency_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.lock_org_currency(new.organization_id);
  return null;
end;
$$;

revoke all on function app.lock_currency_after_insert() from public, anon, authenticated, service_role;

create trigger finance_entries_before_write
  before insert or update on public.finance_entries
  for each row execute function app.finance_entries_before_write();

create trigger finance_entries_methods
  before insert or update on public.finance_entries
  for each row execute function app.check_finance_methods();

create trigger zz_guard_immutable_keys
  before update on public.finance_entries
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'kind', 'appointment_id', 'sale_id', 'installment_number',
    'installment_count', 'recurrence_group_id', 'recurrence_kind', 'recurrence_interval',
    'client_request_id', 'request_seq', 'created_by', 'created_at');

create trigger finance_entries_lock_currency
  after insert on public.finance_entries
  for each row execute function app.lock_currency_after_insert();

select app.enable_audit('public.finance_entries');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
-- Clínicas de quem chama em que a permissão vale. Nas políticas é avaliada uma vez por
-- consulta, e não a cada lançamento.
create or replace function app.orgs_with_permission(p_key text)
returns setof uuid
language sql
stable
set search_path = ''
as $$
  select o from app.user_org_ids() as o where app.has_permission(o, p_key)
$$;

revoke all on function app.orgs_with_permission(text) from public, anon, authenticated, service_role;
grant execute on function app.orgs_with_permission(text) to authenticated, service_role;

revoke all on table public.finance_categories from public, anon, authenticated, service_role;
grant select, insert, update on table public.finance_categories to authenticated;
grant select on table public.finance_categories to service_role;

alter table public.finance_categories enable row level security;

create policy finance_categories_select_viewer
  on public.finance_categories for select to authenticated
  using (organization_id in (select app.orgs_with_permission('finance.view'))
         or organization_id in (select app.orgs_with_permission('patients.finance_view')));

create policy finance_categories_insert_editor
  on public.finance_categories for insert to authenticated
  with check (organization_id in (select app.orgs_with_permission('finance.edit'))
              and default_key is null);

create policy finance_categories_update_editor
  on public.finance_categories for update to authenticated
  using (organization_id in (select app.orgs_with_permission('finance.edit')))
  with check (organization_id in (select app.orgs_with_permission('finance.edit')));

revoke all on table public.finance_entries from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.finance_entries to authenticated;
grant select on table public.finance_entries to service_role;

alter table public.finance_entries enable row level security;

create policy finance_entries_select_viewer
  on public.finance_entries for select to authenticated
  using (organization_id in (select app.orgs_with_permission('finance.view'))
         or (patient_id is not null
             and organization_id in (select app.orgs_with_permission('patients.finance_view'))));

create policy finance_entries_insert_creator
  on public.finance_entries for insert to authenticated
  with check (organization_id in (select app.orgs_with_permission('finance.create'))
              or (kind = 'income' and patient_id is not null
                  and organization_id in (select app.orgs_with_permission('patients.finance_edit'))));

create policy finance_entries_update_editor
  on public.finance_entries for update to authenticated
  using (organization_id in (select app.orgs_with_permission('finance.edit'))
         or (patient_id is not null
             and organization_id in (select app.orgs_with_permission('patients.finance_edit'))))
  with check (organization_id in (select app.orgs_with_permission('finance.edit'))
              or (patient_id is not null
                  and organization_id in (select app.orgs_with_permission('patients.finance_edit'))));

create policy finance_entries_delete_remover
  on public.finance_entries for delete to authenticated
  using (organization_id in (select app.orgs_with_permission('finance.delete')));

-- ---------------------------------------------------------------------------
-- Grava um lote de ocorrências de uma vez (um lançamento ou a repetição toda). Como o chamador:
-- RLS, travas e gatilhos valem para cada linha, e uma recusa desfaz o lote. A clínica é a do
-- parâmetro; o que vier no JSON com outro nome de coluna é ignorado. Datas e valores vêm de
-- lib/finance/recurrence.ts. p_request_id é o pedido da tela: se já gravou na clínica, devolve os
-- mesmos lançamentos sem criar nada.
-- ---------------------------------------------------------------------------
create or replace function public.create_finance_entries(
  p_org uuid, p_entries jsonb, p_request_id uuid
)
returns setof uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_request_id is null or p_entries is null or jsonb_typeof(p_entries) <> 'array'
     or jsonb_array_length(p_entries) not between 1 and 60 then
    raise exception using errcode = '22023', message = 'invalid_entries';
  end if;

  -- Um envio por vez de cada pedido: quem esperou já enxerga o que o outro gravou.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'finance_request:' || p_org::text || ':' || p_request_id::text, 0));

  if exists (select 1 from public.finance_entries f
              where f.organization_id = p_org and f.client_request_id = p_request_id) then
    return query
      select f.id from public.finance_entries f
       where f.organization_id = p_org and f.client_request_id = p_request_id
       order by f.request_seq;
    return;
  end if;

  return query
    insert into public.finance_entries as f (
      organization_id, kind, description, amount_cents, due_date, category_id, planned_method,
      status, paid_at, paid_method, patient_id, supplier_name, installment_number,
      installment_count, recurrence_group_id, recurrence_kind, recurrence_interval, notes,
      client_request_id, request_seq)
    select p_org, e.kind, e.description, e.amount_cents, e.due_date, e.category_id,
           e.planned_method, coalesce(e.status, 'pending'), e.paid_at, e.paid_method, e.patient_id,
           e.supplier_name, e.installment_number, e.installment_count, e.recurrence_group_id,
           coalesce(e.recurrence_kind, 'single'), e.recurrence_interval, e.notes,
           p_request_id, item.seq::smallint
      from jsonb_array_elements(p_entries) with ordinality as item (value, seq)
     cross join lateral jsonb_to_record(item.value) as e (
        kind text, description text, amount_cents bigint, due_date date, category_id uuid,
        planned_method text, status text, paid_at timestamptz, paid_method text, patient_id uuid,
        supplier_name text, installment_number smallint, installment_count smallint,
        recurrence_group_id uuid, recurrence_kind text, recurrence_interval text, notes text)
     order by item.seq
    returning f.id;
end;
$$;

revoke all on function public.create_finance_entries(uuid, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_finance_entries(uuid, jsonb, uuid) to authenticated;

-- Marca como recebido ou pago. Como o chamador: quem não pode editar o lançamento recebe
-- entry_not_found, sem saber se ele existe.
create or replace function public.mark_entry_paid(
  p_org uuid, p_entry_id uuid, p_paid_at timestamptz, p_method text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
begin
  -- A trava de linha passa pela política de update: só acha quem pode editar.
  select e.status into v_status
    from public.finance_entries e
   where e.id = p_entry_id and e.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'entry_not_found';
  end if;
  if v_status = 'paid' then
    raise exception using errcode = '22023', message = 'entry_already_paid';
  end if;

  update public.finance_entries e
     set status = 'paid', paid_at = p_paid_at, paid_method = p_method
   where e.id = p_entry_id and e.organization_id = p_org;
end;
$$;

revoke all on function public.mark_entry_paid(uuid, uuid, timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function public.mark_entry_paid(uuid, uuid, timestamptz, text) to authenticated;

-- Os três cartões do mês (pelo vencimento): a receber e a pagar são o que está pendente; o
-- resultado previsto é entradas menos saídas, pagas e pendentes. Vencido: pendente com
-- vencimento antes de hoje, no fuso da clínica. Como o chamador: soma só o que ele lê.
create or replace function public.finance_month_summary(p_org uuid, p_month date)
returns table (
  receivable_cents bigint, payable_cents bigint, result_cents bigint, overdue_count integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    coalesce(sum(e.amount_cents) filter (where e.kind = 'income' and e.status = 'pending'), 0)::bigint,
    coalesce(sum(e.amount_cents) filter (where e.kind = 'expense' and e.status = 'pending'), 0)::bigint,
    coalesce(sum(case when e.kind = 'income' then e.amount_cents else -e.amount_cents end), 0)::bigint,
    (count(e.id) filter (
       where e.status = 'pending' and e.due_date < (now() at time zone o.timezone)::date))::integer
    from public.organizations o
    left join public.finance_entries e
      on e.organization_id = o.id
     and e.organization_id = p_org
     and e.due_date >= date_trunc('month', p_month::timestamp)::date
     and e.due_date < (date_trunc('month', p_month::timestamp) + interval '1 month')::date
   where o.id = p_org
$$;

revoke all on function public.finance_month_summary(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.finance_month_summary(uuid, date) to authenticated;

-- O que ficou para trás: pendentes com vencimento antes do mês mostrado E antes de hoje (no fuso
-- da clínica), por tipo. A tela avisa e leva ao mês do mais antigo. Como o chamador: a RLS
-- decide o que conta.
create or replace function public.finance_earlier_overdue(p_org uuid, p_month date)
returns table (kind text, overdue_count integer, total_cents bigint, oldest_due date)
language sql
stable
security invoker
set search_path = ''
as $$
  select e.kind, count(*)::integer, sum(e.amount_cents)::bigint, min(e.due_date)
    from public.organizations o
    join public.finance_entries e on e.organization_id = o.id
   where o.id = p_org
     and e.organization_id = p_org
     and e.status = 'pending'
     and e.due_date < least(date_trunc('month', p_month::timestamp)::date,
                            (now() at time zone o.timezone)::date)
   group by e.kind
$$;

revoke all on function public.finance_earlier_overdue(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.finance_earlier_overdue(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Nomes dos pacientes que aparecem nos lançamentos. security definer porque quem cuida do
-- financeiro nem sempre vê o cadastro: exige finance.view na clínica pedida e devolve só o nome,
-- e só de quem tem lançamento nela.
-- ---------------------------------------------------------------------------
create or replace function public.finance_patient_labels(p_org uuid, p_ids uuid[])
returns table (id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'finance.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select p.id, p.full_name
      from public.patients p
     where p.organization_id = p_org
       and p.id = any (p_ids)
       and exists (select 1 from public.finance_entries e
                    where e.organization_id = p_org and e.patient_id = p.id);
end;
$$;

revoke all on function public.finance_patient_labels(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.finance_patient_labels(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Categorias padrão por clínica. A chave padrão não muda e a categoria não se apaga: semear de
-- novo não ressuscita nem desfaz nada.
-- ---------------------------------------------------------------------------
create or replace function app.seed_org_finance(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.finance_categories (organization_id, kind, default_key)
  select p_org, v.kind, v.default_key
    from (values
      ('income', 'sales'), ('income', 'loans'), ('income', 'investments'), ('income', 'refund'),
      ('expense', 'operational'), ('expense', 'rent'), ('expense', 'payroll'),
      ('expense', 'taxes'), ('expense', 'supplies'), ('expense', 'marketing')
    ) as v(kind, default_key)
  on conflict do nothing;
end;
$$;

revoke all on function app.seed_org_finance(uuid) from public, anon, authenticated, service_role;

select app.seed_clinic_defaults(id) from public.organizations;
