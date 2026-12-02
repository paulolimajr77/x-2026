-- Horários e feriados (tarefa 1.3): public.business_hours, public.org_settings,
-- public.clinic_holidays e public.confirm_business_hours.
-- Semeadura na criação da clínica, restrições, permissões por ação (hours_edit,
-- holidays_create, holidays_delete) e isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(69);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres, sem usuário agindo)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a1200000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-120-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('b1200000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-120-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a1200000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1200000-0000-4000-8000-00000000000b');

-- Dois perfis em A, só para provar a divisão holidays_create x holidays_delete.
insert into public.roles (id, organization_id, name) values
  ('c1200000-0000-4000-8000-000000000001', 'a1200000-0000-4000-8000-00000000000a', 'Só cria feriado'),
  ('c1200000-0000-4000-8000-000000000002', 'a1200000-0000-4000-8000-00000000000a', 'Só apaga feriado');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c1200000-0000-4000-8000-000000000001', 'a1200000-0000-4000-8000-00000000000a', 'clinic_settings.hours_view'),
  ('c1200000-0000-4000-8000-000000000001', 'a1200000-0000-4000-8000-00000000000a', 'clinic_settings.holidays_create'),
  ('c1200000-0000-4000-8000-000000000002', 'a1200000-0000-4000-8000-00000000000a', 'clinic_settings.hours_view'),
  ('c1200000-0000-4000-8000-000000000002', 'a1200000-0000-4000-8000-00000000000a', 'clinic_settings.holidays_delete');

insert into auth.users (id, email) values
  ('12000000-0000-4000-8000-000000000001', 'ua@teste120.local'),
  ('12000000-0000-4000-8000-000000000002', 'up@teste120.local'),
  ('12000000-0000-4000-8000-000000000003', 'ub@teste120.local'),
  ('12000000-0000-4000-8000-000000000004', 'uc@teste120.local'),
  ('12000000-0000-4000-8000-000000000005', 'ud@teste120.local');

update public.organizations set max_users = 50; -- limite do plano (1.6): este teste usa mais pessoas que o padrão
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, 'active',
       coalesce(v.role_id,
                (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name))
  from (values
    ('a1200000-0000-4000-8000-00000000000a'::uuid, '12000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'Administrador(a)', null::uuid),
    ('a1200000-0000-4000-8000-00000000000a'::uuid, '12000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'Profissional',     null::uuid),
    ('b1200000-0000-4000-8000-00000000000b'::uuid, '12000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'Administrador(a)', null::uuid),
    ('a1200000-0000-4000-8000-00000000000a'::uuid, '12000000-0000-4000-8000-000000000004'::uuid, 'administrative',      null,               'c1200000-0000-4000-8000-000000000001'::uuid),
    ('a1200000-0000-4000-8000-00000000000a'::uuid, '12000000-0000-4000-8000-000000000005'::uuid, 'administrative',      null,               'c1200000-0000-4000-8000-000000000002'::uuid)
  ) as v(org, usr, ctype, role_name, role_id);

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('public', 'business_hours', 'business_hours existe');
select has_table('public', 'org_settings', 'org_settings existe');
select has_table('public', 'clinic_holidays', 'clinic_holidays existe');
select ok(
  (select bool_and(relrowsecurity) from pg_class
    where oid in ('public.business_hours'::regclass, 'public.org_settings'::regclass,
                  'public.clinic_holidays'::regclass)),
  'as três tabelas têm RLS ligado'
);
select ok(
  has_table_privilege('authenticated', 'public.business_hours', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.business_hours', 'INSERT')
  and not has_table_privilege('authenticated', 'public.business_hours', 'DELETE')
  and not has_table_privilege('authenticated', 'public.org_settings', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.org_settings', 'INSERT')
  and has_table_privilege('authenticated', 'public.clinic_holidays', 'INSERT')
  and has_table_privilege('authenticated', 'public.clinic_holidays', 'DELETE')
  and not has_table_privilege('authenticated', 'public.clinic_holidays', 'UPDATE')
  and not has_table_privilege('anon', 'public.business_hours', 'SELECT')
  and not has_table_privilege('anon', 'public.clinic_holidays', 'SELECT')
  and not has_function_privilege('anon', 'public.confirm_business_hours(uuid)', 'EXECUTE'),
  'privilégios: horário só atualiza, marcos só leitura, feriado insere e apaga; anon nada'
);
select has_trigger('public', 'clinic_holidays', 'zz_guard_immutable_keys', 'clinic_holidays tem a guarda de chaves');
select has_trigger('public', 'business_hours', 'audit_row_change', 'business_hours tem o gatilho de registro');

-- ===========================================================================
-- Semeadura na criação da clínica
-- ===========================================================================
select is(
  (select count(*)::int from public.business_hours where organization_id = 'a1200000-0000-4000-8000-00000000000a'),
  7, 'clínica nova tem 7 linhas de horário'
);
select is(
  (select count(*)::int from public.business_hours
    where organization_id = 'a1200000-0000-4000-8000-00000000000a' and is_open and weekday between 1 and 5
      and opens_at = '08:00' and closes_at = '18:00'),
  5, 'segunda a sexta abertas 08:00-18:00'
);
select is(
  (select count(*)::int from public.business_hours
    where organization_id = 'a1200000-0000-4000-8000-00000000000a' and not is_open and weekday in (6, 7)),
  2, 'sábado e domingo fechados'
);
select is(
  (select count(*)::int from public.org_settings
    where organization_id = 'a1200000-0000-4000-8000-00000000000a' and hours_confirmed_at is null),
  1, 'a linha de org_settings nasce sem confirmação'
);
select is_empty(
  $$ select o.id from public.organizations o
      where (select count(*) from public.business_hours h where h.organization_id = o.id) <> 7
         or not exists (select 1 from public.org_settings s where s.organization_id = o.id) $$,
  'toda clínica tem 7 horários e a linha de org_settings'
);
select lives_ok(
  $$ select app.seed_clinic_defaults('a1200000-0000-4000-8000-00000000000a') $$,
  'repetir a semeadura é aceito'
);
select is(
  (select count(*)::int from public.business_hours where organization_id = 'a1200000-0000-4000-8000-00000000000a'),
  7, 'repetir a semeadura não duplica horário'
);
select ok(
  exists (select 1 from public.clinic_profiles where organization_id = 'a1200000-0000-4000-8000-00000000000a'),
  'a parte da 1.1 (clinic_profiles) continua semeada'
);

-- ===========================================================================
-- Restrições (como postgres)
-- ===========================================================================
select throws_ok(
  $$ update public.business_hours set closes_at = '07:00'
      where organization_id = 'a1200000-0000-4000-8000-00000000000a' and weekday = 1 $$,
  '23514', null, 'dia aberto com fim antes do início viola'
);
select throws_ok(
  $$ update public.business_hours set closes_at = opens_at
      where organization_id = 'a1200000-0000-4000-8000-00000000000a' and weekday = 1 $$,
  '23514', null, 'dia aberto com fim igual ao início viola'
);
select throws_ok(
  $$ update public.business_hours set opens_at = null
      where organization_id = 'a1200000-0000-4000-8000-00000000000a' and weekday = 1 $$,
  '23514', null, 'dia aberto sem início viola'
);
select lives_ok(
  $$ update public.business_hours set is_open = false, opens_at = '20:00', closes_at = '06:00'
      where organization_id = 'a1200000-0000-4000-8000-00000000000a' and weekday = 2 $$,
  'dia fechado não exige ordem entre início e fim'
);
select throws_ok(
  $$ insert into public.business_hours (organization_id, weekday, is_open)
     values ('a1200000-0000-4000-8000-00000000000a', 8, false) $$,
  '23514', null, 'dia da semana 8 viola'
);
select throws_ok(
  $$ update public.business_hours set weekday = 6
      where organization_id = 'a1200000-0000-4000-8000-00000000000a' and weekday = 1 $$,
  'P0L02', 'immutable_key', 'o dia da semana da linha não muda'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Trinta de fevereiro', 2, 30) $$,
  '23514', null, 'feriado próprio em 30/02 viola'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Trinta e um de abril', 4, 31) $$,
  '23514', null, 'feriado próprio em 31/04 viola'
);
select lives_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Bissexto', 2, 29) $$,
  'feriado próprio em 29/02 é aceito'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Outro bissexto', 2, 29) $$,
  '23505', null, 'dois feriados próprios no mesmo dia são recusados'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 3, 3) $$,
  '23514', null, 'feriado próprio sem nome viola'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', repeat('x', 61), 3, 4) $$,
  '23514', null, 'nome acima de 60 caracteres viola'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind)
     values ('a1200000-0000-4000-8000-00000000000a', 'national_off') $$,
  '23514', null, 'national_off sem a chave do feriado viola'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, holiday_key, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'suggested_on', 'carnival_tuesday', 'X', 3, 3) $$,
  '23514', null, 'suggested_on com nome, mês e dia viola'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, holiday_key)
     values ('a1200000-0000-4000-8000-00000000000a', 'other', 'x') $$,
  '23514', null, 'tipo fora da lista viola'
);
select lives_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, holiday_key)
     values ('a1200000-0000-4000-8000-00000000000a', 'national_off', 'christmas') $$,
  'national_off com a chave é aceito'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, holiday_key)
     values ('a1200000-0000-4000-8000-00000000000a', 'national_off', 'christmas') $$,
  '23505', null, 'o mesmo national_off duas vezes é recusado'
);
-- limpa o que este bloco criou (a contagem das próximas seções parte de zero)
delete from public.clinic_holidays where organization_id = 'a1200000-0000-4000-8000-00000000000a';
update public.business_hours set is_open = true, opens_at = '08:00', closes_at = '18:00'
 where organization_id = 'a1200000-0000-4000-8000-00000000000a' and weekday = 2;

-- ===========================================================================
-- Administrador de A (tem hours_edit, holidays_create e holidays_delete)
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"12000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (select count(*)::int from public.business_hours), 7,
  'Administrador de A lê os 7 horários só de A'
);
update public.business_hours set is_open = true, opens_at = '09:00', closes_at = '13:00'
 where weekday = 6;
select is(
  (select opens_at::text || '-' || closes_at::text from public.business_hours where weekday = 6),
  '09:00:00-13:00:00',
  'Administrador de A abre o sábado 09:00-13:00'
);
select throws_ok(
  $$ insert into public.business_hours (organization_id, weekday, is_open)
     values ('a1200000-0000-4000-8000-00000000000a', 1, false) $$,
  '42501', null, 'o app não insere linha de horário'
);
select throws_ok(
  $$ delete from public.business_hours where weekday = 1 $$,
  '42501', null, 'o app não apaga linha de horário'
);
select throws_ok(
  $$ update public.org_settings set hours_confirmed_at = now() $$,
  '42501', null, 'o app não escreve direto em org_settings'
);
select is(
  (select hours_confirmed_at from public.org_settings), null,
  'antes de confirmar, hours_confirmed_at é nulo'
);
select lives_ok(
  $$ select public.confirm_business_hours('a1200000-0000-4000-8000-00000000000a') $$,
  'Administrador confirma os horários'
);
select isnt(
  (select hours_confirmed_at from public.org_settings), null,
  'confirm_business_hours grava hours_confirmed_at'
);
select lives_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Feriado municipal', 6, 13) $$,
  'Administrador cria feriado próprio'
);
select lives_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, holiday_key)
     values ('a1200000-0000-4000-8000-00000000000a', 'national_off', 'corpus_christi') $$,
  'Administrador tira um feriado nacional'
);
select throws_ok(
  $$ update public.clinic_holidays set name = 'Outro nome' where kind = 'custom' $$,
  '42501', null, 'feriado não é atualizado (só criado e apagado)'
);
delete from public.clinic_holidays where kind = 'custom';
select is(
  (select count(*)::int from public.clinic_holidays where kind = 'custom'), 0,
  'Administrador apaga feriado próprio'
);
delete from public.clinic_holidays where kind = 'national_off';
select is(
  (select count(*)::int from public.clinic_holidays), 0,
  'Administrador devolve o feriado nacional (apaga o national_off)'
);
reset role;

-- ===========================================================================
-- Profissional de A (sem hours_edit nem feriados): lê, não altera
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"12000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.business_hours), 7,
  'Profissional de A lê o horário da clínica'
);
update public.business_hours set opens_at = '06:00' where weekday = 1;
select throws_ok(
  $$ select public.confirm_business_hours('a1200000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'Profissional sem hours_edit não confirma horários'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Invasor', 7, 7) $$,
  '42501', null, 'Profissional sem holidays_create não cria feriado'
);
reset role;
select is(
  (select opens_at::text from public.business_hours
    where organization_id = 'a1200000-0000-4000-8000-00000000000a' and weekday = 1),
  '08:00:00',
  'Profissional não altera o horário'
);

-- ===========================================================================
-- Só holidays_create (C): cria custom e suggested_on; não tira nacional; não apaga custom
-- ===========================================================================
insert into public.clinic_holidays (organization_id, kind, name, month, day) values
  ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Já existia', 9, 9);
insert into public.clinic_holidays (organization_id, kind, holiday_key) values
  ('a1200000-0000-4000-8000-00000000000a', 'national_off', 'all_saints');

set local role authenticated;
set local request.jwt.claims = '{"sub":"12000000-0000-4000-8000-000000000004","role":"authenticated"}';
select lives_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Criado por C', 10, 10) $$,
  'holidays_create cria feriado próprio'
);
select lives_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, holiday_key)
     values ('a1200000-0000-4000-8000-00000000000a', 'suggested_on', 'carnival_tuesday') $$,
  'holidays_create liga um feriado sugerido'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, holiday_key)
     values ('a1200000-0000-4000-8000-00000000000a', 'national_off', 'christmas') $$,
  '42501', null, 'holidays_create sozinho não tira um feriado nacional'
);
delete from public.clinic_holidays where kind = 'custom';
select is(
  (select count(*)::int from public.clinic_holidays where kind = 'custom'), 2,
  'holidays_create sozinho não apaga feriado próprio'
);
delete from public.clinic_holidays where kind = 'national_off';
select is(
  (select count(*)::int from public.clinic_holidays where kind = 'national_off'), 0,
  'holidays_create devolve o feriado nacional (apaga o national_off)'
);
reset role;

-- ===========================================================================
-- Só holidays_delete (D): tira nacional e apaga custom; não cria custom; não devolve nacional
-- ===========================================================================
insert into public.clinic_holidays (organization_id, kind, holiday_key) values
  ('a1200000-0000-4000-8000-00000000000a', 'national_off', 'all_saints');

set local role authenticated;
set local request.jwt.claims = '{"sub":"12000000-0000-4000-8000-000000000005","role":"authenticated"}';
select lives_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, holiday_key)
     values ('a1200000-0000-4000-8000-00000000000a', 'national_off', 'christmas') $$,
  'holidays_delete tira um feriado nacional'
);
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Criado por D', 11, 11) $$,
  '42501', null, 'holidays_delete sozinho não cria feriado próprio'
);
delete from public.clinic_holidays where kind = 'national_off';
select is(
  (select count(*)::int from public.clinic_holidays where kind = 'national_off'), 2,
  'holidays_delete sozinho não devolve feriado nacional'
);
delete from public.clinic_holidays where kind in ('custom', 'suggested_on');
select is(
  (select count(*)::int from public.clinic_holidays where kind in ('custom', 'suggested_on')), 0,
  'holidays_delete apaga feriado próprio e sugerido'
);
reset role;

-- ===========================================================================
-- Isolamento: Administrador de B não vê nem mexe em A
-- ===========================================================================
insert into public.clinic_holidays (organization_id, kind, name, month, day) values
  ('a1200000-0000-4000-8000-00000000000a', 'custom', 'Só de A', 12, 12);

set local role authenticated;
set local request.jwt.claims = '{"sub":"12000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::int from public.business_hours where organization_id = 'a1200000-0000-4000-8000-00000000000a'),
  0, 'membro de B não lê o horário de A'
);
select is(
  (select count(*)::int from public.clinic_holidays where organization_id = 'a1200000-0000-4000-8000-00000000000a'),
  0, 'membro de B não lê os feriados de A'
);
select is(
  (select count(*)::int from public.org_settings where organization_id = 'a1200000-0000-4000-8000-00000000000a'),
  0, 'membro de B não lê o org_settings de A'
);
update public.business_hours set opens_at = '03:00' where organization_id = 'a1200000-0000-4000-8000-00000000000a';
delete from public.clinic_holidays where organization_id = 'a1200000-0000-4000-8000-00000000000a';
select throws_ok(
  $$ insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ('a1200000-0000-4000-8000-00000000000a', 'custom', 'De B em A', 1, 2) $$,
  '42501', null, 'membro de B não cria feriado em A'
);
select throws_ok(
  $$ select public.confirm_business_hours('a1200000-0000-4000-8000-00000000000a') $$,
  '42501', 'forbidden', 'membro de B não confirma o horário de A'
);
select is(
  (select count(*)::int from public.business_hours), 7,
  'membro de B vê só os 7 horários de B'
);
reset role;
select is(
  (select count(*)::int from public.business_hours
    where organization_id = 'a1200000-0000-4000-8000-00000000000a' and opens_at = '03:00'),
  0, 'membro de B não alterou o horário de A'
);
select is(
  (select count(*)::int from public.clinic_holidays
    where organization_id = 'a1200000-0000-4000-8000-00000000000a' and name = 'Só de A'),
  1, 'membro de B não apagou o feriado de A'
);

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.business_hours' and action = 'update'
             and organization_id = 'a1200000-0000-4000-8000-00000000000a'
             and actor_user_id = '12000000-0000-4000-8000-000000000001'
             and 'opens_at' = any (changed_fields)),
  'a mudança de horário aparece em app.audit_log com quem mudou'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.clinic_holidays' and action = 'insert'
             and organization_id = 'a1200000-0000-4000-8000-00000000000a'
             and after ->> 'name' = 'Feriado municipal'),
  'a criação do feriado aparece em app.audit_log'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.org_settings' and action = 'update'
             and organization_id = 'a1200000-0000-4000-8000-00000000000a'
             and 'hours_confirmed_at' = any (changed_fields)),
  'a confirmação dos horários aparece em app.audit_log'
);

select * from finish();
rollback;
