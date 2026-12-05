-- Pacientes com alcance "só os meus" (tarefa 1.10b). patients.view passa a ter alcance.
--
--  - "Meu paciente": tem atendimento comigo como profissional (qualquer situação, inclusive
--    desmarcado e falta) ou fui eu que cadastrei.
--  - Ler, editar e arquivar o cadastro respeitam o alcance (RLS), e também as funções security
--    definer que devolvem nome ou telefone: search_patient_labels e patient_labels. As do
--    financeiro e da venda (finance_patient_labels, finance_entry_contact, finance_receipt,
--    sale_summary) seguem as permissões das suas áreas.
--  - Quem tem "só os meus" não marca paciente que não vê, nem puxa para si o atendimento dele:
--    isso seria conceder a si mesmo o acesso.
--  - Perfis que já existiam ficam "toda a equipe"; o "Profissional" passa a "só os meus", nas
--    clínicas novas e nas existentes.

-- ---------------------------------------------------------------------------
-- Catálogo (antes das concessões, por causa do gatilho 'invalid_scope')
-- ---------------------------------------------------------------------------
update public.permission_catalog set has_scope = true where key = 'patients.view';

-- Só mexe em concessão ainda sem alcance: rodar de novo não desfaz o que a clínica escolheu.
-- O "Profissional" é achado pelo nome, como na semeadura.
create function app.backfill_patients_view_scope(p_org uuid)
returns void
language sql
set search_path = ''
as $$
  update public.role_permissions rp
     set scope = case when r.name = 'Profissional' and not r.is_protected then 'own' else 'team' end
    from public.roles r
   where r.id = rp.role_id and r.organization_id = p_org
     and rp.organization_id = p_org
     and rp.permission_key = 'patients.view'
     and rp.scope is null
$$;

revoke all on function app.backfill_patients_view_scope(uuid) from public, anon, authenticated, service_role;

select app.backfill_patients_view_scope(id) from public.organizations;

-- ---------------------------------------------------------------------------
-- "Meu paciente"
-- ---------------------------------------------------------------------------
create index appointments_org_professional_patient_idx
  on public.appointments (organization_id, professional_user_id, patient_id);

-- security definer: o atendimento vale mesmo para quem não vê a agenda. Responde só sobre quem
-- chama, e só em clínica em que é membro ativo. O execute de authenticated é o que as políticas
-- precisam (o esquema app não é exposto pela API).
create function app.is_my_patient(p_org uuid, p_patient_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_org in (select app.user_org_ids())
     and (exists (select 1 from public.appointments a
                   where a.organization_id = p_org
                     and a.professional_user_id = auth.uid()
                     and a.patient_id = p_patient_id)
          or exists (select 1 from public.patients p
                      where p.organization_id = p_org
                        and p.id = p_patient_id
                        and p.created_by = auth.uid()))
$$;

revoke all on function app.is_my_patient(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.is_my_patient(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Políticas. created_by aparece direto na política porque, num insert ... returning, a função
-- (stable) ainda não enxerga a linha que está nascendo.
-- ---------------------------------------------------------------------------
drop policy patients_select_viewer on public.patients;
create policy patients_select_viewer
  on public.patients for select to authenticated
  using (organization_id in (select app.orgs_with_scope('patients.view', 'team'))
         or (organization_id in (select app.orgs_with_scope('patients.view', 'own'))
             and (created_by = (select auth.uid()) or app.is_my_patient(organization_id, id))));

drop policy patients_update_editor on public.patients;
create policy patients_update_editor
  on public.patients for update to authenticated
  using (organization_id in (select app.orgs_with_permission('patients.edit'))
         and (organization_id in (select app.orgs_with_scope('patients.view', 'team'))
              or (organization_id in (select app.orgs_with_scope('patients.view', 'own'))
                  and (created_by = (select auth.uid()) or app.is_my_patient(organization_id, id)))))
  with check (organization_id in (select app.orgs_with_permission('patients.edit'))
              and (organization_id in (select app.orgs_with_scope('patients.view', 'team'))
                   or (organization_id in (select app.orgs_with_scope('patients.view', 'own'))
                       and (created_by = (select auth.uid())
                            or app.is_my_patient(organization_id, id)))));

-- ---------------------------------------------------------------------------
-- Marcar não concede acesso. security definer: antes de ler confere se quem chama pode gravar
-- a linha (senão quem recusa é a RLS).
-- ---------------------------------------------------------------------------
create function app.check_appointment_patient_visible()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.is_trusted_db_role() then
    return new;
  end if;

  -- No update o paciente não muda (patient_locked): só interessa puxar o atendimento para si.
  if tg_op = 'UPDATE'
     and (new.professional_user_id is not distinct from old.professional_user_id
          or new.professional_user_id is distinct from auth.uid()) then
    return new;
  end if;

  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  if app.permission_scope(new.organization_id, 'patients.view') is distinct from 'own'
     or app.is_my_patient(new.organization_id, new.patient_id) then
    return new;
  end if;

  -- Paciente que não é da clínica: a chave estrangeira recusa.
  if not exists (select 1 from public.patients p
                  where p.organization_id = new.organization_id and p.id = new.patient_id) then
    return new;
  end if;

  raise exception using errcode = '42501', message = 'patient_not_visible';
end;
$$;

revoke all on function app.check_appointment_patient_visible()
  from public, anon, authenticated, service_role;

-- Pela ordem alfabética roda depois de appointments_guard_update (a permissão).
create trigger appointments_patient_visible
  before insert or update on public.appointments
  for each row execute function app.check_appointment_patient_visible();

-- ---------------------------------------------------------------------------
-- Busca de rótulos (agenda, responsável, indicação): com "só os meus", só os meus. Quem não tem
-- patients.view e marca na agenda continua como antes.
-- ---------------------------------------------------------------------------
create or replace function public.search_patient_labels(
  p_org uuid, p_query text, p_limit int default 20, p_only_holders boolean default false)
returns table (id uuid, full_name text, preferred_name text, phone_last4 text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_pattern text;
  v_view text;
begin
  if p_org is null
     or p_org not in (select app.user_org_ids())
     or not (app.has_permission(p_org, 'patients.view')
             or app.has_permission(p_org, 'agenda.create')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_view := app.permission_scope(p_org, 'patients.view');

  -- O que a pessoa digita é texto, não curinga.
  v_pattern := '%' || replace(replace(replace(btrim(coalesce(p_query, '')),
                 '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
    select p.id, p.full_name, p.preferred_name, right(p.phone_e164, 4)
      from public.patients p
     where p.organization_id = p_org
       and p.archived_at is null
       and (v_view is distinct from 'own' or app.is_my_patient(p_org, p.id))
       and (not coalesce(p_only_holders, false) or p.responsible_patient_id is null)
       and (p.full_name ilike v_pattern or p.preferred_name ilike v_pattern)
     order by p.full_name, p.id
     limit least(greatest(coalesce(p_limit, 20), 1), 50);
end;
$$;

revoke all on function public.search_patient_labels(uuid, text, int, boolean) from public, anon, authenticated, service_role;
grant execute on function public.search_patient_labels(uuid, text, int, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Rótulos dos pacientes da grade: nome, nome preferido e telefone, e só de quem se pode ver.
--   com patients.view "toda a equipe": qualquer paciente da clínica;
--   com patients.view "só os meus": os meus;
--   além disso, com agenda.view "toda a equipe": pacientes com atendimento na clínica;
--   e com agenda.view "só os meus": pacientes com atendimento DELE.
-- ---------------------------------------------------------------------------
create or replace function public.patient_labels(p_org uuid, p_ids uuid[])
returns table (id uuid, full_name text, preferred_name text, phone_e164 text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_view text;
  v_scope text;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_view := app.permission_scope(p_org, 'patients.view');
  v_scope := app.permission_scope(p_org, 'agenda.view');

  return query
    select p.id, p.full_name, p.preferred_name, p.phone_e164
      from public.patients p
     where p.organization_id = p_org
       and p.id = any (p_ids)
       and (coalesce(v_view = 'team', false)
            or (coalesce(v_view = 'own', false) and app.is_my_patient(p_org, p.id))
            or (v_scope is not null
                and exists (select 1 from public.appointments a
                             where a.organization_id = p_org
                               and a.patient_id = p.id
                               and (v_scope = 'team' or a.professional_user_id = auth.uid()))));
end;
$$;

revoke all on function public.patient_labels(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.patient_labels(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Semeadura: o "Profissional" nasce com pacientes "só os meus". Igual à da 1.7b no resto.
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
