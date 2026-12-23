-- Agenda (tarefa 1.14): public.appointments e as funções patient_labels e agenda_day_counts.
-- Cobre: isolamento A x B, chaves estrangeiras compostas, profissional de saúde ativo, lotação
-- da sala, alcance "só os meus", mudança de situação, preenchimento pelo banco, rótulos de
-- paciente, contagem por dia no fuso da clínica e registro de atividades.
-- A corrida entre duas conexões não cabe num arquivo pgTAP: é conferida à parte, com psql.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(151);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- 1.27: este teste não é sobre o motivo. Quem muda para Falta ou Desmarcado sem um recebe "Outro";
-- a regra do motivo é coberta pelo 350.
create function pg_temp.fill_reason() returns trigger
language plpgsql security definer as $fill$
begin
  if new.status in ('cancelled', 'no_show') and new.status_reason_id is null then
    if tg_op = 'INSERT' or new.status is distinct from old.status then
      select r.id into new.status_reason_id from public.appointment_status_reasons r
       where r.organization_id = new.organization_id and r.label = 'Outro';
    end if;
  end if;
  return new;
end
$fill$;
create trigger appointments_q_test_reason before insert or update on public.appointments
  for each row execute function pg_temp.fill_reason();

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-200-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-200-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles('a2000000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b2000000-0000-4000-8000-00000000000b');

insert into auth.users (id, email)
select ('20000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste200.local'
  from unnest(array['01','02','03','04','05','06','07','08','09','10','11','12','13']) as n;

insert into public.roles (id, organization_id, name)
select ('c2000000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2000000-0000-4000-8000-00000000000a', v.name
  from (values ('06', 'Sem situação'), ('07', 'Pelo prontuário'), ('08', 'Só vê os meus'),
               ('09', 'Sem agenda'), ('10', 'Só situação'), ('11', 'Situação só a própria')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c2000000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2000000-0000-4000-8000-00000000000a',
       v.key, v.scope, v.level
  from (values
    ('06', 'agenda.view', 'team', null),
    ('06', 'agenda.create', 'team', null),
    ('06', 'agenda.courtesy', null, null),
    ('06', 'agenda.edit', 'team', null),
    ('07', 'agenda.view', 'team', null),
    ('07', 'agenda.create', 'team', null),
    ('07', 'agenda.courtesy', null, null),
    ('07', 'agenda.change_status', 'team', 'via_record'),
    ('08', 'agenda.view', 'own', null),
    ('10', 'agenda.view', 'team', null),
    ('10', 'agenda.change_status', 'team', 'free'),
    ('11', 'agenda.view', 'team', null),
    ('11', 'agenda.create', 'team', null),
    ('11', 'agenda.courtesy', null, null),
    ('11', 'agenda.change_status', 'own', 'free')
  ) as v(n, key, scope, level);

-- 01 admin A; 02 e 03 profissionais A; 04 admin e profissional de B; 05 profissional inativo;
-- 06..11 perfis de teste em A; 12 convidado em A; 13 administrador das DUAS clínicas.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('20000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'active', 'Administrador(a)'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'active', 'Profissional'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'active', 'Profissional'),
    ('b2000000-0000-4000-8000-00000000000b'::uuid, '04', 'health_professional', 'active', 'Administrador(a)'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '05', 'health_professional', 'inactive', 'Profissional'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'active', 'Sem situação'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '07', 'administrative', 'active', 'Pelo prontuário'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '08', 'health_professional', 'active', 'Só vê os meus'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '09', 'administrative', 'active', 'Sem agenda'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '10', 'administrative', 'active', 'Só situação'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '11', 'health_professional', 'active', 'Situação só a própria'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '12', 'health_professional', 'invited', 'Profissional'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '13', 'administrative', 'active', 'Administrador(a)'),
    ('b2000000-0000-4000-8000-00000000000b'::uuid, '13', 'administrative', 'active', 'Administrador(a)')
  ) as v(org, n, kind, status, role_name);

insert into public.patients (id, organization_id, full_name, preferred_name, phone_e164) values
  ('f2000000-0000-4000-8000-0000000000a1', 'a2000000-0000-4000-8000-00000000000a', 'Ana Alves', 'Aninha', '+351912000001'),
  ('f2000000-0000-4000-8000-0000000000a2', 'a2000000-0000-4000-8000-00000000000a', 'Bruno Brito', null, '+351912000002'),
  ('f2000000-0000-4000-8000-0000000000a3', 'a2000000-0000-4000-8000-00000000000a', 'Carla Costa', null, '+351912000003'),
  ('f2000000-0000-4000-8000-0000000000b1', 'b2000000-0000-4000-8000-00000000000b', 'Paciente de B', null, '+5511961000001');

insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e2000000-0000-4000-8000-0000000000a1', 'a2000000-0000-4000-8000-00000000000a', 'Fisioterapia', 30, true, 4000),
  ('e2000000-0000-4000-8000-0000000000b1', 'b2000000-0000-4000-8000-00000000000b', 'Serviço de B', 30, true, 4000);

insert into public.rooms (id, organization_id, name, capacity) values
  ('d2000000-0000-4000-8000-0000000000a1', 'a2000000-0000-4000-8000-00000000000a', 'Sala um', 1),
  ('d2000000-0000-4000-8000-0000000000a2', 'a2000000-0000-4000-8000-00000000000a', 'Sala livre', null),
  ('d2000000-0000-4000-8000-0000000000a3', 'a2000000-0000-4000-8000-00000000000a', 'Sala dois', 2),
  ('d2000000-0000-4000-8000-0000000000b1', 'b2000000-0000-4000-8000-00000000000b', 'Sala de B', 1);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '20000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

-- Monta o INSERT de um atendimento da clínica A (cortesia). Ids curtos: os dois últimos
-- caracteres de cada UUID de teste.
create function pg_temp.ins(
  p_id text, p_prof text, p_start text, p_room text default null, p_status text default 'scheduled',
  p_dur int default 60, p_patient text default 'a1')
returns text language sql as $$
  select format(
    'insert into public.appointments (id, organization_id, patient_id, service_id, room_id,
       professional_user_id, starts_at, duration_min, status, charge_kind)
     values (%L, %L, %L, %L, %L, %L, %L, %s, %L, ''courtesy'')',
    'aa200000-0000-4000-8000-0000000000' || p_id,
    'a2000000-0000-4000-8000-00000000000a',
    'f2000000-0000-4000-8000-0000000000' || p_patient,
    'e2000000-0000-4000-8000-0000000000a1',
    'd2000000-0000-4000-8000-0000000000' || p_room,
    '20000000-0000-4000-8000-0000000000' || p_prof,
    p_start, p_dur, p_status)
$$;
grant execute on function pg_temp.ins(text, text, text, text, text, int, text) to authenticated;

-- O mesmo, agendado e sem sala, com responsável pela venda.
create function pg_temp.ins_owner(p_id text, p_prof text, p_start text, p_owner text)
returns text language sql as $$
  select replace(replace(pg_temp.ins(p_id, p_prof, p_start),
    'charge_kind)', 'charge_kind, sales_owner_user_id)'),
    '''courtesy'')', format('''courtesy'', %L)', '20000000-0000-4000-8000-0000000000' || p_owner))
$$;
grant execute on function pg_temp.ins_owner(text, text, text, text) to authenticated;

create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('aa200000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- Um atendimento da clínica B (alvo do isolamento).
insert into public.appointments (id, organization_id, patient_id, service_id, room_id,
    professional_user_id, starts_at, duration_min, charge_kind)
values ('aa200000-0000-4000-8000-0000000000b1', 'b2000000-0000-4000-8000-00000000000b',
    'f2000000-0000-4000-8000-0000000000b1', 'e2000000-0000-4000-8000-0000000000b1',
    'd2000000-0000-4000-8000-0000000000b1', '20000000-0000-4000-8000-000000000004',
    '2027-03-10T09:00:00Z', 60, 'courtesy');

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('public', 'appointments', 'appointments existe');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.appointments'::regclass),
  'RLS ligado'
);
select ok(
  (select count(*) = 2 from pg_trigger
    where tgrelid = 'public.appointments'::regclass
      and tgname in ('audit_row_change', 'zz_guard_immutable_keys')),
  'tem o gatilho de registro e a guarda de chaves'
);
select ok(
  not has_table_privilege('anon', 'public.appointments', 'SELECT')
  and has_table_privilege('authenticated', 'public.appointments', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('authenticated', 'public.appointments', 'TRUNCATE')
  and not has_table_privilege('service_role', 'public.appointments', 'INSERT'),
  'privilégios: anon nada; authenticated lê e escreve (a RLS decide); service_role só lê'
);
select has_index('public', 'appointments', 'appointments_org_starts_idx', 'índice por início');
select has_index('public', 'appointments', 'appointments_org_professional_starts_idx', 'índice por profissional');
select has_index('public', 'appointments', 'appointments_org_patient_starts_idx', 'índice por paciente');
select has_index('public', 'appointments', 'appointments_org_room_starts_idx', 'índice por sala');
select ok(
  (select count(*) = 4 and bool_and(prosecdef and proconfig @> array['search_path=""'])
     from pg_proc
    where oid in ('app.check_appointment_professional()'::regprocedure,
                  'app.check_room_capacity()'::regprocedure,
                  'app.guard_appointment_update()'::regprocedure,
                  'public.patient_labels(uuid,uuid[])'::regprocedure)),
  'gatilhos que leem outras tabelas e patient_labels são definer com search_path vazio'
);
select ok(
  (select not prosecdef from pg_proc where oid = 'public.agenda_day_counts(uuid,date,date)'::regprocedure),
  'agenda_day_counts roda como o chamador'
);
select ok(
  not has_function_privilege('anon', 'public.patient_labels(uuid,uuid[])', 'EXECUTE')
  and not has_function_privilege('anon', 'public.agenda_day_counts(uuid,date,date)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.patient_labels(uuid,uuid[])', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.agenda_day_counts(uuid,date,date)', 'EXECUTE'),
  'só authenticated executa as funções da agenda'
);

-- ===========================================================================
-- Restrições e preenchimento (como postgres)
-- ===========================================================================
select lives_ok(
  $$ insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, ends_at, charge_kind, price_cents)
     values (pg_temp.id('01'), 'a2000000-0000-4000-8000-00000000000a',
       'f2000000-0000-4000-8000-0000000000a1', 'e2000000-0000-4000-8000-0000000000a1',
       '20000000-0000-4000-8000-000000000002', '2027-01-05T09:00:00Z', 45, '2030-01-01T00:00:00Z',
       'single', 4000) $$,
  'avulso com valor entra'
);
select is(
  (select ends_at from public.appointments where id = pg_temp.id('01')),
  '2027-01-05T09:45:00Z'::timestamptz, 'o banco calcula o fim (ignora o enviado)'
);
update public.appointments set duration_min = 90 where id = pg_temp.id('01');
select is(
  (select ends_at from public.appointments where id = pg_temp.id('01')),
  '2027-01-05T10:30:00Z'::timestamptz, 'mudar a duração recalcula o fim'
);
select is(
  (select status from public.appointments where id = pg_temp.id('01')),
  'scheduled', 'nasce Agendado'
);
select throws_ok(
  $$ update public.appointments set duration_min = 4 where id = pg_temp.id('01') $$,
  '23514', null, 'duração abaixo de 5 minutos viola'
);
select throws_ok(
  $$ update public.appointments set duration_min = 721 where id = pg_temp.id('01') $$,
  '23514', null, 'duração acima de 720 minutos viola'
);
select throws_ok(
  $$ update public.appointments set notes = repeat('x', 1001) where id = pg_temp.id('01') $$,
  '23514', null, 'observação acima de 1000 viola'
);
select throws_ok(
  $$ update public.appointments set status = 'cancelled', status_reason = repeat('x', 201)
      where id = pg_temp.id('01') $$,
  '23514', null, 'motivo acima de 200 viola'
);
select throws_ok(
  $$ update public.appointments set status = 'confirmed' where id = pg_temp.id('01') $$,
  '23514', null, 'situação fora da lista viola'
);
select throws_ok(
  $$ update public.appointments set price_cents = null where id = pg_temp.id('01') $$,
  '23514', null, 'avulso sem valor viola'
);
select throws_ok(
  $$ update public.appointments set charge_kind = 'courtesy' where id = pg_temp.id('01') $$,
  '23514', null, 'cortesia com valor viola'
);
select throws_ok(
  $$ update public.appointments set price_cents = -1 where id = pg_temp.id('01') $$,
  '23514', null, 'valor negativo viola'
);
select throws_ok(
  $$ update public.appointments set sale_id = gen_random_uuid() where id = pg_temp.id('01') $$,
  '23503', null, 'sale_id aponta para venda que existe na clínica (chave composta, 1.19)'
);

-- ===========================================================================
-- Nada da clínica A aponta para a clínica B
-- ===========================================================================
select throws_ok(
  $$ update public.appointments set service_id = 'e2000000-0000-4000-8000-0000000000b1'
      where id = pg_temp.id('01') $$,
  '23503', null, 'atendimento de A com serviço de B falha'
);
select throws_ok(
  $$ update public.appointments set patient_id = 'f2000000-0000-4000-8000-0000000000b1'
      where id = pg_temp.id('01') $$,
  '23503', null, 'atendimento de A com paciente de B falha'
);
select throws_ok(
  $$ update public.appointments set room_id = 'd2000000-0000-4000-8000-0000000000b1'
      where id = pg_temp.id('01') $$,
  '23503', null, 'atendimento de A na sala de B falha (mesmo com a sala de B cheia no horário)'
);
select throws_ok(
  pg_temp.ins('90', '02', '2027-03-10T09:00:00Z', 'b1'),
  '23503', null, 'inserir em A na sala de B falha'
);
select throws_ok(
  pg_temp.ins('90', '04', '2027-01-06T09:00:00Z'),
  '23514', 'invalid_professional', 'profissional de B não atende em A'
);
select throws_ok(
  $$ update public.appointments set sales_owner_user_id = '20000000-0000-4000-8000-000000000004'
      where id = pg_temp.id('01') $$,
  '23514', 'invalid_sales_owner', 'responsável pela venda tem de ser da própria clínica'
);
select lives_ok(
  $$ update public.appointments set sales_owner_user_id = '20000000-0000-4000-8000-000000000009'
      where id = pg_temp.id('01') $$,
  'responsável pela venda da própria clínica entra'
);
select throws_ok(
  $$ update public.appointments set organization_id = 'b2000000-0000-4000-8000-00000000000b'
      where id = pg_temp.id('01') $$,
  'P0L02', 'immutable_key', 'atendimento não muda de clínica'
);

-- ===========================================================================
-- Profissional: membro ativo e de saúde
-- ===========================================================================
select throws_ok(
  pg_temp.ins('90', '01', '2027-01-06T09:00:00Z'),
  '23514', 'invalid_professional', 'administrativo não atende'
);
select throws_ok(
  pg_temp.ins('90', '05', '2027-01-06T09:00:00Z'),
  '23514', 'invalid_professional', 'profissional inativo não recebe atendimento'
);
select throws_ok(
  pg_temp.ins('90', '12', '2027-01-06T09:00:00Z'),
  '23514', 'invalid_professional', 'convidado que não aceitou não recebe atendimento'
);
select throws_ok(
  $$ update public.appointments set professional_user_id = '20000000-0000-4000-8000-000000000001'
      where id = pg_temp.id('01') $$,
  '23514', 'invalid_professional', 'trocar para um administrativo é recusado'
);
select lives_ok(pg_temp.ins('02', '03', '2027-01-07T09:00:00Z'), 'atendimento de outro profissional entra');
update public.memberships set status = 'inactive'
 where organization_id = 'a2000000-0000-4000-8000-00000000000a'
   and user_id = '20000000-0000-4000-8000-000000000003';
select lives_ok(
  $$ update public.appointments set notes = 'anotação posterior' where id = pg_temp.id('02') $$,
  'profissional que ficou inativo não trava a edição do atendimento antigo'
);
update public.memberships set status = 'active'
 where organization_id = 'a2000000-0000-4000-8000-00000000000a'
   and user_id = '20000000-0000-4000-8000-000000000003';

-- ===========================================================================
-- Lotação da sala (Sala um: capacidade 1)
-- ===========================================================================
select lives_ok(pg_temp.ins('10', '02', '2027-02-01T09:00:00Z', 'a1'), 'primeiro na sala entra');
select ok(
  exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()),
  'a lotação trava a sala até o fim da transação'
);
select throws_ok(
  pg_temp.ins('11', '03', '2027-02-01T09:30:00Z', 'a1'),
  '23514', 'room_full', 'sobreposto na sala de capacidade 1 é recusado, mesmo de outro profissional'
);
select lives_ok(pg_temp.ins('12', '03', '2027-02-01T10:00:00Z', 'a1'), 'começar quando o outro termina vale');
select lives_ok(pg_temp.ins('13', '03', '2027-02-01T08:00:00Z', 'a1'), 'terminar quando o outro começa vale');
select lives_ok(
  pg_temp.ins('14', '03', '2027-02-01T09:00:00Z', 'a1', 'cancelled'),
  'desmarcado entra em sala cheia (não ocupa)'
);
select throws_ok(
  $$ update public.appointments set status = 'scheduled' where id = pg_temp.id('14') $$,
  '23514', 'room_full', 'voltar de desmarcado para agendado revalida a lotação'
);
select throws_ok(
  $$ update public.appointments set status = 'done' where id = pg_temp.id('14') $$,
  '23514', 'room_full', 'voltar de desmarcado para realizado revalida a lotação'
);
update public.appointments set status = 'no_show' where id = pg_temp.id('14');
select throws_ok(
  $$ update public.appointments set status = 'scheduled' where id = pg_temp.id('14') $$,
  '23514', 'room_full', 'voltar de falta revalida a lotação'
);
select lives_ok(
  $$ update public.appointments set status = 'done' where id = pg_temp.id('10') $$,
  'de agendado para realizado não disputa a própria vaga'
);
select throws_ok(
  pg_temp.ins('15', '03', '2027-02-01T09:15:00Z', 'a1'),
  '23514', 'room_full', 'realizado continua ocupando a sala'
);
update public.appointments set status = 'cancelled' where id = pg_temp.id('10');
select lives_ok(pg_temp.ins('15', '03', '2027-02-01T09:00:00Z', 'a1'), 'o desmarcado libera a vaga');
select throws_ok(
  $$ update public.appointments set starts_at = '2027-02-01T09:30:00Z' where id = pg_temp.id('12') $$,
  '23514', 'room_full', 'mudar o horário para cima de outro é recusado'
);
select throws_ok(
  $$ update public.appointments set duration_min = 90 where id = pg_temp.id('13') $$,
  '23514', 'room_full', 'esticar a duração para cima de outro é recusado'
);
select lives_ok(
  $$ update public.appointments set duration_min = 30 where id = pg_temp.id('15') $$,
  'encurtar na própria vaga vale (o próprio não conta)'
);
select lives_ok(pg_temp.ins('16', '02', '2027-02-01T09:00:00Z'), 'sem sala não há lotação');
select throws_ok(
  $$ update public.appointments set room_id = 'd2000000-0000-4000-8000-0000000000a1'
      where id = pg_temp.id('16') $$,
  '23514', 'room_full', 'levar para a sala cheia é recusado'
);
select lives_ok(pg_temp.ins('17', '02', '2027-02-02T09:00:00Z', 'a2'), 'sala sem limite: um');
select lives_ok(pg_temp.ins('18', '03', '2027-02-02T09:00:00Z', 'a2'), 'sala sem limite: dois');
select lives_ok(pg_temp.ins('19', '02', '2027-02-02T09:00:00Z', 'a3'), 'sala de dois: um');
select lives_ok(pg_temp.ins('20', '03', '2027-02-02T09:00:00Z', 'a3'), 'sala de dois: dois');
select throws_ok(
  pg_temp.ins('21', '02', '2027-02-02T09:00:00Z', 'a3'),
  '23514', 'room_full', 'sala de dois: o terceiro é recusado'
);
select throws_ok(
  $$ insert into public.appointments (organization_id, patient_id, service_id, room_id,
       professional_user_id, starts_at, duration_min, charge_kind)
     select 'a2000000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-0000000000a1',
            'e2000000-0000-4000-8000-0000000000a1', 'd2000000-0000-4000-8000-0000000000a1',
            '20000000-0000-4000-8000-000000000002', '2027-02-03T09:00:00Z', 60, 'courtesy'
       from generate_series(1, 2) $$,
  '23514', 'room_full', 'duas linhas no mesmo envio também contam'
);

-- A lotação é o pico de atendimentos ao mesmo tempo, não o total dos que se sobrepõem.
select lives_ok(pg_temp.ins('60', '02', '2027-02-04T09:00:00Z', 'a3', 'scheduled', 30), 'sala de dois: 09:00-09:30');
select lives_ok(pg_temp.ins('61', '02', '2027-02-04T09:30:00Z', 'a3', 'scheduled', 30), 'sala de dois: 09:30-10:00');
select lives_ok(
  pg_temp.ins('62', '03', '2027-02-04T09:00:00Z', 'a3'),
  'sala de dois: 09:00-10:00 entra por cima de dois que não são simultâneos'
);
select throws_ok(
  pg_temp.ins('63', '03', '2027-02-04T09:15:00Z', 'a3', 'scheduled', 30),
  '23514', 'room_full', 'sala de dois: com dois ao mesmo tempo no trecho, recusa'
);
select lives_ok(
  pg_temp.ins('64', '03', '2027-02-04T10:00:00Z', 'a3'),
  'começar no fim dos outros não é sobreposição'
);
select lives_ok(
  pg_temp.ins('65', '03', '2027-02-04T08:00:00Z', 'a3'),
  'terminar no início dos outros não é sobreposição'
);
select lives_ok(
  pg_temp.ins('66', '02', '2027-02-05T10:15:00Z', 'a3', 'scheduled', 30)
    || '; ' || pg_temp.ins('67', '03', '2027-02-05T10:15:00Z', 'a3', 'scheduled', 30),
  'sala de dois: par no meio da hora'
);
select throws_ok(
  pg_temp.ins('68', '02', '2027-02-05T10:00:00Z', 'a3'),
  '23514', 'room_full', 'pico no meio do intervalo novo também recusa'
);
select lives_ok(
  pg_temp.ins('69', '02', '2027-02-05T10:45:00Z', 'a3', 'scheduled', 30),
  'depois do pico há vaga'
);

-- ===========================================================================
-- Isolamento entre clínicas (como authenticated)
-- ===========================================================================
set local role authenticated;

select pg_temp.act_as('04');
select is(
  (select count(*)::int from public.appointments where organization_id = 'a2000000-0000-4000-8000-00000000000a'),
  0, 'admin de B não lê atendimento de A'
);
select is((select count(*)::int from public.appointments), 1, 'admin de B lê só o de B');
select throws_ok(
  pg_temp.ins('91', '02', '2027-02-01T09:00:00Z', 'a1'),
  '42501', 'new row violates row-level security policy for table "appointments"',
  'admin de B não insere em A, e a recusa não conta se a sala está cheia'
);
select throws_ok(
  pg_temp.ins('91', '01', '2027-04-01T09:00:00Z'),
  '42501', 'new row violates row-level security policy for table "appointments"',
  'nem conta se a pessoa de A é profissional'
);
select is_empty(
  $$ update public.appointments set notes = 'invasão'
      where organization_id = 'a2000000-0000-4000-8000-00000000000a' returning id $$,
  'admin de B não altera atendimento de A'
);
select is_empty(
  $$ delete from public.appointments
      where organization_id = 'a2000000-0000-4000-8000-00000000000a' returning id $$,
  'admin de B não apaga atendimento de A'
);
select throws_ok(
  $$ select * from public.patient_labels('a2000000-0000-4000-8000-00000000000a',
       array['f2000000-0000-4000-8000-0000000000a1']::uuid[]) $$,
  '42501', 'forbidden', 'rótulo de paciente com a clínica alheia é recusado'
);
select is_empty(
  $$ select * from public.patient_labels('b2000000-0000-4000-8000-00000000000b',
       array['f2000000-0000-4000-8000-0000000000a1']::uuid[]) $$,
  'rótulo pedido na própria clínica com id de paciente alheio não devolve nada'
);
select is_empty(
  $$ select * from public.agenda_day_counts('a2000000-0000-4000-8000-00000000000a', '2027-01-01', '2027-12-31') $$,
  'contagem por dia com a clínica alheia não devolve nada'
);
select results_eq(
  $$ select day, appointments from public.agenda_day_counts('b2000000-0000-4000-8000-00000000000b', '2027-01-01', '2027-12-31') $$,
  $$ values ('2027-03-10'::date, 1) $$,
  'a contagem de B não soma nada de A'
);

-- Quem é administrador das duas continua sem conseguir ligar uma à outra.
select pg_temp.act_as('13');
select throws_ok(
  $$ update public.appointments set service_id = 'e2000000-0000-4000-8000-0000000000b1'
      where id = pg_temp.id('01') $$,
  '23503', null, 'membro das duas: serviço de B em A falha'
);
select throws_ok(
  $$ update public.appointments set room_id = 'd2000000-0000-4000-8000-0000000000b1'
      where id = pg_temp.id('01') $$,
  '23503', null, 'membro das duas: sala de B em A falha'
);
select throws_ok(
  $$ update public.appointments set organization_id = 'b2000000-0000-4000-8000-00000000000b'
      where id = pg_temp.id('01') $$,
  'P0L02', 'immutable_key', 'membro das duas: não move atendimento de clínica'
);

select pg_temp.act_as('09');
select is((select count(*)::int from public.appointments), 0, 'sem permissão de agenda não lê nada');
select throws_ok(
  pg_temp.ins('91', '02', '2027-04-01T09:00:00Z'),
  '42501', null, 'sem permissão de agenda não insere'
);

-- ===========================================================================
-- Preenchimento pelo banco
-- ===========================================================================
select pg_temp.act_as('01');
select lives_ok(
  $$ insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, charge_kind, created_by, created_at, status_changed_by, status_changed_at)
     values (pg_temp.id('30'), 'a2000000-0000-4000-8000-00000000000a',
       'f2000000-0000-4000-8000-0000000000a2', 'e2000000-0000-4000-8000-0000000000a1',
       '20000000-0000-4000-8000-000000000003', '2027-03-10T14:00:00Z', 30, 'plan',
       '20000000-0000-4000-8000-000000000002', '2000-01-01T00:00:00Z',
       '20000000-0000-4000-8000-000000000002', '2000-01-01T00:00:00Z') $$,
  'administrador agenda'
);
select ok(
  (select created_by = '20000000-0000-4000-8000-000000000001' and created_at = now()
          and status_changed_by is null and status_changed_at is null
     from public.appointments where id = pg_temp.id('30')),
  'autoria vem da sessão; sem mudança de situação não há autor de situação'
);
update public.appointments
   set status_changed_by = '20000000-0000-4000-8000-000000000002', status_changed_at = '2000-01-01T00:00:00Z'
 where id = pg_temp.id('30');
select ok(
  (select status_changed_by is null and status_changed_at is null
     from public.appointments where id = pg_temp.id('30')),
  'autor da situação não muda sem a situação mudar'
);
select throws_ok(
  $$ update public.appointments set created_by = '20000000-0000-4000-8000-000000000002'
      where id = pg_temp.id('30') $$,
  'P0L02', 'immutable_key', 'autoria não muda'
);
select throws_ok(
  $$ update public.appointments set patient_id = 'f2000000-0000-4000-8000-0000000000a3'
      where id = pg_temp.id('30') $$,
  '23514', 'patient_locked', 'o paciente do atendimento não muda'
);
select lives_ok(
  pg_temp.ins('31', '02', '2027-03-10T16:00:00Z', null, 'done'),
  'quem muda a situação livremente pode lançar já realizado'
);
select ok(
  (select status_changed_by = '20000000-0000-4000-8000-000000000001' and status_changed_at = now()
     from public.appointments where id = pg_temp.id('31')),
  'lançado já realizado: o banco registra quem e quando'
);

-- ===========================================================================
-- Profissional com alcance "só os meus" (usuário 02)
-- ===========================================================================
select pg_temp.act_as('02');
select ok(
  (select count(*) > 0 and bool_and(professional_user_id = '20000000-0000-4000-8000-000000000002')
     from public.appointments),
  'profissional lê só os seus'
);
select lives_ok(
  pg_temp.ins('32', '02', '2027-03-11T09:00:00Z'),
  'profissional agenda para si'
);
select throws_ok(
  pg_temp.ins('91', '03', '2027-03-11T09:00:00Z'),
  '42501', null, 'profissional não agenda para outro'
);
select throws_ok(
  pg_temp.ins('91', '03', '2027-03-11T09:00:00Z', null, 'done'),
  '42501', null, 'profissional não lança realizado para outro'
);
select throws_ok(
  pg_temp.ins('91', '02', '2027-02-01T09:00:00Z', 'a1'),
  '23514', 'room_full', 'a lotação conta atendimento que o profissional não vê'
);
select lives_ok(
  $$ update public.appointments set notes = 'meu' where id = pg_temp.id('32') $$,
  'profissional edita o seu'
);
select lives_ok(
  $$ update public.appointments set status = 'done', status_reason = 'compareceu'
      where id = pg_temp.id('32') $$,
  'profissional muda a situação do seu'
);
select ok(
  (select status_changed_by = '20000000-0000-4000-8000-000000000002' and status_changed_at = now()
     from public.appointments where id = pg_temp.id('32')),
  'a mudança de situação registra quem e quando'
);
select is_empty(
  $$ update public.appointments set notes = 'alheio' where id = pg_temp.id('30') returning id $$,
  'profissional não altera o de outro'
);
select throws_ok(
  $$ update public.appointments set professional_user_id = '20000000-0000-4000-8000-000000000003'
      where id = pg_temp.id('32') $$,
  '42501', null, 'profissional não passa o seu para outro'
);
select is_empty(
  $$ delete from public.appointments where id = pg_temp.id('30') returning id $$,
  'profissional não apaga o de outro'
);
-- 1.47: a marcação 32 é Realizada; apagar Realizada pede motivo (a regra é provada no 420).
select set_config('app.audit_note', 'motivo de teste', true);
select isnt_empty(
  $$ delete from public.appointments where id = pg_temp.id('32') returning id $$,
  'profissional apaga o seu'
);

-- ===========================================================================
-- Situação: nenhum nível, pelo prontuário, só situação
-- ===========================================================================
select pg_temp.act_as('06');
select lives_ok(
  $$ update public.appointments set notes = 'recepção' where id = pg_temp.id('30') $$,
  'com editar, muda a observação'
);
select throws_ok(
  $$ update public.appointments set status = 'cancelled' where id = pg_temp.id('30') $$,
  '42501', 'forbidden', 'sem a permissão de situação, não muda a situação'
);
select throws_ok(
  pg_temp.ins('91', '02', '2027-04-02T09:00:00Z', null, 'done'),
  '42501', 'forbidden', 'nem contorna criando já realizado'
);
select lives_ok(pg_temp.ins('33', '02', '2027-04-02T09:00:00Z'), 'criar agendado vale');
select is_empty(
  $$ delete from public.appointments where id = pg_temp.id('33') returning id $$,
  'sem agenda.delete não apaga'
);

select pg_temp.act_as('07');
select throws_ok(
  $$ update public.appointments set status = 'done' where id = pg_temp.id('30') $$,
  '42501', 'status_via_record', 'nível "pelo prontuário" não muda a situação direto'
);
select throws_ok(
  pg_temp.ins('91', '02', '2027-04-03T09:00:00Z', null, 'no_show'),
  '42501', 'status_via_record', 'nem criando com a situação pronta'
);

select pg_temp.act_as('10');
select lives_ok(
  $$ update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic', status_reason = 'pediu para desmarcar'
      where id = pg_temp.id('30') $$,
  'só com a situação: muda a situação e o motivo'
);
select throws_ok(
  $$ update public.appointments set notes = 'outra coisa' where id = pg_temp.id('30') $$,
  '42501', 'forbidden', 'só com a situação: não muda a observação'
);
select throws_ok(
  $$ update public.appointments set status_reason = 'outro motivo' where id = pg_temp.id('30') $$,
  '42501', 'forbidden', 'motivo sem mudar a situação é edição'
);
select throws_ok(
  $$ update public.appointments set status = 'scheduled', starts_at = '2027-03-10T15:00:00Z'
      where id = pg_temp.id('30') $$,
  '42501', 'forbidden', 'só com a situação: não remarca junto'
);

select pg_temp.act_as('11');
select lives_ok(
  pg_temp.ins('34', '11', '2027-04-04T09:00:00Z', null, 'done'),
  'situação só a própria: lança o próprio como realizado'
);
select throws_ok(
  pg_temp.ins('91', '02', '2027-04-04T10:00:00Z', null, 'done'),
  '42501', 'forbidden', 'situação só a própria: não lança o de outro como realizado'
);
select lives_ok(pg_temp.ins('35', '02', '2027-04-04T10:00:00Z'), 'mas agenda para outro');
select is_empty(
  $$ update public.appointments set status = 'done' where id = pg_temp.id('35') returning id $$,
  'e não muda a situação do de outro'
);

-- ===========================================================================
-- Quem não pode gravar a linha só ouve a recusa de permissão: as conferências não contam se a
-- sala está cheia, se a pessoa atende ou se é da clínica.
-- ===========================================================================
select pg_temp.act_as('09');
select throws_ok(
  pg_temp.ins('91', '02', '2027-02-01T09:00:00Z', 'a1'),
  '42501', 'new row violates row-level security policy for table "appointments"', 'sem agenda, sala cheia: só a recusa de permissão'
);
select throws_ok(
  pg_temp.ins('91', '01', '2027-04-05T09:00:00Z'),
  '42501', 'new row violates row-level security policy for table "appointments"', 'sem agenda, profissional inválido: só a recusa de permissão'
);
select throws_ok(
  pg_temp.ins_owner('91', '02', '2027-04-05T09:00:00Z', '04'),
  '42501', 'new row violates row-level security policy for table "appointments"', 'sem agenda, responsável de fora: só a recusa de permissão'
);
select pg_temp.act_as('02');
select throws_ok(
  pg_temp.ins('91', '03', '2027-02-01T09:00:00Z', 'a1'),
  '42501', 'new row violates row-level security policy for table "appointments"', '"só os meus" para outro, sala cheia: só a recusa de permissão'
);
select throws_ok(
  pg_temp.ins('91', '01', '2027-04-05T09:00:00Z'),
  '42501', 'new row violates row-level security policy for table "appointments"', '"só os meus" para outro, profissional inválido: só a recusa de permissão'
);
select throws_ok(
  pg_temp.ins_owner('91', '03', '2027-04-05T09:00:00Z', '04'),
  '42501', 'new row violates row-level security policy for table "appointments"', '"só os meus" para outro, responsável de fora: só a recusa de permissão'
);
select throws_ok(
  pg_temp.ins_owner('91', '02', '2027-04-05T09:00:00Z', '04'),
  '23514', 'invalid_sales_owner', '"só os meus" para si continua conferido'
);
select pg_temp.act_as('10');
select throws_ok(
  pg_temp.ins('91', '02', '2027-02-01T09:00:00Z', 'a1'),
  '42501', 'new row violates row-level security policy for table "appointments"', 'sem agenda.create, sala cheia: só a recusa de permissão'
);
select throws_ok(
  pg_temp.ins('91', '02', '2027-02-01T09:00:00Z', 'a1', 'done'),
  '42501', 'new row violates row-level security policy for table "appointments"', 'sem agenda.create, nem lançando como realizado'
);
select lives_ok(
  $$ update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic' where id = pg_temp.id('14') $$,
  'só com a situação: desmarca o que estava em falta'
);
select throws_ok(
  $$ update public.appointments set status = 'scheduled' where id = pg_temp.id('14') $$,
  '23514', 'room_full', 'só com a situação: voltar de desmarcado para sala cheia é recusado pela lotação'
);
select pg_temp.act_as('06');
select throws_ok(
  $$ update public.appointments set room_id = 'd2000000-0000-4000-8000-0000000000a1'
      where id = pg_temp.id('16') $$,
  '23514', 'room_full', 'com editar: mudar para sala cheia é recusado pela lotação'
);
select throws_ok(
  $$ update public.appointments set professional_user_id = '20000000-0000-4000-8000-000000000001'
      where id = pg_temp.id('16') $$,
  '23514', 'invalid_professional', 'com editar: o profissional continua conferido'
);
select throws_ok(
  $$ update public.appointments set sales_owner_user_id = '20000000-0000-4000-8000-000000000004'
      where id = pg_temp.id('16') $$,
  '23514', 'invalid_sales_owner', 'com editar: o responsável pela venda continua conferido'
);

-- ===========================================================================
-- Rótulos de paciente
-- ===========================================================================
reset role;
select pg_temp.act_as('01');
select lives_ok(pg_temp.ins('40', '08', '2027-05-03T09:00:00Z'), 'atendimento do profissional que só vê os seus');
set local role authenticated;

select results_eq(
  $$ select id, full_name, preferred_name, phone_e164
       from public.patient_labels('a2000000-0000-4000-8000-00000000000a', array[
         'f2000000-0000-4000-8000-0000000000a1', 'f2000000-0000-4000-8000-0000000000a2',
         'f2000000-0000-4000-8000-0000000000a3', 'f2000000-0000-4000-8000-0000000000b1']::uuid[])
      order by full_name $$,
  $$ values
       ('f2000000-0000-4000-8000-0000000000a1'::uuid, 'Ana Alves', 'Aninha', '+351912000001'),
       ('f2000000-0000-4000-8000-0000000000a2'::uuid, 'Bruno Brito', null, '+351912000002'),
       ('f2000000-0000-4000-8000-0000000000a3'::uuid, 'Carla Costa', null, '+351912000003') $$,
  'com patients.view: todos os pedidos, só da própria clínica'
);
select pg_temp.act_as('06');
select results_eq(
  $$ select id from public.patient_labels('a2000000-0000-4000-8000-00000000000a', array[
       'f2000000-0000-4000-8000-0000000000a1', 'f2000000-0000-4000-8000-0000000000a2',
       'f2000000-0000-4000-8000-0000000000a3', 'f2000000-0000-4000-8000-0000000000b1']::uuid[])
      order by id $$,
  $$ values ('f2000000-0000-4000-8000-0000000000a1'::uuid), ('f2000000-0000-4000-8000-0000000000a2'::uuid) $$,
  'agenda de equipe sem patients.view: só quem tem atendimento'
);
select pg_temp.act_as('08');
select results_eq(
  $$ select id from public.patient_labels('a2000000-0000-4000-8000-00000000000a', array[
       'f2000000-0000-4000-8000-0000000000a1', 'f2000000-0000-4000-8000-0000000000a2',
       'f2000000-0000-4000-8000-0000000000a3']::uuid[]) $$,
  $$ values ('f2000000-0000-4000-8000-0000000000a1'::uuid) $$,
  'agenda "só os meus": só o paciente que tem atendimento comigo'
);
select pg_temp.act_as('09');
select is_empty(
  $$ select * from public.patient_labels('a2000000-0000-4000-8000-00000000000a',
       array['f2000000-0000-4000-8000-0000000000a1']::uuid[]) $$,
  'sem agenda e sem pacientes: nenhum rótulo'
);
select pg_temp.act_as('05');
select throws_ok(
  $$ select * from public.patient_labels('a2000000-0000-4000-8000-00000000000a',
       array['f2000000-0000-4000-8000-0000000000a1']::uuid[]) $$,
  '42501', 'forbidden', 'vínculo inativo não pede rótulo'
);
select pg_temp.act_as('01');
select throws_ok(
  $$ select * from public.patient_labels('b2000000-0000-4000-8000-00000000000b',
       array['f2000000-0000-4000-8000-0000000000b1']::uuid[]) $$,
  '42501', 'forbidden', 'admin de A não pede rótulo em B'
);
select is_empty(
  $$ select * from public.agenda_day_counts('b2000000-0000-4000-8000-00000000000b', '2027-01-01', '2027-12-31') $$,
  'admin de A não conta a agenda de B'
);

-- ===========================================================================
-- Contagem por dia, no fuso da clínica
-- ===========================================================================
-- Verão em Lisboa (UTC+1): 23:30Z do dia 10 já é dia 11.
select lives_ok(pg_temp.ins('50', '02', '2027-06-10T23:30:00Z'), 'tarde da noite');
select lives_ok(pg_temp.ins('51', '03', '2027-06-11T09:00:00Z'), 'manhã seguinte');
select lives_ok(pg_temp.ins('52', '03', '2027-06-11T11:00:00Z', null, 'cancelled'), 'desmarcado');
select lives_ok(pg_temp.ins('53', '03', '2027-06-12T09:00:00Z', null, 'no_show'), 'falta');
select lives_ok(pg_temp.ins('54', '03', '2027-06-12T23:30:00Z'), 'já fora do período pedido');
select results_eq(
  $$ select day, appointments from public.agenda_day_counts(
       'a2000000-0000-4000-8000-00000000000a', '2027-06-10', '2027-06-12') order by day $$,
  $$ values ('2027-06-11'::date, 2), ('2027-06-12'::date, 1) $$,
  'dia no fuso da clínica; desmarcado não conta; falta conta; período inclusivo'
);
select pg_temp.act_as('02');
select results_eq(
  $$ select day, appointments from public.agenda_day_counts(
       'a2000000-0000-4000-8000-00000000000a', '2027-06-10', '2027-06-12') order by day $$,
  $$ values ('2027-06-11'::date, 1) $$,
  'a contagem respeita o alcance "só os meus"'
);

-- ===========================================================================
-- Papéis confiáveis e registro de atividades
-- ===========================================================================
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok(
  $$ update public.appointments set patient_id = 'f2000000-0000-4000-8000-0000000000a3', status = 'done'
      where id = pg_temp.id('35') $$,
  'papel confiável do banco passa pela guarda de edição'
);
set local role anon;
select throws_ok(
  $$ select count(*) from public.appointments $$,
  '42501', null, 'anon não lê a agenda'
);
reset role;
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.appointments' and action = 'insert'
             and organization_id = 'a2000000-0000-4000-8000-00000000000a'
             and after ->> 'id' = 'aa200000-0000-4000-8000-000000000030'),
  'o agendamento aparece em app.audit_log'
);

select * from finish();
rollback;
