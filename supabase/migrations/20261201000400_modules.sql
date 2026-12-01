-- Módulos comerciais por clínica. Cada clínica é um cliente pagante: o dono da plataforma
-- liga e desliga módulos (e a franquia de IA) por clínica.
--
--  - public.org_modules: uma linha por (clínica, módulo). Membros ATIVOS da clínica leem;
--    ninguém do app escreve (as funções da plataforma que escrevem aqui vêm na tarefa 0.10;
--    até lá, só postgres/service_role).
--  - 'base' é o módulo-base de toda clínica: vale para qualquer membro ativo, sem linha.
--  - app.has_module(clínica, chave): avalia SÓ para auth.uid(), vínculo ATIVO naquela clínica.
--    Não-membro recebe FALSO, mesmo que o módulo esteja ligado na clínica pedida.
--    Chave desconhecida, clínica/chave nula e linha com enabled = false também dão FALSO.

create table public.org_modules (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  module_key text not null check (module_key in (
    'base', 'auto_messages', 'ai_agent', 'internal_assistant', 'ai_records',
    'social_channels', 'web_chat'
  )),
  enabled boolean not null,
  -- Franquia mensal de IA da clínica, em centavos da moeda dela; nulo = sem franquia definida.
  ai_allowance_cents bigint check (ai_allowance_cents >= 0),
  updated_at timestamptz not null default now(),
  -- Quem mudou por último (auth.uid() quando há sessão; sem FK para sobreviver à exclusão do usuário).
  updated_by uuid,
  primary key (organization_id, module_key)
);

comment on table public.org_modules is
  'Módulos comerciais ligados por clínica. Sem linha = desligado (exceto base). Escrita só pela plataforma.';

-- Mantém updated_at e updated_by (BEFORE; roda antes da guarda zz_).
create or replace function app.touch_org_module()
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

revoke all on function app.touch_org_module() from public, anon, authenticated, service_role;

create trigger org_modules_touch
  before insert or update on public.org_modules
  for each row execute function app.touch_org_module();

create trigger zz_guard_immutable_keys
  before update on public.org_modules
  for each row execute function app.guard_immutable_keys('organization_id', 'module_key');

select app.enable_audit('public.org_modules');

-- Privilégios: anon nada; authenticated só lê (RLS filtra); escrita só pela plataforma.
revoke all on table public.org_modules from public, anon, authenticated, service_role;
grant select on table public.org_modules to authenticated, service_role;
grant insert, update, delete on table public.org_modules to service_role;

alter table public.org_modules enable row level security;

create policy org_modules_select_member
  on public.org_modules
  for select
  to authenticated
  using (organization_id in (select app.user_org_ids()));

-- ---------------------------------------------------------------------------
-- Avaliação (sempre para auth.uid(), vínculo ATIVO, só na clínica pedida)
-- ---------------------------------------------------------------------------
create or replace function app.has_module(p_org uuid, p_key text)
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
    and p_key in ('base', 'auto_messages', 'ai_agent', 'internal_assistant', 'ai_records',
                  'social_channels', 'web_chat')
    and exists (select 1 from public.memberships m
                 where m.user_id = auth.uid()
                   and m.organization_id = p_org
                   and m.status = 'active')
    and (p_key = 'base'
         or exists (select 1 from public.org_modules om
                     where om.organization_id = p_org
                       and om.module_key = p_key
                       and om.enabled)),
    false
  )
$$;

revoke all on function app.has_module(uuid, text) from public, anon, authenticated, service_role;
grant execute on function app.has_module(uuid, text) to authenticated, service_role;

-- Wrapper para o app (o PostgREST não expõe o esquema app). Avalia só auth.uid().
create or replace function public.has_module(p_org uuid, p_key text)
returns boolean
language sql
stable
set search_path = ''
as $$ select app.has_module(p_org, p_key) $$;

revoke all on function public.has_module(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.has_module(uuid, text) to authenticated;
