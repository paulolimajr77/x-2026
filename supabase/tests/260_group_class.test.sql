-- Aula em grupo (tarefa 1.18): serviço de aula em grupo exige sala (gatilho
-- app.check_group_requires_room), a lotação da turma é a da sala (app.check_room_capacity: só
-- Agendado e Realizado contam) e public.room_occupancy dá as vagas ao painel da turma (por isso
-- NÃO existe public.group_sessions). Cobre: isolamento A x B, perfil que lê e perfil sem agenda,
-- alcance "só os meus", função do gatilho sem EXECUTE para a API.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(41);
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
  ('a2600000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-260-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2600000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-260-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles('a2600000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b2600000-0000-4000-8000-00000000000b');

insert into auth.users (id, email)
select ('26000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste260.local'
  from unnest(array['01','02','03','04','06','07']) as n;

insert into public.roles (id, organization_id, name)
select ('c2600000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2600000-0000-4000-8000-00000000000a', v.name
  from (values ('05', 'Só vê os meus'), ('06', 'Sem agenda'), ('07', 'Agenda sem serviços')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c2600000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2600000-0000-4000-8000-00000000000a',
       v.key, v.scope, v.level
  from (values
    ('05', 'agenda.view', 'own', null),
    ('07', 'agenda.view', 'team', null),
    ('07', 'agenda.create', 'team', null),
    ('07', 'agenda.courtesy', null, null)
  ) as v(n, key, scope, level);

-- 01 admin A; 02 e 03 profissionais de A que só veem os próprios; 04 admin e profissional de B;
-- 06 sem nenhuma permissão da agenda; 07 agenda sem a permissão de ver serviços.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('26000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2600000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a2600000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Só vê os meus'),
    ('a2600000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Só vê os meus'),
    ('b2600000-0000-4000-8000-00000000000b'::uuid, '04', 'health_professional', 'Administrador(a)'),
    ('a2600000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'Sem agenda'),
    ('a2600000-0000-4000-8000-00000000000a'::uuid, '07', 'administrative', 'Agenda sem serviços')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name, phone_e164) values
  ('f2600000-0000-4000-8000-0000000000a1', 'a2600000-0000-4000-8000-00000000000a', 'Aluno Um', '+351912600001'),
  ('f2600000-0000-4000-8000-0000000000a2', 'a2600000-0000-4000-8000-00000000000a', 'Aluno Dois', '+351912600002'),
  ('f2600000-0000-4000-8000-0000000000a3', 'a2600000-0000-4000-8000-00000000000a', 'Aluno Três', '+351912600003'),
  ('f2600000-0000-4000-8000-0000000000a4', 'a2600000-0000-4000-8000-00000000000a', 'Aluno Quatro', '+351912600004'),
  ('f2600000-0000-4000-8000-0000000000a5', 'a2600000-0000-4000-8000-00000000000a', 'Aluno Cinco', '+351912600005'),
  ('f2600000-0000-4000-8000-0000000000b1', 'b2600000-0000-4000-8000-00000000000b', 'Aluno de B', '+5511962600001');

-- a1 = aula em grupo; a2 = consulta; a3 = aula que ainda não era de grupo (vira no meio do teste);
-- b1 = aula em grupo da clínica B.
insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents,
                             is_group_class) values
  ('e2600000-0000-4000-8000-0000000000a1', 'a2600000-0000-4000-8000-00000000000a', 'Pilates', 60, true, 3000, true),
  ('e2600000-0000-4000-8000-0000000000a2', 'a2600000-0000-4000-8000-00000000000a', 'Consulta', 60, true, 5000, false),
  ('e2600000-0000-4000-8000-0000000000a3', 'a2600000-0000-4000-8000-00000000000a', 'Aula antiga', 60, true, 3000, false),
  ('e2600000-0000-4000-8000-0000000000b1', 'b2600000-0000-4000-8000-00000000000b', 'Yoga de B', 60, true, 3000, true);

insert into public.rooms (id, organization_id, name, capacity) values
  ('d2600000-0000-4000-8000-0000000000a1', 'a2600000-0000-4000-8000-00000000000a', 'Sala da turma', 2),
  ('d2600000-0000-4000-8000-0000000000a2', 'a2600000-0000-4000-8000-00000000000a', 'Sala livre', null),
  ('d2600000-0000-4000-8000-0000000000b1', 'b2600000-0000-4000-8000-00000000000b', 'Sala de B', 2);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '26000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

-- Monta o INSERT de um atendimento da clínica A (cortesia). Ids curtos: os dois últimos
-- caracteres de cada UUID de teste. Sala nula = sem sala.
create function pg_temp.ins(
  p_id text, p_start text, p_room text default null, p_status text default 'scheduled',
  p_service text default 'a1', p_patient text default 'a1', p_prof text default '02')
returns text language sql as $$
  select format(
    'insert into public.appointments (id, organization_id, patient_id, service_id, room_id,
       professional_user_id, starts_at, duration_min, status, charge_kind)
     values (%L, %L, %L, %L, %L, %L, %L, 60, %L, ''courtesy'')',
    'aa260000-0000-4000-8000-0000000000' || p_id,
    'a2600000-0000-4000-8000-00000000000a',
    'f2600000-0000-4000-8000-0000000000' || p_patient,
    'e2600000-0000-4000-8000-0000000000' || p_service,
    'd2600000-0000-4000-8000-0000000000' || p_room,
    '26000000-0000-4000-8000-0000000000' || p_prof,
    p_start, p_status)
$$;
grant execute on function pg_temp.ins(text, text, text, text, text, text, text) to authenticated;

create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('aa260000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- ===========================================================================
-- Estrutura: o gatilho novo, sem EXECUTE para a API; nada de public.group_sessions
-- ===========================================================================
select has_trigger('public', 'appointments', 'appointments_group_requires_room',
  'o gatilho da sala obrigatória existe');
select ok(
  coalesce((select p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'check_group_requires_room'), false),
  'a função do gatilho é definer com search_path vazio (lê serviços de quem só agenda)'
);
select ok(
  coalesce((select not has_function_privilege('anon', p.oid, 'EXECUTE')
                and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                and not has_function_privilege('service_role', p.oid, 'EXECUTE')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'check_group_requires_room'), false),
  'a função do gatilho não é chamável pela API'
);
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'group_sessions'),
  0, 'não há public.group_sessions: public.room_occupancy dá as vagas da turma'
);

-- ===========================================================================
-- Sala obrigatória (como postgres: o gatilho vale para todo papel)
-- ===========================================================================
select throws_ok(
  pg_temp.ins('90', '2027-04-01T09:00:00Z'),
  '23514', 'group_requires_room', 'aula em grupo sem sala é recusada'
);
select lives_ok(
  pg_temp.ins('01', '2027-04-01T09:00:00Z', 'a1'),
  'aula em grupo com sala de capacidade entra'
);
select lives_ok(
  pg_temp.ins('02', '2027-04-01T09:00:00Z', 'a2', 'scheduled', 'a1', 'a2'),
  'aula em grupo em sala sem limite entra'
);
select lives_ok(
  pg_temp.ins('03', '2027-04-01T12:00:00Z', null, 'scheduled', 'a2'),
  'serviço que não é de grupo nunca exige sala'
);
select lives_ok(
  pg_temp.ins('04', '2027-04-01T14:00:00Z', 'a2', 'scheduled', 'a2'),
  'serviço que não é de grupo aceita sala'
);
select throws_ok(
  $$ update public.appointments set room_id = null where id = pg_temp.id('01') $$,
  '23514', 'group_requires_room', 'tirar a sala de um atendimento de aula em grupo é recusado'
);
select throws_ok(
  $$ update public.appointments set service_id = 'e2600000-0000-4000-8000-0000000000a1'
      where id = pg_temp.id('03') $$,
  '23514', 'group_requires_room', 'trocar para aula em grupo um atendimento sem sala é recusado'
);
select lives_ok(
  pg_temp.ins('05', '2027-04-01T16:00:00Z', null, 'cancelled', 'a1', 'a3'),
  'desmarcado não ocupa vaga: entra sem sala'
);
select throws_ok(
  $$ update public.appointments set status = 'scheduled' where id = pg_temp.id('05') $$,
  '23514', 'group_requires_room', 'voltar de desmarcado para agendado sem sala é recusado'
);

-- Atendimento sem sala de um serviço que depois virou aula em grupo: a edição de observação passa.
select lives_ok(
  pg_temp.ins('06', '2027-04-01T18:00:00Z', null, 'scheduled', 'a3', 'a4'),
  'antes de virar turma, a aula antiga aceita atendimento sem sala'
);
update public.services set is_group_class = true where id = 'e2600000-0000-4000-8000-0000000000a3';
select lives_ok(
  $$ update public.appointments set notes = 'observação posterior' where id = pg_temp.id('06') $$,
  'atendimento antigo sem sala continua editável depois que o serviço virou turma'
);
select throws_ok(
  pg_temp.ins('07', '2027-04-01T18:00:00Z', null, 'scheduled', 'a3', 'a5'),
  '23514', 'group_requires_room', 'o serviço que virou turma passa a exigir sala nos novos'
);

-- ===========================================================================
-- Lotação da turma (Sala da turma: capacidade 2); só Agendado e Realizado contam
-- ===========================================================================
select lives_ok(pg_temp.ins('10', '2027-04-05T09:00:00Z', 'a1', 'scheduled', 'a1', 'a1'), 'aluno 1 (agendado) entra');
select lives_ok(pg_temp.ins('11', '2027-04-05T09:00:00Z', 'a1', 'cancelled', 'a1', 'a2'), 'desmarcado não conta na lotação');
select lives_ok(pg_temp.ins('12', '2027-04-05T09:00:00Z', 'a1', 'no_show', 'a1', 'a3'), 'falta não conta na lotação');
select lives_ok(pg_temp.ins('13', '2027-04-05T09:00:00Z', 'a1', 'done', 'a1', 'a4'), 'aluno 2 (realizado) entra: realizado conta');
select throws_ok(
  pg_temp.ins('14', '2027-04-05T09:00:00Z', 'a1', 'scheduled', 'a1', 'a5'),
  '23514', 'room_full', 'sala de capacidade 2 com dois alunos: o terceiro é recusado'
);
select throws_ok(
  $$ update public.appointments set status = 'scheduled' where id = pg_temp.id('11') $$,
  '23514', 'room_full', 'voltar de desmarcado para agendado revalida a lotação'
);
select throws_ok(
  pg_temp.ins('15', '2027-04-05T09:00:00Z', 'a1', 'scheduled', 'a2', 'a5'),
  '23514', 'room_full', 'atendimento de outro serviço na mesma sala também ocupa a vaga'
);
update public.appointments set status = 'cancelled' where id = pg_temp.id('13');
select lives_ok(pg_temp.ins('14', '2027-04-05T09:00:00Z', 'a1', 'scheduled', 'a1', 'a5'),
  'o aluno que desmarcou libera a vaga');

-- ===========================================================================
-- Vagas pelo painel: public.room_occupancy (perfil que lê; só os meus; sem agenda)
-- ===========================================================================
-- B: um aluno na própria sala, no mesmo horário (não pode entrar na conta de A).
insert into public.appointments (id, organization_id, patient_id, service_id, room_id,
    professional_user_id, starts_at, duration_min, charge_kind)
values ('aa260000-0000-4000-8000-0000000000b1', 'b2600000-0000-4000-8000-00000000000b',
    'f2600000-0000-4000-8000-0000000000b1', 'e2600000-0000-4000-8000-0000000000b1',
    'd2600000-0000-4000-8000-0000000000b1', '26000000-0000-4000-8000-000000000004',
    '2027-04-05T09:00:00Z', 60, 'courtesy');

set local role authenticated;
select pg_temp.act_as('01');
select is(
  (select used from public.room_occupancy('a2600000-0000-4000-8000-00000000000a',
     '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z') where room_id = 'd2600000-0000-4000-8000-0000000000a1'),
  2, 'administrador de A: a turma ocupa 2 vagas (só Agendado e Realizado contam)'
);
select is(
  (select capacity from public.room_occupancy('a2600000-0000-4000-8000-00000000000a',
     '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z') where room_id = 'd2600000-0000-4000-8000-0000000000a1'),
  2, 'a capacidade vem da sala'
);
select is(
  (select count(*)::int from public.room_occupancy('a2600000-0000-4000-8000-00000000000a',
     '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z')
    where room_id = 'd2600000-0000-4000-8000-0000000000b1'),
  0, 'a sala de B não aparece para A'
);
select is(
  (select count(*)::int from public.appointments where service_id = 'e2600000-0000-4000-8000-0000000000a1'
      and starts_at = '2027-04-05T09:00:00Z'),
  5, 'o administrador lê os 5 atendimentos da turma (2 ocupam, 3 não)'
);

-- Só os meus: o profissional dono da turma lê as linhas; o outro não lê nenhuma, mas vê a lotação.
select pg_temp.act_as('02');
select is(
  (select count(*)::int from public.appointments where service_id = 'e2600000-0000-4000-8000-0000000000a1'
      and starts_at = '2027-04-05T09:00:00Z'),
  5, 'só os meus: o profissional da turma lê a própria turma'
);
select is(
  (select used from public.room_occupancy('a2600000-0000-4000-8000-00000000000a',
     '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z') where room_id = 'd2600000-0000-4000-8000-0000000000a1'),
  2, 'só os meus: as vagas contam a turma inteira'
);
select pg_temp.act_as('03');
select is(
  (select count(*)::int from public.appointments where service_id = 'e2600000-0000-4000-8000-0000000000a1'
      and starts_at = '2027-04-05T09:00:00Z'),
  0, 'só os meus: o outro profissional não lê a turma alheia'
);
select is(
  (select used from public.room_occupancy('a2600000-0000-4000-8000-00000000000a',
     '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z') where room_id = 'd2600000-0000-4000-8000-0000000000a1'),
  2, 'só os meus: mesmo sem ler a turma, a sala aparece cheia (2 de 2)'
);

-- Sem permissão da agenda: sem vagas.
select pg_temp.act_as('06');
select throws_ok(
  $$ select * from public.room_occupancy('a2600000-0000-4000-8000-00000000000a',
       '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z') $$,
  '42501', 'forbidden', 'perfil sem agenda.view não vê a ocupação das salas'
);

-- Perfil que agenda mas não tem permissão de serviços: o gatilho ainda lê o serviço.
select pg_temp.act_as('07');
select throws_ok(
  pg_temp.ins('20', '2027-04-08T09:00:00Z'),
  '23514', 'group_requires_room', 'quem só agenda também é barrado: aula em grupo sem sala'
);
select lives_ok(
  pg_temp.ins('21', '2027-04-08T09:00:00Z', 'a2'),
  'quem só agenda marca a aula em grupo quando há sala'
);

-- Isolamento: o administrador de A não toca em B, nem passando o p_org dela.
select pg_temp.act_as('01');
select throws_ok(
  $$ select * from public.room_occupancy('b2600000-0000-4000-8000-00000000000b',
       '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z') $$,
  '42501', 'forbidden', 'room_occupancy com o p_org de B é recusado para A'
);
select is(
  (select count(*)::int from public.appointments where organization_id = 'b2600000-0000-4000-8000-00000000000b'),
  0, 'A não lê os atendimentos de B'
);
select throws_ok(
  $$ insert into public.appointments (organization_id, patient_id, service_id, room_id,
       professional_user_id, starts_at, duration_min, charge_kind)
     values ('b2600000-0000-4000-8000-00000000000b', 'f2600000-0000-4000-8000-0000000000b1',
       'e2600000-0000-4000-8000-0000000000b1', 'd2600000-0000-4000-8000-0000000000b1',
       '26000000-0000-4000-8000-000000000004', '2027-04-06T09:00:00Z', 60, 'courtesy') $$,
  '42501', null, 'A não grava aula na clínica B passando o p_org dela'
);
select throws_ok(
  $$ insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind)
     values ('a2600000-0000-4000-8000-00000000000a', 'f2600000-0000-4000-8000-0000000000a1',
       'e2600000-0000-4000-8000-0000000000b1', '26000000-0000-4000-8000-000000000002',
       '2027-04-06T09:00:00Z', 60, 'courtesy') $$,
  '23503', null, 'o gatilho não lê o serviço de B: com serviço de B e sem sala vale a chave estrangeira'
);

select pg_temp.act_as('04');
select is(
  (select used from public.room_occupancy('b2600000-0000-4000-8000-00000000000b',
     '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z') where room_id = 'd2600000-0000-4000-8000-0000000000b1'),
  1, 'administrador de B: a sala de B conta só o aluno de B'
);
select is(
  (select count(*)::int from public.room_occupancy('b2600000-0000-4000-8000-00000000000b',
     '2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z')),
  1, 'B só enxerga as salas de B'
);
reset role;

select * from finish();
rollback;
