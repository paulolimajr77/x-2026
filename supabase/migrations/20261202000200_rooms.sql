-- Salas (tarefa 1.2): os lugares de atendimento da clínica. A agenda (1.14) usa a capacidade
-- para barrar lotação; capacidade nula = sem limite.
--
--  - Leitura: membro ATIVO da clínica (a agenda precisa das salas).
--  - Escrita: insert e update com clinic_settings.rooms_edit NA clínica da linha. Não há delete:
--    a sala é arquivada (archived_at), e o histórico da agenda continua apontando para ela.
--  - Nome único entre as salas ativas da clínica, sem diferenciar maiúsculas; o nome de uma
--    sala arquivada pode ser reutilizado.
--  - Clínica nova começa sem salas (o guia do Início pede a primeira): nada é semeado.

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  -- Quantos atendimentos ao mesmo tempo; nulo = sem limite.
  capacity integer check (capacity between 1 and 99),
  description text check (char_length(description) <= 200),
  icon text not null default 'default'
    check (icon in ('default', 'therapy', 'pilates', 'assessment', 'recovery', 'equipment', 'hydro', 'home_care')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  -- Alvo das chaves estrangeiras compostas da agenda (sala e clínica andam juntas).
  unique (id, organization_id)
);

comment on table public.rooms is
  'Salas de atendimento da clínica. capacidade nula = sem limite; sala não se apaga, se arquiva.';

create unique index rooms_org_name_active_uniq
  on public.rooms (organization_id, lower(name))
  where archived_at is null;

create trigger zz_guard_immutable_keys
  before update on public.rooms
  for each row execute function app.guard_immutable_keys('id', 'organization_id');

select app.enable_audit('public.rooms');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS: authenticated lê, insere e atualiza (a RLS decide); não apaga.
-- ---------------------------------------------------------------------------
revoke all on table public.rooms from public, anon, authenticated, service_role;
grant select, insert, update on table public.rooms to authenticated;
grant select on table public.rooms to service_role;

alter table public.rooms enable row level security;

create policy rooms_select_member
  on public.rooms
  for select
  to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy rooms_insert_editor
  on public.rooms
  for insert
  to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.rooms_edit'));

create policy rooms_update_editor
  on public.rooms
  for update
  to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.rooms_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.rooms_edit'));
