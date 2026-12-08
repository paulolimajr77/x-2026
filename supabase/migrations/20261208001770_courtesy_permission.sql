-- Cortesia vira permissão configurável (tarefa 1.32, PR 2; decisão do dono de 08/12: "cortesia
-- pode ser configurado também pelo administrador, né? Permissão.").
--
--  - Permissão nova agenda.courtesy ("Marcar atendimento como cortesia"), área agenda, depende de
--    agenda.create, sem alcance.
--  - Nasce ligada para nada mudar hoje: todo perfil comum que já tem agenda.create a ganha
--    (retroativo e idempotente, todas as clínicas); o "Profissional" de fábrica (semeadura de
--    clínica nova, app.seed_default_roles) também. O Administrador(a), perfil protegido, tem tudo.
--    O administrador da clínica desliga em Perfis de acesso.
--  - Gatilho: inserir com cobrança Cortesia, ou mudar a cobrança PARA Cortesia, exige a
--    permissão (courtesy_not_allowed, 42501). Atendimento que já é cortesia e não muda a cobrança
--    não é tocado. Papéis de confiança (app.is_trusted_db_role) passam, como no gatilho do preço.
--    Gravação que a pessoa nem poderia fazer (outra clínica, fora do alcance) segue para a RLS e
--    para o gatilho da permissão, que recusam com o erro de sempre.

-- ---------------------------------------------------------------------------
-- Catálogo
-- ---------------------------------------------------------------------------
insert into public.permission_catalog (key, area, label_key, depends_on, restricted, has_scope, levels, sort) values
  ('agenda.courtesy', 'agenda', 'permissions.agenda.courtesy', '{agenda.create}', false, false, null, 99);

-- ---------------------------------------------------------------------------
-- Retroativo: todo perfil comum (não protegido) com agenda.create ganha agenda.courtesy.
-- Idempotente (chave primária role_id + permission_key).
-- ---------------------------------------------------------------------------
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select rp.role_id, rp.organization_id, 'agenda.courtesy', null, null
  from public.role_permissions rp
  join public.roles r on r.id = rp.role_id and r.organization_id = rp.organization_id
 where rp.permission_key = 'agenda.create'
   and not r.is_protected
on conflict (role_id, permission_key) do nothing;

-- ---------------------------------------------------------------------------
-- Semeadura de clínica nova: o "Profissional" de fábrica nasce com a cortesia (os perfis são
-- criados aqui, não em app.seed_clinic_defaults, que roda antes de existirem perfis). Igual à da
-- 1.7c (20261202001660) no resto.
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
    insert into public.roles (organization_id, name, description, audience)
    values (p_org, 'Profissional', 'Exemplo de perfil para profissional de saúde',
            'health_professional')
    returning id into v_prof;

    insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
    select v_prof, p_org, v.key, v.scope, v.level
      from (values
        ('agenda.view', 'own', null),
        ('agenda.create', 'own', null),
        ('agenda.courtesy', null, null),
        ('agenda.edit', 'own', null),
        ('agenda.delete', 'own', null),
        ('agenda.change_status', 'own', 'free'),
        ('agenda.blocks_create', 'own', null),
        ('agenda.blocks_edit', 'own', null),
        ('agenda.blocks_delete', 'own', null),
        ('patients.view', 'own', null),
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
-- Gatilho da cortesia
-- ---------------------------------------------------------------------------
create or replace function app.appointments_courtesy_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.charge_kind is distinct from 'courtesy' then
    return new;
  end if;
  -- Já era cortesia: não muda a cobrança, não é tocado.
  if tg_op = 'UPDATE' and old.charge_kind = 'courtesy' then
    return new;
  end if;
  if app.is_trusted_db_role() then
    return new;
  end if;
  -- Gravação que a pessoa nem pode fazer (outra clínica, sem agenda.create/edit, fora do
  -- alcance): quem recusa é a RLS ou o gatilho da permissão, com o erro deles.
  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;
  if not app.has_permission(new.organization_id, 'agenda.courtesy') then
    raise exception using errcode = '42501', message = 'courtesy_not_allowed';
  end if;
  return new;
end;
$$;

revoke all on function app.appointments_courtesy_guard() from public, anon, authenticated, service_role;

create trigger appointments_courtesy_guard
  before insert or update on public.appointments
  for each row execute function app.appointments_courtesy_guard();
