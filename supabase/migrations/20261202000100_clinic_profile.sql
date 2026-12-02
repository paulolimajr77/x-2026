-- Dados da clínica (tarefa 1.1): identificação, contato, redes, endereço, responsável legal,
-- áreas de atuação e tamanho da equipe. Uma linha por clínica (organization_id é a chave).
--
--  - Leitura: membro ATIVO da clínica (os dados saem em documentos e mensagens).
--  - Escrita: só update, por quem tem clinic_settings.profile_edit NA clínica da linha.
--    A linha nasce sozinha com a clínica (gatilho organizations_seed_defaults); o app não
--    insere nem apaga.
--  - app.seed_clinic_defaults: ponto único dos "padrões semeados por clínica". Cada tarefa
--    seguinte refaz a função acrescentando a sua parte, com on conflict do nothing.
--  - public.my_permissions: todas as permissões do usuário numa clínica, numa consulta só.

-- ---------------------------------------------------------------------------
-- Tabela
-- ---------------------------------------------------------------------------
create table public.clinic_profiles (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  account_type text not null default 'company' check (account_type in ('company', 'individual')),
  legal_name text check (length(legal_name) <= 120),
  trade_name text check (length(trade_name) <= 120),
  tax_id text check (length(tax_id) <= 20),
  email text check (length(email) <= 254),
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  website text check (length(website) <= 200),
  instagram text check (length(instagram) <= 200),
  facebook text check (length(facebook) <= 200),
  linkedin text check (length(linkedin) <= 200),
  youtube text check (length(youtube) <= 200),
  tiktok text check (length(tiktok) <= 200),
  postal_code text check (length(postal_code) <= 12),
  state text check (length(state) <= 60),
  city text check (length(city) <= 80),
  district text check (length(district) <= 80),
  street text check (length(street) <= 120),
  street_number text check (length(street_number) <= 20),
  complement text check (length(complement) <= 80),
  legal_rep_name text check (length(legal_rep_name) <= 120),
  legal_rep_role text check (length(legal_rep_role) <= 120),
  legal_rep_tax_id text check (length(legal_rep_tax_id) <= 20),
  legal_rep_email text check (length(legal_rep_email) <= 254),
  legal_rep_phone_e164 text check (legal_rep_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  specialties text[] not null default '{}'
    check (specialties <@ array[
      'physiotherapy', 'pilates_pe', 'psychology', 'nutrition', 'speech_therapy',
      'occupational_therapy', 'aesthetics', 'medicine', 'dentistry', 'none'
    ]::text[]),
  team_size text check (team_size in ('solo', '2_5', '6_10', '10_plus')),
  updated_at timestamptz not null default now(),
  -- Quem mudou por último (auth.uid() quando há sessão; sem FK para sobreviver à exclusão do usuário).
  updated_by uuid
);

comment on table public.clinic_profiles is
  'Dados cadastrais da clínica (uma linha por clínica). Aparecem em documentos e mensagens.';

-- Mantém updated_at e updated_by (BEFORE; roda antes da guarda zz_).
create or replace function app.touch_clinic_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;

revoke all on function app.touch_clinic_profile() from public, anon, authenticated, service_role;

create trigger clinic_profiles_touch
  before insert or update on public.clinic_profiles
  for each row execute function app.touch_clinic_profile();

create trigger zz_guard_immutable_keys
  before update on public.clinic_profiles
  for each row execute function app.guard_immutable_keys('organization_id');

select app.enable_audit('public.clinic_profiles');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS: authenticated lê e atualiza (a RLS decide); não insere nem apaga.
-- ---------------------------------------------------------------------------
revoke all on table public.clinic_profiles from public, anon, authenticated, service_role;
grant select, update on table public.clinic_profiles to authenticated;
grant select on table public.clinic_profiles to service_role;

alter table public.clinic_profiles enable row level security;

create policy clinic_profiles_select_member
  on public.clinic_profiles
  for select
  to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy clinic_profiles_update_editor
  on public.clinic_profiles
  for update
  to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.profile_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.profile_edit'));

-- ---------------------------------------------------------------------------
-- Padrões semeados por clínica. Só o dono executa (o gatilho e as migrations seguintes).
-- Idempotente: pode rodar de novo sem duplicar nem sobrescrever.
-- ---------------------------------------------------------------------------
create or replace function app.seed_clinic_defaults(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  insert into public.clinic_profiles (organization_id) values (p_org)
  on conflict do nothing;
end;
$$;

revoke all on function app.seed_clinic_defaults(uuid) from public, anon, authenticated, service_role;

create or replace function app.organizations_seed_defaults_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.seed_clinic_defaults(new.id);
  return null;
end;
$$;

revoke all on function app.organizations_seed_defaults_fn() from public, anon, authenticated, service_role;

create trigger organizations_seed_defaults
  after insert on public.organizations
  for each row execute function app.organizations_seed_defaults_fn();

-- ---------------------------------------------------------------------------
-- Todas as permissões do usuário da sessão numa clínica, numa consulta só (o menu fazia ~23).
-- Mesma regra de app.has_permission / permission_scope / permission_level:
--  - só vínculo ATIVO do auth.uid() na clínica pedida (outra clínica, sem sessão, sem perfil:
--    zero linhas);
--  - perfil protegido = catálogo inteiro, alcance 'team', maior nível;
--  - perfil comum = as linhas de role_permissions; alcance = o mais estreito ('own' < 'team')
--    entre a chave e as chaves de que ela depende (direta ou indiretamente); nível = o da
--    linha, ou o maior da lista se a linha não o traz.
-- ---------------------------------------------------------------------------
create or replace function public.my_permissions(p_org uuid)
returns table (permission_key text, scope text, level text)
language sql
stable
security definer
set search_path = ''
as $$
  with recursive me as (
    select r.id as role_id, r.is_protected
      from public.memberships m
      join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where p_org is not null
       and auth.uid() is not null
       and m.user_id = auth.uid()
       and m.organization_id = p_org
       and m.status = 'active'
  ),
  granted as (
    select c.key, c.levels, me.role_id, me.is_protected
      from public.permission_catalog c
      cross join me
     where me.is_protected
        or exists (select 1 from public.role_permissions rp
                    where rp.role_id = me.role_id and rp.permission_key = c.key)
  ),
  chain(root, key) as (
    select g.key, g.key from granted g
    union
    select ch.root, d.dep
      from chain ch
      join public.permission_catalog c on c.key = ch.key
      cross join lateral unnest(c.depends_on) as d(dep)
  )
  select g.key,
         case
           when g.is_protected then 'team'
           when exists (select 1
                          from chain ch
                          join public.role_permissions rp
                            on rp.role_id = g.role_id and rp.permission_key = ch.key
                         where ch.root = g.key and rp.scope = 'own') then 'own'
           else 'team'
         end,
         case
           when g.levels is null then null
           when g.is_protected then g.levels[cardinality(g.levels)]
           else coalesce(
             (select rp.level from public.role_permissions rp
               where rp.role_id = g.role_id and rp.permission_key = g.key),
             g.levels[cardinality(g.levels)])
         end
    from granted g
$$;

revoke all on function public.my_permissions(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_permissions(uuid) to authenticated;

-- Retroativo e idempotente: toda clínica que já existe ganha a sua linha.
select app.seed_clinic_defaults(id) from public.organizations;
