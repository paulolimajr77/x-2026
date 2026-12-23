-- Excluir atendimento Realizado exige motivo (tarefa 1.47, PR B): public.delete_appointment
-- (p_org, p_appointment_id, p_seen_updated_at, p_reason) e o gatilho appointments_aa_done_reason.
-- Cobre: Realizada apagada direto ou pela função sem motivo (ou com menos de 5 letras) é recusada
-- (reason_required); com motivo válido apaga, devolve true e o motivo vai no registro de atividades
-- (metadata.note); Agendada e Desmarcada seguem apagando sem motivo; sem agenda.delete, de outra
-- clínica ou com updated_at velho a função devolve false e nada some; cobrança paga continua
-- recusando; dono do banco e cascata de clínica passam; o motivo não vaza para a exclusão seguinte.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(30);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
alter table public.sales disable trigger sales_check_pack;

-- Quem muda para Falta ou Desmarcado sem motivo recebe "Outro" (não é o assunto deste teste).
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
  ('a4200000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-420-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b4200000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-420-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-420-%';

insert into auth.users (id, email)
select ('42000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste420.local'
  from unnest(array['01','02','04','07']) as n;

insert into public.roles (id, organization_id, name) values
  ('c4200000-0000-4000-8000-000000000004', 'a4200000-0000-4000-8000-00000000000a', 'Só vê agenda');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c4200000-0000-4000-8000-000000000004', 'a4200000-0000-4000-8000-00000000000a', 'agenda.view', 'team');

-- 01 admin A (apaga) · 02 profissional A · 04 só vê a agenda (não apaga) · 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('42000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a4200000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a4200000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a4200000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Só vê agenda'),
    ('b4200000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f4200000-0000-4000-8000-0000000000a1', 'a4200000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f4200000-0000-4000-8000-0000000000b1', 'b4200000-0000-4000-8000-00000000000b', 'Paciente de B');
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e4200000-0000-4000-8000-0000000000a1', 'a4200000-0000-4000-8000-00000000000a', 'Fisioterapia', 60,
   true, false, false, 25000),
  ('e4200000-0000-4000-8000-0000000000b1', 'b4200000-0000-4000-8000-00000000000b', 'Serviço de B', 60,
   true, false, false, 4000);

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '42000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '4200000-0000-4000-8000-00000000000' || p)::uuid
$$;
create function pg_temp.appt(p text) returns uuid language sql immutable as $$
  select ('aa420000-0000-4000-8000-0000000000' || p)::uuid
$$;
-- INSERT de um atendimento de A (dia p_day de março/2027, às 10h).
create function pg_temp.mk(p_id text, p_day int, p_status text default 'scheduled')
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
      starts_at, duration_min, charge_kind, price_cents, status, price_note)
  values (pg_temp.appt(p_id), pg_temp.org('a'), 'f4200000-0000-4000-8000-0000000000a1',
      'e4200000-0000-4000-8000-0000000000a1', '42000000-0000-4000-8000-000000000002',
      make_timestamptz(2027, 3, p_day, 10, 0, 0, 'UTC'), 60, 'single', 25000, p_status, 'Teste de preço')
$$;
-- updated_at atual do atendimento, lido como dono (a função recebe o valor que a tela viu).
create function pg_temp.seen(p text) returns timestamptz language sql security definer as $$
  select updated_at from public.appointments where id = pg_temp.appt(p)
$$;
-- Uma célula de texto de uma consulta; erro (função que não existe) vira texto: a asserção falha sozinha.
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
-- Chama a função de exclusão com o updated_at visto agora e devolve o resultado como texto.
create function pg_temp.del(p_org text, p_id text, p_reason text) returns text language sql as $$
  select pg_temp.val(format('select public.delete_appointment(%L, %L, %L, %L)::text',
    pg_temp.org(p_org), pg_temp.appt(p_id), pg_temp.seen(p_id), p_reason))
$$;
grant execute on function pg_temp.act_as(text), pg_temp.org(text), pg_temp.appt(text),
  pg_temp.mk(text, int, text), pg_temp.seen(text), pg_temp.val(text), pg_temp.del(text, text, text)
  to authenticated, service_role;

-- done: 10 20 21 22 23 24 · scheduled: 30 31 · cancelled: 32 · pago: 40.
select pg_temp.mk('10', 1, 'done');
select pg_temp.mk('20', 2, 'done');
select pg_temp.mk('21', 3, 'done');
select pg_temp.mk('22', 4, 'done');
select pg_temp.mk('23', 5, 'done');
select pg_temp.mk('24', 8, 'done');
select pg_temp.mk('30', 10);
select pg_temp.mk('31', 11);
select pg_temp.mk('32', 12, 'cancelled');
select pg_temp.mk('40', 15, 'done');
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents, status, price_note)
values ('aa420000-0000-4000-8000-0000000000b1', pg_temp.org('b'), 'f4200000-0000-4000-8000-0000000000b1',
    'e4200000-0000-4000-8000-0000000000b1', '42000000-0000-4000-8000-000000000007',
    '2027-03-16T10:00:00Z', 60, 'single', 4000, 'done', 'Teste de preço');

-- ---------------------------------------------------------------------------
-- Estrutura e privilégios
-- ---------------------------------------------------------------------------
select has_trigger('public', 'appointments', 'appointments_aa_done_reason',
  'o gatilho do motivo da exclusão existe');
select has_function('public', 'delete_appointment', array['uuid', 'uuid', 'timestamptz', 'text'],
  'existe delete_appointment(p_org, p_appointment_id, p_seen_updated_at, p_reason)');
select is(pg_temp.val($$ select (
      has_function_privilege('authenticated', 'public.delete_appointment(uuid, uuid, timestamptz, text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.delete_appointment(uuid, uuid, timestamptz, text)', 'EXECUTE'))::text $$),
  'true', 'authenticated executa a exclusão; anon não');
select is(pg_temp.val($$ select (not prosecdef)::text from pg_proc
    where oid = 'public.delete_appointment(uuid, uuid, timestamptz, text)'::regprocedure $$),
  'true', 'a função roda como o usuário (security invoker): a regra de agenda.delete continua decidindo');

-- ---------------------------------------------------------------------------
-- Administrador de A (tem agenda.delete)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
set local role authenticated;

select throws_ok(
  $$ delete from public.appointments where id = pg_temp.appt('10') $$,
  '23514', 'reason_required', 'Realizada apagada direto na tabela, sem motivo: recusada');
select throws_ok(
  $$ select public.delete_appointment(pg_temp.org('a'), pg_temp.appt('10'), pg_temp.seen('10'), null) $$,
  '23514', 'reason_required', 'pela função, sem motivo: recusada');
select throws_ok(
  $$ select public.delete_appointment(pg_temp.org('a'), pg_temp.appt('10'), pg_temp.seen('10'), 'abcd') $$,
  '23514', 'reason_required', 'pela função, com motivo de 4 letras: recusada');
select throws_ok(
  $$ select public.delete_appointment(pg_temp.org('a'), pg_temp.appt('10'), pg_temp.seen('10'), '   abc   ') $$,
  '23514', 'reason_required', 'espaços em volta não contam para as 5 letras');
select is(pg_temp.val($$ select count(*)::text from public.appointments where id = pg_temp.appt('10') $$), '1',
  'as recusas não apagaram nada');

select is(pg_temp.del('a', '10', '  Lançado por engano  '), 'true',
  'com motivo válido a função apaga e devolve true');
select is(pg_temp.val($$ select count(*)::text from public.appointments where id = pg_temp.appt('10') $$), '0',
  'e o atendimento realmente sumiu');

-- O motivo não vaza para a exclusão seguinte da mesma transação.
select throws_ok(
  $$ delete from public.appointments where id = pg_temp.appt('20') $$,
  '23514', 'reason_required', 'logo depois, apagar outra Realizada direto continua pedindo motivo');

-- Agendada e Desmarcada seguem apagando sem motivo.
select lives_ok(
  $$ delete from public.appointments where id = pg_temp.appt('30') $$,
  'Agendada apagada direto, sem motivo: continua funcionando');
select is(pg_temp.del('a', '31', null), 'true', 'Agendada pela função com motivo nulo: apaga');
select lives_ok(
  $$ delete from public.appointments where id = pg_temp.appt('32') $$,
  'Desmarcada apagada direto, sem motivo: continua funcionando');
select is(pg_temp.val($$ select count(*)::text from public.appointments
    where id in (pg_temp.appt('30'), pg_temp.appt('31'), pg_temp.appt('32')) $$), '0',
  'as três sumiram');

-- updated_at velho: nada apaga, devolve false.
select is(pg_temp.val(format('select public.delete_appointment(%L, %L, %L, %L)::text',
    pg_temp.org('a'), pg_temp.appt('21'), pg_temp.seen('21') - interval '1 second', 'Motivo válido')),
  'false', 'updated_at que a tela viu já mudou: devolve false');
select is(pg_temp.val($$ select count(*)::text from public.appointments where id = pg_temp.appt('21') $$), '1',
  'e a Realizada continua lá');

-- Cobrança paga continua recusando, mesmo com motivo.
select public.mark_entry_paid(pg_temp.org('a'),
  (select id from public.finance_entries where appointment_id = pg_temp.appt('40')), now(), null);
select throws_ok(
  $$ select public.delete_appointment(pg_temp.org('a'), pg_temp.appt('40'), pg_temp.seen('40'), 'Motivo válido') $$,
  '23514', 'charge_already_paid', 'Realizada com cobrança paga: continua recusando, com motivo e tudo');

-- ---------------------------------------------------------------------------
-- Sem agenda.delete, e outra clínica: false, nada some
-- ---------------------------------------------------------------------------
select pg_temp.act_as('04');
select is(pg_temp.val($$ select count(*)::text from public.appointments where id = pg_temp.appt('22') $$), '1',
  'quem só vê a agenda enxerga a Realizada (a recusa abaixo não é por não enxergar)');
select is(pg_temp.del('a', '22', 'Motivo válido'), 'false', 'sem agenda.delete: devolve false');
select is(pg_temp.val($$ select count(*)::text from public.appointments where id = pg_temp.appt('22') $$), '1',
  'e nada foi apagado');

select pg_temp.act_as('07');
select is(pg_temp.del('a', '23', 'Motivo válido'), 'false', 'administrador de B com o p_org de A: false');
select is(pg_temp.del('b', '23', 'Motivo válido'), 'false', 'administrador de B com o p_org de B e o id de A: false');
select is(pg_temp.val($$ select count(*)::text from public.appointments where organization_id = pg_temp.org('b') $$),
  '1', 'B só enxerga a marcação dela, que continua lá');
reset role;
select is(pg_temp.val($$ select count(*)::text from public.appointments where id = pg_temp.appt('23') $$), '1',
  'a Realizada de A continua lá');

-- ---------------------------------------------------------------------------
-- Registro de atividades: o motivo vai junto da exclusão
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select concat_ws('|', l.actor_user_id, l.metadata ->> 'note', l.organization_id)
    from app.audit_log l
   where l.entity = 'public.appointments' and l.action = 'delete'
     and l.entity_id = pg_temp.appt('10')::text $$),
  '42000000-0000-4000-8000-000000000001|Lançado por engano|a4200000-0000-4000-8000-00000000000a',
  'o registro da exclusão guarda o motivo (sem os espaços) e quem excluiu');

-- ---------------------------------------------------------------------------
-- Dono do banco e cascata de clínica passam
-- ---------------------------------------------------------------------------
select lives_ok($$ delete from public.appointments where id = pg_temp.appt('24') $$,
  'como dono do banco (postgres) a Realizada apaga sem motivo');
select lives_ok($$ delete from public.organizations where id = pg_temp.org('b') $$,
  'apagar a clínica B (cascata) leva a Realizada dela sem pedir motivo');
select is(pg_temp.val($$ select count(*)::text from public.appointments where organization_id = pg_temp.org('b') $$), '0',
  'e a Realizada de B sumiu junto');

select * from finish();
rollback;
