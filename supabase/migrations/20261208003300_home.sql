-- Início (1.22): junta números que o sistema já calcula. Nenhum bloco novo de regra de negócio:
-- os contadores, a lista do dia, as pendências, os aniversários e o financeiro são lidos das
-- tabelas que já existem.
--
--  - memberships.setup_guide_hidden: "Pular guia" vale para a pessoa (cada vínculo).
--  - public.home_overview(p_org, p_scope) -> jsonb, security definer. Confere a clínica de quem
--    chama ANTES de ler qualquer tabela. Cada bloco só sai com a permissão de quem pede:
--      today/next: agenda.view. p_scope = 'team' só vale com alcance 'team' (senão cai para mine).
--      pending: finance.view; os itens clínicos (sem registro e cobrança a definir) exigem também
--        agenda.view e respeitam "só os meus". Sem finance.view o bloco inteiro não sai.
--      birthdays: patients.view (com alcance "só os meus", só os meus pacientes).
--      finance: finance.view (hoje e mês).
--      setup: clinic_settings.profile_edit (os fatos do guia).
--  - public.skip_import_step(p_org): grava org_settings.import_skipped_at (profile_edit).
--  - public.hide_setup_guide(p_org): grava memberships.setup_guide_hidden do próprio vínculo.

-- ---------------------------------------------------------------------------
-- Pular guia (vale para a pessoa, não para a clínica)
-- ---------------------------------------------------------------------------
alter table public.memberships
  add column setup_guide_hidden boolean not null default false;

comment on column public.memberships.setup_guide_hidden is
  'A pessoa escondeu o guia "Configure sua clínica" nesta clínica (1.22).';

create function public.hide_setup_guide(p_org uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or p_org is null
     or (p_org in (select app.user_org_ids())) is not true then
    raise exception using errcode = '42501', message = 'not_member';
  end if;

  update public.memberships m
     set setup_guide_hidden = true
   where m.organization_id = p_org
     and m.user_id = auth.uid()
     and m.status = 'active';
end;
$$;

revoke all on function public.hide_setup_guide(uuid) from public, anon, authenticated, service_role;
grant execute on function public.hide_setup_guide(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Pular a importação de pacientes (o guia fica com o passo feito)
-- ---------------------------------------------------------------------------
create function public.skip_import_step(p_org uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'clinic_settings.profile_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  insert into public.org_settings (organization_id, import_skipped_at)
  values (p_org, now())
  on conflict (organization_id) do update
    set import_skipped_at = coalesce(public.org_settings.import_skipped_at, now());
end;
$$;

revoke all on function public.skip_import_step(uuid) from public, anon, authenticated, service_role;
grant execute on function public.skip_import_step(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- O resumo do Início
-- ---------------------------------------------------------------------------
create function public.home_overview(p_org uuid, p_scope text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_today date;
  v_start timestamptz;
  v_end timestamptz;
  v_agenda text;
  v_scope text;
  v_finance boolean;
  v_patients text;
  v_profile_edit boolean;
  v_result jsonb := '{}'::jsonb;
  v_agenda_block jsonb;
  v_finance_pending jsonb;
  v_clinic_pending jsonb;
  v_pending jsonb;
  v_birthdays jsonb;
  v_finance_block jsonb;
  v_setup jsonb;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select coalesce(o.timezone, 'UTC') into v_tz
    from public.organizations o where o.id = p_org;
  v_today := (now() at time zone v_tz)::date;
  v_start := v_today::timestamp at time zone v_tz;
  v_end := (v_today + 1)::timestamp at time zone v_tz;

  v_agenda := app.permission_scope(p_org, 'agenda.view');
  v_finance := app.has_permission(p_org, 'finance.view');
  v_patients := app.permission_scope(p_org, 'patients.view');
  v_profile_edit := app.has_permission(p_org, 'clinic_settings.profile_edit');
  -- 'team' pedido por quem só tem 'own' cai para 'mine'.
  v_scope := case when p_scope = 'team' and v_agenda = 'team' then 'team' else 'mine' end;

  -- -------------------------------------------------------------------------
  -- Seu dia e Próximo atendimento
  -- -------------------------------------------------------------------------
  if v_agenda is not null then
    with scoped as (
      select a.id, a.patient_id, a.service_id, a.professional_user_id,
             a.starts_at, a.ends_at, a.status, a.charge_kind
        from public.appointments a
       where a.organization_id = p_org
         and a.starts_at >= v_start
         and a.starts_at < v_end
         and (v_scope = 'team' or a.professional_user_id = (select auth.uid()))
    ),
    labels as (
      select * from public.patient_labels(
        p_org,
        coalesce((select array_agg(distinct patient_id) from scoped), '{}'::uuid[])
      )
    ),
    directory as (
      select * from public.org_directory(p_org)
    )
    select jsonb_build_object(
      'today', jsonb_build_object(
        'counts', jsonb_build_object(
          'done', (select count(*) from scoped where status = 'done'),
          'scheduled', (select count(*) from scoped where status = 'scheduled'),
          'no_show', (select count(*) from scoped where status = 'no_show'),
          'cancelled', (select count(*) from scoped where status = 'cancelled')
        ),
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'id', s.id,
                   'starts_at', s.starts_at,
                   'ends_at', s.ends_at,
                   'status', s.status,
                   'charge_kind', s.charge_kind,
                   'patient', l.full_name,
                   'patient_short', coalesce(
                     nullif(btrim(l.preferred_name), ''),
                     split_part(coalesce(l.full_name, ''), ' ', 1)
                   ),
                   'service', sv.name,
                   'professional_id', s.professional_user_id,
                   'professional', case when v_scope = 'team' then d.display_name end
                 ) order by s.starts_at, s.id)
            from scoped s
            join public.services sv
              on sv.id = s.service_id and sv.organization_id = p_org
            left join labels l on l.id = s.patient_id
            left join directory d on d.user_id = s.professional_user_id
        ), '[]'::jsonb)
      ),
      'next', (
        select jsonb_build_object(
                 'starts_at', s.starts_at,
                 'ends_at', s.ends_at,
                 'patient', l.full_name,
                 'patient_short', coalesce(
                   nullif(btrim(l.preferred_name), ''),
                   split_part(coalesce(l.full_name, ''), ' ', 1)
                 ),
                 'service', sv.name
               )
          from scoped s
          join public.services sv
            on sv.id = s.service_id and sv.organization_id = p_org
          left join labels l on l.id = s.patient_id
         where s.status = 'scheduled' and s.ends_at > now()
         order by s.starts_at, s.id
         limit 1
      )
    ) into v_agenda_block;
    v_result := v_result || v_agenda_block;
  end if;

  -- -------------------------------------------------------------------------
  -- Pendências: financeiro e clínico (cada parte só com a sua permissão)
  -- -------------------------------------------------------------------------
  if v_finance then
    select jsonb_build_object(
      'overdue', jsonb_build_object(
        'count', (select count(*)::integer
                    from public.finance_entries e
                   where e.organization_id = p_org
                     and e.kind = 'income' and e.status = 'pending'
                     and e.due_date < v_today),
        'total_cents', (select coalesce(sum(e.amount_cents), 0)::bigint
                          from public.finance_entries e
                         where e.organization_id = p_org
                           and e.kind = 'income' and e.status = 'pending'
                           and e.due_date < v_today),
        'href', '/financeiro/lancamentos'
      ),
      'due_today', jsonb_build_object(
        'count', (select count(*)::integer
                    from public.finance_entries e
                   where e.organization_id = p_org
                     and e.kind = 'income' and e.status = 'pending'
                     and e.due_date = v_today),
        'total_cents', (select coalesce(sum(e.amount_cents), 0)::bigint
                          from public.finance_entries e
                         where e.organization_id = p_org
                           and e.kind = 'income' and e.status = 'pending'
                           and e.due_date = v_today),
        'href', '/financeiro/lancamentos'
      )
    ) into v_finance_pending;

    v_pending := v_finance_pending;

    if v_agenda is not null then
      select jsonb_build_object(
        'unrecorded', jsonb_build_object(
          -- O selo âmbar da 1.28: Agendado que já terminou ficou sem registro.
          'count', (select count(*)::integer
                      from public.appointments a
                     where a.organization_id = p_org
                       and a.status = 'scheduled'
                       and a.ends_at <= now()
                       and (v_agenda = 'team' or a.professional_user_id = (select auth.uid()))),
          'href', '/agenda'
        ),
        'unpriced', jsonb_build_object(
          'count', (select count(*)::integer
                      from public.appointments a
                     where a.organization_id = p_org
                       and a.charge_kind = 'pending'
                       and (v_agenda = 'team' or a.professional_user_id = (select auth.uid()))),
          'href', '/agenda'
        )
      ) into v_clinic_pending;
      v_pending := v_pending || v_clinic_pending;
    end if;

    v_result := v_result || jsonb_build_object('pending', v_pending);
  end if;

  -- -------------------------------------------------------------------------
  -- Aniversários do mês (ativos; nome e dia)
  -- -------------------------------------------------------------------------
  if v_patients is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id,
             'name', p.full_name,
             'day', extract(day from p.birth_date)::integer,
             'phone_e164', p.phone_e164
           ) order by extract(day from p.birth_date), p.full_name, p.id), '[]'::jsonb)
      into v_birthdays
      from public.patients p
     where p.organization_id = p_org
       and p.status = 'active'
       and p.archived_at is null
       and p.birth_date is not null
       and extract(month from p.birth_date) = extract(month from v_today)
       and (v_patients = 'team' or app.is_my_patient(p_org, p.id));
    v_result := v_result || jsonb_build_object('birthdays', v_birthdays);
  end if;

  -- -------------------------------------------------------------------------
  -- Financeiro (hoje e mês)
  -- -------------------------------------------------------------------------
  if v_finance then
    select jsonb_build_object(
      'today', jsonb_build_object(
        'in_cents', coalesce(sum(e.amount_cents)
                       filter (where e.kind = 'income' and e.due_date = v_today), 0)::bigint,
        'out_cents', coalesce(sum(e.amount_cents)
                        filter (where e.kind = 'expense' and e.due_date = v_today), 0)::bigint,
        'to_receive_cents', coalesce(sum(e.amount_cents)
                               filter (where e.kind = 'income' and e.status = 'pending'
                                         and e.due_date = v_today), 0)::bigint,
        'to_pay_cents', coalesce(sum(e.amount_cents)
                           filter (where e.kind = 'expense' and e.status = 'pending'
                                     and e.due_date = v_today), 0)::bigint,
        'result_cents', coalesce(sum(case when e.kind = 'income'
                                          then e.amount_cents else -e.amount_cents end)
                           filter (where e.due_date = v_today), 0)::bigint
      ),
      'month', jsonb_build_object(
        'in_cents', coalesce(sum(e.amount_cents) filter (where e.kind = 'income'), 0)::bigint,
        'out_cents', coalesce(sum(e.amount_cents) filter (where e.kind = 'expense'), 0)::bigint,
        'to_receive_cents', coalesce(sum(e.amount_cents)
                               filter (where e.kind = 'income'
                                         and e.status = 'pending'), 0)::bigint,
        'to_pay_cents', coalesce(sum(e.amount_cents)
                           filter (where e.kind = 'expense'
                                     and e.status = 'pending'), 0)::bigint,
        'result_cents', coalesce(sum(case when e.kind = 'income'
                                          then e.amount_cents else -e.amount_cents end),
                                 0)::bigint
      )
    ) into v_finance_block
      from public.finance_entries e
     where e.organization_id = p_org
       and e.due_date >= date_trunc('month', v_today::timestamp)::date
       and e.due_date < (date_trunc('month', v_today::timestamp) + interval '1 month')::date;
    v_result := v_result || jsonb_build_object('finance', v_finance_block);
  end if;

  -- -------------------------------------------------------------------------
  -- Fatos do guia de configuração
  -- -------------------------------------------------------------------------
  if v_profile_edit then
    select jsonb_build_object(
      'profile', jsonb_build_object(
        'legal_name', cp.legal_name,
        'tax_id', cp.tax_id,
        'email', cp.email,
        'phone_e164', cp.phone_e164,
        'postal_code', cp.postal_code,
        'city', cp.city,
        'street', cp.street,
        'street_number', cp.street_number
      ),
      'import_done', (
        exists (select 1 from public.import_jobs j where j.organization_id = p_org)
        or exists (select 1 from public.org_settings s
                    where s.organization_id = p_org and s.import_skipped_at is not null)
      ),
      'has_patient', exists (
        select 1 from public.patients p
         where p.organization_id = p_org and p.archived_at is null
      ),
      'has_appointment', exists (
        select 1 from public.appointments a where a.organization_id = p_org
      ),
      'has_active_service', exists (
        select 1 from public.services s
         where s.organization_id = p_org and s.status = 'active'
      ),
      'hours_confirmed', exists (
        select 1 from public.org_settings s
         where s.organization_id = p_org and s.hours_confirmed_at is not null
      ),
      'has_active_room', exists (
        select 1 from public.rooms r
         where r.organization_id = p_org and r.archived_at is null
      ),
      'active_links', (
        select count(*)::integer from public.memberships m
         where m.organization_id = p_org and m.status in ('active', 'invited')
      ),
      'has_sale', exists (
        select 1 from public.sales s where s.organization_id = p_org
      ),
      'has_manual_entry', exists (
        select 1 from public.finance_entries e
         where e.organization_id = p_org
           and e.appointment_id is null
           and e.sale_id is null
      ),
      'hidden', coalesce((
        select m.setup_guide_hidden from public.memberships m
         where m.organization_id = p_org and m.user_id = (select auth.uid())
      ), false)
    ) into v_setup
      from (select 1) x
      left join public.clinic_profiles cp on cp.organization_id = p_org
      left join public.org_settings s on s.organization_id = p_org;
    v_result := v_result || jsonb_build_object('setup', v_setup);
  end if;

  return v_result;
end;
$$;

comment on function public.home_overview(uuid, text) is
  'Resumo do Início (1.22): cada bloco só sai com a permissão de quem pede.';

revoke all on function public.home_overview(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.home_overview(uuid, text) to authenticated;
