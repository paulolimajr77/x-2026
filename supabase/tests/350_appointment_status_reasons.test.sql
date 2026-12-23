-- 1.27: motivo obrigatório em Falta e Desmarcado, com a lista de motivos da clínica. Cobre os
-- padrões semeados, a regra no banco em todos os caminhos, o motivo de sistema, quem edita a lista
-- e o isolamento entre as clínicas A e B. Tudo dentro de begin/rollback.
begin;
select plan(39);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3500000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-350-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10),
  ('b3500000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-350-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 10);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-350-%';

insert into auth.users (id, email)
select ('35000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste350.local'
  from unnest(array['1','2','3','4']) as n;

insert into public.roles (id, organization_id, name) values
  ('c3500000-0000-4000-8000-000000000002', 'a3500000-0000-4000-8000-00000000000a', 'Só situação'),
  ('c3500000-0000-4000-8000-000000000003', 'a3500000-0000-4000-8000-00000000000a', 'Só ver');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c3500000-0000-4000-8000-000000000002', 'a3500000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3500000-0000-4000-8000-000000000002', 'a3500000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free'),
  ('c3500000-0000-4000-8000-000000000003', 'a3500000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null);

-- 1 admin A; 2 só situação A; 3 só ver A; 4 admin B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('35000000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3500000-0000-4000-8000-00000000000a'::uuid, '1', 'health_professional', 'Administrador(a)'),
    ('a3500000-0000-4000-8000-00000000000a'::uuid, '2', 'administrative', 'Só situação'),
    ('a3500000-0000-4000-8000-00000000000a'::uuid, '3', 'administrative', 'Só ver'),
    ('b3500000-0000-4000-8000-00000000000b'::uuid, '4', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3500000-0000-4000-8000-0000000000a1', 'a3500000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3500000-0000-4000-8000-0000000000a2', 'a3500000-0000-4000-8000-00000000000a', 'Rui Reis'),
  ('f3500000-0000-4000-8000-0000000000b1', 'b3500000-0000-4000-8000-00000000000b', 'Bia Brito');
insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e3500000-0000-4000-8000-0000000000a1', 'a3500000-0000-4000-8000-00000000000a', 'Fisioterapia', 30, true, 4000),
  ('e3500000-0000-4000-8000-0000000000b1', 'b3500000-0000-4000-8000-00000000000b', 'Fisioterapia', 30, true, 4000);

-- a1: o das trocas; a2: linha antiga (falta sem motivo); a3: do paciente que será excluído.
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id, starts_at, duration_min, status, charge_kind) values
  ('d3500000-0000-4000-8000-0000000000a1', 'a3500000-0000-4000-8000-00000000000a', 'f3500000-0000-4000-8000-0000000000a1', 'e3500000-0000-4000-8000-0000000000a1', '35000000-0000-4000-8000-000000000001', '2027-03-01 09:00+00', 30, 'scheduled', 'courtesy'),
  ('d3500000-0000-4000-8000-0000000000a2', 'a3500000-0000-4000-8000-00000000000a', 'f3500000-0000-4000-8000-0000000000a1', 'e3500000-0000-4000-8000-0000000000a1', '35000000-0000-4000-8000-000000000001', '2027-03-01 10:00+00', 30, 'no_show', 'courtesy'),
  ('d3500000-0000-4000-8000-0000000000a3', 'a3500000-0000-4000-8000-00000000000a', 'f3500000-0000-4000-8000-0000000000a2', 'e3500000-0000-4000-8000-0000000000a1', '35000000-0000-4000-8000-000000000001', '2027-03-01 11:00+00', 30, 'scheduled', 'courtesy'),
  ('d3500000-0000-4000-8000-0000000000b1', 'b3500000-0000-4000-8000-00000000000b', 'f3500000-0000-4000-8000-0000000000b1', 'e3500000-0000-4000-8000-0000000000b1', '35000000-0000-4000-8000-000000000004', '2027-03-01 09:00+00', 30, 'scheduled', 'courtesy');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '35000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
-- Id de um motivo pelo texto, na clínica A (definer: o teste também o usa onde a RLS esconde).
create function pg_temp.reason(p_label text, p_org text default 'a') returns uuid
language sql security definer as $$
  select id from public.appointment_status_reasons
   where organization_id = (p_org || '3500000-0000-4000-8000-00000000000' || p_org)::uuid and label = p_label
$$;
create function pg_temp.change(p_status text, p_reason uuid default null, p_note text default null, p_id text default 'a1')
returns void language sql as $$
  select public.set_appointment_status('a3500000-0000-4000-8000-00000000000a',
    ('d3500000-0000-4000-8000-0000000000' || p_id)::uuid, p_status, p_reason, p_note, 'clinic')
$$;
create function pg_temp.row_of(p_id text default 'a1') returns table (status text, reason uuid, note text)
language sql as $$
  select status, status_reason_id, status_reason from public.appointments
   where id = ('d3500000-0000-4000-8000-0000000000' || p_id)::uuid
$$;
grant execute on function pg_temp.act_as(text), pg_temp.reason(text, text),
  pg_temp.change(text, uuid, text, text), pg_temp.row_of(text) to authenticated, service_role;

-- ===========================================================================
-- Padrões
-- ===========================================================================
select results_eq(
  $$ select label, applies_no_show, applies_cancelled, system_key
       from public.appointment_status_reasons
      where organization_id = 'a3500000-0000-4000-8000-00000000000a' order by sort $$,
  $$ values ('Esqueceu'::text, true, false, null::text),
            ('Não avisou / sem contacto', true, false, null), -- 1.36: clínica A é pt-PT
            ('Imprevisto pessoal ou familiar', true, true, null),
            ('Problema de saúde', true, true, null),
            ('Trabalho ou compromisso', true, true, null),
            ('Trânsito, transporte ou clima', true, true, null),
            ('Desistiu do tratamento', true, true, null),
            ('Outro', true, true, null),
            ('Paciente excluído', false, true, 'patient_archived'),
            ('Venda cancelada', false, true, 'sale_cancelled'),
            ('Pagamento não confirmado a tempo', false, true, 'payment_expired') $$,
  'clínica nova recebe os 8 motivos e os 3 de sistema (o "Venda cancelada" veio na 1.32, o "Pagamento não confirmado a tempo" na 1.35)'
);
update public.appointment_status_reasons set label = 'Esqueci-me'
 where id = pg_temp.reason('Esqueceu');
select app.seed_clinic_defaults('a3500000-0000-4000-8000-00000000000a');
select results_eq(
  $$ select count(*)::int, count(*) filter (where label = 'Esqueceu')::int
       from public.appointment_status_reasons
      where organization_id = 'a3500000-0000-4000-8000-00000000000a' $$,
  $$ values (11, 0) $$,
  'semear de novo não duplica nem devolve o motivo renomeado'
);
update public.appointment_status_reasons set label = 'Esqueceu'
 where organization_id = 'a3500000-0000-4000-8000-00000000000a' and label = 'Esqueci-me';

-- ===========================================================================
-- A regra, com a sessão de uma pessoa
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('1');

select throws_ok($$ select pg_temp.change('no_show') $$,
  '23514', 'status_reason_required', 'Falta sem motivo é recusada');
select throws_ok($$ select pg_temp.change('cancelled') $$,
  '23514', 'status_reason_required', 'Desmarcado sem motivo é recusado');
select throws_ok(
  $$ update public.appointments set status = 'no_show' where id = 'd3500000-0000-4000-8000-0000000000a1' $$,
  '23514', 'status_reason_required', 'gravar direto na tabela também exige o motivo');
select throws_ok($$ select pg_temp.change('cancelled', pg_temp.reason('Esqueceu')) $$,
  '23514', 'status_reason_invalid', 'motivo só de Falta é recusado em Desmarcado');
select throws_ok($$ select pg_temp.change('cancelled', pg_temp.reason('Paciente excluído')) $$,
  '23514', 'status_reason_invalid', 'o motivo de sistema não se escolhe');

select lives_ok($$ select pg_temp.change('no_show', pg_temp.reason('Esqueceu'), '  ligou depois  ') $$,
  'Falta com motivo grava');
select results_eq($$ select * from pg_temp.row_of() $$,
  $$ select 'no_show'::text, pg_temp.reason('Esqueceu'), 'ligou depois'::text $$,
  'guarda o motivo e a observação aparada');
select throws_ok(
  $$ update public.appointments set status_reason_id = null where id = 'd3500000-0000-4000-8000-0000000000a1' $$,
  '23514', 'status_reason_required', 'o motivo não se apaga enquanto for Falta');

select pg_temp.change('scheduled', pg_temp.reason('Outro'), 'sobrou');
select results_eq($$ select * from pg_temp.row_of() $$,
  $$ values ('scheduled'::text, null::uuid, null::text) $$,
  'voltar para Agendado limpa motivo e observação');

select pg_temp.change('cancelled', pg_temp.reason('Outro'), '   ');
select results_eq($$ select * from pg_temp.row_of() $$,
  $$ select 'cancelled'::text, pg_temp.reason('Outro'), null::text $$,
  'observação só de espaços fica vazia');
select pg_temp.change('done');
select results_eq($$ select * from pg_temp.row_of() $$,
  $$ values ('done'::text, null::uuid, null::text) $$, 'Realizado limpa o motivo');

-- Agendar já com a situação.
select throws_ok(
  $$ select public.create_appointment('a3500000-0000-4000-8000-00000000000a', jsonb_build_object(
       'client_request_id', gen_random_uuid(), 'patient_id', 'f3500000-0000-4000-8000-0000000000a1',
       'service_id', 'e3500000-0000-4000-8000-0000000000a1',
       'professional_user_id', '35000000-0000-4000-8000-000000000001',
       'starts_at', '2027-03-02T09:00:00Z', 'duration_min', 30, 'status', 'no_show', 'charge_kind', 'courtesy')) $$,
  '23514', 'status_reason_required', 'Agendar já como Falta sem motivo é recusado');
select lives_ok(
  $$ select public.create_appointment('a3500000-0000-4000-8000-00000000000a', jsonb_build_object(
       'client_request_id', '99350000-0000-4000-8000-000000000001', 'patient_id', 'f3500000-0000-4000-8000-0000000000a1',
       'service_id', 'e3500000-0000-4000-8000-0000000000a1',
       'professional_user_id', '35000000-0000-4000-8000-000000000001',
       'starts_at', '2027-03-02T09:00:00Z', 'duration_min', 30, 'status', 'no_show', 'charge_kind', 'courtesy',
       'status_reason_id', pg_temp.reason('Esqueceu'), 'status_reason', 'avisado depois')) $$,
  'Agendar já como Falta com motivo grava');
select is(
  (select status_reason from public.appointments where client_request_id = '99350000-0000-4000-8000-000000000001'),
  'avisado depois', 'o Agendar guarda a observação do motivo');

-- Linha antiga sem motivo: continua legível e editável.
select results_eq($$ select * from pg_temp.row_of('a2') $$,
  $$ values ('no_show'::text, null::uuid, null::text) $$, 'falta antiga sem motivo continua legível');
select lives_ok(
  $$ update public.appointments set notes = 'revisto' where id = 'd3500000-0000-4000-8000-0000000000a2' $$,
  'editar a falta antiga sem mexer na situação não exige motivo');

-- Quem só muda a situação.
select pg_temp.act_as('2');
select lives_ok($$ select pg_temp.change('no_show', pg_temp.reason('Esqueceu')) $$,
  'perfil "só situação" marca Falta com motivo');

-- ===========================================================================
-- A lista de motivos
-- ===========================================================================
select pg_temp.act_as('3');
select is(
  (select count(*)::int from public.appointment_status_reasons
    where organization_id = 'a3500000-0000-4000-8000-00000000000a'),
  11, 'ver a agenda basta para ler a lista');
select throws_ok(
  $$ insert into public.appointment_status_reasons (organization_id, label, applies_no_show)
     values ('a3500000-0000-4000-8000-00000000000a', 'Meu motivo', true) $$,
  '42501', null, 'sem clinic_settings.hours_edit não cria motivo');
select is_empty(
  $$ update public.appointment_status_reasons set label = 'x' where id = pg_temp.reason('Outro') returning id $$,
  'sem clinic_settings.hours_edit não edita motivo');

select pg_temp.act_as('1');
select lives_ok(
  $$ insert into public.appointment_status_reasons (organization_id, label, applies_no_show, sort)
     values ('a3500000-0000-4000-8000-00000000000a', 'Chuva', true, 9) $$,
  'o administrador cria um motivo');
select throws_ok(
  $$ insert into public.appointment_status_reasons (organization_id, label, applies_no_show)
     values ('a3500000-0000-4000-8000-00000000000a', 'CHUVA', true) $$,
  '23505', null, 'não há dois motivos ativos com o mesmo texto');
select throws_ok(
  $$ insert into public.appointment_status_reasons (organization_id, label)
     values ('a3500000-0000-4000-8000-00000000000a', 'Para nada') $$,
  '23514', null, 'o motivo vale para Falta, Desmarcado ou os dois');
select throws_ok(
  $$ insert into public.appointment_status_reasons (organization_id, label, applies_cancelled, system_key)
     values ('a3500000-0000-4000-8000-00000000000a', 'Falso', true, 'patient_archived') $$,
  '42501', null, 'ninguém cria motivo de sistema pela tela');
select is_empty(
  $$ update public.appointment_status_reasons set active = false
      where id = pg_temp.reason('Paciente excluído') returning id $$,
  'ninguém edita o motivo de sistema');
select throws_ok(
  $$ delete from public.appointment_status_reasons where id = pg_temp.reason('Chuva') $$,
  '42501', null, 'motivo não se apaga');
update public.appointment_status_reasons set active = false where id = pg_temp.reason('Chuva');
select throws_ok($$ select pg_temp.change('scheduled'), pg_temp.change('no_show', pg_temp.reason('Chuva')) $$,
  '23514', 'status_reason_invalid', 'motivo arquivado é recusado');
-- 8 ativos; com mais 22 são 30.
insert into public.appointment_status_reasons (organization_id, label, applies_no_show)
select 'a3500000-0000-4000-8000-00000000000a', 'Extra ' || n, true from generate_series(1, 22) as n;
select throws_ok(
  $$ update public.appointment_status_reasons set active = true where id = pg_temp.reason('Chuva') $$,
  '23514', 'too_many_reasons', 'no máximo 30 motivos ativos (o de sistema não conta)');

-- Excluir paciente com atendimento em aberto continua funcionando.
select is(
  public.archive_patient_cancelling('a3500000-0000-4000-8000-00000000000a', 'f3500000-0000-4000-8000-0000000000a2',
    (select updated_at from public.patients where id = 'f3500000-0000-4000-8000-0000000000a2'), 1, 'Paciente excluído'),
  1, 'excluir o paciente desmarca o atendimento em aberto');
select results_eq($$ select status, reason from pg_temp.row_of('a3') $$,
  $$ select 'cancelled'::text, pg_temp.reason('Paciente excluído') $$,
  'com o motivo de sistema');

-- ===========================================================================
-- Outra clínica
-- ===========================================================================
select pg_temp.act_as('4');
select is(
  (select count(*)::int from public.appointment_status_reasons
    where organization_id = 'a3500000-0000-4000-8000-00000000000a'),
  0, 'clínica B não lê os motivos da A');
select is_empty(
  $$ update public.appointment_status_reasons set label = 'invadido'
      where organization_id = 'a3500000-0000-4000-8000-00000000000a' returning id $$,
  'clínica B não edita os motivos da A');
select throws_ok(
  $$ select public.set_appointment_status('b3500000-0000-4000-8000-00000000000b',
       'd3500000-0000-4000-8000-0000000000b1', 'no_show', pg_temp.reason('Esqueceu'), null) $$,
  '23514', 'status_reason_invalid', 'clínica B não usa motivo da A num atendimento seu');

-- ===========================================================================
-- Sem pessoa logada: o agente também precisa do motivo
-- ===========================================================================
reset role;
select set_config('request.jwt.claims', '', true);
select app.set_audit_context('ai_agent', null, null);
select throws_ok(
  $$ update public.appointments set status = 'cancelled', cancel_requested_by = 'patient' where id = 'd3500000-0000-4000-8000-0000000000b1' $$,
  '23514', 'status_reason_required', 'o agente não desmarca sem motivo');
select lives_ok(
  $$ update public.appointments set status = 'cancelled', cancel_requested_by = 'patient', status_reason_id = pg_temp.reason('Outro', 'b')
      where id = 'd3500000-0000-4000-8000-0000000000b1' $$,
  'o agente desmarca com um motivo da clínica');

select hasnt_function('public', 'set_appointment_status', array['uuid', 'uuid', 'text', 'text'],
  'a função antiga, sem motivo, deixou de existir');
select ok(
  not has_function_privilege('anon', 'public.set_appointment_status(uuid, uuid, text, uuid, text, text, text)', 'execute'),
  'anon não executa a troca de situação');

select * from finish();
rollback;
