-- Fila de retorno de pacientes (tarefa 1.13): quem precisa ser chamado de volta.
--
--  - public.patient_contact_logs: cada contato feito com o paciente (WhatsApp, telefone, e-mail
--    ou outro), com resultado opcional de até 200 caracteres. Somente-acréscimo: ninguém do app
--    altera nem apaga; autoria e instante são preenchidos pelo banco num gatilho before insert.
--  - public.return_queue: a fila inteira (todas as faixas), para os chips da tela contarem e
--    filtrarem. security definer, mas confere ANTES de ler qualquer tabela se p_org é clínica
--    ativa de quem chama e se tem patients.view; com alcance "só os meus", só os pacientes de
--    app.is_my_patient. Toda tabela lida é limitada a p_org.
--    A conta é a mesma da patient_list (1.9): último atendimento 'done', dias civis no fuso da
--    clínica, faixas com os mesmos limites de returnBucket (0–29, 30–59, 60–89, 90+); inativo é
--    a faixa 'inactive'; sem visita 'done' fica fora; arquivado nunca entra.
--  - public.set_patient_next_contact / public.log_patient_contact: security invoker (valem a
--    RLS e os gatilhos de quem chama), para a tela gravar sem passar por outro caminho.

-- ---------------------------------------------------------------------------
-- Contatos registrados
-- ---------------------------------------------------------------------------
create table public.patient_contact_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  patient_id uuid not null,
  contacted_at timestamptz not null default now(),
  channel text not null check (channel in ('whatsapp', 'phone', 'email', 'other')),
  outcome text check (length(outcome) <= 200),
  -- Sem FK: o histórico sobrevive à saída do usuário. O gatilho preenche.
  created_by uuid,
  unique (id, organization_id),
  foreign key (patient_id, organization_id)
    references public.patients (id, organization_id)
);

create index patient_contact_logs_org_patient_contacted_idx
  on public.patient_contact_logs (organization_id, patient_id, contacted_at desc);

comment on table public.patient_contact_logs is
  'Contato registrado com o paciente (canal e resultado opcional). Somente acréscimo.';

-- Autoria e instante preenchidos pelo banco: quem insere não escolhe.
create function app.patient_contact_logs_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
    new.contacted_at := now();
  end if;
  return new;
end;
$$;

revoke all on function app.patient_contact_logs_before_insert()
  from public, anon, authenticated, service_role;

create trigger patient_contact_logs_before_insert
  before insert on public.patient_contact_logs
  for each row execute function app.patient_contact_logs_before_insert();

create trigger zz_guard_immutable_keys
  before update on public.patient_contact_logs
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'contacted_at', 'created_by');

select app.enable_audit('public.patient_contact_logs');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS: só ler e inserir (nem o admin altera ou apaga)
-- ---------------------------------------------------------------------------
revoke all on table public.patient_contact_logs from public, anon, authenticated, service_role;
grant select, insert on table public.patient_contact_logs to authenticated;
grant select on table public.patient_contact_logs to service_role;

alter table public.patient_contact_logs enable row level security;

-- Mesma regra de alcance da patients_select_viewer: a clínica inteira com patients.view "toda a
-- equipe"; com "só os meus", só os pacientes que app.is_my_patient reconhece.
create policy patient_contact_logs_select_viewer
  on public.patient_contact_logs for select to authenticated
  using (organization_id in (select app.orgs_with_scope('patients.view', 'team'))
         or (organization_id in (select app.orgs_with_scope('patients.view', 'own'))
             and app.is_my_patient(organization_id, patient_id)));

-- Mesma regra da patients_update_editor: patients.edit e o alcance da leitura.
create policy patient_contact_logs_insert_editor
  on public.patient_contact_logs for insert to authenticated
  with check (organization_id in (select app.orgs_with_permission('patients.edit'))
              and (organization_id in (select app.orgs_with_scope('patients.view', 'team'))
                   or (organization_id in (select app.orgs_with_scope('patients.view', 'own'))
                       and app.is_my_patient(organization_id, patient_id))));

-- ---------------------------------------------------------------------------
-- A fila. security definer (precisa ver a clínica inteira, inclusive para quem tem alcance "só os
-- meus"); por isso confere quem chama ANTES de ler qualquer tabela.
-- ---------------------------------------------------------------------------
create function public.return_queue(p_org uuid, p_professional uuid default null)
returns table (
  patient_id uuid,
  full_name text,
  phone_e164 text,
  last_visit_at timestamptz,
  days_since integer,
  bucket text,
  has_future_appointment boolean,
  last_professional_id uuid,
  next_contact_on date,
  last_contact_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_scope text;
  v_zone text;
  v_today date;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_scope := app.permission_scope(p_org, 'patients.view');
  select o.timezone into v_zone from public.organizations o where o.id = p_org;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := (now() at time zone v_zone)::date;

  return query
  with visits as (
    select
      p.id as id,
      p.full_name as name,
      p.phone_e164 as phone,
      p.status as status,
      p.next_contact_on as next_contact,
      lv.last_visit_at as last_visit_at,
      lv.professional as professional
      from public.patients p
      join lateral (
        select a.starts_at as last_visit_at, a.professional_user_id as professional
          from public.appointments a
         where a.organization_id = p_org
           and a.patient_id = p.id
           and a.status = 'done'
           and a.starts_at <= now()
         order by a.starts_at desc, a.id desc
         limit 1
      ) lv on true
     where p.organization_id = p_org
       and p.archived_at is null
       and (v_scope = 'team' or app.is_my_patient(p_org, p.id))
  ),
  dated as (
    select v.*, (v_today - (v.last_visit_at at time zone v_zone)::date) as days
      from visits v
  )
  select
    d.id,
    d.name,
    d.phone,
    d.last_visit_at,
    d.days,
    case
      when d.status = 'inactive' then 'inactive'
      when d.days >= 90 then '90_plus'
      when d.days >= 60 then '60_90'
      when d.days >= 30 then '30_60'
      else '0_30'
    end,
    exists (
      select 1
        from public.appointments f
       where f.organization_id = p_org
         and f.patient_id = d.id
         and f.status = 'scheduled'
         and f.starts_at > now()
    ),
    d.professional,
    d.next_contact,
    (
      select max(c.contacted_at)
        from public.patient_contact_logs c
       where c.organization_id = p_org
         and c.patient_id = d.id
    )
    from dated d
   where p_professional is null or d.professional = p_professional
   order by d.days desc, d.name, d.id;
end;
$$;

revoke all on function public.return_queue(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.return_queue(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Marcar o próximo contato. security invoker: a RLS de patients decide se a linha existe para
-- quem chama (sem patients.edit, nenhuma linha é atualizada). Não revela se o paciente existe:
-- 0 linhas vira patient_not_found. Data de ontem (no fuso da clínica) ou a mais de cinco anos é recusada; paciente arquivado não
-- é encontrado; nulo limpa.
-- ---------------------------------------------------------------------------
create function public.set_patient_next_contact(p_org uuid, p_patient_id uuid, p_day date)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_zone text;
  v_today date;
  v_count integer;
begin
  if p_org is null or p_patient_id is null then
    raise exception using errcode = 'P0002', message = 'patient_not_found';
  end if;

  if p_day is not null then
    select o.timezone into v_zone from public.organizations o where o.id = p_org;
    v_zone := coalesce(v_zone, 'UTC');
    v_today := (now() at time zone v_zone)::date;
    if p_day < v_today or p_day > v_today + 1826 then
      raise exception using errcode = '22023', message = 'invalid_day';
    end if;
  end if;

  update public.patients p
     set next_contact_on = p_day
   where p.id = p_patient_id
     and p.organization_id = p_org
     and p.archived_at is null;
  get diagnostics v_count = row_count;

  if v_count = 0 then
    raise exception using errcode = 'P0002', message = 'patient_not_found';
  end if;
end;
$$;

revoke all on function public.set_patient_next_contact(uuid, uuid, date)
  from public, anon, authenticated, service_role;
grant execute on function public.set_patient_next_contact(uuid, uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Registrar contato. security invoker: a política de insert de patient_contact_logs recusa
-- (42501) quem não tem patients.edit ou não enxerga o paciente; o gatilho preenche autoria e
-- instante. Resultado vazio vira nulo.
-- ---------------------------------------------------------------------------
create function public.log_patient_contact(
  p_org uuid, p_patient_id uuid, p_channel text, p_outcome text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.patient_contact_logs (organization_id, patient_id, channel, outcome)
  values (p_org, p_patient_id, p_channel, nullif(btrim(coalesce(p_outcome, '')), ''))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.log_patient_contact(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.log_patient_contact(uuid, uuid, text, text) to authenticated;
