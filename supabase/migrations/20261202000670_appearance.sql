-- Aparência da clínica (tarefa 1.24): tema, cor principal, tamanho da letra, espessura das
-- bordas e cantos. Uma linha por clínica (organization_id é a chave), como clinic_profiles.
--
--  - Leitura: membro ATIVO da clínica (a casca aplica a aparência a toda a equipe).
--  - Escrita: só update, por quem tem clinic_settings.profile_edit NA clínica da linha.
--    A linha nasce sozinha com a clínica (app.seed_clinic_defaults); o app não insere nem apaga.
--  - O valor vai para a página como atributo ou variável CSS: o banco só aceita o que está
--    nas listas abaixo, e a cor só no formato #RRGGBB.
--  - A preferência de tema de cada pessoa fica no navegador dela; não passa por aqui.

create table public.clinic_appearance (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  theme text not null default 'light' check (theme in ('light', 'dark')),
  accent text not null default '#0A6E78' check (accent ~ '^#[0-9A-Fa-f]{6}$'),
  font_size text not null default 'default' check (font_size in ('compact', 'default', 'large')),
  border_width text not null default 'thin' check (border_width in ('thin', 'medium', 'strong')),
  radius text not null default 'soft' check (radius in ('square', 'soft', 'round')),
  updated_at timestamptz not null default now(),
  -- Quem mudou por último (auth.uid() quando há sessão; sem FK para sobreviver à exclusão do usuário).
  updated_by uuid
);

comment on table public.clinic_appearance is
  'Aparência escolhida pela clínica para toda a equipe (uma linha por clínica).';

-- Mantém updated_at e updated_by (BEFORE; roda antes da guarda zz_).
create or replace function app.touch_clinic_appearance()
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

revoke all on function app.touch_clinic_appearance() from public, anon, authenticated, service_role;

create trigger clinic_appearance_touch
  before insert or update on public.clinic_appearance
  for each row execute function app.touch_clinic_appearance();

create trigger zz_guard_immutable_keys
  before update on public.clinic_appearance
  for each row execute function app.guard_immutable_keys('organization_id');

select app.enable_audit('public.clinic_appearance');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS: authenticated lê e atualiza (a RLS decide); não insere nem apaga.
-- ---------------------------------------------------------------------------
revoke all on table public.clinic_appearance from public, anon, authenticated, service_role;
grant select, update on table public.clinic_appearance to authenticated;
grant select on table public.clinic_appearance to service_role;

alter table public.clinic_appearance enable row level security;

create policy clinic_appearance_select_member
  on public.clinic_appearance
  for select
  to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy clinic_appearance_update_editor
  on public.clinic_appearance
  for update
  to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.profile_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.profile_edit'));

-- ---------------------------------------------------------------------------
-- Padrões semeados por clínica (1.1 + 1.3 + a aparência desta tarefa). Quem refizer esta função
-- precisa manter todas as partes. Idempotente.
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

  -- 1.1: dados da clínica
  insert into public.clinic_profiles (organization_id) values (p_org)
  on conflict do nothing;

  -- 1.3: horários e marcos de configuração
  insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
  select p_org, d, d <= 5,
         case when d <= 5 then time '08:00' end,
         case when d <= 5 then time '18:00' end
    from generate_series(1, 7) as d
  on conflict do nothing;

  insert into public.org_settings (organization_id) values (p_org)
  on conflict do nothing;

  -- 1.24: aparência
  insert into public.clinic_appearance (organization_id) values (p_org)
  on conflict do nothing;
end;
$$;

revoke all on function app.seed_clinic_defaults(uuid) from public, anon, authenticated, service_role;

-- Retroativo e idempotente: toda clínica que já existe ganha a sua linha.
select app.seed_clinic_defaults(id) from public.organizations;
