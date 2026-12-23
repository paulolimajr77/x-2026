-- Tarefa 1.45: horário de atendimento de cada profissional.
-- Quem tem clinic_settings.professional_hours_edit grava o horário pelas funções
-- save_professional_hours / clear_professional_hours; a regra única app.fits_professional_hours e o
-- gatilho appointments_professional_hours recusam marcação fora do horário (também para papéis confiáveis).
-- Tudo dentro de begin/rollback; UUIDs fixos com prefixo 416.
-- Dívida: o teste do horário de verão usa 26/10/2027 (terça, Lisboa em UTC+1); datas fixas, não dependem de "hoje".
begin;
select plan(105);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal (Europe/Lisbon), B = Brasil, C = só para o perfil de fábrica
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a4160000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-416-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b4160000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-416-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30),
  ('c4160000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-416-c', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-416-%';

insert into auth.users (id, email)
select ('41600000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste416.local'
  from unnest(array['01','02','03','04','05','06','07','08','09','10']) as n;

-- Perfis próprios de A: 12 só team_view; 13 team_view + professional_hours_edit; 14 team_view + team_manage.
insert into public.roles (id, organization_id, name) values
  ('c4160000-0000-4000-8000-000000000012', 'a4160000-0000-4000-8000-00000000000a', 'Só vê equipe'),
  ('c4160000-0000-4000-8000-000000000013', 'a4160000-0000-4000-8000-00000000000a', 'Edita horário'),
  ('c4160000-0000-4000-8000-000000000014', 'a4160000-0000-4000-8000-00000000000a', 'Gere equipe');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c4160000-0000-4000-8000-0000000000' || v.r)::uuid, 'a4160000-0000-4000-8000-00000000000a', v.k, null, null
  from (values
    ('12', 'clinic_settings.team_view'),
    ('13', 'clinic_settings.team_view'), ('13', 'clinic_settings.professional_hours_edit'),
    ('14', 'clinic_settings.team_view'), ('14', 'clinic_settings.team_manage')
  ) as v(r, k);

-- 01 admin de A; 02 só team_view (administrativa, também serve de "não é profissional de saúde");
-- 03 com professional_hours_edit; 04 com team_manage sem a permissão nova; 05 admin de B;
-- 06 profissional de A (terça 08-12 e 17-20); 07 profissional de A sem horário próprio;
-- 08 profissional de A com atendimento antigo; 09 profissional de B; 10 profissional de A com horário tardio.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('41600000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       coalesce(v.role_id, (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name))
  from (values
    ('a4160000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)', null::uuid),
    ('a4160000-0000-4000-8000-00000000000a'::uuid, '02', 'administrative', null, 'c4160000-0000-4000-8000-000000000012'::uuid),
    ('a4160000-0000-4000-8000-00000000000a'::uuid, '03', 'administrative', null, 'c4160000-0000-4000-8000-000000000013'::uuid),
    ('a4160000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', null, 'c4160000-0000-4000-8000-000000000014'::uuid),
    ('b4160000-0000-4000-8000-00000000000b'::uuid, '05', 'administrative', 'Administrador(a)', null),
    ('a4160000-0000-4000-8000-00000000000a'::uuid, '06', 'health_professional', 'Profissional', null),
    ('a4160000-0000-4000-8000-00000000000a'::uuid, '07', 'health_professional', 'Profissional', null),
    ('a4160000-0000-4000-8000-00000000000a'::uuid, '08', 'health_professional', 'Profissional', null),
    ('b4160000-0000-4000-8000-00000000000b'::uuid, '09', 'health_professional', 'Profissional', null),
    ('a4160000-0000-4000-8000-00000000000a'::uuid, '10', 'health_professional', 'Profissional', null)
  ) as v(org, n, kind, role_name, role_id);

insert into public.patients (id, organization_id, full_name) values
  ('f4160000-0000-4000-8000-0000000000a1', 'a4160000-0000-4000-8000-00000000000a', 'Paciente A');
insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e4160000-0000-4000-8000-0000000000a1', 'a4160000-0000-4000-8000-00000000000a', 'Fisio', 30, true, 5000);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '41600000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a4160000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b4160000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.u(p_n text) returns uuid language sql immutable as $$
  select ('41600000-0000-4000-8000-0000000000' || p_n)::uuid
$$;
-- true se o comando roda sem erro; false se der qualquer erro (o que foi feito nele é desfeito).
create function pg_temp.try(p_sql text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return true;
exception when others then
  return false;
end
$$;
-- n períodos de 30 min na terça (weekday 2), separados, a partir das 06:00.
create function pg_temp.n_periods(p_n int) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('weekday', 2,
           'opens', lpad((5 + i)::text, 2, '0') || ':00', 'closes', lpad((5 + i)::text, 2, '0') || ':30')), '[]'::jsonb)
    from generate_series(1, p_n) as i
$$;
-- Marca um atendimento da clínica A (o papel é o de quem chama).
create function pg_temp.book(p_prof uuid, p_start timestamptz, p_dur int) returns void language sql as $$
  insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
      starts_at, duration_min, charge_kind, price_cents)
  values ('a4160000-0000-4000-8000-00000000000a', 'f4160000-0000-4000-8000-0000000000a1',
      'e4160000-0000-4000-8000-0000000000a1', p_prof, p_start, p_dur, 'single', 5000)
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.u(text), pg_temp.try(text),
  pg_temp.n_periods(int), pg_temp.book(uuid, timestamptz, int) to authenticated, anon, service_role;

-- Atendimento antigo do profissional 08 (terça 12/01/2027 14:00 UTC = 14:00 em Lisboa), ANTES de ligar o horário.
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents) values
  ('aa416000-0000-4000-8000-0000000000a1', 'a4160000-0000-4000-8000-00000000000a',
   'f4160000-0000-4000-8000-0000000000a1', 'e4160000-0000-4000-8000-0000000000a1',
   pg_temp.u('08'), '2027-01-12 14:00+00', 60, 'single', 5000);

-- Confere as datas fixas deste teste.
select is(extract(isodow from timestamp '2027-01-05')::int, 2, 'datas: 05/01/2027 é terça-feira');
select is(extract(isodow from timestamp '2027-10-26')::int, 2, 'datas: 26/10/2027 é terça-feira');
select is(to_char('2027-10-26 07:00+00'::timestamptz at time zone 'Europe/Lisbon', 'HH24:MI'), '08:00',
  'datas: em 26/10/2027 Lisboa está em UTC+1 (07:00 UTC = 08:00)');

-- ---------------------------------------------------------------------------
-- E. Estrutura: tabelas, RLS, guarda de chaves, privilégios, permissão no catálogo
-- ---------------------------------------------------------------------------
select has_table('public', 'professional_schedules', 'E: professional_schedules existe');
select has_table('public', 'professional_hours', 'E: professional_hours existe');
select is((select relrowsecurity from pg_class where oid = to_regclass('public.professional_schedules')), true,
  'E: RLS ligada em professional_schedules');
select is((select relrowsecurity from pg_class where oid = to_regclass('public.professional_hours')), true,
  'E: RLS ligada em professional_hours');
select has_trigger('public', 'professional_schedules', 'zz_guard_immutable_keys',
  'E: professional_schedules tem a guarda de chaves');
select has_trigger('public', 'professional_hours', 'zz_guard_immutable_keys',
  'E: professional_hours tem a guarda de chaves');
select is(has_table_privilege('authenticated', to_regclass('public.professional_schedules'), 'select')
      and has_table_privilege('authenticated', to_regclass('public.professional_hours'), 'select'),
  true, 'E: authenticated lê as duas tabelas');
select is(has_table_privilege('service_role', to_regclass('public.professional_schedules'), 'select')
      and has_table_privilege('service_role', to_regclass('public.professional_hours'), 'select'),
  true, 'E: service_role lê as duas tabelas');
select is(has_table_privilege('authenticated', to_regclass('public.professional_schedules'), 'insert')
       or has_table_privilege('authenticated', to_regclass('public.professional_schedules'), 'update')
       or has_table_privilege('authenticated', to_regclass('public.professional_schedules'), 'delete'),
  false, 'E: authenticated não escreve direto em professional_schedules');
select is(has_table_privilege('authenticated', to_regclass('public.professional_hours'), 'insert')
       or has_table_privilege('authenticated', to_regclass('public.professional_hours'), 'update')
       or has_table_privilege('authenticated', to_regclass('public.professional_hours'), 'delete'),
  false, 'E: authenticated não escreve direto em professional_hours');
select is(has_function_privilege('authenticated', to_regprocedure('public.save_professional_hours(uuid, uuid, jsonb)'), 'execute')
  and has_function_privilege('authenticated', to_regprocedure('public.clear_professional_hours(uuid, uuid)'), 'execute'),
  true, 'E: authenticated executa as duas funções');
select is(has_function_privilege('anon', to_regprocedure('public.save_professional_hours(uuid, uuid, jsonb)'), 'execute')
       or has_function_privilege('anon', to_regprocedure('public.clear_professional_hours(uuid, uuid)'), 'execute'),
  false, 'E: anon não executa as funções');
select is(has_function_privilege('authenticated', to_regprocedure('app.fits_professional_hours(uuid, uuid, timestamptz, timestamptz)'), 'execute')
    or has_function_privilege('anon', to_regprocedure('app.fits_professional_hours(uuid, uuid, timestamptz, timestamptz)'), 'execute')
    or has_function_privilege('service_role', to_regprocedure('app.fits_professional_hours(uuid, uuid, timestamptz, timestamptz)'), 'execute'),
  false, 'E: a regra app.fits_professional_hours não tem grant para ninguém');
select has_trigger('public', 'appointments', 'appointments_professional_hours',
  'E: appointments tem o gatilho do horário do profissional');
select is((select row(c.area, c.depends_on, c.restricted, c.has_scope, c.levels)::text
             from public.permission_catalog c where c.key = 'clinic_settings.professional_hours_edit'),
  row('clinic_settings'::text, '{clinic_settings.team_view}'::text[], false, false, null::text[])::text,
  'E: a permissão está no catálogo (área clinic_settings, depende de team_view, sem restrição, escopo nem nível)');
select is((select count(*)::integer from public.role_permissions rp
             join public.roles r on r.id = rp.role_id
            where r.organization_id = 'c4160000-0000-4000-8000-00000000000c'
              and rp.permission_key = 'clinic_settings.professional_hours_edit'),
  0, 'E: nenhum perfil de fábrica (clínica sem perfis próprios) recebe a permissão');
select ok((select count(*) from public.roles r where r.organization_id = 'c4160000-0000-4000-8000-00000000000c') > 0,
  'E: a clínica de fábrica tem perfis (a contagem acima não é vazia por engano)');

-- ---------------------------------------------------------------------------
-- S. save_professional_hours: validações e substituição (como Administrador de A)
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');

select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('02'),
    '[{"weekday":2,"opens":"08:00","closes":"12:00"}]'::jsonb)$$,
  null, 'not_health_professional', 'S: pessoa administrativa não tem horário de atendimento');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":2,"opens":"12:00","closes":"08:00"}]'::jsonb)$$,
  '22023', 'invalid_period', 'S: fim antes do início é recusado');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":2,"opens":"08:00","closes":"08:00"}]'::jsonb)$$,
  '22023', 'invalid_period', 'S: fim igual ao início é recusado');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":2,"opens":"25:00","closes":"26:00"}]'::jsonb)$$,
  '22023', 'invalid_period', 'S: hora inválida é recusada');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":2,"opens":"08:00","closes":"12:00"},{"weekday":2,"opens":"10:00","closes":"14:00"}]'::jsonb)$$,
  '22023', 'periods_overlap', 'S: dois períodos que se sobrepõem no mesmo dia são recusados');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":2,"opens":"08:00","closes":"12:00"},{"weekday":2,"opens":"12:00","closes":"14:00"}]'::jsonb)$$,
  '22023', 'periods_overlap', 'S: períodos que encostam (12:00 e 12:00) são recusados');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'), pg_temp.n_periods(9))$$,
  '22023', 'too_many_periods', 'S: 9 períodos no mesmo dia são recusados');
select is((select count(*)::integer from public.professional_schedules where user_id = pg_temp.u('06')), 0,
  'S: nada foi gravado pelas tentativas recusadas');

select lives_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":2,"opens":"08:00","closes":"09:00"},{"weekday":2,"opens":"10:00","closes":"11:00"},
      {"weekday":2,"opens":"12:30","closes":"13:00"}]'::jsonb)$$,
  'S: 3 períodos separados no mesmo dia são aceitos');
select is((select count(*)::integer from public.professional_hours where user_id = pg_temp.u('06')), 3,
  'S: os 3 períodos foram gravados');
select lives_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'), pg_temp.n_periods(8))$$,
  'S: 8 períodos no mesmo dia são aceitos');
select is((select count(*)::integer from public.professional_hours where user_id = pg_temp.u('06')), 8,
  'S: regravar substitui os períodos antigos (8, não 3 + 8)');
select lives_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":2,"opens":"08:00","closes":"12:00"}]'::jsonb)$$, 'S: regravar com um só período');
select is((select array_agg(weekday || ' ' || opens_at || '-' || closes_at)
             from public.professional_hours where user_id = pg_temp.u('06')),
  array['2 08:00:00-12:00:00'], 'S: só ficou o período novo');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":3,"opens":"08:00","closes":"12:00"},{"weekday":3,"opens":"11:00","closes":"13:00"}]'::jsonb)$$,
  '22023', 'periods_overlap', 'S: gravação recusada no meio');
select is((select array_agg(weekday || ' ' || opens_at || '-' || closes_at)
             from public.professional_hours where user_id = pg_temp.u('06')),
  array['2 08:00:00-12:00:00'], 'S: a gravação recusada não apaga o horário que já existia (tudo ou nada)');

-- O horário usado nos testes da regra e do gatilho: terça 08-12 e 17-20; quarta ligada sem períodos.
select lives_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('06'),
    '[{"weekday":2,"opens":"08:00","closes":"12:00"},{"weekday":2,"opens":"17:00","closes":"20:00"}]'::jsonb)$$,
  'S: Administrador grava o horário de terça (manhã e fim da tarde)');
select is((select count(*)::integer from public.professional_schedules
            where organization_id = pg_temp.a() and user_id = pg_temp.u('06')), 1,
  'S: a linha de "horário próprio ligado" existe uma vez só');

-- Limpar: o profissional volta a "sem horário próprio".
select lives_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('07'),
    '[{"weekday":1,"opens":"09:00","closes":"10:00"}]'::jsonb)$$, 'S: grava o horário do 07 para depois limpar');
select lives_ok($$select public.clear_professional_hours(pg_temp.a(), pg_temp.u('07'))$$,
  'S: clear_professional_hours roda');
select is((select count(*)::integer from public.professional_schedules where user_id = pg_temp.u('07'))
        + (select count(*)::integer from public.professional_hours where user_id = pg_temp.u('07')),
  0, 'S: clear apaga a linha de horário próprio e os períodos');
select is((select count(*)::integer from public.professional_hours where user_id = pg_temp.u('06')), 2,
  'S: clear do 07 não mexe no horário do 06');

-- Escrita direta é negada até para o Administrador (só pelas funções).
select throws_ok($$insert into public.professional_schedules (organization_id, user_id)
  values ('a4160000-0000-4000-8000-00000000000a', '41600000-0000-4000-8000-000000000007')$$,
  '42501', null, 'S: insert direto em professional_schedules é negado');
select throws_ok($$insert into public.professional_hours (organization_id, user_id, weekday, opens_at, closes_at)
  values ('a4160000-0000-4000-8000-00000000000a', '41600000-0000-4000-8000-000000000006', 4, '08:00', '09:00')$$,
  '42501', null, 'S: insert direto em professional_hours é negado');
reset role;

-- Auditoria: a gravação do Administrador (01) ficou no registro.
select ok((select count(*) from app.audit_log l
            where l.organization_id = pg_temp.a() and l.entity = 'public.professional_hours'
              and l.action = 'insert' and l.actor_user_id = pg_temp.u('01')) > 0,
  'U: a gravação dos períodos foi registrada com o autor');
select ok((select count(*) from app.audit_log l
            where l.organization_id = pg_temp.a() and l.entity = 'public.professional_schedules'
              and l.action = 'insert' and l.actor_user_id = pg_temp.u('01')) > 0,
  'U: o horário próprio ligado foi registrado com o autor');
select ok((select count(*) from app.audit_log l
            where l.organization_id = pg_temp.a() and l.entity = 'public.professional_schedules'
              and l.action = 'delete' and l.actor_user_id = pg_temp.u('01')) > 0,
  'U: o horário próprio apagado (clear) foi registrado');

-- Chaves imutáveis.
select throws_ok($$update public.professional_hours set organization_id = 'b4160000-0000-4000-8000-00000000000b'
   where user_id = '41600000-0000-4000-8000-000000000006'$$,
  'P0L02', 'immutable_key', 'U: o período não muda de clínica');
select throws_ok($$update public.professional_hours set user_id = '41600000-0000-4000-8000-000000000007'
   where user_id = '41600000-0000-4000-8000-000000000006'$$,
  'P0L02', 'immutable_key', 'U: o período não muda de profissional');
select throws_ok($$update public.professional_schedules set user_id = '41600000-0000-4000-8000-000000000007'
   where user_id = '41600000-0000-4000-8000-000000000006'$$,
  'P0L02', 'immutable_key', 'U: o horário próprio não muda de profissional');
select throws_ok($$update public.professional_schedules set organization_id = 'b4160000-0000-4000-8000-00000000000b'
   where user_id = '41600000-0000-4000-8000-000000000006'$$,
  'P0L02', 'immutable_key', 'U: o horário próprio não muda de clínica');

-- service_role lê as duas tabelas.
set local role service_role;
select is((select count(*)::integer from public.professional_hours where organization_id = pg_temp.a()), 2,
  'U: service_role lê os períodos (filtrando pela clínica)');
select is((select count(*)::integer from public.professional_schedules where organization_id = pg_temp.a()), 1,
  'U: service_role lê o horário próprio (filtrando pela clínica)');
reset role;

-- ---------------------------------------------------------------------------
-- P. Permissões (o horário do 06 já existe: quem só lê tem o que ler)
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('02');
select is((select count(*)::integer from public.professional_hours where user_id = pg_temp.u('06')), 2,
  'P: perfil só com team_view LÊ os períodos');
select is((select count(*)::integer from public.professional_schedules where user_id = pg_temp.u('06')), 1,
  'P: perfil só com team_view LÊ o horário próprio');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('07'),
    '[{"weekday":1,"opens":"09:00","closes":"10:00"}]'::jsonb)$$,
  '42501', null, 'P: perfil só com team_view NÃO grava');
select pg_temp.try($$select public.clear_professional_hours(pg_temp.a(), pg_temp.u('06'))$$);
reset role;
select is((select count(*)::integer from public.professional_schedules where user_id = pg_temp.u('06')), 1,
  'P: perfil só com team_view NÃO limpa o horário (continua lá)');

set local role authenticated;
select pg_temp.act_as('04');
select is((select count(*)::integer from public.professional_hours where user_id = pg_temp.u('06')), 2,
  'P: team_manage também lê');
select throws_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('07'),
    '[{"weekday":1,"opens":"09:00","closes":"10:00"}]'::jsonb)$$,
  '42501', null, 'P: team_manage SEM professional_hours_edit NÃO grava');
select pg_temp.try($$select public.clear_professional_hours(pg_temp.a(), pg_temp.u('06'))$$);
reset role;
select is((select count(*)::integer from public.professional_schedules where user_id = pg_temp.u('06')), 1,
  'P: team_manage sem a permissão nova NÃO limpa o horário');

set local role authenticated;
select pg_temp.act_as('03');
select lives_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('10'),
    '[{"weekday":2,"opens":"20:00","closes":"23:59"}]'::jsonb)$$,
  'P: perfil com professional_hours_edit (+ team_view) grava');
select is((select count(*)::integer from public.professional_hours where user_id = pg_temp.u('10')), 1,
  'P: o horário do 10 foi gravado pelo perfil com a permissão');
reset role;

-- ---------------------------------------------------------------------------
-- I. Isolamento entre A e B
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('05');
select lives_ok($$select public.save_professional_hours(pg_temp.b(), pg_temp.u('09'),
    '[{"weekday":2,"opens":"09:00","closes":"10:00"}]'::jsonb)$$, 'I: admin de B grava o horário do profissional de B');
select is((select count(*)::integer from public.professional_hours where user_id = pg_temp.u('06')), 0,
  'I: admin de B não enxerga os períodos de A');
select is((select count(*)::integer from public.professional_schedules where organization_id = pg_temp.a()), 0,
  'I: admin de B não enxerga o horário próprio de A');
select is(pg_temp.try($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('07'),
    '[{"weekday":1,"opens":"09:00","closes":"10:00"}]'::jsonb)$$), false,
  'I: admin de B passando o p_org de A não grava em A');

select pg_temp.act_as('03');
select is((select count(*)::integer from public.professional_hours where user_id = pg_temp.u('09')), 0,
  'I: quem edita horário em A não enxerga os períodos de B');
select is((select count(*)::integer from public.professional_schedules where organization_id = pg_temp.b()), 0,
  'I: quem edita horário em A não enxerga o horário próprio de B');
select is(pg_temp.try($$select public.save_professional_hours(pg_temp.b(), pg_temp.u('09'),
    '[{"weekday":4,"opens":"08:00","closes":"09:00"}]'::jsonb)$$), false,
  'I: quem edita horário em A não grava em B (p_org de B)');
select is(pg_temp.try($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('09'),
    '[{"weekday":4,"opens":"08:00","closes":"09:00"}]'::jsonb)$$), false,
  'I: nem mandando o p_org de A com o profissional de B');
select pg_temp.try($$select public.clear_professional_hours(pg_temp.b(), pg_temp.u('09'))$$);
reset role;
select is((select array_agg(weekday || ' ' || opens_at || '-' || closes_at)
             from public.professional_hours where user_id = pg_temp.u('09')),
  array['2 09:00:00-10:00:00'], 'I: o horário de B ficou intacto (nada gravado, nada apagado por A)');
select is((select count(*)::integer from public.professional_schedules where organization_id = pg_temp.b()), 1,
  'I: B continua com o seu horário próprio');

select set_config('request.jwt.claims', '', true);
-- ---------------------------------------------------------------------------
-- R. Regra app.fits_professional_hours (como postgres). Terça 05/01/2027 (Lisboa = UTC no inverno).
-- ---------------------------------------------------------------------------
select is(app.fits_professional_hours(pg_temp.a(), pg_temp.u('07'), '2027-01-06 03:00+00', '2027-01-06 04:00+00'),
  true, 'R: profissional SEM horário próprio cabe em qualquer hora');
select is(app.fits_professional_hours(pg_temp.a(), pg_temp.u('06'), '2027-01-05 11:00+00', '2027-01-05 12:00+00'),
  true, 'R: terça 11:00-12:00 cabe no período da manhã');
select is(app.fits_professional_hours(pg_temp.a(), pg_temp.u('06'), '2027-01-05 11:30+00', '2027-01-05 12:30+00'),
  false, 'R: terça 11:30-12:30 passa do fim do período');
select is(app.fits_professional_hours(pg_temp.a(), pg_temp.u('06'), '2027-01-06 09:00+00', '2027-01-06 10:00+00'),
  false, 'R: quarta (ligada sem períodos) não atende');
select is(app.fits_professional_hours(pg_temp.a(), pg_temp.u('06'), '2027-01-05 14:00+00', '2027-01-05 15:00+00'),
  false, 'R: terça 14:00 está no intervalo entre os períodos');
select is(app.fits_professional_hours(pg_temp.a(), pg_temp.u('06'), '2027-01-05 17:00+00', '2027-01-05 18:00+00'),
  true, 'R: terça 17:00 cabe no período da tarde');

-- ---------------------------------------------------------------------------
-- G. Gatilho em appointments (como postgres, papel confiável: a recusa vale sempre)
-- ---------------------------------------------------------------------------
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-06 10:00+00', 60)$$,
  '23514', 'outside_professional_hours', 'G: quarta recusada (dia ligado sem períodos)');
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-05 11:30+00', 60)$$,
  '23514', 'outside_professional_hours', 'G: terça 11:30 + 60 min recusada (passa do fim do período)');
select lives_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-05 11:00+00', 60)$$,
  'G: terça 11:00 + 60 min aceita (termina às 12:00 certas)');
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-05 14:00+00', 60)$$,
  '23514', 'outside_professional_hours', 'G: terça 14:00 recusada (no intervalo)');
select lives_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-05 17:00+00', 60)$$,
  'G: terça 17:00 aceita (começa o segundo período)');
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-05 11:30+00', 360)$$,
  '23514', 'outside_professional_hours', 'G: terça 11:30 + 6 h recusada (atravessa o intervalo)');
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-05 07:30+00', 60)$$,
  '23514', 'outside_professional_hours', 'G: terça 07:30 recusada (começa antes do período)');
select lives_ok($$select pg_temp.book(pg_temp.u('07'), '2027-01-06 03:00+00', 60)$$,
  'G: profissional sem horário próprio é aceito em qualquer hora');

-- Meia-noite: o 10 atende terça 20:00-23:59.
select lives_ok($$select pg_temp.book(pg_temp.u('10'), '2027-01-05 23:00+00', 30)$$,
  'G: terça 23:00 + 30 min aceita (termina antes da meia-noite)');
select throws_ok($$select pg_temp.book(pg_temp.u('10'), '2027-01-05 23:00+00', 90)$$,
  '23514', 'outside_professional_hours', 'G: terça 23:00 + 90 min recusada (atravessa a meia-noite)');

-- Horário de verão: 26/10/2027 (terça), Lisboa em UTC+1. 08:00 local = 07:00 UTC.
select lives_ok($$select pg_temp.book(pg_temp.u('06'), '2027-10-26 07:00+00', 60)$$,
  'G: verão: 07:00 UTC (08:00 em Lisboa) cabe no período que abre às 08:00');
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-10-26 06:30+00', 60)$$,
  '23514', 'outside_professional_hours', 'G: verão: 06:30 UTC (07:30 em Lisboa) recusada');
select lives_ok($$select pg_temp.book(pg_temp.u('06'), '2027-10-26 10:00+00', 60)$$,
  'G: verão: 10:00 UTC (11:00 local) + 60 min termina às 12:00 locais e cabe');
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-10-26 10:30+00', 60)$$,
  '23514', 'outside_professional_hours', 'G: verão: 10:30 UTC (11:30 local) + 60 min passa de 12:00 local');
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-10-26 19:00+00', 60)$$,
  '23514', 'outside_professional_hours', 'G: verão: 19:00 UTC (20:00 local) fica fora do período da tarde');
select lives_ok($$select pg_temp.book(pg_temp.u('06'), '2027-10-26 16:00+00', 60)$$,
  'G: verão: 16:00 UTC (17:00 local) cabe');

-- Papel confiável (postgres: service_role não grava em appointments, só lê) também é recusado.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-06 10:00+00', 60)$$,
  '23514', 'outside_professional_hours', 'G: como papel confiável a recusa também vale');
select lives_ok($$select pg_temp.book(pg_temp.u('06'), '2027-01-05 08:00+00', 60)$$,
  'G: como papel confiável, dentro do horário é aceito');
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- A. Atendimento antigo (08, terça 12/01/2027 14:00, fora do horário que será ligado agora)
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select lives_ok($$select public.save_professional_hours(pg_temp.a(), pg_temp.u('08'),
    '[{"weekday":2,"opens":"08:00","closes":"12:00"},{"weekday":2,"opens":"17:00","closes":"20:00"}]'::jsonb)$$,
  'A: liga o horário do 08 depois de ele já ter atendimento fora dele');
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok($$update public.appointments set status = 'done' where id = 'aa416000-0000-4000-8000-0000000000a1'$$,
  'A: o atendimento antigo aceita mudar de situação');
select lives_ok($$update public.appointments set notes = 'Trazer exames' where id = 'aa416000-0000-4000-8000-0000000000a1'$$,
  'A: o atendimento antigo aceita mudar a observação');
select lives_ok($$update public.appointments set starts_at = '2027-01-12 14:00+00' where id = 'aa416000-0000-4000-8000-0000000000a1'$$,
  'A: regravar a mesma hora (sem mudar) não é conferido');
select throws_ok($$update public.appointments set starts_at = '2027-01-12 14:30+00' where id = 'aa416000-0000-4000-8000-0000000000a1'$$,
  '23514', 'outside_professional_hours', 'A: mover a hora para outra fora do horário é recusado');
select throws_ok($$update public.appointments set professional_user_id = '41600000-0000-4000-8000-000000000006'
   where id = 'aa416000-0000-4000-8000-0000000000a1'$$,
  '23514', 'outside_professional_hours', 'A: trocar para um profissional cujo horário não cobre é recusado');
select throws_ok($$update public.appointments set starts_at = '2027-01-12 09:00+00', duration_min = 240
   where id = 'aa416000-0000-4000-8000-0000000000a1'$$,
  '23514', 'outside_professional_hours', 'A: aumentar a duração para passar do período é recusado');
select lives_ok($$update public.appointments set starts_at = '2027-01-12 09:00+00' where id = 'aa416000-0000-4000-8000-0000000000a1'$$,
  'A: mover para dentro do horário é aceito');
select lives_ok($$update public.appointments set professional_user_id = '41600000-0000-4000-8000-000000000007'
   where id = 'aa416000-0000-4000-8000-0000000000a1'$$,
  'A: trocar para profissional sem horário próprio é aceito');

select * from finish();
rollback;
