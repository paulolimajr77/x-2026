-- Tarefa 1.42-h/l: marcações em lote (public.bulk_update_appointments) e serviço da marcação realizada.
-- Cobre: a função (assinatura, GRANT explícito só para authenticated, security invoker), as ações
-- cancel (motivo obrigatório, da própria clínica), delete (agenda.delete) e shift (hora no fuso da
-- clínica mantendo o dia, na semana da troca de hora de Lisboa; profissional; sala), o "tudo ou nada"
-- (linha de outra clínica, versão velha, não Agendada, já passada: nada muda), o alcance "só os meus",
-- perfil sem permissão, isolamento entre as clínicas A e B (inclusive passando o p_org da outra), o
-- limite de 1.000 itens, a sessão do plano que volta ao saldo (sale_balances / check_sale_usage) e o
-- serviço travado em atendimento Realizado (done_service_locked, gatilho em appointments).
-- Códigos de erro: ver docs/agentes/contrato-1.42b.md.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(70);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- As vendas semeadas aqui são "vendas antigas" (sem pack/plano); a regra do pack/plano é do 392/408.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a4120000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-412-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b4120000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-412-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-412-%';

insert into auth.users (id, email)
select ('41200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste412.local'
  from unnest(array['01','02','03','04','05','06']) as n;

insert into public.roles (id, organization_id, name) values
  ('c4120000-0000-4000-8000-000000000004', 'a4120000-0000-4000-8000-00000000000a', 'Sem excluir'),
  ('c4120000-0000-4000-8000-000000000006', 'a4120000-0000-4000-8000-00000000000a', 'Só ver');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c4120000-0000-4000-8000-000000000004', 'a4120000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c4120000-0000-4000-8000-000000000004', 'a4120000-0000-4000-8000-00000000000a', 'agenda.edit', 'team', null),
  ('c4120000-0000-4000-8000-000000000004', 'a4120000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free'),
  ('c4120000-0000-4000-8000-000000000006', 'a4120000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null);

-- 01 admin A; 02 profissional A (perfil de fábrica, só os dele); 03 profissional A com acesso total
-- (alvo das trocas); 04 vê, edita e muda a situação sem excluir; 05 admin B; 06 só vê a agenda.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('41200000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a4120000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a4120000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a4120000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Administrador(a)'),
    ('a4120000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Sem excluir'),
    ('b4120000-0000-4000-8000-00000000000b'::uuid, '05', 'health_professional', 'Administrador(a)'),
    ('a4120000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'Só ver')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f4120000-0000-4000-8000-0000000000a1', 'a4120000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f4120000-0000-4000-8000-0000000000a2', 'a4120000-0000-4000-8000-00000000000a', 'Bia Alves'),
  ('f4120000-0000-4000-8000-0000000000b1', 'b4120000-0000-4000-8000-00000000000b', 'Bruno de B');

-- a1 Fisioterapia (avulso, pacote, plano); a2 Aula (só avulso); b1 de B.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, plan_sessions_per_week) values
  ('e4120000-0000-4000-8000-0000000000a1', 'a4120000-0000-4000-8000-00000000000a', 'Fisioterapia', 60, true, true, true, 6000, 2),
  ('e4120000-0000-4000-8000-0000000000a2', 'a4120000-0000-4000-8000-00000000000a', 'Aula', 60, true, false, false, 3000, null),
  ('e4120000-0000-4000-8000-0000000000b1', 'b4120000-0000-4000-8000-00000000000b', 'Serviço de B', 60, true, false, false, 4000, null);

insert into public.rooms (id, organization_id, name, capacity) values
  ('d4120000-0000-4000-8000-0000000000a1', 'a4120000-0000-4000-8000-00000000000a', 'Sala 1', 1),
  ('d4120000-0000-4000-8000-0000000000b1', 'b4120000-0000-4000-8000-00000000000b', 'Sala de B', 4);

-- Planos: S1 (8 sessões, cobre a semana da troca de hora de Lisboa); S2 (4 sessões, para o saldo).
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity, plan_months,
    period_start, period_end, full_price_cents, discount_cents, total_cents, unit_price_cents,
    payment_mode, sold_on, client_request_id) values
  ('5a412000-0000-4000-8000-0000000000c1', 'a4120000-0000-4000-8000-00000000000a', 'f4120000-0000-4000-8000-0000000000a1',
   'e4120000-0000-4000-8000-0000000000a1', 'plan', 8, 1, current_date - 1, '2027-04-30', 8000, 0, 8000, 1000,
   'upfront', current_date, gen_random_uuid()),
  ('5a412000-0000-4000-8000-0000000000c2', 'a4120000-0000-4000-8000-00000000000a', 'f4120000-0000-4000-8000-0000000000a2',
   'e4120000-0000-4000-8000-0000000000a1', 'plan', 4, 1, current_date - 1, current_date + 90, 4000, 0, 4000, 1000,
   'upfront', current_date, gen_random_uuid());

-- ---------------------------------------------------------------------------
-- Ajudantes (nenhum aproveitável em outro teste: cada .test.sql é autocontido; molde: 394)
-- ---------------------------------------------------------------------------
create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '41200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;

create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('aa412000-0000-4000-8000-' || substr(md5('412' || p), 1, 12))::uuid
$$;

-- Atendimento da clínica A: id de nome legível; p_days a partir de agora (ou p_at, hora exata).
create function pg_temp.mk(p_id text, p_days numeric, p_pro text default '02', p_kind text default 'single',
    p_sale text default null, p_status text default 'scheduled', p_patient text default 'a1',
    p_service text default 'a1', p_at timestamptz default null)
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
      starts_at, duration_min, status, charge_kind, price_cents, price_note, sale_id, created_at)
  values (pg_temp.id(p_id), 'a4120000-0000-4000-8000-00000000000a',
      ('f4120000-0000-4000-8000-0000000000' || p_patient)::uuid,
      ('e4120000-0000-4000-8000-0000000000' || p_service)::uuid,
      ('41200000-0000-4000-8000-0000000000' || p_pro)::uuid,
      coalesce(p_at, now() + make_interval(secs => round(p_days * 86400)::integer)), 60, p_status, p_kind,
      case when p_kind = 'single' then 6000 end, case when p_kind = 'single' then 'Teste de preço' end,
      case when p_sale is not null then ('5a412000-0000-4000-8000-0000000000' || p_sale)::uuid end,
      now() - interval '3 days')
$$;

-- Lista de p_items como o app monta: {id, seen_updated_at}; os nomes de p_stale vão com versão velha.
-- definer: lê a versão real mesmo de linha que o perfil do teste não enxerga.
create function pg_temp.items(p_names text[], p_stale text[] default '{}') returns jsonb
language sql security definer as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', pg_temp.id(n.name),
      'seen_updated_at', case when n.name = any (p_stale) then '2000-01-01T00:00:00Z'::timestamptz
                              else coalesce(a.updated_at, now()) end) order by n.ord), '[]'::jsonb)
    from unnest(p_names) with ordinality as n(name, ord)
    left join public.appointments a on a.id = pg_temp.id(n.name)
$$;

-- Comando da chamada (texto, para ir dentro de lives_ok/throws_like/q sem abortar o arquivo).
create function pg_temp.call(p_items jsonb, p_action text, p_reason uuid default null, p_time text default null,
    p_pro text default null, p_room uuid default null, p_org uuid default 'a4120000-0000-4000-8000-00000000000a')
returns text language sql as $$
  select format('select public.bulk_update_appointments(%L::uuid, %L::jsonb, %L, %L::uuid, null, %L, %L::uuid, %L::uuid)',
    p_org, p_items, p_action, p_reason, p_time,
    case when p_pro is not null then '41200000-0000-4000-8000-0000000000' || p_pro end, p_room)
$$;

-- Motivo "Outro" da lista de cada clínica (definer: a RLS esconde a lista da outra).
create function pg_temp.reason(p_org text default 'a') returns uuid language sql security definer as $$
  select id from public.appointment_status_reasons
   where organization_id = (p_org || '4120000-0000-4000-8000-00000000000' || p_org)::uuid and label = 'Outro'
$$;

-- Roda uma consulta de um valor só como texto; o erro volta como 'ERR <sqlstate> <mensagem>'.
create function pg_temp.q(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return coalesce(v, 'NULL');
exception when others then
  return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;

-- Coluna de um atendimento (definer: lê mesmo o que o perfil do teste não enxerga).
create function pg_temp.col(p text, p_col text) returns text language plpgsql security definer as $$
declare v text;
begin
  execute format('select %I::text from public.appointments where id = %L', p_col, pg_temp.id(p)) into v;
  return coalesce(v, 'NULL');
end $$;

-- Foto de todos os atendimentos (id, situação, hora, profissional, sala, versão): igual antes e depois = nada mudou.
create function pg_temp.snap() returns text language sql security definer as $$
  select md5(coalesce(string_agg(concat_ws('|', a.id, a.status, a.starts_at, a.professional_user_id,
      a.room_id, a.service_id, a.updated_at), ';' order by a.id), ''))
    from public.appointments a
$$;
create function pg_temp.keep() returns void language plpgsql as $$
begin perform set_config('t412.snap', pg_temp.snap(), true); end $$;

grant execute on function pg_temp.act_as(text), pg_temp.id(text),
  pg_temp.mk(text, numeric, text, text, text, text, text, text, timestamptz),
  pg_temp.items(text[], text[]),
  pg_temp.call(jsonb, text, uuid, text, text, uuid, uuid), pg_temp.reason(text), pg_temp.q(text),
  pg_temp.col(text, text), pg_temp.snap(), pg_temp.keep() to authenticated;

-- ---------------------------------------------------------------------------
-- Atendimentos (como postgres). Todos Agendados e futuros, salvo onde dito.
-- ---------------------------------------------------------------------------
select pg_temp.mk('c1', 10); select pg_temp.mk('c2', 11); select pg_temp.mk('c3', 12);   -- cancelar
select pg_temp.mk('t1', 13); select pg_temp.mk('t2', 14);                                -- tudo ou nada
select pg_temp.mk('m1', 15); select pg_temp.mk('m2', 16);                                -- do profissional 02
select pg_temp.mk('n1', 15, '03'); select pg_temp.mk('n2', 16, '03');                    -- do profissional 03
select pg_temp.mk('s1', 17); select pg_temp.mk('s2', 18);                                -- perfis sem permissão
select pg_temp.mk('x1', 19); select pg_temp.mk('x2', 19);                                -- excluir
select pg_temp.mk('h1', 20); select pg_temp.mk('h2', 21); select pg_temp.mk('h3', 22);   -- trocas
select pg_temp.mk('d1', -3, p_status => 'done');                                         -- realizado
select pg_temp.mk('p1', -2);                                                             -- Agendado que já passou
-- Plano S1, semana da troca de hora de Lisboa (28/03/2027, 01:00 UTC): 26/03 é UTC+0, 29/03 é UTC+1.
select pg_temp.mk('q1', 0, '02', 'plan', 'c1', p_at => timestamp '2027-03-26 10:00' at time zone 'Europe/Lisbon');
select pg_temp.mk('q2', 0, '02', 'plan', 'c1', p_at => timestamp '2027-03-29 10:00' at time zone 'Europe/Lisbon');
select pg_temp.mk('q3', 0, '02', 'plan', 'c1', p_at => timestamp '2027-03-29 00:30' at time zone 'Europe/Lisbon');
-- A menos de 24 h (trocar a hora cai na regra de remarcação da 1.34) e dia da mudança de relógio.
select pg_temp.mk('w1', 0.08);
select pg_temp.mk('w2', 0.09);
select pg_temp.mk('z1', 0, p_at => timestamp '2027-03-28 10:00' at time zone 'Europe/Lisbon');
-- Plano S2 (4 sessões, 3 marcadas) para o saldo.
select pg_temp.mk('r1', 25, '02', 'plan', 'c2', p_patient => 'a2');
select pg_temp.mk('r2', 26, '02', 'plan', 'c2', p_patient => 'a2');
select pg_temp.mk('r3', 27, '02', 'plan', 'c2', p_patient => 'a2');
-- Clínica B.
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents, price_note, created_at)
values ('aa412000-0000-4000-8000-0000000000bb', 'b4120000-0000-4000-8000-00000000000b',
    'f4120000-0000-4000-8000-0000000000b1', 'e4120000-0000-4000-8000-0000000000b1',
    '41200000-0000-4000-8000-000000000005', now() + interval '10 days', 60, 'single', 4000,
    'Teste de preço', now() - interval '3 days');

select pg_temp.act_as('01');
set local role authenticated;

-- ===========================================================================
-- A função e o GRANT
-- ===========================================================================
select is(
  pg_temp.q($$ select (to_regprocedure('public.bulk_update_appointments(uuid, jsonb, text, uuid, text, text, uuid, uuid)') is not null)::text $$),
  'true', 'bulk_update_appointments(uuid, jsonb, text, uuid, text, text, uuid, uuid) existe');
select is(
  pg_temp.q($$ select (p.prosecdef = false)::text from pg_proc p where p.oid = to_regprocedure('public.bulk_update_appointments(uuid, jsonb, text, uuid, text, text, uuid, uuid)') $$),
  'true', 'é security invoker (a RLS de cada perfil vale)');
select is(
  pg_temp.q($$ select coalesce(has_function_privilege('authenticated', to_regprocedure('public.bulk_update_appointments(uuid, jsonb, text, uuid, text, text, uuid, uuid)')::oid, 'execute'), false)::text $$),
  'true', 'GRANT execute para authenticated');
select is(
  pg_temp.q($$ select (to_regprocedure('public.bulk_update_appointments(uuid, jsonb, text, uuid, text, text, uuid, uuid)') is not null
      and not has_function_privilege('anon', to_regprocedure('public.bulk_update_appointments(uuid, jsonb, text, uuid, text, text, uuid, uuid)')::oid, 'execute'))::text $$),
  'true', 'anon não executa');

-- ===========================================================================
-- Desmarcar (cancel)
-- ===========================================================================
select lives_ok(pg_temp.call(pg_temp.items(array['c1', 'c2']), 'cancel', pg_temp.reason()),
  'administrador desmarca 2 marcações com motivo');
select is(pg_temp.col('c1', 'status') || ',' || pg_temp.col('c2', 'status'), 'cancelled,cancelled',
  'as duas ficaram Desmarcadas');
select is(
  (select count(*)::text from public.appointments a
    where a.id in (pg_temp.id('c1'), pg_temp.id('c2')) and a.status_reason_id = pg_temp.reason() and a.late_cancel = false),
  '2', 'o motivo escolhido foi gravado nas duas e nenhuma perde a sessão (clínica desmarcou, 12 dias antes)');
select is(pg_temp.col('c3', 'status'), 'scheduled', 'a que não estava na lista não mudou');
select throws_like(pg_temp.call(pg_temp.items(array['c3']), 'cancel', null), '%status_reason_required%',
  'Desmarcar sem motivo recusa (regra da 1.27)');
select throws_like(pg_temp.call(pg_temp.items(array['c3']), 'cancel', pg_temp.reason('b')), '%status_reason_invalid%',
  'motivo da lista de outra clínica recusado');
select is(pg_temp.col('c3', 'status'), 'scheduled', 'c3 segue Agendada depois das duas recusas');

-- ===========================================================================
-- Tudo ou nada (nada muda quando uma linha não vale)
-- ===========================================================================
do $$ begin perform pg_temp.keep(); end $$;
select throws_like(pg_temp.call(pg_temp.items(array['t1']) || jsonb_build_array(jsonb_build_object(
    'id', 'aa412000-0000-4000-8000-0000000000bb', 'seen_updated_at', now())), 'cancel', pg_temp.reason()),
  '%appointment_not_found%', 'uma linha de outra clínica na lista: recusa a lista toda');
select throws_like(pg_temp.call(pg_temp.items(array['t1', 't2'], array['t2']), 'cancel', pg_temp.reason()),
  '%appointment_changed%', 'uma linha com versão velha: appointment_changed');
select throws_like(pg_temp.call(pg_temp.items(array['t1', 'd1']), 'cancel', pg_temp.reason()),
  '%bulk_not_scheduled%', 'uma linha Realizada: bulk_not_scheduled');
select throws_like(pg_temp.call(pg_temp.items(array['t1', 'p1']), 'cancel', pg_temp.reason()),
  '%bulk_not_scheduled%', 'uma linha Agendada que já passou: bulk_not_scheduled');
select throws_like(pg_temp.call(pg_temp.items(array['t1', 'c1']), 'delete'),
  '%bulk_not_scheduled%', 'uma linha já Desmarcada (excluir): bulk_not_scheduled');
select throws_like(pg_temp.call(pg_temp.items(array['t1', 'd1']), 'shift', null, '09:00'),
  '%bulk_not_scheduled%', 'uma linha Realizada (trocar hora): bulk_not_scheduled');
select is(pg_temp.snap(), current_setting('t412.snap'), 'depois de todas as recusas nenhuma marcação mudou');
select is(pg_temp.col('t1', 'status') || ',' || pg_temp.col('t2', 'status'), 'scheduled,scheduled',
  'as marcações válidas da lista seguem Agendadas');

-- ===========================================================================
-- Isolamento entre as clínicas A e B
-- ===========================================================================
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['t1']), 'cancel', pg_temp.reason(), p_org => 'b4120000-0000-4000-8000-00000000000b')),
  'ERR .*(forbidden|appointment_not_found)', 'administrador de A passando o p_org de B com marcação de A: recusa');
select matches(pg_temp.q(pg_temp.call(jsonb_build_array(jsonb_build_object('id', 'aa412000-0000-4000-8000-0000000000bb', 'seen_updated_at', now())),
    'delete', p_org => 'b4120000-0000-4000-8000-00000000000b')),
  'ERR .*(forbidden|appointment_not_found)', 'administrador de A passando o p_org de B com marcação de B: recusa');
select pg_temp.act_as('05');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['t1']), 'cancel', pg_temp.reason('b'))),
  'ERR .*(forbidden|appointment_not_found)', 'administrador de B passando o p_org de A com marcação de A: recusa');
select lives_ok(
  pg_temp.call(jsonb_build_array(jsonb_build_object('id', 'aa412000-0000-4000-8000-0000000000bb', 'seen_updated_at',
      (select a.updated_at from public.appointments a where a.id = 'aa412000-0000-4000-8000-0000000000bb'))),
    'cancel', pg_temp.reason('b'), p_org => 'b4120000-0000-4000-8000-00000000000b'),
  'administrador de B desmarca a marcação da própria clínica');
select is(pg_temp.col('t1', 'status') || ',' || pg_temp.col('t2', 'status'), 'scheduled,scheduled',
  'as marcações de A seguem como estavam depois das chamadas de B');
select pg_temp.act_as('01');

-- ===========================================================================
-- Só os meus (profissional 02, agenda "só as minhas")
-- ===========================================================================
select pg_temp.act_as('02');
do $$ begin perform pg_temp.keep(); end $$;
select throws_like(pg_temp.call(pg_temp.items(array['n1']), 'cancel', pg_temp.reason()),
  '%appointment_not_found%', 'só os meus: desmarcar marcação de outro profissional recusa');
select throws_like(pg_temp.call(pg_temp.items(array['m1', 'n1']), 'cancel', pg_temp.reason()),
  '%appointment_not_found%', 'só os meus: lista com a minha e a de outro recusa a lista toda');
select throws_like(pg_temp.call(pg_temp.items(array['n2']), 'delete'),
  '%appointment_not_found%', 'só os meus: excluir marcação de outro profissional recusa');
select throws_like(pg_temp.call(pg_temp.items(array['n1']), 'shift', null, '09:00'),
  '%appointment_not_found%', 'só os meus: mudar a hora da marcação de outro profissional recusa');
select is(pg_temp.snap(), current_setting('t412.snap'), 'só os meus: nada mudou nas recusas');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['m2']), 'shift', null, null, '03')),
  '^ERR 42501', 'só os meus: passar a minha marcação a outro profissional recusa (42501)');
select lives_ok(pg_temp.call(pg_temp.items(array['m1']), 'cancel', pg_temp.reason()),
  'só os meus: desmarcar a minha funciona');
select is(pg_temp.col('m1', 'status') || ',' || pg_temp.col('n1', 'status'), 'cancelled,scheduled',
  'só a minha foi desmarcada');
select lives_ok(pg_temp.call(pg_temp.items(array['m2']), 'delete'), 'só os meus: excluir a minha funciona (agenda.delete: só as minhas)');
select is(pg_temp.col('m2', 'id'), 'NULL', 'a minha excluída sumiu');
select pg_temp.act_as('01');

-- ===========================================================================
-- Perfil sem a permissão (lê a linha, mas não tem agenda.delete / não lê o que tentou mudar)
-- ===========================================================================
select pg_temp.act_as('04');
select is(pg_temp.q($$ select a.status from public.appointments a where a.id = $$ || quote_literal(pg_temp.id('s1'))),
  'scheduled', 'o perfil sem excluir lê a linha (a recusa abaixo não é por ela estar invisível)');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['s1']), 'delete')),
  'ERR .*(forbidden|appointment_not_found)', 'sem agenda.delete: excluir recusa');
select is(pg_temp.col('s1', 'status'), 'scheduled', 'a marcação continua lá');
select lives_ok(pg_temp.call(pg_temp.items(array['s1']), 'cancel', pg_temp.reason()),
  'o mesmo perfil desmarca (agenda.change_status): a permissão certa passa');
select pg_temp.act_as('06');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['s2']), 'cancel', pg_temp.reason())),
  'ERR .*(forbidden|appointment_not_found)', 'só vê a agenda: desmarcar recusa');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['s2']), 'shift', null, '09:00')),
  'ERR .*(forbidden|appointment_not_found)', 'só vê a agenda: trocar a hora recusa');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['s2']), 'delete')),
  'ERR .*(forbidden|appointment_not_found)', 'só vê a agenda: excluir recusa');
select is(pg_temp.col('s2', 'status'), 'scheduled', 's2 continua Agendada');
select pg_temp.act_as('01');

-- ===========================================================================
-- Excluir
-- ===========================================================================
select lives_ok(pg_temp.call(pg_temp.items(array['x1', 'x2']), 'delete'), 'administrador exclui 2 marcações');
select is(
  (select count(*)::text from public.appointments a where a.id in (pg_temp.id('x1'), pg_temp.id('x2'))),
  '0', 'as duas foram excluídas');

-- ===========================================================================
-- Trocar hora, profissional e sala (shift)
-- ===========================================================================
-- Semana da troca de hora de Lisboa: 10:00 locais antes (UTC+0) e depois (UTC+1); 00:30 local do dia 29
-- ainda é dia 28 em UTC. Mantém o dia local e põe 15:30 locais.
select lives_ok(pg_temp.call(pg_temp.items(array['q1', 'q2', 'q3']), 'shift', null, '15:30'),
  'trocar a hora de 3 sessões do plano, na semana da troca de hora');
select is(
  (select string_agg(to_char(a.starts_at at time zone 'Europe/Lisbon', 'YYYY-MM-DD HH24:MI'), ',' order by a.starts_at)
     from public.appointments a where a.id in (pg_temp.id('q1'), pg_temp.id('q2'), pg_temp.id('q3'))),
  '2027-03-26 15:30,2027-03-29 15:30,2027-03-29 15:30', 'a hora é a do fuso da clínica e o dia local ficou o mesmo (inclusive o de 00:30)');
select is(
  (select string_agg(to_char(a.starts_at at time zone 'UTC', 'HH24:MI'), ',' order by a.starts_at)
     from public.appointments a where a.id in (pg_temp.id('q1'), pg_temp.id('q2'), pg_temp.id('q3'))),
  '15:30,14:30,14:30', 'em UTC: 15:30 antes da troca e 14:30 depois (a hora local é que se mantém)');
select is(pg_temp.col('q1', 'professional_user_id'), '41200000-0000-4000-8000-000000000002', 'trocar só a hora não mexe no profissional');

select lives_ok(pg_temp.call(pg_temp.items(array['h1']), 'shift', null, null, '03'),
  'trocar só o profissional');
select is(pg_temp.col('h1', 'professional_user_id'), '41200000-0000-4000-8000-000000000003', 'o profissional mudou para o 03');
select lives_ok(pg_temp.call(pg_temp.items(array['h2']), 'shift', null, null, null, 'd4120000-0000-4000-8000-0000000000a1'),
  'trocar só a sala');
select is(pg_temp.col('h2', 'room_id'), 'd4120000-0000-4000-8000-0000000000a1', 'a sala mudou');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['h3']), 'shift', null, null, '01')),
  'ERR .*invalid_professional', 'profissional que não é profissional de saúde da clínica: recusa');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['h3']), 'shift', null, null, '05')),
  'ERR .*invalid_professional', 'profissional de outra clínica: recusa');
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['h3']), 'shift', null, null, null, 'd4120000-0000-4000-8000-0000000000b1')),
  '^ERR 23503', 'sala de outra clínica: recusa (chave estrangeira)');
select is(pg_temp.col('h3', 'professional_user_id') || ',' || coalesce(pg_temp.col('h3', 'room_id'), 'x'),
  '41200000-0000-4000-8000-000000000002,NULL', 'h3 não mudou');

-- ===========================================================================
-- Sessão de plano desmarcada ou excluída volta ao saldo
-- ===========================================================================
select is(
  (select b.consumed::text || ',' || b.scheduled || ',' || b.remaining || ',' || b.unscheduled
     from public.sale_balances('a4120000-0000-4000-8000-00000000000a', array['5a412000-0000-4000-8000-0000000000c2']::uuid[]) b),
  '0,3,4,1', 'saldo do plano S2 antes (usadas, agendadas, restam, a marcar): 3 agendadas, 1 a marcar');
select lives_ok(pg_temp.call(pg_temp.items(array['r1', 'r2']), 'cancel', pg_temp.reason()), 'desmarca 2 sessões do plano em lote');
select is(
  (select b.consumed::text || ',' || b.scheduled || ',' || b.remaining || ',' || b.unscheduled
     from public.sale_balances('a4120000-0000-4000-8000-00000000000a', array['5a412000-0000-4000-8000-0000000000c2']::uuid[]) b),
  '0,1,4,3', 'saldo depois de desmarcar: 1 agendada, 3 a marcar (as 2 sessões voltaram ao saldo)');
select lives_ok(pg_temp.call(pg_temp.items(array['r3']), 'delete'), 'exclui a última sessão marcada do plano');
select is(
  (select b.consumed::text || ',' || b.scheduled || ',' || b.remaining || ',' || b.unscheduled
     from public.sale_balances('a4120000-0000-4000-8000-00000000000a', array['5a412000-0000-4000-8000-0000000000c2']::uuid[]) b),
  '0,0,4,4', 'saldo depois de excluir: nada agendado, 4 a marcar');

-- ===========================================================================
-- Limite de itens
-- ===========================================================================
select throws_like(
  $$ select public.bulk_update_appointments('a4120000-0000-4000-8000-00000000000a'::uuid,
       (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'seen_updated_at', now())) from generate_series(1, 1001)),
       'delete', null, null, null, null, null) $$,
  '%too_many_items%', '1.001 itens: too_many_items');
select doesnt_match(
  pg_temp.q($$ select public.bulk_update_appointments('a4120000-0000-4000-8000-00000000000a'::uuid,
       (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'seen_updated_at', now())) from generate_series(1, 1000)),
       'delete', null, null, null, null, null)::text $$),
  'too_many_items', '1.000 itens passam do limite (a recusa aqui é de outro motivo: marcações que não existem)');
select matches(
  pg_temp.q($$ select public.bulk_update_appointments('a4120000-0000-4000-8000-00000000000a'::uuid,
       (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'seen_updated_at', now())) from generate_series(1, 1000)),
       'delete', null, null, null, null, null)::text $$),
  'ERR .*appointment_not_found', 'e essa lista de 1.000 inexistentes recusa por appointment_not_found');

-- ===========================================================================
-- Realizado não troca de serviço (gatilho em appointments, vale para qualquer perfil e caminho)
-- ===========================================================================
select throws_like(
  format('update public.appointments set service_id = %L where id = %L',
    'e4120000-0000-4000-8000-0000000000a2', pg_temp.id('d1')),
  '%done_service_locked%', 'atendimento Realizado: trocar o serviço é recusado pelo banco (administrador)');
select is(pg_temp.col('d1', 'service_id'), 'e4120000-0000-4000-8000-0000000000a1', 'o serviço do Realizado não mudou');

-- ===========================================================================
-- Regras provisórias do lote que não tinham teste (dono, 10/12)
-- ===========================================================================
-- Trocar a hora a menos de 24 h: o banco recusa (regra de remarcação da 1.34) e nada muda.
select matches(pg_temp.q(pg_temp.call(pg_temp.items(array['w1', 'w2']), 'shift', null, '15:30')), 'late_reschedule_needs_choice',
  'trocar a hora de marcações dentro do prazo de desmarcar da clínica (padrão 24 h) é recusado pela regra da 1.34');
select is(
  (select count(*)::int from public.appointments a where a.id in (pg_temp.id('w1'), pg_temp.id('w2'))
      and a.starts_at > now() and a.starts_at < now() + interval '24 hours'),
  2, 'as duas continuam no horário de antes (tudo ou nada)');
-- Hora que não existe na mudança de relógio (01:30 em 28/03/2027, Lisboa): vai para a hora seguinte.
select lives_ok(pg_temp.call(pg_temp.items(array['z1']), 'shift', null, '01:30'),
  'trocar para 01:30 no dia em que o relógio adianta (hora inexistente) não dá erro');
select is(
  (select to_char(a.starts_at at time zone 'Europe/Lisbon', 'YYYY-MM-DD HH24:MI') from public.appointments a where a.id = pg_temp.id('z1')),
  '2027-03-28 02:30', 'a hora inexistente 01:30 virou 02:30 locais (a hora seguinte)');

select * from finish();
rollback;
