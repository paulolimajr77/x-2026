-- Bloqueios de agenda (tarefa 1.17): horários em que o profissional não atende.
--
--  - Leitura: agenda.view; criar, editar e apagar: agenda.blocks_create / blocks_edit /
--    blocks_delete. Com alcance "só os meus", só os bloqueios do próprio profissional.
--  - Bloqueio não é trava: o horário bloqueado vira AVISO na hora de marcar.
--  - series_id junta os bloqueios criados pela mesma repetição.

create table public.agenda_blocks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Sem FK: o histórico sobrevive à saída do usuário. O gatilho confere o vínculo.
  professional_user_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text check (length(reason) <= 120),
  series_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  check (ends_at > starts_at)
);

create index agenda_blocks_org_starts_idx
  on public.agenda_blocks (organization_id, starts_at);
create index agenda_blocks_org_professional_ends_idx
  on public.agenda_blocks (organization_id, professional_user_id, ends_at);
create index agenda_blocks_org_series_idx
  on public.agenda_blocks (organization_id, series_id) where series_id is not null;

comment on table public.agenda_blocks is
  'Bloqueio de agenda de um profissional. series_id: criados pela mesma repetição.';

-- Autoria preenchida pelo banco.
create or replace function app.agenda_blocks_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
    new.created_at := now();
  end if;
  return new;
end;
$$;

revoke all on function app.agenda_blocks_before_insert() from public, anon, authenticated, service_role;

-- Bloqueio é de membro ATIVO da clínica. Só no insert e na troca de profissional.
-- security definer: antes de ler os vínculos confere se quem chama pode gravar a linha; para os
-- demais não lê nada, e quem recusa é a RLS.
create or replace function app.check_agenda_block_professional()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text;
begin
  if tg_op = 'UPDATE' and new.professional_user_id is not distinct from old.professional_user_id then
    return new;
  end if;

  if not app.is_trusted_db_role() then
    if tg_op = 'INSERT' then
      v_scope := app.permission_scope(new.organization_id, 'agenda.blocks_create');
      if v_scope is null
         or (v_scope <> 'team' and new.professional_user_id is distinct from auth.uid()) then
        return new;
      end if;
    else
      if new.organization_id is distinct from old.organization_id then
        return new;
      end if;
      v_scope := app.permission_scope(old.organization_id, 'agenda.blocks_edit');
      if v_scope is null
         or (v_scope <> 'team'
             and (old.professional_user_id is distinct from auth.uid()
                  or new.professional_user_id is distinct from auth.uid())) then
        return new;
      end if;
    end if;
  end if;

  if not exists (select 1 from public.memberships m
                  where m.organization_id = new.organization_id
                    and m.user_id = new.professional_user_id
                    and m.status = 'active') then
    raise exception using errcode = '23514', message = 'invalid_professional';
  end if;

  return new;
end;
$$;

revoke all on function app.check_agenda_block_professional()
  from public, anon, authenticated, service_role;

create trigger agenda_blocks_before_insert
  before insert on public.agenda_blocks
  for each row execute function app.agenda_blocks_before_insert();

create trigger agenda_blocks_professional
  before insert or update on public.agenda_blocks
  for each row execute function app.check_agenda_block_professional();

create trigger zz_guard_immutable_keys
  before update on public.agenda_blocks
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'created_at', 'created_by');

select app.enable_audit('public.agenda_blocks');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
revoke all on table public.agenda_blocks from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.agenda_blocks to authenticated;
grant select on table public.agenda_blocks to service_role;

alter table public.agenda_blocks enable row level security;

create policy agenda_blocks_select_viewer
  on public.agenda_blocks for select to authenticated
  using (organization_id in (select app.orgs_with_scope('agenda.view', 'team'))
         or (professional_user_id = (select auth.uid())
             and organization_id in (select app.orgs_with_scope('agenda.view', 'own'))));

create policy agenda_blocks_insert_creator
  on public.agenda_blocks for insert to authenticated
  with check (organization_id in (select app.orgs_with_scope('agenda.blocks_create', 'team'))
              or (professional_user_id = (select auth.uid())
                  and organization_id in (select app.orgs_with_scope('agenda.blocks_create', 'own'))));

create policy agenda_blocks_update_editor
  on public.agenda_blocks for update to authenticated
  using (organization_id in (select app.orgs_with_scope('agenda.blocks_edit', 'team'))
         or (professional_user_id = (select auth.uid())
             and organization_id in (select app.orgs_with_scope('agenda.blocks_edit', 'own'))))
  with check (organization_id in (select app.orgs_with_scope('agenda.blocks_edit', 'team'))
              or (professional_user_id = (select auth.uid())
                  and organization_id in (select app.orgs_with_scope('agenda.blocks_edit', 'own'))));

create policy agenda_blocks_delete_remover
  on public.agenda_blocks for delete to authenticated
  using (organization_id in (select app.orgs_with_scope('agenda.blocks_delete', 'team'))
         or (professional_user_id = (select auth.uid())
             and organization_id in (select app.orgs_with_scope('agenda.blocks_delete', 'own'))));

-- ---------------------------------------------------------------------------
-- Gravar em lote, numa transação só. security invoker: valem a RLS e os gatilhos de quem chama.
-- ---------------------------------------------------------------------------
create or replace function public.create_agenda_blocks(p_org uuid, p_blocks jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' or jsonb_array_length(p_blocks) = 0 then
    raise exception using errcode = '22023', message = 'invalid_blocks';
  end if;
  if jsonb_array_length(p_blocks) > 366 then
    raise exception using errcode = '22023', message = 'too_many_occurrences';
  end if;

  insert into public.agenda_blocks
    (organization_id, professional_user_id, starts_at, ends_at, reason, series_id)
  select p_org, b.professional_user_id, b.starts_at, b.ends_at, b.reason, b.series_id
    from jsonb_to_recordset(p_blocks) as b(
      professional_user_id uuid, starts_at timestamptz, ends_at timestamptz, reason text,
      series_id uuid);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.create_agenda_blocks(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.create_agenda_blocks(uuid, jsonb) to authenticated;

-- Edita um bloqueio ou a série inteira: ou mudam todos os pedidos, ou nenhum.
create or replace function public.update_agenda_blocks(p_org uuid, p_blocks jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' or jsonb_array_length(p_blocks) = 0
     or jsonb_array_length(p_blocks) > 366 then
    raise exception using errcode = '22023', message = 'invalid_blocks';
  end if;

  update public.agenda_blocks a
     set professional_user_id = b.professional_user_id,
         starts_at = b.starts_at,
         ends_at = b.ends_at,
         reason = b.reason
    from jsonb_to_recordset(p_blocks) as b(
      id uuid, professional_user_id uuid, starts_at timestamptz, ends_at timestamptz, reason text)
   where a.id = b.id and a.organization_id = p_org;
  get diagnostics v_count = row_count;

  if v_count <> jsonb_array_length(p_blocks) then
    raise exception using errcode = 'P0002', message = 'block_changed';
  end if;
  return v_count;
end;
$$;

revoke all on function public.update_agenda_blocks(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.update_agenda_blocks(uuid, jsonb) to authenticated;
