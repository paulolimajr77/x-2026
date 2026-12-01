-- Base multi-tenant: clínicas (organizations), vínculos (memberships), RLS e trava de moeda.
-- Regra: vazamento entre clínicas encerra o produto. Toda leitura é filtrada pela clínica
-- em que o usuário tem vínculo ATIVO; escrita só por funções da plataforma (tarefa 0.10).

-- ---------------------------------------------------------------------------
-- Privilégios padrão: tabela/sequência/função nova em public NÃO nasce liberada
-- para anon/authenticated. Cada tarefa concede explicitamente o que precisa.
-- (Vale para objetos criados pelo papel postgres, que é quem roda as migrations.)
-- ---------------------------------------------------------------------------
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated;
-- Função nova (em qualquer esquema) não nasce executável por PUBLIC.
alter default privileges for role postgres
  revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- Esquema interno app: funções auxiliares. Não é exposto na API.
-- ---------------------------------------------------------------------------
create schema if not exists app;
revoke all on schema app from public;
revoke all on schema app from anon;
grant usage on schema app to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Clínicas
-- ---------------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  country text not null check (country in ('BR', 'PT')),
  currency text not null check (currency in ('BRL', 'EUR')),
  locale text not null check (locale in ('pt-BR', 'pt-PT')),
  timezone text not null,
  -- Preenchida quando a clínica registra o primeiro valor em dinheiro: daí em diante
  -- país e moeda não mudam mais.
  currency_locked_at timestamptz,
  status text not null default 'trial' check (status in ('trial', 'active', 'suspended', 'closed')),
  created_at timestamptz not null default now()
);

comment on table public.organizations is 'Clínica (tenant). Cada linha é um cliente pagante.';

-- ---------------------------------------------------------------------------
-- Vínculos usuário x clínica
-- ---------------------------------------------------------------------------
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- FK composta (role_id, organization_id) -> roles(id, organization_id) entra na tarefa 0.5.
  role_id uuid,
  collaborator_type text not null check (collaborator_type in ('administrative', 'health_professional')),
  job_title text,
  status text not null default 'active' check (status in ('active', 'invited', 'inactive')),
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index memberships_user_id_idx on public.memberships (user_id);

comment on table public.memberships is 'Vínculo de um usuário com uma clínica. Só status active dá acesso.';

-- ---------------------------------------------------------------------------
-- Clínicas do usuário logado (vínculo ativo). security definer para a política de
-- memberships não cair em recursão (o dono da tabela não passa pela RLS).
-- ---------------------------------------------------------------------------
create or replace function app.user_org_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.organization_id
    from public.memberships m
   where m.user_id = auth.uid()
     and m.status = 'active'
$$;

revoke all on function app.user_org_ids() from public, anon;
grant execute on function app.user_org_ids() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Convenção de gatilhos-guarda: nome com prefixo zz_ para rodar POR ÚLTIMO entre os
-- BEFORE (o Postgres dispara em ordem alfabética). Assim a guarda vê o valor final,
-- depois de qualquer gatilho que normalize a linha.
-- Códigos de erro próprios (classe P0L): P0L01 = currency_locked, P0L02 = immutable_key.
-- ---------------------------------------------------------------------------

-- Chaves de tenant imutáveis. Regra: TODA tabela com dado de clínica ganha este gatilho
-- com id, organization_id e as demais chaves de vínculo. Vale até para postgres e
-- service_role: mover uma linha de clínica é vazamento, não edição.
-- Uso: execute function app.guard_immutable_keys('id', 'organization_id', ...).
create or replace function app.guard_immutable_keys()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  col text;
  old_row jsonb := to_jsonb(old);
  new_row jsonb := to_jsonb(new);
begin
  if tg_nargs = 0 then
    raise exception 'guard_immutable_keys sem colunas em %', tg_table_name;
  end if;
  foreach col in array tg_argv loop
    if not (old_row ? col) then
      raise exception 'guard_immutable_keys: coluna % não existe em %', col, tg_table_name;
    end if;
    if (new_row -> col) is distinct from (old_row -> col) then
      raise exception using errcode = 'P0L02', message = 'immutable_key';
    end if;
  end loop;
  return new;
end;
$$;

revoke all on function app.guard_immutable_keys() from public, anon, authenticated;

create trigger zz_guard_immutable_keys
  before update on public.organizations
  for each row execute function app.guard_immutable_keys('id');

create trigger zz_guard_immutable_keys
  before update on public.memberships
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'user_id');

-- Trava de moeda
create or replace function app.guard_currency_lock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.currency_locked_at is not null then
    if new.currency_locked_at is null
       or new.country is distinct from old.country
       or new.currency is distinct from old.currency then
      raise exception using errcode = 'P0L01', message = 'currency_locked';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function app.guard_currency_lock() from public, anon, authenticated;

create trigger zz_guard_currency_lock
  before update on public.organizations
  for each row execute function app.guard_currency_lock();

-- ---------------------------------------------------------------------------
-- Privilégios: anon nada; authenticated só lê (RLS filtra); escrita só pela plataforma.
-- ---------------------------------------------------------------------------
revoke all on table public.organizations from public, anon, authenticated;
revoke all on table public.memberships from public, anon, authenticated;
grant select on table public.organizations to authenticated;
grant select on table public.memberships to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;

create policy organizations_select_member
  on public.organizations
  for select
  to authenticated
  using (id in (select app.user_org_ids()));

-- Vê os vínculos das clínicas em que o próprio usuário está ativo
-- (vínculo inativo/convidado não enxerga nem a si mesmo).
create policy memberships_select_same_org
  on public.memberships
  for select
  to authenticated
  using (organization_id in (select app.user_org_ids()));
