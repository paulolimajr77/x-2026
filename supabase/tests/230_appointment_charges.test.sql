-- Cobrança do atendimento (tarefa 1.15): os gatilhos que criam, atualizam e apagam o lançamento
-- do atendimento (avulso e pacote "por atendimento"), a trava de cobrança já paga, e as funções
-- public.create_appointment, public.charge_options e public.room_occupancy. Inclui o isolamento
-- A x B e quem agenda sem ver o financeiro.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(79);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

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
-- Preparação (como postgres): A = Portugal (Lisboa), B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2300000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-230-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2300000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-230-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-230-%';

insert into auth.users (id, email)
select ('23000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste230.local'
  from unnest(array['01','02','03','04','05','07']) as n;

insert into public.roles (id, organization_id, name)
select ('c2300000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2300000-0000-4000-8000-00000000000a', v.name
  from (values ('04', 'Só agenda'), ('05', 'Nada')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c2300000-0000-4000-8000-000000000004', 'a2300000-0000-4000-8000-00000000000a', 'agenda.view', 'team');

-- 01 admin A; 02 e 03 Profissional A; 04 só vê a agenda; 05 sem nada; 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('23000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2300000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a2300000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a2300000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Profissional'),
    ('a2300000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Só agenda'),
    ('a2300000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'Nada'),
    ('b2300000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f2300000-0000-4000-8000-0000000000a1', 'a2300000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f2300000-0000-4000-8000-0000000000a2', 'a2300000-0000-4000-8000-00000000000a', 'Bia Alves'),
  ('f2300000-0000-4000-8000-0000000000b1', 'b2300000-0000-4000-8000-00000000000b', 'Paciente de B');

insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, plan_sessions_per_week) values
  ('e2300000-0000-4000-8000-0000000000a1', 'a2300000-0000-4000-8000-00000000000a', 'Fisioterapia', 60,
   true, true, true, 25000, 2),
  ('e2300000-0000-4000-8000-0000000000a2', 'a2300000-0000-4000-8000-00000000000a', 'Pilates', 60,
   true, true, false, 8000, null),
  ('e2300000-0000-4000-8000-0000000000b1', 'b2300000-0000-4000-8000-00000000000b', 'Serviço de B', 60,
   true, true, false, 4000, null);

insert into public.rooms (id, organization_id, name, capacity) values
  ('d2300000-0000-4000-8000-0000000000a1', 'a2300000-0000-4000-8000-00000000000a', 'Sala 1', 1),
  ('d2300000-0000-4000-8000-0000000000a2', 'a2300000-0000-4000-8000-00000000000a', 'Sala 2', 4),
  ('d2300000-0000-4000-8000-0000000000b1', 'b2300000-0000-4000-8000-00000000000b', 'Sala de B', 4);

-- Vendas (como postgres, com a data escolhida): a1 pacote por atendimento; a2 pacote à vista;
-- a3 cancelada; a4 vencida; a5 plano de junho/2027; a6 de outro paciente; a7 de uma sessão;
-- b1 da clínica B.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity, plan_months,
    period_start, period_end, valid_until, full_price_cents, discount_cents, total_cents,
    unit_price_cents, payment_mode, sales_owner_user_id, sold_on, cancelled_at, client_request_id)
select ('5a230000-0000-4000-8000-0000000000' || v.n)::uuid, v.org::uuid, v.patient::uuid,
       v.service::uuid, v.kind, v.qty, v.months, v.p_start::date, v.p_end::date, v.valid::date,
       65000, 0, 65000, 13000, v.mode, v.owner::uuid, v.sold::date, v.cancelled::timestamptz,
       gen_random_uuid()
  from (values
    ('a1', 'a2300000-0000-4000-8000-00000000000a', 'f2300000-0000-4000-8000-0000000000a1', 'e2300000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null, null, 'per_session', null, '2027-01-05', null),
    ('a2', 'a2300000-0000-4000-8000-00000000000a', 'f2300000-0000-4000-8000-0000000000a1', 'e2300000-0000-4000-8000-0000000000a1', 'package', 3, null, null, null, '2027-12-31', 'upfront', '23000000-0000-4000-8000-000000000002', '2027-01-06', null),
    ('a3', 'a2300000-0000-4000-8000-00000000000a', 'f2300000-0000-4000-8000-0000000000a1', 'e2300000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null, null, 'upfront', null, '2027-01-07', '2027-01-08'),
    ('a4', 'a2300000-0000-4000-8000-00000000000a', 'f2300000-0000-4000-8000-0000000000a1', 'e2300000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null, '2027-02-01', 'upfront', null, '2027-01-07', null),
    ('a5', 'a2300000-0000-4000-8000-00000000000a', 'f2300000-0000-4000-8000-0000000000a1', 'e2300000-0000-4000-8000-0000000000a1', 'plan', 8, 1, '2027-06-01', '2027-06-30', null, 'upfront', null, '2027-01-09', null),
    ('a6', 'a2300000-0000-4000-8000-00000000000a', 'f2300000-0000-4000-8000-0000000000a2', 'e2300000-0000-4000-8000-0000000000a1', 'package', 5, null, null, null, null, 'upfront', null, '2027-01-10', null),
    ('a7', 'a2300000-0000-4000-8000-00000000000a', 'f2300000-0000-4000-8000-0000000000a1', 'e2300000-0000-4000-8000-0000000000a2', 'package', 1, null, null, null, null, 'upfront', null, '2027-01-11', null),
    ('b1', 'b2300000-0000-4000-8000-00000000000b', 'f2300000-0000-4000-8000-0000000000b1', 'e2300000-0000-4000-8000-0000000000b1', 'package', 5, null, null, null, null, 'per_session', null, '2027-01-05', null)
  ) as v(n, org, patient, service, kind, qty, months, p_start, p_end, valid, mode, owner, sold, cancelled);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '23000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '2300000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.appt(p text) returns uuid language sql immutable as $$
  select ('aa230000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.appt(text) to authenticated;

create function pg_temp.sale(p text) returns uuid language sql immutable as $$
  select ('5a230000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.sale(text) to authenticated;

-- INSERT de um atendimento de A.
create function pg_temp.mk(p_id text, p_starts text, p_kind text default 'single',
    p_price bigint default 25000, p_sale text default null, p_pro text default '02',
    p_service text default 'a1', p_status text default 'scheduled', p_room text default null)
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id, room_id,
      professional_user_id, starts_at, duration_min, charge_kind, price_cents, sale_id, status,
      price_note)
  values (pg_temp.appt(p_id), pg_temp.org('a'), 'f2300000-0000-4000-8000-0000000000a1',
      ('e2300000-0000-4000-8000-0000000000' || p_service)::uuid,
      ('d2300000-0000-4000-8000-0000000000' || p_room)::uuid,
      ('23000000-0000-4000-8000-0000000000' || p_pro)::uuid, p_starts::timestamptz, 60, p_kind,
      p_price, case when p_sale is not null then pg_temp.sale(p_sale) end, p_status,
      -- 1.32-I: preço fora da tabela leva justificativa (no de tabela o banco a limpa).
      case when p_kind = 'single' then 'Teste de preço' end)
$$;
grant execute on function pg_temp.mk(text, text, text, bigint, text, text, text, text, text) to authenticated;

-- Os lançamentos do atendimento num texto: "valor,vencimento,situação" (vazio = nenhum). Roda
-- como quem prepara o teste (security definer), para conferir o que o banco gravou.
create function pg_temp.charge(p text) returns text language sql security definer as $$
  select coalesce(string_agg(concat_ws(',', e.amount_cents, e.due_date, e.status), ';'), '')
    from public.finance_entries e where e.appointment_id = pg_temp.appt(p)
$$;
grant execute on function pg_temp.charge(text) to authenticated;

-- ===========================================================================
-- Estrutura e privilégios
-- ===========================================================================
select has_column('public', 'appointments', 'client_request_id', 'o pedido da tela fica no atendimento');
select ok(
  not has_function_privilege('anon', 'public.charge_options(uuid, uuid, uuid, date)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.room_occupancy(uuid, timestamptz, timestamptz)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.create_appointment(uuid, jsonb)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.charge_options(uuid, uuid, uuid, date)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.create_appointment(uuid, jsonb)', 'EXECUTE'),
  'só a sessão do app chama as funções novas');
select is_empty(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app'
        and p.proname in ('appointment_charge_amount', 'appointment_charge_description',
                          'appointment_create_charge', 'appointments_paid_charge',
                          'appointments_charge_sync')
        and (has_function_privilege('anon', p.oid, 'EXECUTE')
             or has_function_privilege('authenticated', p.oid, 'EXECUTE')) $$,
  'as funções dos gatilhos não são chamáveis pela sessão');

-- ===========================================================================
-- Avulso: nasce, acompanha o preço e o dia, some e volta
-- ===========================================================================
select pg_temp.act_as('01');
set local role authenticated;

-- 23:30 UTC de 10/07 já é 11/07 em Lisboa (horário de verão).
select lives_ok($$ select pg_temp.mk('01', '2027-07-10T23:30:00Z') $$, 'cria o avulso');
select is(pg_temp.charge('01'), '25000,2027-07-11,pending', 'uma receita pendente no dia local');
select results_eq(
  $$ select e.kind, e.description, c.default_key, e.patient_id, e.sale_id, e.created_by
       from public.finance_entries e join public.finance_categories c on c.id = e.category_id
      where e.appointment_id = pg_temp.appt('01') $$,
  $$ values ('income', 'Fisioterapia (marcação avulsa)', 'sales',
             'f2300000-0000-4000-8000-0000000000a1'::uuid, null::uuid,
             '23000000-0000-4000-8000-000000000001'::uuid) $$,
  'receita de vendas, do paciente, descrita e assinada por quem agendou');

-- Preço fora da tabela leva justificativa (1.32-I).
update public.appointments set price_cents = 30000, price_note = 'Teste de preço' where id = pg_temp.appt('01');
select is(pg_temp.charge('01'), '30000,2027-07-11,pending', 'o preço atualiza o lançamento pendente');

update public.appointments set starts_at = '2027-07-13T10:00:00Z' where id = pg_temp.appt('01');
select is(pg_temp.charge('01'), '30000,2027-07-13,pending', 'remarcar leva o vencimento junto');

update public.appointments set service_id = 'e2300000-0000-4000-8000-0000000000a2' where id = pg_temp.appt('01');
select is(
  (select description from public.finance_entries where appointment_id = pg_temp.appt('01')),
  'Pilates (marcação avulsa)', 'trocar o serviço atualiza a descrição');

update public.appointments set charge_kind = 'courtesy', price_cents = null where id = pg_temp.appt('01');
select is(pg_temp.charge('01'), '', 'cortesia apaga o pendente');
update public.appointments set charge_kind = 'single', price_cents = 25000, price_note = 'Teste de preço' where id = pg_temp.appt('01');
select is(pg_temp.charge('01'), '25000,2027-07-13,pending', 'voltar a avulso cria de novo');

update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic' where id = pg_temp.appt('01');
select is(pg_temp.charge('01'), '', 'desmarcar apaga o pendente');
update public.appointments set price_cents = 26000 where id = pg_temp.appt('01');
select is(pg_temp.charge('01'), '', 'desmarcado não ganha cobrança ao mudar o preço');
update public.appointments set status = 'scheduled' where id = pg_temp.appt('01');
select is(pg_temp.charge('01'), '26000,2027-07-13,pending', 'voltar para Agendado recria');
update public.appointments set status = 'no_show' where id = pg_temp.appt('01');
select is(pg_temp.charge('01'), '26000,2027-07-13,pending', 'a falta mantém a cobrança');

select pg_temp.mk('02', '2027-03-10T10:00:00Z', p_status => 'cancelled');
select is(pg_temp.charge('02'), '', 'nascer desmarcado não cobra');
select pg_temp.mk('03', '2027-03-10T11:00:00Z', p_status => 'done');
select is(pg_temp.charge('03'), '25000,2027-03-10,pending', 'lançar como Realizado cobra');
select pg_temp.mk('04', '2027-03-10T12:00:00Z', 'courtesy', null);
select is(pg_temp.charge('04'), '', 'cortesia não cobra');
select pg_temp.mk('05', '2027-03-10T13:00:00Z', 'single', 0);
select is(pg_temp.charge('05'), '', 'preço zero não cria lançamento');

-- ===========================================================================
-- Pacote: por atendimento cobra o valor da sessão; à vista não cobra
-- ===========================================================================
select pg_temp.mk('10', '2027-03-11T10:00:00Z', 'package', null, 'a1');
select is(pg_temp.charge('10'), '13000,2027-03-11,pending', 'por atendimento: o valor da sessão');
select results_eq(
  $$ select description, sale_id from public.finance_entries where appointment_id = pg_temp.appt('10') $$,
  $$ values ('Fisioterapia (marcação de pacote)', pg_temp.sale('a1')) $$,
  'ligada à venda');
select pg_temp.mk('11', '2027-03-11T11:00:00Z', 'package', null, 'a2');
select is(pg_temp.charge('11'), '', 'pacote à vista não cria lançamento no atendimento');

update public.appointments set charge_kind = 'single', price_cents = 25000, sale_id = null
 where id = pg_temp.appt('10');
select results_eq(
  $$ select amount_cents, sale_id from public.finance_entries where appointment_id = pg_temp.appt('10') $$,
  $$ values (25000::bigint, null::uuid) $$, 'de pacote para avulso troca o lançamento');
update public.appointments set charge_kind = 'package', price_cents = null, sale_id = pg_temp.sale('a2')
 where id = pg_temp.appt('10');
select is(pg_temp.charge('10'), '', 'passar a uma venda que não é por atendimento apaga o pendente');
update public.appointments set sale_id = pg_temp.sale('a1') where id = pg_temp.appt('10');
select is(pg_temp.charge('10'), '13000,2027-03-11,pending', 'e voltar à venda por atendimento cria');

-- ===========================================================================
-- Cobrança já paga
-- ===========================================================================
select pg_temp.mk('20', '2027-03-12T10:00:00Z');
select public.mark_entry_paid(pg_temp.org('a'),
  (select id from public.finance_entries where appointment_id = pg_temp.appt('20')), now(), null);

select throws_ok(
  $$ update public.appointments set price_cents = 30000, price_note = 'ajuste' where id = pg_temp.appt('20') $$,
  '23514', 'charge_already_paid', 'paga: o preço não muda');
select throws_ok(
  $$ update public.appointments set charge_kind = 'courtesy', price_cents = null where id = pg_temp.appt('20') $$,
  '23514', 'charge_already_paid', 'paga: não vira cortesia');
select throws_ok(
  $$ update public.appointments set charge_kind = 'package', price_cents = null,
       sale_id = pg_temp.sale('a1') where id = pg_temp.appt('20') $$,
  '23514', 'charge_already_paid', 'paga: não passa para pacote');
select throws_ok(
  $$ delete from public.appointments where id = pg_temp.appt('20') $$,
  '23514', 'charge_already_paid', 'paga: o atendimento não se exclui');
select lives_ok(
  $$ update public.appointments set notes = 'ok', starts_at = '2027-03-15T10:00:00Z' where id = pg_temp.appt('20') $$,
  'paga: observação e horário mudam');
select is(pg_temp.charge('20'), '25000,2027-03-12,paid', 'e o lançamento pago não é tocado');
select lives_ok(
  $$ update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic' where id = pg_temp.appt('20') $$,
  'paga: pode desmarcar');
select is(pg_temp.charge('20'), '25000,2027-03-12,paid', 'o pago fica');
select lives_ok(
  $$ update public.appointments set status = 'scheduled' where id = pg_temp.appt('20') $$,
  'e voltar para Agendado');
select is(pg_temp.charge('20'), '25000,2027-03-12,paid', 'sem cobrar duas vezes');

-- 1.47: a 03 é Realizada; apagar Realizada pede motivo (a regra é provada no 420).
select set_config('app.audit_note', 'motivo de teste', true);
select lives_ok($$ delete from public.appointments where id = pg_temp.appt('03') $$,
  'excluir com cobrança pendente');
select is(pg_temp.charge('03'), '', 'apaga o lançamento pendente junto');

-- ===========================================================================
-- Quem agenda sem ver o financeiro
-- ===========================================================================
reset role;
select pg_temp.act_as('02');
set local role authenticated;

select lives_ok($$ select pg_temp.mk('30', '2027-03-17T10:00:00Z', p_price => null) $$, 'o Profissional agenda um avulso (preço nulo: nasce com o de tabela)');
select is(pg_temp.charge('30'), '25000,2027-03-17,pending', 'a receita existe');
select is(
  (select count(*)::int from public.finance_entries where appointment_id = pg_temp.appt('30')), 0,
  'mas ele não a lê');
select throws_ok(
  $$ insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
       category_id, appointment_id)
     values (pg_temp.org('a'), 'income', 'x', 1, '2027-03-17', gen_random_uuid(), pg_temp.appt('04')) $$,
  '42501', null, 'e não liga lançamento a atendimento por conta própria');
select lives_ok($$ delete from public.appointments where id = pg_temp.appt('30') $$,
  'o Profissional exclui o próprio com cobrança pendente');
select is(pg_temp.charge('30'), '', 'e o lançamento vai junto, mesmo sem finance.delete');

-- Outro profissional, "só os meus": não alcança o atendimento pago de outro, e nada é revelado.
reset role;
select pg_temp.act_as('03');
set local role authenticated;
select lives_ok($$ delete from public.appointments where id = pg_temp.appt('20') $$,
  'o de outro profissional: nenhuma linha, nenhum erro que conte se está pago');

-- Quem só vê a agenda e quem é de outra clínica também não.
reset role;
select pg_temp.act_as('04');
set local role authenticated;
select lives_ok(
  $$ update public.appointments set price_cents = 1 where id = pg_temp.appt('20') $$,
  'sem permissão de editar: nenhuma linha e nenhum charge_already_paid');
reset role;
select pg_temp.act_as('07');
set local role authenticated;
select lives_ok(
  $$ delete from public.appointments where id = pg_temp.appt('20') $$,
  'a clínica B não alcança o atendimento de A');
select throws_ok(
  $$ insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, charge_kind, sale_id)
     values (pg_temp.org('b'), 'f2300000-0000-4000-8000-0000000000b1',
       'e2300000-0000-4000-8000-0000000000b1', '23000000-0000-4000-8000-000000000007',
       '2027-03-18T10:00:00Z', 60, 'package', pg_temp.sale('a1')) $$,
  '23503', null, 'atendimento de B não usa venda de A');
reset role;
select is(pg_temp.charge('20'), '25000,2027-03-12,paid', 'o atendimento de A continuou como estava');
select is(
  (select count(*)::int from public.finance_entries where organization_id = pg_temp.org('b')), 0,
  'nada nasceu na clínica B');

-- ===========================================================================
-- create_appointment: o mesmo pedido não cria dois
-- ===========================================================================
create function pg_temp.payload(p_req text, p_extra jsonb default '{}')
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'client_request_id', ('ce230000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f2300000-0000-4000-8000-0000000000a1',
    'service_id', 'e2300000-0000-4000-8000-0000000000a1',
    'room_id', 'd2300000-0000-4000-8000-0000000000a1',
    'professional_user_id', '23000000-0000-4000-8000-000000000002',
    'starts_at', '2027-04-05T10:00:00Z', 'duration_min', 60, 'status', 'scheduled',
    'charge_kind', 'single') || p_extra
$$;
grant execute on function pg_temp.payload(text, jsonb) to authenticated;

create temp table made (k text primary key, v uuid);
grant all on made to authenticated;

select pg_temp.act_as('02');
set local role authenticated;
insert into made values ('1', public.create_appointment(pg_temp.org('a'), pg_temp.payload('01')));
select is(
  public.create_appointment(pg_temp.org('a'), pg_temp.payload('01')),
  (select v from made where k = '1'),
  'o mesmo pedido devolve o mesmo atendimento, mesmo com a sala cheia por ele');
reset role;
select is(
  (select count(*)::int from public.appointments
    where organization_id = pg_temp.org('a') and client_request_id = 'ce230000-0000-4000-8000-000000000001'),
  1, 'um atendimento só');
select is(
  (select count(*)::int from public.finance_entries e
    where e.appointment_id = (select v from made where k = '1')), 1, 'e uma cobrança só');
select throws_ok(
  $$ update public.appointments set client_request_id = gen_random_uuid()
      where id = (select v from made where k = '1') $$,
  'P0L02', 'immutable_key', 'o pedido não muda');
set local role authenticated;
select throws_ok(
  $$ select public.create_appointment(pg_temp.org('a'), pg_temp.payload('02')) $$,
  '23514', 'room_full', 'outro pedido na sala cheia é recusado');
select throws_ok(
  $$ select public.create_appointment(pg_temp.org('b'), pg_temp.payload('03')) $$,
  '42501', null, 'não cria em clínica alheia');
select throws_ok(
  $$ select public.create_appointment(pg_temp.org('a'), pg_temp.payload('04',
       '{"professional_user_id":"23000000-0000-4000-8000-000000000003","room_id":null}')) $$,
  '42501', null, '"só os meus" não agenda para outro profissional');
select throws_ok(
  $$ select public.create_appointment(pg_temp.org('a'), '{"patient_id":null}'::jsonb) $$,
  '22023', 'invalid_appointment', 'sem pedido não grava');

-- ===========================================================================
-- charge_options
-- ===========================================================================
create function pg_temp.options(p_day date, p_patient text default 'a1', p_service text default 'a1')
returns text language sql as $$
  select coalesce(string_agg(right(o.sale_id::text, 2), ',' order by o.sale_id), '')
    from public.charge_options(pg_temp.org('a'),
      ('f2300000-0000-4000-8000-0000000000' || p_patient)::uuid,
      ('e2300000-0000-4000-8000-0000000000' || p_service)::uuid, p_day) o
$$;
grant execute on function pg_temp.options(date, text, text) to authenticated;

select is(pg_temp.options('2027-03-20'), 'a1,a2', 'só as vendas ativas, válidas no dia, do paciente e serviço');
select is(pg_temp.options('2027-01-20'), 'a1,a2,a4', 'o pacote vale até a validade');
select is(pg_temp.options('2027-06-15'), 'a1,a2,a5', 'o plano vale dentro do período');
select results_eq(
  $$ select kind, quantity, remaining, unscheduled, valid_until, period_end, sold_on, sales_owner_user_id
       from public.charge_options(pg_temp.org('a'), 'f2300000-0000-4000-8000-0000000000a1',
         'e2300000-0000-4000-8000-0000000000a1', '2027-03-20')
      where sale_id = pg_temp.sale('a2') $$,
  $$ values ('package', 3, 3, 2, '2027-12-31'::date, null::date, '2027-01-06'::date,
             '23000000-0000-4000-8000-000000000002'::uuid) $$,
  'saldo, sem agendar, validade, dia da venda e responsável');
reset role;
select pg_temp.mk('40', '2027-03-19T10:00:00Z', 'package', null, 'a7', p_service => 'a2');
set local role authenticated;
select is(pg_temp.options('2027-03-20', 'a1', 'a2'), '', 'venda sem sessão livre não aparece');
select is(pg_temp.options('2027-03-20', 'a2'), 'a6', 'cada paciente vê as suas');

reset role;
select pg_temp.act_as('04');
set local role authenticated;
select throws_ok($$ select pg_temp.options('2027-03-20') $$, '42501', 'forbidden',
  'sem agenda.create não há opções');
reset role;
select pg_temp.act_as('07');
set local role authenticated;
select throws_ok($$ select pg_temp.options('2027-03-20') $$, '42501', 'forbidden',
  'a clínica B não pergunta pelas vendas de A');
select is_empty(
  $$ select * from public.charge_options(pg_temp.org('b'), 'f2300000-0000-4000-8000-0000000000a1',
       'e2300000-0000-4000-8000-0000000000a1', '2027-03-20') $$,
  'nem pela própria clínica com paciente de A');

-- ===========================================================================
-- room_occupancy
-- ===========================================================================
reset role;
select pg_temp.mk('50', '2027-05-03T10:00:00Z', p_pro => '02', p_room => 'a2');
select pg_temp.mk('51', '2027-05-03T10:30:00Z', p_pro => '03', p_room => 'a2');
select pg_temp.mk('52', '2027-05-03T11:30:00Z', p_pro => '03', p_room => 'a2');
select pg_temp.mk('53', '2027-05-03T10:00:00Z', p_pro => '03', p_room => 'a2', p_status => 'cancelled');
create function pg_temp.occupancy(p_org text, p_from text, p_to text) returns text language sql as $$
  select coalesce(string_agg(right(o.room_id::text, 2) || ':' || o.used || '/' || coalesce(o.capacity::text, '-'),
           ',' order by o.room_id), '')
    from public.room_occupancy(pg_temp.org(p_org), p_from::timestamptz, p_to::timestamptz) o
$$;
grant execute on function pg_temp.occupancy(text, text, text) to authenticated;
select pg_temp.act_as('02');
set local role authenticated;
select is(pg_temp.occupancy('a', '2027-05-03T10:00:00Z', '2027-05-03T11:00:00Z'), 'a1:0/1,a2:2/4',
  'conta todos os profissionais, mesmo para "só os meus"; desmarcado não conta');
select is(pg_temp.occupancy('a', '2027-05-03T11:00:00Z', '2027-05-03T11:30:00Z'), 'a1:0/1,a2:1/4',
  'quem termina quando começa não ocupa');
select is(pg_temp.occupancy('a', '2027-05-03T10:00:00Z', '2027-05-03T12:00:00Z'), 'a1:0/1,a2:2/4',
  'o pico, não a soma');
select throws_ok(
  $$ select pg_temp.occupancy('a', '2027-05-03T10:00:00Z', '2027-05-10T10:00:00Z') $$,
  '22023', 'invalid_period', 'intervalo de um atendimento, não de uma semana');
select throws_ok(
  $$ select pg_temp.occupancy('b', '2027-05-03T10:00:00Z', '2027-05-03T11:00:00Z') $$,
  '42501', 'forbidden', 'não conta salas de clínica alheia');
reset role;
select pg_temp.act_as('05');
set local role authenticated;
select throws_ok(
  $$ select pg_temp.occupancy('a', '2027-05-03T10:00:00Z', '2027-05-03T11:00:00Z') $$,
  '42501', 'forbidden', 'sem agenda.view não há ocupação');

-- ===========================================================================
-- Venda registrada com os atendimentos: cada um cobra a sua sessão; cancelar leva o pendente
-- ===========================================================================
reset role;
select pg_temp.act_as('01');
set local role authenticated;
insert into made values ('venda', public.register_sale(pg_temp.org('a'),
  jsonb_build_object('client_request_id', 'ce230000-0000-4000-8000-0000000000aa',
    'patient_id', 'f2300000-0000-4000-8000-0000000000a2',
    'service_id', 'e2300000-0000-4000-8000-0000000000a1', 'kind', 'package', 'quantity', 5,
    'full_price_cents', 65000, 'total_cents', 65000, 'unit_price_cents', 13000,
    'payment_mode', 'per_session'),
  '[]',
  '[{"starts_at":"2027-08-02T09:00:00Z","professional_user_id":"23000000-0000-4000-8000-000000000002"},
    {"starts_at":"2027-08-09T09:00:00Z","professional_user_id":"23000000-0000-4000-8000-000000000002"}]'));
select is(
  (select string_agg(amount_cents || ',' || due_date, ';' order by due_date)
     from public.finance_entries where sale_id = (select v from made where k = 'venda')),
  '13000,2027-08-02;13000,2027-08-09', 'uma cobrança por atendimento da venda');
select public.cancel_sale(pg_temp.org('a'), (select v from made where k = 'venda'), null);
select is(
  (select count(*)::int from public.finance_entries
    where sale_id = (select v from made where k = 'venda')), 0,
  'cancelar a venda leva as cobranças pendentes');

-- ===========================================================================
-- Cancelar a venda não perdoa sessão que já aconteceu
-- ===========================================================================
reset role;
select set_config('request.jwt.claims', '', true);
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
    client_request_id)
values (pg_temp.sale('c1'), pg_temp.org('a'), 'f2300000-0000-4000-8000-0000000000a1',
    'e2300000-0000-4000-8000-0000000000a1', 'package', 5, 65000, 0, 65000, 13000, 'per_session',
    '2027-01-05', gen_random_uuid());
select pg_temp.mk('60', '2027-05-03T10:00:00Z', 'package', null, 'c1', p_status => 'done');
select pg_temp.mk('61', '2027-05-04T10:00:00Z', 'package', null, 'c1', p_status => 'no_show');
select pg_temp.mk('62', '2027-05-05T10:00:00Z', 'package', null, 'c1');
update public.sales set cancelled_at = now() where id = pg_temp.sale('c1');
select is(pg_temp.charge('60'), '13000,2027-05-03,pending', 'sessão realizada continua a cobrar');
select is(pg_temp.charge('61'), '13000,2027-05-04,pending', 'a falta também');
select is(pg_temp.charge('62'), '', 'a sessão só agendada deixa de cobrar');

-- Numa transação nova a sessão do app edita e cancela venda (001310): o gatilho é definer.
select ok(
  (select p.prosecdef from pg_proc p where p.oid = 'app.sales_before_update()'::regprocedure),
  'o gatilho de edição de venda roda com os direitos do dono');

-- ===========================================================================
-- Apagar a clínica inteira continua funcionando, com cobrança paga
-- ===========================================================================
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok($$ delete from public.organizations where id = pg_temp.org('a') $$,
  'excluir a clínica não esbarra na trava da cobrança paga');

select * from finish();
rollback;
