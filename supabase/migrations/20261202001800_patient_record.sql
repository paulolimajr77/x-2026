-- Ficha do paciente (tarefa 1.11): revelação do documento e resumo do paciente.
--
--  - public.reveal_patient_tax_id: devolve o documento mascarado? não, o valor real, registrando a leitura.
--  - public.patient_summary: próximo atendimento, última visita, saldos das vendas e financeiro em aberto/vencido,
--    cada bloco só aparece com a permissão correspondente.

-- ---------------------------------------------------------------------------
-- Revelação do documento fiscal. Registra a leitura quando há documento.
-- ---------------------------------------------------------------------------
create or replace function public.reveal_patient_tax_id(p_org uuid, p_patient_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_tax_id text;
begin
  if p_org is null or p_patient_id is null then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if app.permission_scope(p_org, 'patients.view') = 'own'
     and not app.is_my_patient(p_org, p_patient_id) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select p.tax_id into v_tax_id
    from public.patients p
   where p.organization_id = p_org
     and p.id = p_patient_id
     and p.archived_at is null;
  if not found then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if v_tax_id is not null then
    perform app.log_event(p_org, 'read', 'patient.tax_id', p_patient_id::text, p_patient_id, '{}'::jsonb);
  end if;
  return v_tax_id;
end;
$$;

revoke all on function public.reveal_patient_tax_id(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.reveal_patient_tax_id(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Resumo do paciente. Cada chave só aparece com a permissão correspondente.
-- ---------------------------------------------------------------------------
create or replace function public.patient_summary(p_org uuid, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_zone text;
  v_today date;
  v_result jsonb := '{}'::jsonb;
  v_next jsonb;
  v_last_visit timestamptz;
  v_sales jsonb;
  v_open_cents bigint;
  v_overdue_cents bigint;
begin
  if p_org is null or p_id is null then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if app.permission_scope(p_org, 'patients.view') = 'own'
     and not app.is_my_patient(p_org, p_id) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not exists (
    select 1 from public.patients p
     where p.organization_id = p_org and p.id = p_id and p.archived_at is null
  ) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := (now() at time zone v_zone)::date;

  -- Próximo atendimento e última visita: só com patients.appointments_view.
  if app.has_permission(p_org, 'patients.appointments_view') then
    select jsonb_build_object(
             'starts_at', a.starts_at,
             'service', s.name,
             'professional_user_id', a.professional_user_id,
             'room', r.name
           )
      into v_next
      from public.appointments a
      left join public.services s on s.id = a.service_id and s.organization_id = p_org
      left join public.rooms r on r.id = a.room_id and r.organization_id = p_org
     where a.organization_id = p_org
       and a.patient_id = p_id
       and a.status = 'scheduled'
       and a.starts_at > now()
     order by a.starts_at asc
     limit 1;
    if v_next is not null then
      v_result := v_result || jsonb_build_object('next_appointment', v_next);
    else
      v_result := v_result || jsonb_build_object('next_appointment', null);
    end if;

    select max(a.starts_at) into v_last_visit
      from public.appointments a
     where a.organization_id = p_org
       and a.patient_id = p_id
       and a.status = 'done';
    v_result := v_result || jsonb_build_object('last_visit', v_last_visit);
  end if;

  -- Saldos das vendas: só com patients.packages_view.
  if app.has_permission(p_org, 'patients.packages_view') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'sale_id', s.id,
             'service', sv.name,
             'kind', s.kind,
             'sold_on', s.sold_on,
             'total_cents', s.total_cents,
             'quantity', s.quantity,
             'remaining', greatest(s.quantity - (
               select count(*) from public.appointments a
                where a.organization_id = p_org and a.sale_id = s.id
                  and a.status in ('done', 'no_show')
             ), 0),
             'valid_until', coalesce(s.valid_until, s.period_end)
           ) order by s.sold_on desc, s.created_at desc, s.id desc), '[]'::jsonb)
      into v_sales
      from public.sales s
      join public.services sv on sv.id = s.service_id and sv.organization_id = p_org
     where s.organization_id = p_org
       and s.patient_id = p_id
       and s.cancelled_at is null;
    v_result := v_result || jsonb_build_object('sales', v_sales);
  end if;

  -- Financeiro em aberto e vencido: só com patients.finance_view.
  if app.has_permission(p_org, 'patients.finance_view') then
    select coalesce(sum(e.amount_cents) filter (where e.status = 'pending'), 0)::bigint,
           coalesce(sum(e.amount_cents) filter (where e.status = 'pending' and e.due_date < v_today), 0)::bigint
      into v_open_cents, v_overdue_cents
      from public.finance_entries e
     where e.organization_id = p_org
       and e.patient_id = p_id
       and e.kind = 'income';
    v_result := v_result || jsonb_build_object(
      'finance_open_cents', v_open_cents,
      'finance_overdue_cents', v_overdue_cents
    );
  end if;

  return v_result;
end;
$$;

revoke all on function public.patient_summary(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.patient_summary(uuid, uuid) to authenticated;

-- A 0.5 pode trocar a política de leitura do registro; por ora não mexe.