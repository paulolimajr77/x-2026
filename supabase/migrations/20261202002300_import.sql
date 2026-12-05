-- Importar pacientes por planilha (tarefa 1.23). Só cadastro.
--
--  - import_jobs: uma linha por importação (contagens e quem fez). Lê e grava com system.import;
--    ninguém do app altera ou apaga.
--  - import_existing_patients: diz, para as linhas enviadas, quais já existem na clínica (mesmo
--    documento, ou mesmo nome e telefone); devolve só a posição da linha e o motivo, nunca dado
--    do banco. Mesmo o "sim ou não" é informação sobre o paciente: exige system.import,
--    patients.create e patients.view de TODA A EQUIPE (quem só vê os próprios, 1.10b, não passa).
--  - import_patients: grava tudo numa transação, como o chamador (a RLS decide), reconferindo os
--    duplicados. A clínica vem do parâmetro, nunca das linhas.

-- ---------------------------------------------------------------------------
-- Registro das importações
-- ---------------------------------------------------------------------------
create table public.import_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  file_name text not null check (length(btrim(file_name)) between 1 and 200),
  rows_total int not null check (rows_total between 0 and 3000),
  rows_imported int not null check (rows_imported >= 0),
  rows_skipped int not null check (rows_skipped >= 0),
  rows_error int not null check (rows_error >= 0),
  -- Sem FK: sobrevive à exclusão do usuário.
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  constraint import_jobs_counts check (rows_imported + rows_skipped + rows_error <= rows_total)
);

create index import_jobs_org_created_idx on public.import_jobs (organization_id, created_at desc);

comment on table public.import_jobs is
  'Uma importação de pacientes por planilha: contagens e autoria. Somente acréscimo.';

create function app.import_jobs_authorship()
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

revoke all on function app.import_jobs_authorship() from public, anon, authenticated, service_role;

create trigger import_jobs_authorship
  before insert on public.import_jobs
  for each row execute function app.import_jobs_authorship();

create trigger zz_guard_immutable_keys
  before update on public.import_jobs
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'created_at', 'created_by');

select app.enable_audit('public.import_jobs');

revoke all on table public.import_jobs from public, anon, authenticated, service_role;
grant select, insert on table public.import_jobs to authenticated;
grant select on table public.import_jobs to service_role;

alter table public.import_jobs enable row level security;

create policy import_jobs_select_importer
  on public.import_jobs for select to authenticated
  using (organization_id in (select app.orgs_with_permission('system.import')));

create policy import_jobs_insert_importer
  on public.import_jobs for insert to authenticated
  with check (organization_id in (select app.orgs_with_permission('system.import')));

-- ---------------------------------------------------------------------------
-- Chaves de comparação (as mesmas de lib/import/validate: sem acento, sem diferença de
-- maiúsculas nem de espaços; documento sem pontuação).
-- ---------------------------------------------------------------------------
create function app.import_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(
    regexp_replace(normalize(lower(p_name), NFD), '[\u0300-\u036f]', '', 'g'),
    '\s+', ' ', 'g'))
$$;

create function app.import_tax_key(p_tax text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(regexp_replace(p_tax, '[\s./-]', '', 'g'), '')
$$;

revoke all on function app.import_name_key(text) from public, anon, authenticated, service_role;
revoke all on function app.import_tax_key(text) from public, anon, authenticated, service_role;
grant execute on function app.import_name_key(text) to authenticated;
grant execute on function app.import_tax_key(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Quais das linhas enviadas já existem (arquivados contam). [{ i, tax, pair }], i a partir de 0.
-- ---------------------------------------------------------------------------
create function public.import_existing_patients(p_org uuid, p_rows jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'system.import')
             and app.has_permission(p_org, 'patients.create'))
     or (p_org in (select app.orgs_with_scope('patients.view', 'team'))) is not true then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'invalid_rows';
  end if;
  if jsonb_array_length(p_rows) > 3000 then
    raise exception using errcode = '22023', message = 'too_many_rows';
  end if;

  return (
    with asked as (
      select (t.ord - 1)::int as i,
             app.import_tax_key(t.value ->> 'tax_id') as tax_key,
             app.import_name_key(t.value ->> 'full_name') || '|' || (t.value ->> 'phone_e164') as pair_key
        from jsonb_array_elements(p_rows) with ordinality as t(value, ord)
    ), mine as (
      select app.import_tax_key(p.tax_id) as tax_key,
             app.import_name_key(p.full_name) || '|' || p.phone_e164 as pair_key
        from public.patients p
       where p.organization_id = p_org
    ), taxes as (
      select distinct m.tax_key from mine m where m.tax_key is not null
    ), pairs as (
      select distinct m.pair_key from mine m where m.pair_key is not null
    ), found as (
      select a.i, t.tax_key is not null as tax, n.pair_key is not null as pair
        from asked a
        left join taxes t on t.tax_key = a.tax_key
        left join pairs n on n.pair_key = a.pair_key
    )
    select coalesce(
             jsonb_agg(jsonb_build_object('i', f.i, 'tax', f.tax, 'pair', f.pair) order by f.i),
             '[]'::jsonb)
      from found f
     where f.tax or f.pair
  );
end;
$$;

revoke all on function public.import_existing_patients(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.import_existing_patients(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Importação: uma transação, como o chamador. p_job: file_name, rows_total (linhas lidas),
-- rows_skipped (duplicadas já deixadas de fora) e rows_error. Devolve o id do registro.
-- ---------------------------------------------------------------------------
create function public.import_patients(p_org uuid, p_job jsonb, p_rows jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing jsonb;
  v_imported int;
  v_job uuid;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'system.import')
             and app.has_permission(p_org, 'patients.create'))
     or (p_org in (select app.orgs_with_scope('patients.view', 'team'))) is not true then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'invalid_rows';
  end if;
  if jsonb_array_length(p_rows) > 3000 then
    raise exception using errcode = '22023', message = 'too_many_rows';
  end if;

  -- Uma importação por vez em cada clínica: a segunda já enxerga o que a primeira gravou.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('patients_import:' || p_org::text, 0));

  v_existing := public.import_existing_patients(p_org, p_rows);

  with fresh as (
    select (t.ord - 1)::int as i, r.*,
           app.import_tax_key(r.tax_id) as tax_key,
           app.import_name_key(r.full_name) || '|' || r.phone_e164 as pair_key
      from jsonb_array_elements(p_rows) with ordinality as t(value, ord)
     cross join lateral jsonb_to_record(t.value) as r(
       full_name text, phone_e164 text, email text, tax_id text, birth_date date, gender text,
       occupation text, postal_code text, street text, street_number text, complement text,
       district text, city text, state text, origin_channel_id uuid, active boolean,
       chief_complaint text)
     where (t.ord - 1)::int not in
       (select (e ->> 'i')::int from jsonb_array_elements(v_existing) as e)
  ), ranked as (
    -- Repetidos dentro do próprio lote: fica o primeiro.
    select f.*,
           row_number() over (partition by f.tax_key order by f.i) as tax_n,
           row_number() over (partition by f.pair_key order by f.i) as pair_n
      from fresh f
  )
  insert into public.patients (
    organization_id, full_name, phone_e164, email, tax_id, birth_date, gender, occupation,
    postal_code, street, street_number, complement, district, city, state, origin_channel_id,
    status, chief_complaint)
  select p_org, k.full_name, k.phone_e164, k.email, k.tax_id, k.birth_date,
         coalesce(k.gender, 'undisclosed'), k.occupation, k.postal_code, k.street,
         k.street_number, k.complement, k.district, k.city, k.state, k.origin_channel_id,
         case when k.active is false then 'inactive' else 'active' end, k.chief_complaint
    from ranked k
   where (k.tax_key is null or k.tax_n = 1)
     and (k.pair_key is null or k.pair_n = 1)
   order by k.i;
  get diagnostics v_imported = row_count;

  insert into public.import_jobs (
    organization_id, file_name, rows_total, rows_imported, rows_skipped, rows_error)
  values (
    p_org,
    p_job ->> 'file_name',
    (p_job ->> 'rows_total')::int,
    v_imported,
    coalesce((p_job ->> 'rows_skipped')::int, 0) + jsonb_array_length(p_rows) - v_imported,
    coalesce((p_job ->> 'rows_error')::int, 0))
  returning id into v_job;

  return v_job;
end;
$$;

revoke all on function public.import_patients(uuid, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.import_patients(uuid, jsonb, jsonb) to authenticated;
