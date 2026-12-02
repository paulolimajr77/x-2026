-- Formas de pagamento da clínica (tarefa 1.4, doc 12 §32).
--
--  - app.country_payment_methods(país): a lista FIXA de formas de cada país. É a mesma de
--    getCountryConfig(...).paymentMethods (o teste tests/unit/payment-methods.test.ts lê este
--    arquivo e confere a igualdade). Usada também por lançamentos e vendas (1.19, 1.21).
--  - public.org_payment_methods: só guarda o que a clínica DESLIGOU ou religou. Sem linha =
--    aceita. Gatilho recusa chave fora da lista do país da clínica.
--  - Leitura: membro ATIVO. Escrita (insert/update): clinic_settings.payment_methods_edit NA
--    clínica da linha. Ninguém apaga: "Aceitar" vira update para accepted = true.

-- ---------------------------------------------------------------------------
-- Lista por país
-- ---------------------------------------------------------------------------
create or replace function app.country_payment_methods(p_country text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_country
    when 'BR' then array['pix', 'cash', 'debit_card', 'credit_card', 'boleto', 'bank_transfer', 'wallet_link', 'wellhub', 'totalpass', 'other']::text[]
    when 'PT' then array['mbway', 'multibanco', 'cash', 'debit_card', 'credit_card', 'sepa_transfer', 'wallet_link', 'other']::text[]
    else '{}'::text[]
  end
$$;

revoke all on function app.country_payment_methods(text) from public, anon;
grant execute on function app.country_payment_methods(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tabela
-- ---------------------------------------------------------------------------
create table public.org_payment_methods (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  method_key text not null check (length(method_key) between 1 and 40),
  accepted boolean not null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, method_key)
);

comment on table public.org_payment_methods is
  'Formas de pagamento que a clínica desligou (ou religou). Sem linha = aceita.';

-- Recusa chave fora da lista do país da clínica; mantém updated_at.
create or replace function app.guard_payment_method()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_country text;
begin
  -- Quem age por sessão só mexe na sua clínica. Esta checagem vem ANTES de ler o país: o
  -- gatilho roda antes do WITH CHECK da RLS e, sem ela, o erro revelaria o país de outra clínica.
  if auth.uid() is not null and new.organization_id not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'insufficient_privilege';
  end if;

  select o.country into v_country from public.organizations o where o.id = new.organization_id;
  if v_country is null
     or not (new.method_key = any (app.country_payment_methods(v_country))) then
    raise exception using errcode = '22023', message = 'invalid_payment_method';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function app.guard_payment_method() from public, anon, authenticated, service_role;

create trigger org_payment_methods_guard
  before insert or update on public.org_payment_methods
  for each row execute function app.guard_payment_method();

create trigger zz_guard_immutable_keys
  before update on public.org_payment_methods
  for each row execute function app.guard_immutable_keys('organization_id', 'method_key');

select app.enable_audit('public.org_payment_methods');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
revoke all on table public.org_payment_methods from public, anon, authenticated, service_role;
grant select, insert, update on table public.org_payment_methods to authenticated;
grant select on table public.org_payment_methods to service_role;

alter table public.org_payment_methods enable row level security;

create policy org_payment_methods_select_member
  on public.org_payment_methods
  for select
  to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy org_payment_methods_insert_editor
  on public.org_payment_methods
  for insert
  to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.payment_methods_edit'));

create policy org_payment_methods_update_editor
  on public.org_payment_methods
  for update
  to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.payment_methods_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.payment_methods_edit'));
