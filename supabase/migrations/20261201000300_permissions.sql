-- Matriz de permissões e perfis de acesso.
-- Permissão vale no BANCO: a RLS e os gatilhos usam app.has_permission; a tela só reflete.
--
-- Modelo:
--  - public.permission_catalog: lista global (sem clínica) das permissões, uma por linha da
--    matriz. Só a migration escreve; authenticated lê.
--  - public.roles: perfis de cada clínica. Um perfil protegido por clínica ("Administrador(a)")
--    tem TUDO, com alcance 'team' e o maior nível, sem linhas em role_permissions.
--  - public.role_permissions: o que cada perfil comum tem. Sem linha = sem acesso.
--      scope: 'own' (só os meus) | 'team' (toda a equipe), obrigatório só em has_scope.
--      level: obrigatório só em chaves com levels (nunca 'none': 'none' é não ter a linha).
--  - memberships.role_id -> roles(id, organization_id): vínculo só aponta para perfil da
--    própria clínica.
--
-- Códigos de erro próprios (classe P0L, continuação da 0.3/0.4):
--   P0L05 permission_dependency · P0L06 restricted_permission · P0L07 protected_role
--   22023 invalid_scope / invalid_level / organization_not_found · 42501 not_member

-- ---------------------------------------------------------------------------
-- Papel de quem chamou (o GUC role continua sendo o da sessão dentro de security definer;
-- o PostgREST usa set local role). Mesma regra de app.current_audit_context.
-- ---------------------------------------------------------------------------
create or replace function app.is_trusted_db_role()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('role', true), 'none'), session_user::text)
         in ('postgres', 'service_role', 'supabase_admin')
$$;

revoke all on function app.is_trusted_db_role() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Catálogo
-- ---------------------------------------------------------------------------
create table public.permission_catalog (
  key text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  area text not null check (area in (
    'agenda', 'patients', 'leads', 'sales', 'finance', 'reports', 'clinic_settings',
    'templates', 'system', 'automations', 'ai_channels', 'files'
  )),
  label_key text not null,
  depends_on text[] not null default '{}',
  restricted boolean not null default false,
  has_scope boolean not null default false,
  -- Do menor para o maior. O primeiro é sempre 'none' (= sem a linha).
  levels text[],
  sort int not null,
  check (split_part(key, '.', 1) = area),
  check (label_key = 'permissions.' || key),
  check (levels is null or (cardinality(levels) >= 2 and levels[1] = 'none')),
  check (not (key = any (depends_on)))
);

comment on table public.permission_catalog is
  'Permissões da matriz (global). label_key é a chave i18n do nome em messages/*.json.';

-- Uma linha por permissão (o teste unitário lê este bloco e compara com lib/permissions/catalog.ts).
-- (key, area, label_key, depends_on, restricted, has_scope, levels, sort)
insert into public.permission_catalog (key, area, label_key, depends_on, restricted, has_scope, levels, sort) values
  ('agenda.view', 'agenda', 'permissions.agenda.view', '{}', false, true, null, 1),
  ('agenda.create', 'agenda', 'permissions.agenda.create', '{agenda.view}', false, true, null, 2),
  ('agenda.edit', 'agenda', 'permissions.agenda.edit', '{agenda.view}', false, true, null, 3),
  ('agenda.delete', 'agenda', 'permissions.agenda.delete', '{agenda.view}', false, true, null, 4),
  ('agenda.change_status', 'agenda', 'permissions.agenda.change_status', '{agenda.view}', false, true, '{none,via_record,free}', 5),
  ('agenda.blocks_create', 'agenda', 'permissions.agenda.blocks_create', '{agenda.view}', false, true, null, 6),
  ('agenda.blocks_edit', 'agenda', 'permissions.agenda.blocks_edit', '{agenda.view}', false, true, null, 7),
  ('agenda.blocks_delete', 'agenda', 'permissions.agenda.blocks_delete', '{agenda.view}', false, true, null, 8),
  ('patients.view', 'patients', 'permissions.patients.view', '{}', false, false, null, 9),
  ('patients.create', 'patients', 'permissions.patients.create', '{patients.view}', false, false, null, 10),
  ('patients.edit', 'patients', 'permissions.patients.edit', '{patients.view}', false, false, null, 11),
  ('patients.archive', 'patients', 'permissions.patients.archive', '{patients.view}', false, false, null, 12),
  ('patients.appointments_view', 'patients', 'permissions.patients.appointments_view', '{}', false, false, null, 13),
  ('patients.finance_view', 'patients', 'permissions.patients.finance_view', '{}', false, false, null, 14),
  ('patients.finance_edit', 'patients', 'permissions.patients.finance_edit', '{patients.finance_view}', false, false, null, 15),
  ('patients.packages_view', 'patients', 'permissions.patients.packages_view', '{}', false, false, null, 16),
  ('patients.documents_view', 'patients', 'permissions.patients.documents_view', '{}', false, false, null, 17),
  ('patients.documents_manage', 'patients', 'permissions.patients.documents_manage', '{patients.documents_view}', false, false, null, 18),
  ('patients.files_view', 'patients', 'permissions.patients.files_view', '{}', false, false, null, 19),
  ('patients.files_manage', 'patients', 'permissions.patients.files_manage', '{patients.files_view}', false, false, null, 20),
  ('patients.records_view', 'patients', 'permissions.patients.records_view', '{}', false, true, null, 21),
  ('patients.records_create', 'patients', 'permissions.patients.records_create', '{patients.records_view}', false, false, null, 22),
  ('patients.records_edit', 'patients', 'permissions.patients.records_edit', '{patients.records_view}', false, false, null, 23),
  ('patients.questionnaires_send', 'patients', 'permissions.patients.questionnaires_send', '{}', false, false, null, 24),
  ('patients.questionnaires_status_view', 'patients', 'permissions.patients.questionnaires_status_view', '{}', false, false, null, 25),
  ('leads.view', 'leads', 'permissions.leads.view', '{}', false, false, null, 26),
  ('leads.create', 'leads', 'permissions.leads.create', '{leads.view}', false, false, null, 27),
  ('leads.edit', 'leads', 'permissions.leads.edit', '{leads.view}', false, false, null, 28),
  ('leads.delete', 'leads', 'permissions.leads.delete', '{leads.view}', false, false, null, 29),
  ('leads.stages_create', 'leads', 'permissions.leads.stages_create', '{leads.view}', false, false, null, 30),
  ('leads.stages_edit', 'leads', 'permissions.leads.stages_edit', '{leads.view}', false, false, null, 31),
  ('leads.stages_archive', 'leads', 'permissions.leads.stages_archive', '{leads.view}', false, false, null, 32),
  ('sales.view', 'sales', 'permissions.sales.view', '{}', false, false, null, 33),
  ('sales.create', 'sales', 'permissions.sales.create', '{sales.view}', false, false, null, 34),
  ('sales.edit', 'sales', 'permissions.sales.edit', '{sales.view}', false, false, null, 35),
  ('sales.cancel', 'sales', 'permissions.sales.cancel', '{sales.view}', false, false, null, 36),
  ('sales.finance_view', 'sales', 'permissions.sales.finance_view', '{sales.view}', false, false, null, 37),
  ('finance.view', 'finance', 'permissions.finance.view', '{}', false, false, null, 38),
  ('finance.create', 'finance', 'permissions.finance.create', '{finance.view}', false, false, null, 39),
  ('finance.edit', 'finance', 'permissions.finance.edit', '{finance.view}', false, false, null, 40),
  ('finance.delete', 'finance', 'permissions.finance.delete', '{finance.view}', false, false, null, 41),
  ('finance.commissions_view', 'finance', 'permissions.finance.commissions_view', '{}', false, true, null, 42),
  ('finance.commissions_create', 'finance', 'permissions.finance.commissions_create', '{finance.commissions_view}', false, true, null, 43),
  ('finance.commissions_edit', 'finance', 'permissions.finance.commissions_edit', '{finance.commissions_view}', false, false, null, 44),
  ('finance.commissions_delete', 'finance', 'permissions.finance.commissions_delete', '{finance.commissions_view}', false, false, null, 45),
  ('finance.invoices_view', 'finance', 'permissions.finance.invoices_view', '{}', false, false, null, 46),
  ('finance.invoices_issue', 'finance', 'permissions.finance.invoices_issue', '{finance.invoices_view}', false, false, null, 47),
  ('finance.invoices_cancel', 'finance', 'permissions.finance.invoices_cancel', '{finance.invoices_view}', false, false, null, 48),
  ('reports.finance', 'reports', 'permissions.reports.finance', '{}', false, false, null, 49),
  ('reports.appointments', 'reports', 'permissions.reports.appointments', '{}', false, false, null, 50),
  ('reports.delinquency', 'reports', 'permissions.reports.delinquency', '{}', false, false, null, 51),
  ('reports.operational', 'reports', 'permissions.reports.operational', '{}', false, false, null, 52),
  ('reports.leads', 'reports', 'permissions.reports.leads', '{}', false, false, null, 53),
  ('reports.invoices', 'reports', 'permissions.reports.invoices', '{}', false, false, null, 54),
  ('clinic_settings.profile_view', 'clinic_settings', 'permissions.clinic_settings.profile_view', '{}', false, false, null, 55),
  ('clinic_settings.profile_edit', 'clinic_settings', 'permissions.clinic_settings.profile_edit', '{clinic_settings.profile_view}', false, false, null, 56),
  ('clinic_settings.team_view', 'clinic_settings', 'permissions.clinic_settings.team_view', '{}', false, false, null, 57),
  ('clinic_settings.team_manage', 'clinic_settings', 'permissions.clinic_settings.team_manage', '{clinic_settings.team_view}', true, false, null, 58),
  ('clinic_settings.roles_view', 'clinic_settings', 'permissions.clinic_settings.roles_view', '{}', false, false, null, 59),
  ('clinic_settings.roles_edit', 'clinic_settings', 'permissions.clinic_settings.roles_edit', '{clinic_settings.roles_view}', true, false, null, 60),
  ('clinic_settings.services_view', 'clinic_settings', 'permissions.clinic_settings.services_view', '{}', false, false, null, 61),
  ('clinic_settings.services_edit', 'clinic_settings', 'permissions.clinic_settings.services_edit', '{clinic_settings.services_view}', false, false, null, 62),
  ('clinic_settings.rooms_view', 'clinic_settings', 'permissions.clinic_settings.rooms_view', '{}', false, false, null, 63),
  ('clinic_settings.rooms_edit', 'clinic_settings', 'permissions.clinic_settings.rooms_edit', '{clinic_settings.rooms_view}', false, false, null, 64),
  ('clinic_settings.payment_methods_view', 'clinic_settings', 'permissions.clinic_settings.payment_methods_view', '{}', false, false, null, 65),
  ('clinic_settings.payment_methods_edit', 'clinic_settings', 'permissions.clinic_settings.payment_methods_edit', '{clinic_settings.payment_methods_view}', false, false, null, 66),
  ('clinic_settings.hours_view', 'clinic_settings', 'permissions.clinic_settings.hours_view', '{}', false, false, null, 67),
  ('clinic_settings.hours_edit', 'clinic_settings', 'permissions.clinic_settings.hours_edit', '{clinic_settings.hours_view}', false, false, null, 68),
  ('clinic_settings.holidays_create', 'clinic_settings', 'permissions.clinic_settings.holidays_create', '{clinic_settings.hours_view}', false, false, null, 69),
  ('clinic_settings.holidays_delete', 'clinic_settings', 'permissions.clinic_settings.holidays_delete', '{clinic_settings.hours_view}', false, false, null, 70),
  ('clinic_settings.invoice_settings_view', 'clinic_settings', 'permissions.clinic_settings.invoice_settings_view', '{}', false, false, null, 71),
  ('clinic_settings.invoice_settings_edit', 'clinic_settings', 'permissions.clinic_settings.invoice_settings_edit', '{clinic_settings.invoice_settings_view}', true, false, null, 72),
  ('templates.records_edit', 'templates', 'permissions.templates.records_edit', '{}', false, false, null, 73),
  ('templates.messages_edit', 'templates', 'permissions.templates.messages_edit', '{}', false, false, null, 74),
  ('templates.documents_edit', 'templates', 'permissions.templates.documents_edit', '{}', false, false, null, 75),
  ('system.subscription_view', 'system', 'permissions.system.subscription_view', '{}', false, false, null, 76),
  ('system.subscription_manage', 'system', 'permissions.system.subscription_manage', '{system.subscription_view}', true, false, null, 77),
  ('system.import', 'system', 'permissions.system.import', '{}', true, false, null, 78),
  ('system.audit_view', 'system', 'permissions.system.audit_view', '{}', true, false, null, 79),
  ('automations.whatsapp_view', 'automations', 'permissions.automations.whatsapp_view', '{}', false, false, null, 80),
  ('automations.whatsapp_connect', 'automations', 'permissions.automations.whatsapp_connect', '{automations.whatsapp_view}', false, false, null, 81),
  ('automations.whatsapp_disconnect', 'automations', 'permissions.automations.whatsapp_disconnect', '{automations.whatsapp_view}', true, false, null, 82),
  ('automations.messages_view', 'automations', 'permissions.automations.messages_view', '{}', false, false, null, 83),
  ('automations.messages_resend', 'automations', 'permissions.automations.messages_resend', '{automations.messages_view}', false, false, null, 84),
  ('automations.batch_send', 'automations', 'permissions.automations.batch_send', '{}', true, false, null, 85),
  ('automations.settings_view', 'automations', 'permissions.automations.settings_view', '{}', false, false, null, 86),
  ('automations.settings_edit', 'automations', 'permissions.automations.settings_edit', '{automations.settings_view}', true, false, null, 87),
  ('ai_channels.agents_view', 'ai_channels', 'permissions.ai_channels.agents_view', '{}', false, false, null, 88),
  ('ai_channels.agents_edit', 'ai_channels', 'permissions.ai_channels.agents_edit', '{ai_channels.agents_view}', false, false, null, 89),
  ('ai_channels.agents_publish', 'ai_channels', 'permissions.ai_channels.agents_publish', '{ai_channels.agents_edit}', false, false, null, 90),
  ('ai_channels.conversations_view', 'ai_channels', 'permissions.ai_channels.conversations_view', '{}', false, false, null, 91),
  ('ai_channels.channels_connect', 'ai_channels', 'permissions.ai_channels.channels_connect', '{}', false, false, null, 92),
  ('ai_channels.channels_disconnect', 'ai_channels', 'permissions.ai_channels.channels_disconnect', '{}', true, false, null, 93),
  ('ai_channels.usage_view', 'ai_channels', 'permissions.ai_channels.usage_view', '{}', false, false, null, 94),
  ('files.view_usage', 'files', 'permissions.files.view_usage', '{}', false, false, null, 95);

revoke all on table public.permission_catalog from public, anon, authenticated, service_role;
grant select on table public.permission_catalog to authenticated, service_role;

alter table public.permission_catalog enable row level security;

create policy permission_catalog_select_authenticated
  on public.permission_catalog
  for select
  to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- Perfis
-- ---------------------------------------------------------------------------
create table public.roles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  description text check (length(description) <= 280),
  is_protected boolean not null default false,
  created_at timestamptz not null default now(),
  unique (organization_id, name),
  -- Alvo das FKs compostas (memberships e role_permissions): prende o perfil à clínica.
  unique (id, organization_id)
);

-- Um único perfil protegido por clínica.
create unique index roles_one_protected_per_org on public.roles (organization_id) where is_protected;

comment on table public.roles is
  'Perfil de acesso de uma clínica. is_protected = Administrador(a): tudo, intocável.';

create table public.role_permissions (
  role_id uuid not null,
  organization_id uuid not null,
  permission_key text not null references public.permission_catalog (key),
  scope text check (scope in ('own', 'team')),
  level text,
  created_at timestamptz not null default now(),
  primary key (role_id, permission_key),
  foreign key (role_id, organization_id)
    references public.roles (id, organization_id) on delete cascade
);

create index role_permissions_org_idx on public.role_permissions (organization_id);

comment on table public.role_permissions is
  'Permissões de um perfil comum. Sem linha = sem acesso. Perfil protegido não tem linhas.';

-- Vínculo só aponta para perfil da própria clínica.
alter table public.memberships
  add constraint memberships_role_same_org_fkey
  foreign key (role_id, organization_id) references public.roles (id, organization_id);

create index memberships_role_id_idx on public.memberships (role_id);

-- ---------------------------------------------------------------------------
-- Avaliação (sempre para auth.uid(), vínculo ATIVO, só na clínica pedida)
-- ---------------------------------------------------------------------------
create or replace function app.has_permission(p_org uuid, p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    p_org is not null
    and p_key is not null
    and auth.uid() is not null
    and exists (select 1 from public.permission_catalog c where c.key = p_key)
    and exists (
      select 1
        from public.memberships m
        join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
       where m.user_id = auth.uid()
         and m.organization_id = p_org
         and m.status = 'active'
         and (r.is_protected
              or exists (select 1 from public.role_permissions rp
                          where rp.role_id = r.id and rp.permission_key = p_key))
    ),
    false
  )
$$;

-- 'own' | 'team' | null (sem a permissão). Perfil protegido = 'team'.
-- O alcance é o MAIS ESTREITO ('own' < 'team') entre a própria chave (se tiver alcance) e
-- as chaves com alcance de que ela depende, direta ou indiretamente. Ex.: com
-- patients.records_view 'own', patients.records_edit também é 'own'. Sem nenhuma chave
-- com alcance na cadeia: 'team' (não há restrição).
create or replace function app.permission_scope(p_org uuid, p_key text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role uuid;
  v_protected boolean;
  v_own boolean;
begin
  if not app.has_permission(p_org, p_key) then
    return null;
  end if;

  select r.id, r.is_protected into v_role, v_protected
    from public.memberships m
    join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
   where m.user_id = auth.uid()
     and m.organization_id = p_org
     and m.status = 'active';
  if v_protected then
    return 'team';
  end if;

  with recursive chain(key) as (
    select p_key
    union
    select d.dep
      from chain ch
      join public.permission_catalog c on c.key = ch.key
      cross join lateral unnest(c.depends_on) as d(dep)
  )
  select bool_or(rp.scope = 'own') into v_own
    from chain ch
    join public.role_permissions rp on rp.role_id = v_role and rp.permission_key = ch.key
   where rp.scope is not null;

  return case when coalesce(v_own, false) then 'own' else 'team' end;
end;
$$;

-- Nível da permissão (só chaves com levels); null sem a permissão ou em chave sem níveis.
-- Perfil protegido = o maior nível da lista.
create or replace function app.permission_level(p_org uuid, p_key text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when not app.has_permission(p_org, p_key) then null
           when (select c.levels from public.permission_catalog c where c.key = p_key) is null then null
           else coalesce(
             (select rp.level
                from public.memberships m
                join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
                join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = p_key
               where m.user_id = auth.uid()
                 and m.organization_id = p_org
                 and m.status = 'active'
                 and not r.is_protected),
             (select c.levels[cardinality(c.levels)] from public.permission_catalog c where c.key = p_key))
         end
$$;

revoke all on function app.has_permission(uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.permission_scope(uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.permission_level(uuid, text) from public, anon, authenticated, service_role;
grant execute on function app.has_permission(uuid, text) to authenticated, service_role;
grant execute on function app.permission_scope(uuid, text) to authenticated, service_role;
grant execute on function app.permission_level(uuid, text) to authenticated, service_role;

-- Wrappers para o app (o PostgREST não expõe o esquema app). Avaliam só auth.uid().
create or replace function public.has_permission(p_org uuid, p_key text)
returns boolean
language sql
stable
set search_path = ''
as $$ select app.has_permission(p_org, p_key) $$;

create or replace function public.permission_scope(p_org uuid, p_key text)
returns text
language sql
stable
set search_path = ''
as $$ select app.permission_scope(p_org, p_key) $$;

create or replace function public.permission_level(p_org uuid, p_key text)
returns text
language sql
stable
set search_path = ''
as $$ select app.permission_level(p_org, p_key) $$;

revoke all on function public.has_permission(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.permission_scope(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.permission_level(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.has_permission(uuid, text) to authenticated;
grant execute on function public.permission_scope(uuid, text) to authenticated;
grant execute on function public.permission_level(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Senha de semeadura: prova, impossível de forjar, de que a escrita vem de dentro de
-- app.seed_default_roles. A função (security definer, dona = postgres) grava aqui
-- (clínica, transação atual) antes de criar os perfis e apaga no fim; se der erro, o
-- rollback leva a linha junto. Nenhum papel do app lê ou escreve esta tabela, então um
-- usuário que mexa em GUC (set_config) não consegue se passar pela semeadura.
-- Isso permite chamar a semeadura de dentro de outra função security definer executada
-- por um usuário comum que ainda não é membro da clínica (tarefa 0.10: criar clínica).
-- ---------------------------------------------------------------------------
create table app.role_seed_tokens (
  organization_id uuid not null,
  txid bigint not null,
  primary key (organization_id, txid)
);

comment on table app.role_seed_tokens is
  'Marca transitória de app.seed_default_roles (clínica, transação). Só funções do dono usam.';

alter table app.role_seed_tokens enable row level security;
revoke all on table app.role_seed_tokens from public, anon, authenticated, service_role;

create or replace function app.is_seeding_roles(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.role_seed_tokens t
                  where t.organization_id = p_org and t.txid = txid_current())
$$;

revoke all on function app.is_seeding_roles(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Guarda dos perfis (BEFORE; zz_ para rodar por último entre os BEFORE).
--  - INSERT: usuário do app só na própria clínica; perfil protegido só por papel de
--    confiança ou de dentro de app.seed_default_roles (senha de semeadura), nunca pelo app.
--  - UPDATE: perfil protegido não muda; ninguém vira protegido.
--  - DELETE: perfil protegido só sai junto com a clínica (cascata).
-- Vale para todos, inclusive postgres.
-- ---------------------------------------------------------------------------
create or replace function app.guard_roles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if app.is_seeding_roles(new.organization_id) then
      return new;
    end if;
    if not app.is_trusted_db_role()
       and new.organization_id not in (select app.user_org_ids()) then
      raise exception using errcode = '42501', message = 'not_member';
    end if;
    if new.is_protected and not app.is_trusted_db_role() then
      raise exception using errcode = 'P0L07', message = 'protected_role';
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    if old.is_protected or new.is_protected then
      raise exception using errcode = 'P0L07', message = 'protected_role';
    end if;
    return new;
  else
    if old.is_protected
       and exists (select 1 from public.organizations o where o.id = old.organization_id) then
      raise exception using errcode = 'P0L07', message = 'protected_role';
    end if;
    return old;
  end if;
end;
$$;

revoke all on function app.guard_roles() from public, anon, authenticated, service_role;

create trigger zz_guard_roles
  before insert or update or delete on public.roles
  for each row execute function app.guard_roles();

create trigger zz_guard_immutable_keys
  before update on public.roles
  for each row execute function app.guard_immutable_keys('id', 'organization_id');

-- ---------------------------------------------------------------------------
-- Guarda das concessões (BEFORE, regras da própria linha):
--  - usuário do app só na própria clínica;
--  - perfil protegido não ganha nem perde linha (P0L07);
--  - scope obrigatório só em has_scope; level obrigatório só em chave com levels;
--  - chave restrita só é concedida por quem a tem na clínica (P0L06). Sem usuário agindo
--    (SQL, seed, worker) passa.
-- ---------------------------------------------------------------------------
create or replace function app.guard_role_permissions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_protected boolean;
  v_cat record;
begin
  if tg_op = 'DELETE' then
    select r.is_protected into v_protected from public.roles r where r.id = old.role_id;
    if not found then
      return old; -- cascata da exclusão do perfil
    end if;
    if v_protected then
      raise exception using errcode = 'P0L07', message = 'protected_role';
    end if;
    return old;
  end if;

  if not app.is_trusted_db_role()
     and not app.is_seeding_roles(new.organization_id)
     and new.organization_id not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'not_member';
  end if;

  select r.is_protected into v_protected
    from public.roles r
   where r.id = new.role_id and r.organization_id = new.organization_id;
  if coalesce(v_protected, false) then
    raise exception using errcode = 'P0L07', message = 'protected_role';
  end if;

  select c.restricted, c.has_scope, c.levels into v_cat
    from public.permission_catalog c where c.key = new.permission_key;
  if not found then
    return new; -- a FK do catálogo recusa
  end if;

  if v_cat.has_scope <> (new.scope is not null) then
    raise exception using errcode = '22023', message = 'invalid_scope';
  end if;

  if v_cat.levels is null then
    if new.level is not null then
      raise exception using errcode = '22023', message = 'invalid_level';
    end if;
  elsif new.level is null or new.level = 'none' or not (new.level = any (v_cat.levels)) then
    raise exception using errcode = '22023', message = 'invalid_level';
  end if;

  if v_cat.restricted and auth.uid() is not null
     and not app.has_permission(new.organization_id, new.permission_key) then
    raise exception using errcode = 'P0L06', message = 'restricted_permission';
  end if;

  return new;
end;
$$;

revoke all on function app.guard_role_permissions() from public, anon, authenticated, service_role;

create trigger zz_guard_role_permissions
  before insert or update or delete on public.role_permissions
  for each row execute function app.guard_role_permissions();

create trigger zz_guard_immutable_keys
  before update on public.role_permissions
  for each row execute function app.guard_immutable_keys('role_id', 'organization_id', 'permission_key');

-- ---------------------------------------------------------------------------
-- Dependências (AFTER de linha: roda no fim do comando e vê o resultado inteiro, então
-- conceder ou tirar dependente e dependência no mesmo comando funciona).
--  - a concessão precisa de todas as chaves de depends_on no mesmo perfil;
--  - alcance 'team' não depende de alcance 'own';
--  - não se tira (nem se reduz para 'own') uma chave da qual outra concedida depende,
--    salvo na cascata da exclusão do perfil.
-- ---------------------------------------------------------------------------
create or replace function app.check_role_permission_dependencies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dep text;
  v_dep_scope text;
begin
  if tg_op in ('INSERT', 'UPDATE') then
    -- A linha pode já ter saído num comando posterior do mesmo gatilho adiado: confere.
    if not exists (select 1 from public.role_permissions rp
                    where rp.role_id = new.role_id and rp.permission_key = new.permission_key) then
      return null;
    end if;
    for v_dep in
      select unnest(c.depends_on) from public.permission_catalog c where c.key = new.permission_key
    loop
      select rp.scope into v_dep_scope
        from public.role_permissions rp
       where rp.role_id = new.role_id and rp.permission_key = v_dep;
      if not found then
        raise exception using errcode = 'P0L05', message = 'permission_dependency',
          detail = new.permission_key || ' -> ' || v_dep;
      end if;
      if v_dep_scope = 'own' and new.scope = 'team' then
        raise exception using errcode = 'P0L05', message = 'permission_dependency',
          detail = new.permission_key || ' (team) -> ' || v_dep || ' (own)';
      end if;
    end loop;
    if tg_op = 'UPDATE' and new.scope = 'own' and exists (
      select 1
        from public.role_permissions rp
        join public.permission_catalog c on c.key = rp.permission_key
       where rp.role_id = new.role_id
         and new.permission_key = any (c.depends_on)
         and rp.scope = 'team'
    ) then
      raise exception using errcode = 'P0L05', message = 'permission_dependency',
        detail = 'dependente com alcance team -> ' || new.permission_key;
    end if;
    return null;
  end if;

  -- DELETE
  if not exists (select 1 from public.roles r where r.id = old.role_id) then
    return null; -- cascata da exclusão do perfil
  end if;
  if exists (
    select 1
      from public.role_permissions rp
      join public.permission_catalog c on c.key = rp.permission_key
     where rp.role_id = old.role_id
       and old.permission_key = any (c.depends_on)
  ) then
    raise exception using errcode = 'P0L05', message = 'permission_dependency',
      detail = 'outra permissão depende de ' || old.permission_key;
  end if;
  return null;
end;
$$;

revoke all on function app.check_role_permission_dependencies() from public, anon, authenticated, service_role;

create trigger role_permissions_check_dependencies
  after insert or update or delete on public.role_permissions
  for each row execute function app.check_role_permission_dependencies();

-- ---------------------------------------------------------------------------
-- Privilégios e RLS de roles e role_permissions.
-- Leitura: membros ativos da clínica. Escrita: quem tem clinic_settings.roles_edit NA
-- clínica da linha (a linha sempre leva a clínica do usuário).
-- ---------------------------------------------------------------------------
revoke all on table public.roles from public, anon, authenticated;
revoke all on table public.role_permissions from public, anon, authenticated;
grant select, insert, update, delete on table public.roles to authenticated;
grant select, insert, update, delete on table public.role_permissions to authenticated;

alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;

create policy roles_select_member
  on public.roles for select to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy roles_insert_manager
  on public.roles for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.roles_edit'));

create policy roles_update_manager
  on public.roles for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.roles_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.roles_edit'));

create policy roles_delete_manager
  on public.roles for delete to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.roles_edit'));

create policy role_permissions_select_member
  on public.role_permissions for select to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy role_permissions_insert_manager
  on public.role_permissions for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.roles_edit'));

create policy role_permissions_update_manager
  on public.role_permissions for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.roles_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.roles_edit'));

create policy role_permissions_delete_manager
  on public.role_permissions for delete to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.roles_edit'));

select app.enable_audit('public.roles');
select app.enable_audit('public.role_permissions');

-- ---------------------------------------------------------------------------
-- Perfis padrão de uma clínica: "Administrador(a)" (protegido) e "Profissional" (exemplo:
-- agenda só os próprios com status livre; pacientes sem financeiro; prontuário só os
-- próprios; vendas ver e registrar; comissões próprias). Idempotente. Chamada na criação
-- da clínica (tarefa 0.10). Só papéis da plataforma (service_role) e o dono executam;
-- pode ser chamada de dentro de outra função security definer do dono, mesmo quando quem
-- está logado ainda não é membro da clínica (senha de semeadura, ver app.role_seed_tokens).
-- Idempotência: o Administrador(a) é achado por is_protected; o "Profissional" é achado
-- PELO NOME. Se a clínica o renomear, uma nova chamada cria outro "Profissional".
-- ---------------------------------------------------------------------------
create or replace function app.seed_default_roles(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prof uuid;
begin
  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  -- Abre a senha de semeadura desta clínica nesta transação (fechada no fim; em erro, o
  -- rollback a desfaz).
  insert into app.role_seed_tokens (organization_id, txid)
  values (p_org, txid_current())
  on conflict do nothing;

  if not exists (select 1 from public.roles r where r.organization_id = p_org and r.is_protected) then
    insert into public.roles (organization_id, name, description, is_protected)
    values (p_org, 'Administrador(a)', 'Acesso total à clínica', true);
  end if;

  if not exists (select 1 from public.roles r where r.organization_id = p_org and r.name = 'Profissional') then
    insert into public.roles (organization_id, name, description)
    values (p_org, 'Profissional', 'Exemplo de perfil para profissional de saúde')
    returning id into v_prof;

    insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
    select v_prof, p_org, v.key, v.scope, v.level
      from (values
        ('agenda.view', 'own', null),
        ('agenda.create', 'own', null),
        ('agenda.edit', 'own', null),
        ('agenda.delete', 'own', null),
        ('agenda.change_status', 'own', 'free'),
        ('agenda.blocks_create', 'own', null),
        ('agenda.blocks_edit', 'own', null),
        ('agenda.blocks_delete', 'own', null),
        ('patients.view', null, null),
        ('patients.create', null, null),
        ('patients.edit', null, null),
        ('patients.appointments_view', null, null),
        ('patients.packages_view', null, null),
        ('patients.documents_view', null, null),
        ('patients.files_view', null, null),
        ('patients.files_manage', null, null),
        ('patients.records_view', 'own', null),
        ('patients.records_create', null, null),
        ('patients.records_edit', null, null),
        ('sales.view', null, null),
        ('sales.create', null, null),
        ('finance.commissions_view', 'own', null),
        ('finance.commissions_create', 'own', null)
      ) as v(key, scope, level);
  end if;

  -- Fecha a senha de semeadura.
  delete from app.role_seed_tokens t where t.organization_id = p_org and t.txid = txid_current();
end;
$$;

revoke all on function app.seed_default_roles(uuid) from public, anon, authenticated, service_role;
grant execute on function app.seed_default_roles(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Registro de atividades: quem tem system.audit_view NAQUELA clínica lê as linhas dela.
-- Evento da plataforma (organization_id nulo) nunca é visível para usuário de clínica.
-- ---------------------------------------------------------------------------
drop policy audit_log_select_denied_until_permissions on app.audit_log;

create policy audit_log_select_with_permission
  on app.audit_log
  for select
  to authenticated
  using (organization_id is not null
         and app.has_permission(organization_id, 'system.audit_view'));
