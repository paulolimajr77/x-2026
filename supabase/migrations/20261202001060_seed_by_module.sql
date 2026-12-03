-- Padrões semeados por clínica, divididos por módulo. Até aqui cada tarefa recriava
-- app.seed_clinic_defaults inteira, e a migration mais nova podia apagar em silêncio a parte de
-- outra. Agora:
--
--  - cada módulo tem a sua função app.seed_org_<modulo>(p_org uuid);
--  - app.seed_clinic_defaults(p_org) é só o despachante: confere a clínica e chama, em ordem de
--    nome, toda função do esquema app chamada seed_org_* com a assinatura (uuid).
--
-- MÓDULO NOVO: crie só a sua função app.seed_org_<modulo>. NÃO recrie o despachante. Ela deve ser:
--  - security definer com search_path vazio;
--  - idempotente: roda de novo sem duplicar nem desfazer o que a clínica mudou ou desligou.
--    CUIDADO: "on conflict do nothing" RESSUSCITA a linha que a clínica possa apagar, ou cuja
--    chave ela possa trocar (renomear). Nesse caso, semeie só em clínica que ainda não tem
--    nenhuma linha (como os convênios, abaixo);
--  - restrita à clínica p_org;
--  - independente da ordem; se depender de outro módulo, o nome precisa vir depois do dele;
--  - única: SEM SOBRECARGA. Um só app.seed_org_<modulo>, com a assinatura (uuid), sem parâmetro
--    a mais nem valor padrão (o despachante não chamaria as outras formas);
--  - fechada, na mesma migration, depois da criação:
--      revoke all on function app.seed_org_<modulo>(uuid) from public, anon, authenticated, service_role;
--    (na produção as migrations rodam com outro papel: não conte com os privilégios padrão);
--  - seguida do retroativo: select app.seed_clinic_defaults(id) from public.organizations;
--  - coberta em supabase/tests/106_seed_by_module.test.sql: acrescente a função à lista, as
--    tabelas dela ao pg_temp.seeded e aos testes de idempotência e de isolamento entre as
--    clínicas A e B.
-- A assinatura e o revoke são conferidos no texto por tests/unit/seed-org-migrations.test.ts.
--
-- O prefixo seed_org_ é reservado: qualquer função app.seed_org_*(uuid) é executada em toda
-- clínica. Só o dono do esquema app (e o superusuário) cria funções nele.

-- ---------------------------------------------------------------------------
-- 1.1: dados da clínica
-- ---------------------------------------------------------------------------
create or replace function app.seed_org_clinic_profile(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.clinic_profiles (organization_id) values (p_org)
  on conflict do nothing;
end;
$$;

revoke all on function app.seed_org_clinic_profile(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1.3: horários (segunda a sexta 08:00-18:00; sábado e domingo fechados) e marcos de configuração
-- ---------------------------------------------------------------------------
create or replace function app.seed_org_hours(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
  select p_org, d, d <= 5,
         case when d <= 5 then time '08:00' end,
         case when d <= 5 then time '18:00' end
    from generate_series(1, 7) as d
  on conflict do nothing;

  insert into public.org_settings (organization_id) values (p_org)
  on conflict do nothing;
end;
$$;

revoke all on function app.seed_org_hours(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1.24: aparência
-- ---------------------------------------------------------------------------
create or replace function app.seed_org_appearance(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.clinic_appearance (organization_id) values (p_org)
  on conflict do nothing;
end;
$$;

revoke all on function app.seed_org_appearance(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1.10: canais de origem e convênios
-- ---------------------------------------------------------------------------
create or replace function app.seed_org_patients(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_country text;
begin
  select o.country into v_country from public.organizations o where o.id = p_org;

  -- Canais de origem (as 8 chaves padrão).
  insert into public.lead_channels (organization_id, default_key)
  select p_org, k
    from unnest(array[
      'whatsapp', 'referral', 'phone', 'facebook', 'google', 'instagram', 'website', 'automation'
    ]) as k
  on conflict do nothing;

  -- Lista inicial de convênios do país (a mesma de lib/country). Só em clínica sem nenhum:
  -- semear de novo não devolve o que a clínica renomeou.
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

revoke all on function app.seed_org_patients(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Despachante. O gatilho organizations_seed_defaults continua chamando esta função.
-- O que é executado vem só do catálogo do banco (funções do esquema app, nome citado com %I);
-- nada vem do usuário além do id da clínica, passado como parâmetro.
-- ---------------------------------------------------------------------------
create or replace function app.seed_clinic_defaults(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_function name;
begin
  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  for v_function in
    select p.proname
      from pg_catalog.pg_proc p
     where p.pronamespace = 'app'::pg_catalog.regnamespace
       and p.prokind = 'f'
       and pg_catalog.starts_with(p.proname::text, 'seed_org_')
       and p.pronargs = 1
       and p.proargtypes[0] = 'pg_catalog.uuid'::pg_catalog.regtype
     order by p.proname::text collate "C"
  loop
    execute pg_catalog.format('select app.%I($1)', v_function) using p_org;
  end loop;
end;
$$;

revoke all on function app.seed_clinic_defaults(uuid) from public, anon, authenticated, service_role;

-- Retroativo e idempotente: toda clínica que já existe passa pelo despachante.
select app.seed_clinic_defaults(id) from public.organizations;
