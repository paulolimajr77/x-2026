-- Tarefa 2.11b-A (PR B): a IA lê a agenda e o paciente identificado (public.agent_slot_context,
-- agent_group_sessions, agent_set_subject_patient, agent_patient_appointments, agent_package_balance,
-- agent_open_balance) e o preço por profissional deixa de ser escrito e de provar preço (1.33).
-- Só service_role; a clínica sai SEMPRE da linha do job. Tudo em begin/rollback; UUIDs a649…/b649….
begin;
select plan(82);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6490000-0000-4000-8000-00000000000a', 'Clínica A649', 'teste-649-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6490000-0000-4000-8000-00000000000b', 'Clínica B649', 'teste-649-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-649-%';

-- 01 administra A (services_edit) · 02 Ana, 03 Rui: profissionais de A · 05 profissional de B ·
-- 06 perfil "Profissional" de A (sem services_edit).
insert into auth.users (id, email)
select ('64900000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste649.local'
  from unnest(array['01', '02', '03', '05', '06']) as n;
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('64900000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org
         and ((v.n = '06' and r.name = 'Profissional') or (v.n <> '06' and r.is_protected)))
  from (values
    ('a6490000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative'),
    ('a6490000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional'),
    ('a6490000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional'),
    ('a6490000-0000-4000-8000-00000000000a'::uuid, '06', 'health_professional'),
    ('b6490000-0000-4000-8000-00000000000b'::uuid, '05', 'health_professional')
  ) as v(org, n, kind);
insert into public.user_profiles (user_id, full_name)
select ('64900000-0000-4000-8000-0000000000' || n)::uuid, nm
  from (values ('01', 'Admin A'), ('02', 'Ana Dias'), ('03', 'Rui Costa'), ('05', 'Bruno de B'),
               ('06', 'Paula Perfil')) x(n, nm)
on conflict (user_id) do update set full_name = excluded.full_name;

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6490000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6490000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('64900000-0000-4000-8000-0000000000' || p)::uuid $$;
create function pg_temp.p(p text) returns uuid language sql immutable as $$
  select ('f6490000-0000-4000-8000-0000000000' || p)::uuid $$;
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;
create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '64900000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.u(text), pg_temp.p(text),
  pg_temp.val(text), pg_temp.code(text) to authenticated, anon, service_role;

-- Horário da clínica A: segunda a sexta, 09:00–18:00 (feriado e domingo fecham o resto).
insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
select pg_temp.a(), d, d <= 5, case when d <= 5 then '09:00' end::time,
       case when d <= 5 then '18:00' end::time
  from generate_series(1, 7) d
on conflict (organization_id, weekday) do update
  set is_open = excluded.is_open, opens_at = excluded.opens_at, closes_at = excluded.closes_at;
insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
select pg_temp.b(), d, true, '08:00', '17:00' from generate_series(1, 7) d
on conflict (organization_id, weekday) do update set is_open = true, opens_at = '08:00', closes_at = '17:00';

-- Serviços: Fisioterapia (50 min) de A, Pilates em grupo (turma) de A e um serviço de B.
insert into public.services (id, organization_id, name, duration_min, is_group_class, sells_single,
    sells_package, single_price_cents, status) values
  ('f6490000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Fisioterapia', 50, false, true, true, 6000, 'active'),
  ('f6490000-0000-4000-8000-0000000000a2', pg_temp.a(), 'Pilates em grupo', 60, true, false, true, 4000, 'active'),
  ('f6490000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Fisioterapia B', 60, false, true, false, 9900, 'active');
insert into public.service_packs (id, organization_id, service_id, sessions, total_cents, active) values
  ('e6490000-0000-4000-8000-0000000000a5', pg_temp.a(), 'f6490000-0000-4000-8000-0000000000a1', 5, 27000, true);
insert into public.rooms (id, organization_id, name, capacity) values
  ('d6490000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Sala Pilates', 3);

-- Legado: preço por profissional gravado ANTES da trava (como postgres). A trava não apaga dado.
insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents) values
  (pg_temp.a(), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'), null),
  (pg_temp.a(), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('03'), 5500);
insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents) values
  (pg_temp.a(), 'e6490000-0000-4000-8000-0000000000a5', pg_temp.u('03'), 25000);

-- Contatos, pacientes e conversas ----------------------------------------------------------
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6490000-0000-4000-8000-00000000000a', pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected', repeat('9', 63) || 'a'),
  ('d6490000-0000-4000-8000-00000000000b', pg_temp.b(), 'whatsapp_waha', 'WhatsApp B', 'connected', repeat('9', 63) || 'b');
insert into public.contacts (id, organization_id, display_name, address_kind, address) values
  ('f6490000-0000-4000-8000-0000000000ca', pg_temp.a(), 'Contato A', 'phone', '+351910000649'),
  ('f6490000-0000-4000-8000-0000000000cb', pg_temp.b(), 'Contato B', 'phone', '+5511900000649');
-- p01 Maria (a pessoa do número) · p02 Joana e p03 Pedro (irmãos, mesmo nascimento) · p04 Lia e p05 Lia
-- Costa (mesmo primeiro nome e mesmo nascimento) · p06 Carla (outro contato) · p07 João (sem nascimento) ·
-- p08 André (acento) · pb1 Maria Souza de B (mesmo nome e nascimento da p01, outra clínica).
insert into public.patients (id, organization_id, full_name, birth_date, phone_e164, status) values
  (pg_temp.p('01'), pg_temp.a(), 'Maria Souza', '1990-05-10', '+351910000649', 'active'),
  (pg_temp.p('06'), pg_temp.a(), 'Carla Dias', '1985-07-07', '+351910009999', 'active'),
  (pg_temp.p('b1'), pg_temp.b(), 'Maria Souza', '1990-05-10', '+5511911110000', 'active');
insert into public.patients (id, organization_id, full_name, birth_date, responsible_patient_id,
    responsible_relationship) values
  (pg_temp.p('02'), pg_temp.a(), 'Joana Souza', '2015-03-02', pg_temp.p('01'), 'parent'),
  (pg_temp.p('03'), pg_temp.a(), 'Pedro Souza', '2015-03-02', pg_temp.p('01'), 'parent'),
  (pg_temp.p('04'), pg_temp.a(), 'Lia Souza', '2018-01-01', pg_temp.p('01'), 'parent'),
  (pg_temp.p('05'), pg_temp.a(), 'Lia Souza Costa', '2018-01-01', pg_temp.p('01'), 'parent'),
  (pg_temp.p('07'), pg_temp.a(), 'João Pereira', null, pg_temp.p('01'), 'parent'),
  (pg_temp.p('08'), pg_temp.a(), 'André Souza', '2012-12-12', pg_temp.p('01'), 'parent');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  ('e6490000-0000-4000-8000-0000000000ca', pg_temp.a(), 'd6490000-0000-4000-8000-00000000000a',
   'f6490000-0000-4000-8000-0000000000ca'),
  ('e6490000-0000-4000-8000-0000000000cb', pg_temp.b(), 'd6490000-0000-4000-8000-00000000000b',
   'f6490000-0000-4000-8000-0000000000cb');
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text, status)
select organization_id, id, 'in', 'contact', 'Quando é a minha consulta?', 'received'
  from public.conversations where id::text like 'e6490000%';
select set_config('t.a', (select max(id)::text from app.jobs where kind = 'agent_turn'
  and lane_key = 'conv:e6490000-0000-4000-8000-0000000000ca'), true);
select set_config('t.b', (select max(id)::text from app.jobs where kind = 'agent_turn'
  and lane_key = 'conv:e6490000-0000-4000-8000-0000000000cb'), true);

-- ---------------------------------------------------------------------------
-- 1. Privilégios: só service_role, security definer
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_proc p
   where p.oid in ('public.agent_slot_context(bigint,uuid,uuid[],timestamptz,timestamptz)'::regprocedure,
                   'public.agent_group_sessions(bigint,uuid,timestamptz,timestamptz)'::regprocedure,
                   'public.agent_set_subject_patient(bigint,text,date,integer)'::regprocedure,
                   'public.agent_patient_appointments(bigint)'::regprocedure,
                   'public.agent_package_balance(bigint)'::regprocedure,
                   'public.agent_open_balance(bigint)'::regprocedure)
     and p.prosecdef and has_function_privilege('service_role', p.oid, 'EXECUTE')
     and not has_function_privilege('anon', p.oid, 'EXECUTE')
     and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
     and not has_function_privilege('public', p.oid, 'EXECUTE') $$),
  '6', 'as 6 funções agent_*: security definer, só service_role');
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.code($$ select public.agent_package_balance(1) $$), '42501', 'authenticated não lê saldo');
select is(pg_temp.code($$ select public.agent_open_balance(1) $$), '42501', 'authenticated não lê o em aberto');
select is(pg_temp.code($$ select public.agent_patient_appointments(1) $$), '42501',
  'authenticated não lê marcações');
select is(pg_temp.code($$ select public.agent_set_subject_patient(1, 'Maria', date '1990-05-10') $$),
  '42501', 'authenticated não fixa paciente pela função da IA');
select is(pg_temp.code($$ select public.agent_slot_context(1, gen_random_uuid(), array[]::uuid[], now(), now()) $$),
  '42501', 'authenticated não lê a agenda pela função da IA');
reset role;
set local role anon;
select is(pg_temp.code($$ select public.agent_open_balance(1) $$), '42501', 'anon não lê o em aberto');
reset role;

-- ---------------------------------------------------------------------------
-- 2. Preço por profissional: ninguém da sessão grava (1.33 aboliu); o legado fica
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.code($$ insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents)
   values (pg_temp.a(), 'f6490000-0000-4000-8000-0000000000a2', pg_temp.u('02'), 5000) $$), '23514',
  'quem tem services_edit não grava preço avulso por profissional (insert)');
select is(pg_temp.code($$ update public.service_professionals set single_price_cents = 100
   where organization_id = pg_temp.a() and user_id = pg_temp.u('02') $$), '23514',
  'nem muda o preço por profissional (update)');
select is(pg_temp.code($$ insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents)
   values (pg_temp.a(), 'e6490000-0000-4000-8000-0000000000a5', pg_temp.u('02'), 20000) $$), '23514',
  'nem grava preço de pack por profissional (insert)');
select is(pg_temp.code($$ update public.service_pack_prices set total_cents = 1
   where organization_id = pg_temp.a() and user_id = pg_temp.u('03') $$), '23514',
  'nem muda o preço de pack por profissional (update)');
select is(pg_temp.code($$ insert into public.service_professionals (organization_id, service_id, user_id)
   values (pg_temp.a(), 'f6490000-0000-4000-8000-0000000000a2', pg_temp.u('02')) $$), 'ok',
  'a lista de quem faz o serviço (sem preço) continua gravável');
select is(pg_temp.code($$ insert into public.service_professionals (organization_id, service_id, user_id)
   values (pg_temp.a(), 'f6490000-0000-4000-8000-0000000000a2', pg_temp.u('02'))
   on conflict (service_id, user_id) do update set single_price_cents = null $$), 'ok',
  'e o "on conflict do update set preço = nulo" do salvar serviço também');
select is(pg_temp.code($$ update public.service_professionals set updated_at = now()
   where organization_id = pg_temp.a() and user_id = pg_temp.u('03') $$), 'ok',
  'mexer em outra coluna de linha com preço legado não é barrado');
select is(pg_temp.code($$ delete from public.service_pack_prices where organization_id = pg_temp.a()
   and user_id = pg_temp.u('03') $$), 'ok', 'apagar o preço por profissional continua permitido');
reset role;
select is(pg_temp.val($$ select count(*)::text from public.service_professionals
   where organization_id = pg_temp.a() and single_price_cents = 5500 $$), '1',
  'o preço legado já gravado não foi apagado pela trava');
select pg_temp.act_as('06');
set local role authenticated;
select is(pg_temp.code($$ insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents)
   values (pg_temp.a(), 'f6490000-0000-4000-8000-0000000000a2', pg_temp.u('03'), null) $$), '42501',
  'perfil sem services_edit: a lista de profissionais é recusada pela permissão');
reset role;
insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents)
values (pg_temp.a(), 'e6490000-0000-4000-8000-0000000000a5', pg_temp.u('02'), 20000);
select is(pg_temp.val($$ select count(*)::text from public.service_pack_prices where organization_id = pg_temp.a() $$),
  '1', 'quem grava como serviço (postgres) ainda consegue semear (a trava vale só para a sessão)');
delete from public.service_pack_prices where user_id = pg_temp.u('02');

-- O preço por profissional deixou de ser lastro da trava de preço (só os do cadastro geral).
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'catalogCents')::text $$), '[6000, 27000]',
  'catalogCents de A: só avulso e pack do cadastro geral (sem o 55,00 nem o 250,00 do Rui)');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    ->> 'timezone' $$), 'Europe/Lisbon', 'o resto do contexto de envio continua igual (fuso)');
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.b')::bigint)
    -> 'catalogCents')::text $$), '[9900]', 'e o de B só traz o preço dele');

-- ---------------------------------------------------------------------------
-- 3. agent_slot_context
-- ---------------------------------------------------------------------------
-- Uma terça-feira futura, com atendimento da Ana, bloqueio do Rui e um atendimento de B.
select set_config('t.day', (select to_char(d, 'YYYY-MM-DD') from (
  select (date_trunc('week', now() + interval '14 days') + interval '1 day')::date as d) x), true);
insert into public.patients (id, organization_id, full_name, birth_date) values
  (pg_temp.p('b2'), pg_temp.b(), 'Paciente B2', '1980-01-01');
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
values (pg_temp.a(), pg_temp.p('06'), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'),
    (current_setting('t.day') || 'T10:00:00Z')::timestamptz, 50, 'courtesy', 'scheduled'),
  (pg_temp.b(), pg_temp.p('b2'), 'f6490000-0000-4000-8000-0000000000b1', pg_temp.u('05'),
    (current_setting('t.day') || 'T10:00:00Z')::timestamptz, 60, 'courtesy', 'scheduled');
insert into public.agenda_blocks (organization_id, professional_user_id, starts_at, ends_at, reason) values
  (pg_temp.a(), pg_temp.u('03'), (current_setting('t.day') || 'T14:00:00Z')::timestamptz,
   (current_setting('t.day') || 'T16:00:00Z')::timestamptz, 'almoço');
insert into public.professional_schedules (organization_id, user_id) values (pg_temp.a(), pg_temp.u('03'));
insert into public.professional_hours (organization_id, user_id, weekday, opens_at, closes_at)
values (pg_temp.a(), pg_temp.u('03'), 2, '10:00', '12:00');

select set_config('t.ctx', public.agent_slot_context(current_setting('t.a')::bigint,
  'f6490000-0000-4000-8000-0000000000a1', array[pg_temp.u('02'), pg_temp.u('03'), pg_temp.u('05')],
  (current_setting('t.day') || 'T00:00:00Z')::timestamptz,
  (current_setting('t.day') || 'T00:00:00Z')::timestamptz + interval '3 days')::text, true);
select is((current_setting('t.ctx')::jsonb -> 'service' ->> 'durationMinutes'), '50',
  'a duração do serviço vem do cadastro');
select is((current_setting('t.ctx')::jsonb ->> 'timezone') || '|' || (current_setting('t.ctx')::jsonb ->> 'country'),
  'Europe/Lisbon|PT', 'fuso e país da clínica do job');
select is(jsonb_array_length(current_setting('t.ctx')::jsonb -> 'hours')::text, '7', 'expediente da clínica');
select is(pg_temp.val($$ select count(*)::text from jsonb_array_elements(current_setting('t.ctx')::jsonb -> 'existing') e
   where e ->> 'professional_user_id' = pg_temp.u('02')::text and e ->> 'status' = 'scheduled' $$), '1',
  'o atendimento da Ana vem na agenda lida');
select is(pg_temp.val($$ select count(*)::text from jsonb_array_elements(current_setting('t.ctx')::jsonb -> 'existing') e
   where e ->> 'professional_user_id' = pg_temp.u('05')::text $$), '0',
  'o atendimento do profissional de B não vem, mesmo com o id pedido');
select is(pg_temp.val($$ select count(*)::text from jsonb_array_elements(current_setting('t.ctx')::jsonb -> 'blocks') e
   where e ->> 'professional_user_id' = pg_temp.u('03')::text $$), '1', 'o bloqueio do Rui vem');
select is(pg_temp.val($$ select (current_setting('t.ctx')::jsonb -> 'scheduleUserIds')::text $$),
  '["' || '64900000-0000-4000-8000-000000000003' || '"]', 'o Rui tem horário próprio (a Ana segue o da clínica)');
select is(pg_temp.val($$ select (current_setting('t.ctx')::jsonb -> 'ownHours' -> 0 ->> 'opens_at') || '-'
   || (current_setting('t.ctx')::jsonb -> 'ownHours' -> 0 ->> 'closes_at') $$), '10:00:00-12:00:00',
  'e o horário próprio dele');
select is(pg_temp.val($$ select public.agent_slot_context(current_setting('t.a')::bigint,
   'f6490000-0000-4000-8000-0000000000b1', array[pg_temp.u('02')], now(), now() + interval '3 days')::text $$),
  null, 'serviço de outra clínica: nulo');
select is(pg_temp.val($$ select public.agent_slot_context(current_setting('t.b')::bigint,
   'f6490000-0000-4000-8000-0000000000a1', array[pg_temp.u('02')], now(), now() + interval '3 days')::text $$),
  null, 'e do outro lado também (o job manda)');
select matches(pg_temp.val($$ select public.agent_slot_context(current_setting('t.a')::bigint,
   'f6490000-0000-4000-8000-0000000000a1', array[pg_temp.u('02')], now(), now() + interval '63 days')::text $$),
  '^ERRO 22023', 'janela acima de 62 dias é recusada');
select is(pg_temp.val($$ select (public.agent_slot_context(current_setting('t.a')::bigint,
   'f6490000-0000-4000-8000-0000000000a1', array[pg_temp.u('02')], now(), now() + interval '62 days')) is not null $$),
  'true', 'exatamente 62 dias passa');
select matches(pg_temp.val($$ select public.agent_slot_context(0, 'f6490000-0000-4000-8000-0000000000a1',
   array[pg_temp.u('02')], now(), now() + interval '1 day')::text $$), '^ERRO 22023', 'job que não existe: recusa');
-- Agenda grande é lida inteira dentro da função (sem página do PostgREST).
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
select pg_temp.a(), pg_temp.p('01'), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'),
       now() + interval '40 days' + (n || ' minutes')::interval, 5, 'courtesy', 'scheduled'
  from generate_series(1, 1200) n;
select is(pg_temp.val($$ select jsonb_array_length(public.agent_slot_context(current_setting('t.a')::bigint,
   'f6490000-0000-4000-8000-0000000000a1', array[pg_temp.u('02')], now() + interval '39 days',
   now() + interval '41 days') -> 'existing')::text $$), '1200', 'mais de mil atendimentos na janela: todos lidos');
delete from public.appointments where organization_id = pg_temp.a() and starts_at > now() + interval '39 days';

-- ---------------------------------------------------------------------------
-- 4. agent_group_sessions: turmas marcadas, com a lotação
-- ---------------------------------------------------------------------------
-- Cancelados de fixture: sem o catálogo de motivos (a regra dele não é desta tarefa).
alter table public.appointments disable trigger appointments_status_reason;
insert into public.service_professionals (organization_id, service_id, user_id)
values (pg_temp.a(), 'f6490000-0000-4000-8000-0000000000a2', pg_temp.u('02'))
on conflict do nothing;
insert into public.appointments (organization_id, patient_id, service_id, room_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, status_reason)
select pg_temp.a(), pg, 'f6490000-0000-4000-8000-0000000000a2', 'd6490000-0000-4000-8000-0000000000a1',
       pg_temp.u('02'), (current_setting('t.day') || 'T11:00:00Z')::timestamptz, 60, 'courtesy', st,
       case when st = 'cancelled' then 'teste' end
  from (values (pg_temp.p('06'), 'scheduled'), (pg_temp.p('07'), 'pending_payment'),
               (pg_temp.p('08'), 'cancelled')) v(pg, st);
select is(pg_temp.val($$ select jsonb_array_length(public.agent_group_sessions(current_setting('t.a')::bigint,
   'f6490000-0000-4000-8000-0000000000a2', (current_setting('t.day') || 'T00:00:00Z')::timestamptz,
   (current_setting('t.day') || 'T00:00:00Z')::timestamptz + interval '2 days'))::text $$), '1',
  'uma turma marcada');
select is(pg_temp.val($$ select concat_ws('|', g ->> 'enrolled', g ->> 'capacity')
   from jsonb_array_elements(public.agent_group_sessions(current_setting('t.a')::bigint,
   'f6490000-0000-4000-8000-0000000000a2', (current_setting('t.day') || 'T00:00:00Z')::timestamptz,
   (current_setting('t.day') || 'T00:00:00Z')::timestamptz + interval '2 days')) g $$), '2|3',
  'vagas: agendado e aguardando pagamento ocupam; cancelado não; capacidade da sala');
select is(pg_temp.val($$ select public.agent_group_sessions(current_setting('t.b')::bigint,
   'f6490000-0000-4000-8000-0000000000a2', now(), now() + interval '30 days')::text $$), '[]',
  'o job de B não vê a turma de A');
select matches(pg_temp.val($$ select public.agent_group_sessions(current_setting('t.a')::bigint,
   'f6490000-0000-4000-8000-0000000000a2', now(), now() + interval '63 days')::text $$), '^ERRO 22023',
  'janela acima de 62 dias recusada também aqui');

-- ---------------------------------------------------------------------------
-- 5. agent_set_subject_patient (nome + nascimento)
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select public.agent_package_balance(current_setting('t.a')::bigint)::text $$),
  '{"error": "not_identified"}', 'sem paciente fixado: o saldo diz not_identified');
select is(pg_temp.val($$ select public.agent_patient_appointments(current_setting('t.a')::bigint)::text $$),
  '{"error": "not_identified"}', 'e as marcações');
select is(pg_temp.val($$ select public.agent_open_balance(current_setting('t.a')::bigint)::text $$),
  '{"error": "not_identified"}', 'e o em aberto');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Maria', date '1990-05-11') $$),
  'not_matched', 'nome certo e nascimento errado: not_matched');
select is(pg_temp.val($$ select subject_patient_id::text from public.conversations
   where id = 'e6490000-0000-4000-8000-0000000000ca' $$), null, '…e nada é gravado');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Carla Dias', date '1985-07-07') $$),
  'not_matched', 'paciente de outro contato (existe na clínica) nunca é fixado');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Joana', date '2015-03-02') $$),
  'set', 'primeiro nome + nascimento da dependente fixam a Joana');
select is(pg_temp.val($$ select subject_patient_id::text from public.conversations
   where id = 'e6490000-0000-4000-8000-0000000000ca' $$), pg_temp.p('02')::text, 'a conversa fala da Joana');
select is(pg_temp.val($$ select count(*)::text from app.audit_log where organization_id = pg_temp.a()
   and entity_id = 'e6490000-0000-4000-8000-0000000000ca' and origin = 'ai_agent' and action = 'update' $$),
  '1', 'a fixação fica registrada com origem ai_agent');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'joana souza', date '2015-03-02') $$),
  'set', 'repetir os mesmos dados (nome completo, maiúsculas diferentes) bate de novo');
select is(pg_temp.val($$ select count(*)::text from app.audit_log where organization_id = pg_temp.a()
   and entity_id = 'e6490000-0000-4000-8000-0000000000ca' and origin = 'ai_agent' and action = 'update' $$),
  '1', '…sem gravar nem registrar outra vez');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'ANDRE', date '2012-12-12') $$),
  'set', 'acento e maiúsculas não atrapalham (André / ANDRE)');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Maria', date '1990-05-10') $$),
  'set', 'a pessoa do número se identifica pelo próprio nome e nascimento');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Lia', date '2018-01-01') $$),
  'ambiguous', 'duas com o mesmo primeiro nome e nascimento: ambiguous');
select is(pg_temp.val($$ select subject_patient_id::text from public.conversations
   where id = 'e6490000-0000-4000-8000-0000000000ca' $$), pg_temp.p('01')::text,
  '…e a fixação anterior (Maria) não muda');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'João', date '1990-01-01') $$),
  'not_matched', 'quem não tem nascimento cadastrado nunca bate');
-- Falhas em 24 h: as de turnos anteriores (traços) contam; 3 passam a uma pessoa.
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.b')::bigint, 'Maria', date '1990-05-10') $$),
  'not_matched', 'a Maria de B (mesmo nome e nascimento) não é candidata do contato de B sem vínculo de telefone igual');
insert into app.agent_turn_traces (organization_id, job_id, conversation_id, status, tool_calls, started_at)
values
  (pg_temp.a(), 900001, 'e6490000-0000-4000-8000-0000000000ca', 'replied',
   '[{"name":"set_subject_patient","ok":false,"code":"not_matched"}]', now() - interval '2 hours'),
  (pg_temp.a(), 900002, 'e6490000-0000-4000-8000-0000000000ca', 'replied',
   '[{"name":"set_subject_patient","ok":false,"code":"ambiguous"},{"name":"clinic_info","ok":true}]',
   now() - interval '1 hour'),
  (pg_temp.a(), 900003, 'e6490000-0000-4000-8000-0000000000ca', 'replied',
   '[{"name":"set_subject_patient","ok":false,"code":"not_matched"}]', now() - interval '30 hours');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Maria', date '1990-05-10') $$),
  'set', 'duas falhas em 24 h (a de 30 h não conta) ainda deixam acertar');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Carla', date '1985-07-07') $$),
  'too_many_attempts', 'a 3.ª falha em 24 h passa a uma pessoa');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Maria', date '1990-05-10', 1) $$),
  'too_many_attempts', 'depois do limite (2 de antes + 1 do turno) nem o certo é aceito pela IA');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Carla', date '1985-07-07', 3) $$),
  'too_many_attempts', 'as falhas já feitas no próprio turno entram na conta');
delete from app.agent_turn_traces where job_id in (900001, 900002, 900003);
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Carla', date '1985-07-07', 2) $$),
  'too_many_attempts', 'duas no turno + esta falha = a 3.ª');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Carla', date '1985-07-07', 1) $$),
  'not_matched', 'uma no turno + esta = a 2.ª, ainda não_matched');
-- Achado da revisão de segurança: o traço da 3.ª falha (too_many_attempts) também conta, senão um palpite certo passaria nos turnos seguintes.
insert into app.agent_turn_traces (organization_id, job_id, conversation_id, status, tool_calls, started_at)
values
  (pg_temp.a(), 900001, 'e6490000-0000-4000-8000-0000000000ca', 'replied', '[{"name":"set_subject_patient","ok":false,"code":"not_matched"}]', now() - interval '3 hours'),
  (pg_temp.a(), 900002, 'e6490000-0000-4000-8000-0000000000ca', 'replied', '[{"name":"set_subject_patient","ok":false,"code":"not_matched"}]', now() - interval '2 hours'),
  (pg_temp.a(), 900004, 'e6490000-0000-4000-8000-0000000000ca', 'replied', '[{"name":"set_subject_patient","ok":false,"code":"too_many_attempts"}]', now() - interval '1 hour');
select is(pg_temp.val($$ select public.agent_set_subject_patient(current_setting('t.a')::bigint, 'Maria', date '1990-05-10') $$),
  'too_many_attempts', '2 não_encontradas + o traço da 3.ª (too_many_attempts): nem o dado certo passa');
delete from app.agent_turn_traces where job_id in (900001, 900002, 900004);

-- ---------------------------------------------------------------------------
-- 6. agent_patient_appointments (do paciente fixado, sem notas, preço nem motivo)
-- ---------------------------------------------------------------------------
update public.conversations set subject_patient_id = pg_temp.p('01')
 where id = 'e6490000-0000-4000-8000-0000000000ca';
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status, notes, status_reason)
values
  (pg_temp.a(), pg_temp.p('01'), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'),
   now() + interval '5 days', 50, 'courtesy', 'scheduled', 'nota interna secreta', null),
  (pg_temp.a(), pg_temp.p('01'), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'),
   now() + interval '8 days', 50, 'courtesy', 'pending_payment', null, null),
  (pg_temp.a(), pg_temp.p('01'), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'),
   now() - interval '10 days', 50, 'courtesy', 'done', null, null),
  (pg_temp.a(), pg_temp.p('01'), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'),
   now() - interval '40 days', 50, 'courtesy', 'done', null, null),
  (pg_temp.a(), pg_temp.p('01'), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'),
   now() + interval '2 days', 50, 'courtesy', 'cancelled', null, 'motivo privado'),
  (pg_temp.a(), pg_temp.p('02'), 'f6490000-0000-4000-8000-0000000000a1', pg_temp.u('02'),
   now() + interval '6 days', 50, 'courtesy', 'scheduled', null, null);
select is(pg_temp.val($$ select jsonb_array_length(public.agent_patient_appointments(
   current_setting('t.a')::bigint) -> 'upcoming')::text $$), '2',
  'próximas: agendada e aguardando pagamento (a cancelada e as de outro paciente ficam de fora)');
select is(pg_temp.val($$ select jsonb_array_length(public.agent_patient_appointments(
   current_setting('t.a')::bigint) -> 'recent')::text $$), '1', 'recentes: só os últimos 30 dias');
select is(pg_temp.val($$ select concat_ws('|', u ->> 'status', u ->> 'service', u ->> 'professional')
   from jsonb_array_elements(public.agent_patient_appointments(current_setting('t.a')::bigint) -> 'upcoming') u
   order by u ->> 'startsAt' limit 1 $$), 'scheduled|Fisioterapia|Ana Dias',
  'a mais próxima: status, serviço e profissional pelo nome');
select is(pg_temp.val($$ select (public.agent_patient_appointments(current_setting('t.a')::bigint))::text !~
   '(nota interna|motivo privado|price|notes|reason|patient_id|organization|f6490000-0000-4000-8000-0000000000a1)' $$),
  'true', 'nenhuma nota, preço, motivo nem id interno na resposta');
select is(pg_temp.val($$ select public.agent_patient_appointments(current_setting('t.a')::bigint) -> 'patient' ->> 'firstName' $$),
  'Maria', 'o nome do paciente é o primeiro nome do cadastro');
-- Vínculo desfeito depois de fixar: not_identified.
update public.patients set phone_e164 = '+351910007777' where id = pg_temp.p('01');
select is(pg_temp.val($$ select public.agent_patient_appointments(current_setting('t.a')::bigint)::text $$),
  '{"error": "not_identified"}', 'o paciente deixou de ser candidato do contato: not_identified');
update public.patients set phone_e164 = '+351910000649' where id = pg_temp.p('01');
-- A equipe fixa outro paciente pela tela: a leitura seguinte muda.
update public.conversations set subject_patient_id = pg_temp.p('02')
 where id = 'e6490000-0000-4000-8000-0000000000ca';
select is(pg_temp.val($$ select jsonb_array_length(public.agent_patient_appointments(
   current_setting('t.a')::bigint) -> 'upcoming')::text $$), '1', 'a equipe fixou a Joana: as marcações dela');
update public.conversations set subject_patient_id = pg_temp.p('b1')
 where id = 'e6490000-0000-4000-8000-0000000000cb';
select is(pg_temp.val($$ select public.agent_patient_appointments(current_setting('t.b')::bigint)::text $$),
  '{"error": "not_identified"}', 'job de B: paciente de B que não é candidato do contato não vale');
update public.conversations set subject_patient_id = pg_temp.p('01')
 where id = 'e6490000-0000-4000-8000-0000000000ca';

-- ---------------------------------------------------------------------------
-- 7. agent_package_balance
-- ---------------------------------------------------------------------------
alter table public.sales disable trigger sales_check_pack;
alter table public.sales drop constraint sales_valid_until; -- só para semear o pacote já vencido (rollback no fim)
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity, full_price_cents,
    discount_cents, total_cents, unit_price_cents, payment_mode, sold_on, valid_until, client_request_id) values
  ('a6490000-0000-4000-8000-0000000000e1', pg_temp.a(), pg_temp.p('01'), 'f6490000-0000-4000-8000-0000000000a1',
   'package', 10, 50000, 0, 50000, 5000, 'upfront', current_date - 30, current_date + 60,
   'ce649000-0000-4000-8000-0000000000e1'),
  ('a6490000-0000-4000-8000-0000000000e2', pg_temp.a(), pg_temp.p('01'), 'f6490000-0000-4000-8000-0000000000a1',
   'package', 5, 27000, 0, 27000, 5400, 'upfront', current_date - 90, current_date - 1,
   'ce649000-0000-4000-8000-0000000000e2'),
  ('a6490000-0000-4000-8000-0000000000e3', pg_temp.a(), pg_temp.p('02'), 'f6490000-0000-4000-8000-0000000000a1',
   'package', 4, 20000, 0, 20000, 5000, 'upfront', current_date - 5, null,
   'ce649000-0000-4000-8000-0000000000e3');
alter table public.sales enable trigger sales_check_pack;
update public.appointments set sale_id = 'a6490000-0000-4000-8000-0000000000e1', charge_kind = 'package',
       price_cents = null
 where organization_id = pg_temp.a() and patient_id = pg_temp.p('01') and status = 'done'
   and starts_at > now() - interval '20 days';
select is(pg_temp.val($$ select jsonb_array_length(public.agent_package_balance(
   current_setting('t.a')::bigint) -> 'packages')::text $$), '1',
  'só o pacote com saldo e dentro da validade do paciente fixado (o vencido e o da Joana ficam de fora)');
select is(pg_temp.val($$ select concat_ws('|', k ->> 'service', k ->> 'quantity', k ->> 'remaining')
   from jsonb_array_elements(public.agent_package_balance(current_setting('t.a')::bigint) -> 'packages') k $$),
  'Fisioterapia|10|9', 'serviço, total e sessões restantes (uma já usada)');
select is(pg_temp.val($$ select (k ->> 'validUntil') = (current_date + 60)::text
   from jsonb_array_elements(public.agent_package_balance(current_setting('t.a')::bigint) -> 'packages') k $$),
  'true', 'a validade do pacote');
select is(pg_temp.val($$ select (public.agent_package_balance(current_setting('t.a')::bigint))::text !~
   '(cents|price|sale|patient_id|organization)' $$), 'true', 'sem preço nem id na resposta');
update public.sales set cancelled_at = now(), cancel_reason = 'teste'
 where id = 'a6490000-0000-4000-8000-0000000000e1';
select is(pg_temp.val($$ select public.agent_package_balance(current_setting('t.a')::bigint) -> 'packages' $$),
  '[]', 'venda cancelada não tem saldo');
select is(pg_temp.val($$ select public.agent_package_balance(current_setting('t.b')::bigint)::text $$),
  '{"error": "not_identified"}', 'job de B: sem paciente fixado de B, nada de A aparece');

-- ---------------------------------------------------------------------------
-- 8. agent_open_balance (só total e quantidade da receita pendente do paciente fixado)
-- ---------------------------------------------------------------------------
insert into public.finance_categories (id, organization_id, kind, name) values
  ('c6490000-0000-4000-8000-0000000000a1', pg_temp.a(), 'income', 'Sessões'),
  ('c6490000-0000-4000-8000-0000000000a2', pg_temp.a(), 'expense', 'Aluguel');
insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
    category_id, status, paid_at, patient_id) values
  (pg_temp.a(), 'income', 'Sessão 1 (descrição privada)', 6000, current_date + 3, 'c6490000-0000-4000-8000-0000000000a1', 'pending', null, pg_temp.p('01')),
  (pg_temp.a(), 'income', 'Sessão 2', 4050, current_date - 2, 'c6490000-0000-4000-8000-0000000000a1', 'pending', null, pg_temp.p('01')),
  (pg_temp.a(), 'income', 'Sessão paga', 9999, current_date - 9, 'c6490000-0000-4000-8000-0000000000a1', 'paid', now(), pg_temp.p('01')),
  (pg_temp.a(), 'income', 'Da Joana', 7777, current_date, 'c6490000-0000-4000-8000-0000000000a1', 'pending', null, pg_temp.p('02'));
insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
    category_id, status) values
  (pg_temp.a(), 'expense', 'Aluguel', 123456, current_date, 'c6490000-0000-4000-8000-0000000000a2', 'pending');
select is(pg_temp.val($$ select public.agent_open_balance(current_setting('t.a')::bigint)::text $$),
  '{"count": 2, "currency": "EUR", "totalCents": 10050, "overdueCount": 1}',
  'só receita pendente do paciente fixado: total em centavos, quantidade e quantas vencidas');
select is(pg_temp.val($$ select (public.agent_open_balance(current_setting('t.a')::bigint))::text !~
   '(descrição privada|Sessão|Aluguel|9999|7777|123456)' $$), 'true', 'nenhuma descrição, lista nem valor de outro');
select is(pg_temp.val($$ select public.agent_open_balance(current_setting('t.b')::bigint)::text $$),
  '{"error": "not_identified"}', 'job de B: not_identified (nada de A)');
update public.conversations set subject_patient_id = null where id = 'e6490000-0000-4000-8000-0000000000ca';
select is(pg_temp.val($$ select public.agent_open_balance(current_setting('t.a')::bigint)::text $$),
  '{"error": "not_identified"}', 'sem paciente fixado de novo: not_identified');
update public.conversations set subject_patient_id = pg_temp.p('01') where id = 'e6490000-0000-4000-8000-0000000000ca';
update public.finance_entries set status = 'paid', paid_at = now() where organization_id = pg_temp.a()
   and patient_id = pg_temp.p('01') and status = 'pending';
select is(pg_temp.val($$ select public.agent_open_balance(current_setting('t.a')::bigint)::text $$),
  '{"count": 0, "currency": "EUR", "totalCents": 0, "overdueCount": 0}', 'nada em aberto: zero, não erro');

select * from finish();
rollback;
