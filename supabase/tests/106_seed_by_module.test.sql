-- Padrões semeados por clínica, divididos por módulo: cada módulo tem a sua função
-- app.seed_org_<modulo>(uuid) e app.seed_clinic_defaults é só o despachante, que as descobre pelo
-- nome. Cobre: o que a clínica nova recebe (BR e PT), idempotência, o que a clínica mudou não
-- volta ao padrão, semear A não toca B, quem executa e quem cria funções em app.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(30);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Brasil, B = Portugal
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a1060000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-106-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b1060000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-106-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

-- Retrato de TUDO que a semeadura cria numa clínica, linha a linha (inclusive datas e autor).
create function pg_temp.seeded(p_org uuid) returns jsonb
language sql as $$
  select jsonb_build_object(
    'clinic_profiles', (select jsonb_agg(to_jsonb(t)) from public.clinic_profiles t where t.organization_id = p_org),
    'business_hours', (select jsonb_agg(to_jsonb(t) order by t.weekday) from public.business_hours t where t.organization_id = p_org),
    'org_settings', (select jsonb_agg(to_jsonb(t)) from public.org_settings t where t.organization_id = p_org),
    'clinic_appearance', (select jsonb_agg(to_jsonb(t)) from public.clinic_appearance t where t.organization_id = p_org),
    'lead_channels', (select jsonb_agg(to_jsonb(t) order by t.id) from public.lead_channels t where t.organization_id = p_org),
    'insurances', (select jsonb_agg(to_jsonb(t) order by t.id) from public.insurances t where t.organization_id = p_org),
    'finance_categories', (select jsonb_agg(to_jsonb(t) order by t.id) from public.finance_categories t where t.organization_id = p_org),
    'appointment_status_reasons', (select jsonb_agg(to_jsonb(t) order by t.id) from public.appointment_status_reasons t where t.organization_id = p_org)
  )
$$;

-- ===========================================================================
-- Clínica nova recebe exatamente os padrões
-- ===========================================================================
select results_eq(
  $$ select o.slug,
            (select count(*)::int from public.clinic_profiles t where t.organization_id = o.id),
            (select count(*)::int from public.business_hours t where t.organization_id = o.id),
            (select count(*)::int from public.org_settings t where t.organization_id = o.id),
            (select count(*)::int from public.clinic_appearance t where t.organization_id = o.id),
            (select count(*)::int from public.lead_channels t where t.organization_id = o.id),
            (select count(*)::int from public.insurances t where t.organization_id = o.id),
            (select count(*)::int from public.finance_categories t where t.organization_id = o.id),
            (select count(*)::int from public.appointment_status_reasons t where t.organization_id = o.id)
       from public.organizations o
      where o.id in ('a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b')
      order by o.slug $$,
  $$ values ('teste-106-a'::text, 1, 7, 1, 1, 8, 16, 10, 11), ('teste-106-b'::text, 1, 7, 1, 1, 8, 8, 10, 11) $$,
  'clínica nova: 1 cadastro, 7 dias, 1 marco, 1 aparência, 8 canais, 16 convênios (BR) ou 8 (PT), 10 categorias, 11 motivos (8 e 3 de sistema)'
);
select results_eq(
  $$ select organization_id, account_type, legal_name, trade_name, specialties
       from public.clinic_profiles
      where organization_id in ('a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b')
      order by organization_id $$,
  $$ values ('a1060000-0000-4000-8000-00000000000a'::uuid, 'company'::text, null::text, null::text, '{}'::text[]),
            ('b1060000-0000-4000-8000-00000000000b'::uuid, 'company'::text, null::text, null::text, '{}'::text[]) $$,
  'cadastro da clínica nasce como pessoa jurídica e vazio'
);
select results_eq(
  $$ select organization_id, weekday::int, is_open, opens_at, closes_at
       from public.business_hours
      where organization_id in ('a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b')
      order by organization_id, weekday $$,
  $$ select o, d, d <= 5,
            case when d <= 5 then time '08:00' end,
            case when d <= 5 then time '18:00' end
       from unnest(array['a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b']::uuid[]) as o
      cross join generate_series(1, 7) as d
      order by o, d $$,
  'horários: segunda a sexta 08:00-18:00; sábado e domingo fechados'
);
select results_eq(
  $$ select organization_id, hours_confirmed_at, import_skipped_at from public.org_settings
      where organization_id in ('a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b')
      order by organization_id $$,
  $$ values ('a1060000-0000-4000-8000-00000000000a'::uuid, null::timestamptz, null::timestamptz),
            ('b1060000-0000-4000-8000-00000000000b'::uuid, null::timestamptz, null::timestamptz) $$,
  'marcos de configuração nascem vazios'
);
select results_eq(
  $$ select organization_id, theme, accent, font_size, border_width, radius from public.clinic_appearance
      where organization_id in ('a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b')
      order by organization_id $$,
  $$ values ('a1060000-0000-4000-8000-00000000000a'::uuid, 'light'::text, '#0A6E78'::text, 'default'::text, 'thin'::text, 'soft'::text),
            ('b1060000-0000-4000-8000-00000000000b'::uuid, 'light'::text, '#0A6E78'::text, 'default'::text, 'thin'::text, 'soft'::text) $$,
  'aparência nasce no padrão'
);
select results_eq(
  $$ select organization_id, default_key, name, archived_at from public.lead_channels
      where organization_id in ('a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b')
      order by organization_id, default_key $$,
  $$ select o, k, null::text, null::timestamptz
       from unnest(array['a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b']::uuid[]) as o
      cross join unnest(array['automation', 'facebook', 'google', 'instagram', 'phone', 'referral', 'website', 'whatsapp']) as k
      order by o, k $$,
  'as 8 chaves de canal, ativas e sem nome gravado'
);
select results_eq(
  $$ select name, active from public.insurances
      where organization_id = 'a1060000-0000-4000-8000-00000000000a' order by name collate "C" $$,
  $$ select n, true from unnest(array[
       'Allianz Saúde', 'Amil', 'Bradesco Saúde', 'Care Plus', 'Cassi', 'Geap', 'Golden Cross',
       'Hapvida', 'NotreDame Intermédica', 'Omint', 'Porto Saúde', 'Postal Saúde',
       'Prevent Senior', 'Saúde Caixa', 'SulAmérica', 'Unimed']) as n
      order by n collate "C" $$,
  'convênios do Brasil: a lista exata'
);
select results_eq(
  $$ select name, active from public.insurances
      where organization_id = 'b1060000-0000-4000-8000-00000000000b' order by name collate "C" $$,
  $$ select n, true from unnest(array[
       'ADSE', 'SNS', 'Médis', 'Multicare', 'AdvanceCare', 'Allianz Saúde', 'Fidelidade',
       'Ageas Saúde']) as n
      order by n collate "C" $$,
  'subsistemas e seguros de Portugal: a lista exata'
);

select results_eq(
  $$ select organization_id, kind, default_key, name, archived_at from public.finance_categories
      where organization_id in ('a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b')
      order by organization_id, kind, default_key $$,
  $$ select o, v.kind, v.k, null::text, null::timestamptz
       from unnest(array['a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b']::uuid[]) as o
      cross join (values ('expense', 'marketing'), ('expense', 'operational'), ('expense', 'payroll'),
                         ('expense', 'rent'), ('expense', 'supplies'), ('expense', 'taxes'),
                         ('income', 'investments'), ('income', 'loans'), ('income', 'refund'),
                         ('income', 'sales')) as v(kind, k)
      order by o, v.kind, v.k $$,
  'categorias do financeiro: as 4 de receita e as 6 de despesa, sem nome gravado'
);

-- ===========================================================================
-- Semear de novo não muda nada nem desfaz o que a clínica mudou
-- ===========================================================================
update public.clinic_profiles set trade_name = 'Nome da clínica', account_type = 'individual'
 where organization_id = 'a1060000-0000-4000-8000-00000000000a';
update public.business_hours set is_open = false, opens_at = null, closes_at = null
 where organization_id = 'a1060000-0000-4000-8000-00000000000a' and weekday = 1;
update public.business_hours set is_open = true, opens_at = '09:00', closes_at = '13:00'
 where organization_id = 'a1060000-0000-4000-8000-00000000000a' and weekday = 6;
update public.org_settings set hours_confirmed_at = '2027-01-10 12:00+00'
 where organization_id = 'a1060000-0000-4000-8000-00000000000a';
update public.clinic_appearance set theme = 'dark', accent = '#112233', font_size = 'large'
 where organization_id = 'a1060000-0000-4000-8000-00000000000a';
update public.lead_channels set archived_at = '2027-01-10 12:00+00'
 where organization_id = 'a1060000-0000-4000-8000-00000000000a' and default_key = 'facebook';
update public.insurances set name = 'Amil renomeada'
 where organization_id = 'a1060000-0000-4000-8000-00000000000a' and name = 'Amil';
update public.insurances set active = false
 where organization_id = 'a1060000-0000-4000-8000-00000000000a' and name = 'Unimed';
update public.finance_categories set name = 'Aluguel da casa', archived_at = '2027-01-10 12:00+00'
 where organization_id = 'a1060000-0000-4000-8000-00000000000a' and default_key = 'rent';
update public.appointment_status_reasons set label = 'Esqueci-me', active = false
 where organization_id = 'a1060000-0000-4000-8000-00000000000a' and label = 'Esqueceu';

create temp table antes as
  select o as organization_id, pg_temp.seeded(o) as retrato
    from unnest(array['a1060000-0000-4000-8000-00000000000a', 'b1060000-0000-4000-8000-00000000000b']::uuid[]) as o;

select lives_ok(
  $$ select app.seed_clinic_defaults('a1060000-0000-4000-8000-00000000000a') $$,
  'semear de novo não dá erro'
);
select is(
  pg_temp.seeded('a1060000-0000-4000-8000-00000000000a'),
  (select retrato from antes where organization_id = 'a1060000-0000-4000-8000-00000000000a'),
  'semear de novo não muda nada na clínica nem desfaz o que ela mudou ou desligou'
);

-- ===========================================================================
-- Semear A não toca B (e semear B não toca A)
-- ===========================================================================
delete from public.clinic_appearance where organization_id = 'b1060000-0000-4000-8000-00000000000b';
delete from public.org_settings where organization_id = 'b1060000-0000-4000-8000-00000000000b';
delete from public.business_hours where organization_id = 'b1060000-0000-4000-8000-00000000000b' and weekday = 3;
delete from public.lead_channels where organization_id = 'b1060000-0000-4000-8000-00000000000b';
delete from public.insurances where organization_id = 'b1060000-0000-4000-8000-00000000000b';
delete from public.finance_categories where organization_id = 'b1060000-0000-4000-8000-00000000000b';
delete from public.clinic_profiles where organization_id = 'b1060000-0000-4000-8000-00000000000b';
delete from public.appointment_status_reasons where organization_id = 'b1060000-0000-4000-8000-00000000000b';
update antes set retrato = pg_temp.seeded(organization_id)
 where organization_id = 'b1060000-0000-4000-8000-00000000000b';

select app.seed_clinic_defaults('a1060000-0000-4000-8000-00000000000a');
select is(
  pg_temp.seeded('b1060000-0000-4000-8000-00000000000b'),
  (select retrato from antes where organization_id = 'b1060000-0000-4000-8000-00000000000b'),
  'semear A não cria nem altera linha em B'
);
select app.seed_clinic_defaults('b1060000-0000-4000-8000-00000000000b');
select results_eq(
  $$ select (select count(*)::int from public.clinic_profiles where organization_id = o),
            (select count(*)::int from public.business_hours where organization_id = o),
            (select count(*)::int from public.org_settings where organization_id = o),
            (select count(*)::int from public.clinic_appearance where organization_id = o),
            (select count(*)::int from public.lead_channels where organization_id = o),
            (select count(*)::int from public.insurances where organization_id = o),
            (select count(*)::int from public.finance_categories where organization_id = o),
            (select count(*)::int from public.appointment_status_reasons where organization_id = o)
       from (select 'b1060000-0000-4000-8000-00000000000b'::uuid as o) as x $$,
  $$ values (1, 7, 1, 1, 8, 8, 10, 11) $$,
  'semear B repõe o que faltava em B (todos os módulos são chamados)'
);
select is(
  pg_temp.seeded('a1060000-0000-4000-8000-00000000000a'),
  (select retrato from antes where organization_id = 'a1060000-0000-4000-8000-00000000000a'),
  'semear B não toca A'
);

-- ===========================================================================
-- Recusas do despachante
-- ===========================================================================
select throws_ok(
  $$ select app.seed_clinic_defaults('ffffffff-0000-4000-8000-0000000000ff') $$,
  '22023', 'organization_not_found', 'semear clínica inexistente é recusado'
);
select throws_ok(
  $$ select app.seed_clinic_defaults(null) $$,
  '22023', 'organization_not_found', 'semear sem clínica é recusado'
);

-- ===========================================================================
-- As funções por módulo: a lista exata e quem pode executá-las
-- ===========================================================================
-- Módulo novo: acrescente a função dele nesta lista (e os padrões dele acima).
select results_eq(
  $$ select (p.proname::text || '(' || pg_get_function_identity_arguments(p.oid) || ')') collate "default"
       from pg_proc p
      where p.pronamespace = 'app'::regnamespace and starts_with(p.proname::text, 'seed_org_')
      order by p.proname $$,
  $$ values ('seed_org_appearance(p_org uuid)'::text),
            ('seed_org_appointment_status_reasons(p_org uuid)'),
            ('seed_org_clinic_profile(p_org uuid)'),
            ('seed_org_finance(p_org uuid)'),
            ('seed_org_hours(p_org uuid)'),
            ('seed_org_patients(p_org uuid)') $$,
  'as funções de semeadura por módulo são exatamente as esperadas'
);
select is_empty(
  $$ select p.proname::text
       from pg_proc p
      where p.pronamespace = 'app'::regnamespace
        and (starts_with(p.proname::text, 'seed_org_') or p.proname = 'seed_clinic_defaults')
        and not (p.prosecdef and coalesce(p.proconfig, '{}') @> array['search_path=""']) $$,
  'todas são security definer com search_path vazio'
);
select is_empty(
  $$ select p.proname::text || ':' || r.papel
       from pg_proc p
      cross join unnest(array['anon', 'authenticated', 'service_role']) as r(papel)
      where p.pronamespace = 'app'::regnamespace
        and (starts_with(p.proname::text, 'seed_org_') or p.proname = 'seed_clinic_defaults')
        and has_function_privilege(r.papel, p.oid, 'EXECUTE') $$,
  'nenhuma é executável por anon, authenticated ou service_role'
);
select is_empty(
  $$ select p.proname::text
       from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
      where p.pronamespace = 'app'::regnamespace
        and (starts_with(p.proname::text, 'seed_org_') or p.proname = 'seed_clinic_defaults')
        and a.grantee = 0 $$,
  'nenhuma é executável por PUBLIC'
);

-- ===========================================================================
-- Ninguém do app cria função em app (o despachante executa o que estiver lá)
-- ===========================================================================
select is_empty(
  $$ select r.rolname::text
       from pg_roles r, pg_namespace n
      where n.nspname = 'app'
        and not r.rolsuper
        and r.oid <> n.nspowner
        and has_schema_privilege(r.oid, n.oid, 'CREATE') $$,
  'fora o dono do esquema e o superusuário, nenhum papel cria objeto em app'
);
select is_empty(
  $$ select a.privilege_type
       from pg_namespace n
      cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) as a
      where n.nspname = 'app' and a.grantee = 0 $$,
  'PUBLIC não tem privilégio no esquema app'
);

set local role authenticated;
select throws_ok(
  $$ create function app.seed_org_intrusa(p_org uuid) returns void language sql as 'select' $$,
  '42501', null, 'authenticated não cria função em app'
);
select throws_ok(
  $$ select app.seed_clinic_defaults('a1060000-0000-4000-8000-00000000000a') $$,
  '42501', null, 'authenticated não executa o despachante'
);
reset role;
set local role anon;
select throws_ok(
  $$ create function app.seed_org_intrusa(p_org uuid) returns void language sql as 'select' $$,
  '42501', null, 'anon não cria função em app'
);
reset role;
set local role service_role;
select throws_ok(
  $$ create function app.seed_org_intrusa(p_org uuid) returns void language sql as 'select' $$,
  '42501', null, 'service_role não cria função em app'
);
reset role;

-- ===========================================================================
-- Descoberta: módulo novo só cria a sua função (tudo isto some no rollback)
-- ===========================================================================
create temp table chamadas (ordem serial, quem text, organization_id uuid);

create function app.seed_org_zzz_b(p_org uuid) returns void language sql as
  $$ insert into pg_temp.chamadas (quem, organization_id) values ('b', p_org) $$;
create function app.seed_org_zzz_a(p_org uuid) returns void language sql as
  $$ insert into pg_temp.chamadas (quem, organization_id) values ('a', p_org) $$;
-- Nome que só funciona se o despachante citar o identificador.
create function app."seed_org_zzz_c; Nome estranho"(p_org uuid) returns void language sql as
  $$ insert into pg_temp.chamadas (quem, organization_id) values ('c', p_org) $$;
-- Fora do contrato: outra assinatura, outro nome, outro esquema.
create function app.seed_org_zzz_d(p_org uuid, p_extra int default 0) returns void language sql as
  $$ insert into pg_temp.chamadas (quem, organization_id) values ('d', p_org) $$;
create function app.seed_org_zzz_e(p_org text) returns void language sql as
  $$ insert into pg_temp.chamadas (quem, organization_id) values ('e', p_org::uuid) $$;
create function app.seedxorg_zzz_f(p_org uuid) returns void language sql as
  $$ insert into pg_temp.chamadas (quem, organization_id) values ('f', p_org) $$;
create function public.seed_org_zzz_g(p_org uuid) returns void language sql as
  $$ insert into pg_temp.chamadas (quem, organization_id) values ('g', p_org) $$;

select lives_ok(
  $$ select app.seed_clinic_defaults('a1060000-0000-4000-8000-00000000000a') $$,
  'o despachante roda com funções novas'
);
select results_eq(
  $$ select quem, organization_id from pg_temp.chamadas order by ordem $$,
  $$ values ('a'::text, 'a1060000-0000-4000-8000-00000000000a'::uuid),
            ('b', 'a1060000-0000-4000-8000-00000000000a'),
            ('c', 'a1060000-0000-4000-8000-00000000000a') $$,
  'chama só app.seed_org_*(uuid), em ordem de nome, uma vez cada, com a clínica pedida'
);
delete from pg_temp.chamadas;
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('c1060000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-106-c', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
select results_eq(
  $$ select quem, organization_id from pg_temp.chamadas order by ordem $$,
  $$ values ('a'::text, 'c1060000-0000-4000-8000-00000000000c'::uuid),
            ('b', 'c1060000-0000-4000-8000-00000000000c'),
            ('c', 'c1060000-0000-4000-8000-00000000000c') $$,
  'clínica nova passa pelos módulos novos sem mexer no despachante nem no gatilho'
);
select is(
  (select count(*)::int from public.insurances where organization_id = 'c1060000-0000-4000-8000-00000000000c'),
  8, 'e continua recebendo os padrões dos módulos existentes'
);

select * from finish();
rollback;
