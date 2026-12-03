-- Pacientes (tarefa 1.10): cadastro rápido e completo, responsável e dependentes, canais de
-- origem (a mesma lista dos leads) e convênios ou subsistemas.
--
--  - patients: lê com patients.view, cria com patients.create, altera com patients.edit.
--    Arquivar ("excluir") exige também patients.archive (gatilho 'forbidden_column'). Ninguém
--    do app apaga.
--  - lead_channels e insurances: todo membro ativo lê (formulários); quem gerencia precisa de
--    clinic_settings.profile_edit. Nada se apaga: canal se arquiva, convênio se inativa.
--  - find_patients_by_phone roda como o chamador (a RLS decide); search_patient_labels é
--    security definer e devolve só o rótulo (nome e final do telefone) a quem vê pacientes ou
--    marca na agenda.
--  - Ligações entre pacientes, canais e convênios são chaves estrangeiras compostas com
--    organization_id: nada de uma clínica aponta para outra.

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------
-- Canais de origem (pacientes e, adiante, leads). Os padrões não têm nome gravado: o texto
-- vem do i18n pela chave.
-- ---------------------------------------------------------------------------
create table public.lead_channels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  default_key text check (default_key in
    ('whatsapp', 'referral', 'phone', 'facebook', 'google', 'instagram', 'website', 'automation')),
  name text check (length(btrim(name)) between 1 and 40),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  constraint lead_channels_default_or_name check ((default_key is null) <> (name is null)),
  unique (organization_id, default_key),
  unique (id, organization_id)
);

-- Dois canais próprios ativos com o mesmo nome confundem a escolha (e o clique duplo).
create unique index lead_channels_org_name_key
  on public.lead_channels (organization_id, lower(name))
  where name is not null and archived_at is null;

comment on table public.lead_channels is
  'Canal de origem de pacientes e leads. default_key = padrão (nome pelo i18n); name = criado pela clínica.';

create trigger zz_guard_immutable_keys
  before update on public.lead_channels
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'default_key');

select app.enable_audit('public.lead_channels');

-- ---------------------------------------------------------------------------
-- Convênios (Brasil) ou subsistemas e seguros (Portugal): só um nome, para registro.
-- ---------------------------------------------------------------------------
create table public.insurances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, organization_id)
);

create unique index insurances_org_name_key on public.insurances (organization_id, lower(name));

comment on table public.insurances is
  'Convênio ou subsistema aceito pela clínica. Só registro: não há integração com a operadora.';

create trigger zz_guard_immutable_keys
  before update on public.insurances
  for each row execute function app.guard_immutable_keys('id', 'organization_id');

select app.enable_audit('public.insurances');

-- ---------------------------------------------------------------------------
-- Pacientes
-- ---------------------------------------------------------------------------
create table public.patients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  full_name text not null check (length(btrim(full_name)) between 1 and 120),
  preferred_name text check (length(preferred_name) <= 60),
  uses_social_name boolean not null default false,
  tax_id text check (length(tax_id) <= 20),
  birth_date date,
  gender text not null default 'undisclosed'
    check (gender in ('female', 'male', 'non_binary', 'other', 'undisclosed')),
  occupation text check (length(occupation) <= 80),
  -- Obrigatório no cadastro pela tela; a coluna aceita nulo para importações antigas.
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email text check (length(email) <= 254),
  chief_complaint text check (length(chief_complaint) <= 500),
  postal_code text check (length(postal_code) <= 12),
  state text check (length(state) <= 60),
  city text check (length(city) <= 80),
  district text check (length(district) <= 80),
  street text check (length(street) <= 120),
  street_number text check (length(street_number) <= 20),
  complement text check (length(complement) <= 80),
  billing_kind text not null default 'person' check (billing_kind in ('person', 'company')),
  billing_name text check (length(billing_name) <= 120),
  billing_tax_id text check (length(billing_tax_id) <= 20),
  billing_email text check (length(billing_email) <= 254),
  billing_phone_e164 text check (billing_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  billing_birth_date date,
  emergency_name text check (length(emergency_name) <= 120),
  emergency_phone_e164 text check (emergency_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  origin_channel_id uuid,
  referred_by_patient_id uuid,
  insurance_id uuid,
  responsible_patient_id uuid,
  responsible_relationship text
    check (responsible_relationship in ('parent', 'legal_guardian', 'spouse', 'other')),
  guardian_consent_at timestamptz,
  status text not null default 'active' check (status in ('active', 'inactive')),
  -- "Excluir" arquiva: o histórico do paciente não se apaga.
  archived_at timestamptz,
  auto_messages_blocked_reason text
    check (auto_messages_blocked_reason in ('patient_request', 'clinic_decision')),
  next_contact_on date,
  created_at timestamptz not null default now(),
  -- Sem FK: sobrevive à exclusão do usuário.
  created_by uuid,
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  constraint patients_not_own_responsible check (responsible_patient_id <> id),
  constraint patients_not_own_referrer check (referred_by_patient_id <> id),
  constraint patients_responsible_with_relationship
    check ((responsible_patient_id is null) = (responsible_relationship is null)),
  foreign key (origin_channel_id, organization_id)
    references public.lead_channels (id, organization_id),
  foreign key (referred_by_patient_id, organization_id)
    references public.patients (id, organization_id),
  foreign key (insurance_id, organization_id)
    references public.insurances (id, organization_id),
  foreign key (responsible_patient_id, organization_id)
    references public.patients (id, organization_id)
);

create index patients_org_phone_idx on public.patients (organization_id, phone_e164);
create index patients_org_tax_id_idx on public.patients (organization_id, tax_id);
create index patients_org_responsible_idx on public.patients (organization_id, responsible_patient_id)
  where responsible_patient_id is not null;
create index patients_name_trgm_idx on public.patients using gin (full_name extensions.gin_trgm_ops);

comment on table public.patients is
  'Paciente da clínica. Dependente aponta o responsável; o mesmo telefone pode ter vários pacientes.';

-- Autoria, data de nascimento e autorização do responsável (no fuso da clínica) e arquivamento. security invoker: lê só o
-- que o chamador já pode ler; para clínica alheia quem recusa é a RLS.
create or replace function app.patients_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_zone text;
  v_today date;
begin
  if tg_op = 'INSERT' and auth.uid() is not null then
    new.created_by := auth.uid();
    new.created_at := now();
  end if;

  if new.birth_date is not null or new.billing_birth_date is not null
     or new.guardian_consent_at is not null then
    v_zone := coalesce(
      (select o.timezone from public.organizations o where o.id = new.organization_id), 'UTC');
    v_today := (now() at time zone v_zone)::date;
    if (new.birth_date is not null
        and (tg_op = 'INSERT' or new.birth_date is distinct from old.birth_date)
        and (new.birth_date > v_today or new.birth_date < date '1900-01-01'))
       or (new.billing_birth_date is not null
        and (tg_op = 'INSERT' or new.billing_birth_date is distinct from old.billing_birth_date)
        and (new.billing_birth_date > v_today or new.billing_birth_date < date '1900-01-01')) then
      raise exception using errcode = '23514', message = 'invalid_birth_date';
    end if;
  end if;

  -- "Responsável autorizou o cadastro": com sessão, a hora é a do servidor, só se dá para menor
  -- de 18 anos (hoje, na clínica) e, uma vez gravada, não muda nem se apaga. Depois dela, o
  -- nascimento só muda para outra data em que a pessoa ainda era menor no dia da autorização.
  if auth.uid() is not null then
    if tg_op = 'UPDATE' and old.guardian_consent_at is not null then
      if new.guardian_consent_at is distinct from old.guardian_consent_at then
        raise exception using errcode = '23514', message = 'guardian_consent_locked';
      end if;
      if new.birth_date is distinct from old.birth_date
         and (new.birth_date is null
           or new.birth_date <= ((old.guardian_consent_at at time zone v_zone)::date
                                  - interval '18 years')::date) then
        raise exception using errcode = '23514', message = 'guardian_consent_not_minor';
      end if;
    elsif new.guardian_consent_at is not null then
      if new.birth_date is null or new.birth_date <= (v_today - interval '18 years')::date then
        raise exception using errcode = '23514', message = 'guardian_consent_not_minor';
      end if;
      new.guardian_consent_at := now();
    end if;
  end if;

  -- Arquivar (ou desarquivar) exige patients.archive, além do que a RLS já cobra.
  if auth.uid() is not null
     and ((tg_op = 'INSERT' and new.archived_at is not null)
       or (tg_op = 'UPDATE' and new.archived_at is distinct from old.archived_at))
     and not app.has_permission(new.organization_id, 'patients.archive') then
    raise exception using errcode = '42501', message = 'forbidden_column';
  end if;

  return new;
end;
$$;

revoke all on function app.patients_before_write() from public, anon, authenticated, service_role;

create trigger patients_before_write
  before insert or update on public.patients
  for each row execute function app.patients_before_write();

-- Responsável tem UM nível só: quem é dependente não responde por ninguém, e quem tem
-- dependentes não vira dependente (por isso não existe ciclo). security definer porque precisa
-- enxergar todos os dependentes mesmo para quem só cadastra; para quem não
-- grava pacientes nesta clínica não olha nada (a RLS recusa a linha).
create or replace function app.patients_check_responsible()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.responsible_patient_id is null
     or new.responsible_patient_id = new.id -- a restrição da tabela recusa
     or (tg_op = 'UPDATE' and new.responsible_patient_id is not distinct from old.responsible_patient_id)
  then
    return new;
  end if;

  if auth.uid() is not null
     and (new.organization_id not in (select app.user_org_ids())
          or not (app.has_permission(new.organization_id, 'patients.create')
                  or app.has_permission(new.organization_id, 'patients.edit'))) then
    return new;
  end if;

  -- Uma mudança de responsável por vez em cada clínica, até o fim da transação: a que espera
  -- relê o que a outra gravou. Travar só as linhas não bastava: um lote pode apontar para um
  -- responsável que ainda não existe, e então não há linha para travar.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('patients_responsible:' || new.organization_id::text, 0));

  if exists (select 1 from public.patients p
              where p.organization_id = new.organization_id
                and p.id = new.responsible_patient_id
                and p.responsible_patient_id is not null) then
    raise exception using errcode = '23514', message = 'responsible_is_dependent';
  end if;

  if exists (select 1 from public.patients p
              where p.organization_id = new.organization_id
                and p.responsible_patient_id = new.id) then
    raise exception using errcode = '23514', message = 'patient_has_dependents';
  end if;

  return new;
end;
$$;

revoke all on function app.patients_check_responsible() from public, anon, authenticated, service_role;

create trigger patients_check_responsible
  before insert or update on public.patients
  for each row execute function app.patients_check_responsible();

create trigger patients_touch
  before update on public.patients
  for each row execute function app.touch_updated_at();

create trigger zz_guard_immutable_keys
  before update on public.patients
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'created_at', 'created_by');

select app.enable_audit('public.patients');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS (ninguém do app apaga)
-- ---------------------------------------------------------------------------
revoke all on table public.lead_channels from public, anon, authenticated, service_role;
revoke all on table public.insurances from public, anon, authenticated, service_role;
revoke all on table public.patients from public, anon, authenticated, service_role;
grant select, insert, update on table public.lead_channels to authenticated;
grant select, insert, update on table public.insurances to authenticated;
grant select, insert, update on table public.patients to authenticated;
grant select on table public.lead_channels to service_role;
grant select on table public.insurances to service_role;
grant select on table public.patients to service_role;

alter table public.lead_channels enable row level security;
alter table public.insurances enable row level security;
alter table public.patients enable row level security;

create policy lead_channels_select_member
  on public.lead_channels for select to authenticated
  using (organization_id in (select app.user_org_ids()));

-- O app só cria canal próprio; os padrões nascem da semeadura.
create policy lead_channels_insert_editor
  on public.lead_channels for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.profile_edit')
              and default_key is null);

create policy lead_channels_update_editor
  on public.lead_channels for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.profile_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.profile_edit'));

create policy insurances_select_member
  on public.insurances for select to authenticated
  using (organization_id in (select app.user_org_ids()));

create policy insurances_insert_editor
  on public.insurances for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.profile_edit'));

create policy insurances_update_editor
  on public.insurances for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.profile_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.profile_edit'));

create policy patients_select_viewer
  on public.patients for select to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'patients.view'));

create policy patients_insert_creator
  on public.patients for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'patients.create'));

create policy patients_update_editor
  on public.patients for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'patients.edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'patients.edit'));

-- ---------------------------------------------------------------------------
-- Quem já usa este telefone (aviso de repetido no cadastro). Como o chamador: a RLS decide.
-- Arquivados não contam. O titular (sem responsável) vem primeiro.
-- ---------------------------------------------------------------------------
create or replace function public.find_patients_by_phone(p_org uuid, p_phone text)
returns table (id uuid, full_name text, responsible_patient_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.id, p.full_name, p.responsible_patient_id
    from public.patients p
   where p.organization_id = p_org
     and p.phone_e164 = p_phone
     and p.archived_at is null
   order by (p.responsible_patient_id is not null), p.full_name, p.id
$$;

revoke all on function public.find_patients_by_phone(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.find_patients_by_phone(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rótulos de paciente para escolher numa lista (agenda, responsável, indicação): nome, nome
-- preferido e os 4 últimos dígitos do telefone. Nada mais sai daqui. p_only_holders: só quem
-- pode ser responsável (não é dependente de ninguém).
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
begin
  if p_org is null
     or p_org not in (select app.user_org_ids())
     or not (app.has_permission(p_org, 'patients.view')
             or app.has_permission(p_org, 'agenda.create')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  -- O que a pessoa digita é texto, não curinga.
  v_pattern := '%' || replace(replace(replace(btrim(coalesce(p_query, '')),
                 '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
    select p.id, p.full_name, p.preferred_name, right(p.phone_e164, 4)
      from public.patients p
     where p.organization_id = p_org
       and p.archived_at is null
       and (not coalesce(p_only_holders, false) or p.responsible_patient_id is null)
       and (p.full_name ilike v_pattern or p.preferred_name ilike v_pattern)
     order by p.full_name, p.id
     limit least(greatest(coalesce(p_limit, 20), 1), 50);
end;
$$;

revoke all on function public.search_patient_labels(uuid, text, int, boolean) from public, anon, authenticated, service_role;
grant execute on function public.search_patient_labels(uuid, text, int, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Padrões semeados por clínica (1.1 + 1.3 + 1.24 + canais e convênios desta tarefa). Quem
-- refizer esta função precisa manter todas as partes. Idempotente.
-- ---------------------------------------------------------------------------
create or replace function app.seed_clinic_defaults(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_country text;
begin
  select o.country into v_country from public.organizations o where o.id = p_org;
  if v_country is null then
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

  -- 1.10: canais de origem (as 8 chaves padrão)
  insert into public.lead_channels (organization_id, default_key)
  select p_org, k
    from unnest(array[
      'whatsapp', 'referral', 'phone', 'facebook', 'google', 'instagram', 'website', 'automation'
    ]) as k
  on conflict do nothing;

  -- 1.10: lista inicial de convênios do país (a mesma de lib/country). Só em clínica sem
  -- nenhum: semear de novo não devolve o que a clínica renomeou.
  if not exists (select 1 from public.insurances i where i.organization_id = p_org) then
    insert into public.insurances (organization_id, name)
    select p_org, n
      from unnest(case v_country
        when 'BR' then array[
          'Allianz Saúde', 'Amil', 'Bradesco Saúde', 'Care Plus', 'Cassi', 'Geap', 'Golden Cross',
          'Hapvida', 'NotreDame Intermédica', 'Omint', 'Porto Saúde', 'Postal Saúde',
          'Prevent Senior', 'Saúde Caixa', 'SulAmérica', 'Unimed'
        ]
        when 'PT' then array[
          'ADSE', 'SNS', 'Médis', 'Multicare', 'AdvanceCare', 'Allianz Saúde', 'Fidelidade',
          'Ageas Saúde'
        ]
      end) as n
    on conflict do nothing;
  end if;
end;
$$;

revoke all on function app.seed_clinic_defaults(uuid) from public, anon, authenticated, service_role;

-- Retroativo e idempotente: toda clínica que já existe ganha os seus.
select app.seed_clinic_defaults(id) from public.organizations;
