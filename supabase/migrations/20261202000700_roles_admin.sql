-- Perfis de acesso (tarefa 1.7): gravar a matriz inteira de uma vez, excluir e resumir.
--
--  - save_role: security INVOKER. A RLS de roles/role_permissions e os gatilhos da 0.5
--    (dependências, restritas, perfil protegido, alcance e nível) valem para quem chama.
--    Só o que muda é escrito: a concessão que continua igual não é apagada nem regravada,
--    senão quem não tem uma chave restrita não conseguiria salvar o perfil que já a tem.
--  - Ordem: sai o que saiu (um comando), muda alcance/nível (um comando), entra o novo (um
--    comando). O gatilho de dependências confere no fim de cada comando.
--  - delete_role: security invoker. Quem ainda tem vínculo (ativo, convidado ou inativo) é
--    pego pela chave estrangeira de memberships, que o banco confere sem depender da RLS.
--  - role_summaries: security definer (conta pessoas), conferindo roles_view antes de ler.
--  - Todas conferem a permissão NA clínica pedida antes de qualquer outra coisa, e o perfil
--    informado precisa ser dessa clínica.
--
-- Códigos de erro próprios: P0L30 role_in_use · P0L31 cannot_remove_own_access ·
--   P0L07 protected_role · 42501 forbidden · 23505 role_name_taken ·
--   22023 role_not_found / invalid_value / invalid_grants

create or replace function public.save_role(
  p_org uuid, p_role_id uuid, p_name text, p_description text, p_grants jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_id uuid := p_role_id;
  v_protected boolean;
begin
  if p_org is null or not app.has_permission(p_org, 'clinic_settings.roles_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if length(v_name) not between 1 and 80
     or (v_description is not null and length(v_description) > 280) then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;

  -- Lista de objetos, cada um com uma chave do catálogo, sem repetir.
  if p_grants is null or jsonb_typeof(p_grants) <> 'array' then
    raise exception using errcode = '22023', message = 'invalid_grants';
  end if;
  if exists (
       select 1 from jsonb_array_elements(p_grants) g
        where jsonb_typeof(g) <> 'object'
           or not exists (select 1 from public.permission_catalog c where c.key = g ->> 'key'))
     or (select count(*) <> count(distinct g ->> 'key') from jsonb_array_elements(p_grants) g) then
    raise exception using errcode = '22023', message = 'invalid_grants';
  end if;

  if p_role_id is not null then
    -- Trava o perfil: dois salvamentos do mesmo perfil não se misturam.
    select r.is_protected into v_protected
      from public.roles r
     where r.id = p_role_id and r.organization_id = p_org
       for update;
    if not found then
      raise exception using errcode = '22023', message = 'role_not_found';
    end if;
    if v_protected then
      raise exception using errcode = 'P0L07', message = 'protected_role';
    end if;
    -- No próprio perfil ninguém tira o acesso aos perfis (ficaria trancado do lado de fora).
    if exists (
         select 1 from public.memberships m
          where m.organization_id = p_org and m.user_id = auth.uid()
            and m.role_id = p_role_id and m.status = 'active')
       and (select count(*) from jsonb_array_elements(p_grants) g
             where g ->> 'key' in ('clinic_settings.roles_view', 'clinic_settings.roles_edit')) < 2 then
      raise exception using errcode = 'P0L31', message = 'cannot_remove_own_access';
    end if;
  end if;

  begin
    if p_role_id is null then
      insert into public.roles (organization_id, name, description)
      values (p_org, v_name, v_description)
      returning id into v_id;
    else
      update public.roles r
         set name = v_name, description = v_description
       where r.id = p_role_id and r.organization_id = p_org
         and (r.name, r.description) is distinct from (v_name, v_description);
    end if;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'role_name_taken';
  end;

  -- 1. Sai o que não está mais na lista (dependentes e dependências no mesmo comando).
  delete from public.role_permissions rp
   where rp.role_id = v_id and rp.organization_id = p_org
     and not exists (select 1 from jsonb_array_elements(p_grants) g
                      where g ->> 'key' = rp.permission_key);

  -- 2. Muda só o que mudou de alcance ou nível.
  update public.role_permissions rp
     set scope = n.scope, level = n.level
    from (select g ->> 'key' as key, g ->> 'scope' as scope, g ->> 'level' as level
            from jsonb_array_elements(p_grants) g) n
   where rp.role_id = v_id and rp.organization_id = p_org and rp.permission_key = n.key
     and (rp.scope, rp.level) is distinct from (n.scope, n.level);

  -- 3. Entra o novo, na ordem do catálogo (dependências antes).
  insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
  select v_id, p_org, c.key, g ->> 'scope', g ->> 'level'
    from jsonb_array_elements(p_grants) g
    join public.permission_catalog c on c.key = g ->> 'key'
   where not exists (select 1 from public.role_permissions rp
                      where rp.role_id = v_id and rp.permission_key = c.key)
   order by c.sort;

  return v_id;
end;
$$;

create or replace function public.delete_role(p_org uuid, p_role_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_protected boolean;
begin
  if p_org is null or not app.has_permission(p_org, 'clinic_settings.roles_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select r.is_protected into v_protected
    from public.roles r
   where r.id = p_role_id and r.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'role_not_found';
  end if;
  if v_protected then
    raise exception using errcode = 'P0L07', message = 'protected_role';
  end if;
  begin
    delete from public.roles r where r.id = p_role_id and r.organization_id = p_org;
  exception when foreign_key_violation then
    raise exception using errcode = 'P0L30', message = 'role_in_use';
  end;
end;
$$;

-- members = pessoas ativas e convidadas com o perfil. areas_granted = áreas da matriz com ao
-- menos uma permissão; o perfil protegido tem todas.
create or replace function public.role_summaries(p_org uuid)
returns table (
  role_id uuid, name text, description text, is_protected boolean,
  members integer, areas_granted integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or not app.has_permission(p_org, 'clinic_settings.roles_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select r.id, r.name, r.description, r.is_protected,
           (select count(*)::integer from public.memberships m
             where m.organization_id = p_org and m.role_id = r.id
               and m.status in ('active', 'invited')),
           case when r.is_protected
                then (select count(distinct c.area)::integer from public.permission_catalog c)
                else (select count(distinct c.area)::integer
                        from public.role_permissions rp
                        join public.permission_catalog c on c.key = rp.permission_key
                       where rp.role_id = r.id and rp.organization_id = p_org)
           end
      from public.roles r
     where r.organization_id = p_org
     order by r.is_protected desc, r.name, r.id;
end;
$$;

revoke all on function public.save_role(uuid, uuid, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.delete_role(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.role_summaries(uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_role(uuid, uuid, text, text, jsonb) to authenticated;
grant execute on function public.delete_role(uuid, uuid) to authenticated;
grant execute on function public.role_summaries(uuid) to authenticated;
