-- Painel do atendimento (tarefa 1.16): public.set_appointment_status,
-- public.move_appointment_to_sale, public.register_sale com p_link_appointment_id,
-- public.appointment_charge_status e public.appointment_sale_options, mais a exclusão do
-- atendimento. Inclui o isolamento A x B, o alcance "só os meus" e quem não vê o financeiro.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(72);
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
  ('a2400000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-240-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2400000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-240-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-240-%';

insert into auth.users (id, email)
select ('24000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste240.local'
  from unnest(array['01','02','03','04','05','06','07','08','09']) as n;

insert into public.roles (id, organization_id, name)
select ('c2400000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2400000-0000-4000-8000-00000000000a', v.name
  from (values ('04', 'Pelo prontuário'), ('05', 'Só venda'), ('06', 'Só situação'),
               ('08', 'Agenda e financeiro do paciente'), ('09', 'Nada')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c2400000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2400000-0000-4000-8000-00000000000a',
       v.key, v.scope, v.level
  from (values
    ('04', 'agenda.view', 'team', null),
    ('04', 'agenda.edit', 'team', null),
    ('04', 'agenda.change_status', 'team', 'via_record'),
    ('05', 'sales.view', null, null),
    ('05', 'sales.finance_view', null, null),
    ('05', 'sales.create', null, null),
    ('05', 'agenda.view', 'team', null),
    ('06', 'agenda.view', 'team', null),
    ('06', 'agenda.change_status', 'team', 'free'),
    ('08', 'agenda.view', 'team', null),
    ('08', 'patients.finance_view', null, null)
  ) as v(n, key, scope, level);

-- 01 admin A; 02 e 03 Profissional A; 04 pelo prontuário; 05 só venda; 06 só situação;
-- 07 admin de B; 08 agenda e financeiro do paciente; 09 sem nada.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('24000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2400000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a2400000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a2400000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Profissional'),
    ('a2400000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Pelo prontuário'),
    ('a2400000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'Só venda'),
    ('a2400000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'Só situação'),
    ('b2400000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)'),
    ('a2400000-0000-4000-8000-00000000000a'::uuid, '08', 'administrative', 'Agenda e financeiro do paciente'),
    ('a2400000-0000-4000-8000-00000000000a'::uuid, '09', 'administrative', 'Nada')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f2400000-0000-4000-8000-0000000000a1', 'a2400000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f2400000-0000-4000-8000-0000000000a2', 'a2400000-0000-4000-8000-00000000000a', 'Bia Alves'),
  ('f2400000-0000-4000-8000-0000000000b1', 'b2400000-0000-4000-8000-00000000000b', 'Paciente de B');

insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, plan_sessions_per_week) values
  ('e2400000-0000-4000-8000-0000000000a1', 'a2400000-0000-4000-8000-00000000000a', 'Fisioterapia', 60,
   true, true, false, 25000, null),
  ('e2400000-0000-4000-8000-0000000000a2', 'a2400000-0000-4000-8000-00000000000a', 'Pilates', 60,
   true, true, false, 8000, null),
  ('e2400000-0000-4000-8000-0000000000b1', 'b2400000-0000-4000-8000-00000000000b', 'Serviço de B', 60,
   true, true, false, 4000, null);

-- Vendas (como postgres): a1 por atendimento; a2 à vista, com responsável; a3 de outro serviço;
-- a4 de outro paciente; a5 de uma sessão; a6 vencida; b1 da clínica B.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    valid_until, full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
    sales_owner_user_id, sold_on, client_request_id)
select ('5a240000-0000-4000-8000-0000000000' || v.n)::uuid, v.org::uuid, v.patient::uuid,
       v.service::uuid, 'package', v.qty, v.valid::date, 65000, 0, 65000, 13000, v.mode,
       v.owner::uuid, v.sold::date, gen_random_uuid()
  from (values
    ('a1', 'a2400000-0000-4000-8000-00000000000a', 'f2400000-0000-4000-8000-0000000000a1', 'e2400000-0000-4000-8000-0000000000a1', 5, null, 'per_session', null, '2027-01-05'),
    ('a2', 'a2400000-0000-4000-8000-00000000000a', 'f2400000-0000-4000-8000-0000000000a1', 'e2400000-0000-4000-8000-0000000000a1', 5, null, 'upfront', '24000000-0000-4000-8000-000000000003', '2027-01-06'),
    ('a3', 'a2400000-0000-4000-8000-00000000000a', 'f2400000-0000-4000-8000-0000000000a1', 'e2400000-0000-4000-8000-0000000000a2', 5, null, 'upfront', null, '2027-01-07'),
    ('a4', 'a2400000-0000-4000-8000-00000000000a', 'f2400000-0000-4000-8000-0000000000a2', 'e2400000-0000-4000-8000-0000000000a1', 5, null, 'upfront', null, '2027-01-08'),
    ('a5', 'a2400000-0000-4000-8000-00000000000a', 'f2400000-0000-4000-8000-0000000000a1', 'e2400000-0000-4000-8000-0000000000a1', 1, null, 'upfront', null, '2027-01-09'),
    ('a6', 'a2400000-0000-4000-8000-00000000000a', 'f2400000-0000-4000-8000-0000000000a1', 'e2400000-0000-4000-8000-0000000000a1', 5, '2027-02-01', 'upfront', null, '2027-01-10'),
    ('b1', 'b2400000-0000-4000-8000-00000000000b', 'f2400000-0000-4000-8000-0000000000b1', 'e2400000-0000-4000-8000-0000000000b1', 5, null, 'upfront', null, '2027-01-05')
  ) as v(n, org, patient, service, qty, valid, mode, owner, sold);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '24000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '2400000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.appt(p text) returns uuid language sql immutable as $$
  select ('aa240000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.appt(text) to authenticated;

create function pg_temp.sale(p text) returns uuid language sql immutable as $$
  select ('5a240000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.sale(text) to authenticated;

-- Atendimento avulso de 250,00 da Ana (clínica A), um por dia de março.
create function pg_temp.mk(p_id text, p_day integer, p_pro text default '02')
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id,
      professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values (pg_temp.appt(p_id), pg_temp.org('a'), 'f2400000-0000-4000-8000-0000000000a1',
      'e2400000-0000-4000-8000-0000000000a1', ('24000000-0000-4000-8000-0000000000' || p_pro)::uuid,
      make_timestamptz(2027, 3, p_day, 10, 0, 0, 'UTC'), 60, 'single', 25000)
$$;
grant execute on function pg_temp.mk(text, integer, text) to authenticated;

-- Lançamentos do atendimento: "valor,situação,venda?" (vazio = nenhum). security definer: confere
-- o que o banco gravou.
create function pg_temp.charge(p text) returns text language sql security definer as $$
  select coalesce(string_agg(concat_ws(',', e.amount_cents, e.status,
           case when e.sale_id is null then 'avulso' else right(e.sale_id::text, 2) end), ';'), '')
    from public.finance_entries e where e.appointment_id = pg_temp.appt(p)
$$;
grant execute on function pg_temp.charge(text) to authenticated;

create function pg_temp.row_of(p text) returns text language sql security definer as $$
  select concat_ws(',', a.status, a.charge_kind, coalesce(a.price_cents::text, '-'),
           coalesce(right(a.sale_id::text, 2), '-'),
           coalesce(right(a.sales_owner_user_id::text, 2), '-'))
    from public.appointments a where a.id = pg_temp.appt(p)
$$;
grant execute on function pg_temp.row_of(text) to authenticated;

create function pg_temp.pay(p text) returns void language sql security definer as $$
  update public.finance_entries set status = 'paid', paid_at = now()
   where appointment_id = pg_temp.appt(p)
$$;
grant execute on function pg_temp.pay(text) to authenticated;

create function pg_temp.sale_count(p_req text) returns integer language sql security definer as $$
  select count(*)::integer from public.sales s where s.client_request_id = p_req::uuid
$$;
grant execute on function pg_temp.sale_count(text) to authenticated;

-- register_sale de um pacote da Ana ligado a um atendimento.
create function pg_temp.reg_link(p_req text, p_appt text, p_mode text default 'upfront',
    p_patient text default 'a1', p_org text default 'a')
returns uuid language sql as $$
  select public.register_sale(
    pg_temp.org(p_org),
    jsonb_build_object(
      'client_request_id', p_req, 'patient_id', 'f2400000-0000-4000-8000-0000000000' || p_patient,
      'service_id', 'e2400000-0000-4000-8000-0000000000a1', 'kind', 'package', 'quantity', 5,
      'full_price_cents', 65000, 'discount_cents', 0, 'total_cents', 65000,
      'unit_price_cents', 13000, 'payment_mode', p_mode),
    case when p_mode = 'upfront'
      then '[{"amount_cents": 65000, "due_date": "2027-03-01"}]'::jsonb else '[]'::jsonb end,
    '[]'::jsonb,
    pg_temp.appt(p_appt))
$$;
grant execute on function pg_temp.reg_link(text, text, text, text, text) to authenticated;

-- Atendimentos (como postgres: os gatilhos de cobrança valem do mesmo jeito).
select pg_temp.mk(v.id, v.day, v.pro)
  from (values ('01', 1, '02'), ('02', 2, '02'), ('03', 3, '02'), ('04', 4, '03'), ('05', 5, '02'),
               ('06', 6, '02'), ('07', 7, '02'), ('08', 8, '02'), ('09', 9, '02'), ('10', 10, '02'),
               ('11', 11, '02'), ('12', 12, '02'), ('13', 13, '02'), ('14', 14, '03'),
               ('15', 15, '02'), ('16', 16, '02')) as v(id, day, pro);

-- ===========================================================================
-- Estrutura e privilégios
-- ===========================================================================
select is_empty(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where ((n.nspname = 'public' and p.proname in ('set_appointment_status',
                'move_appointment_to_sale', 'appointment_charge_status', 'appointment_sale_options',
                'register_sale'))
             or (n.nspname = 'app' and p.proname = 'appointment_sale_target'))
        and (has_function_privilege('anon', p.oid, 'EXECUTE')
             or has_function_privilege('service_role', p.oid, 'EXECUTE')
             or not has_function_privilege('authenticated', p.oid, 'EXECUTE')) $$,
  'só a sessão do app chama as funções do painel');
select is(
  (select string_agg(p.proname || ':' || p.prosecdef, ' ' order by p.proname)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('set_appointment_status', 'move_appointment_to_sale', 'register_sale')),
  'move_appointment_to_sale:false register_sale:false set_appointment_status:false',
  'as funções que gravam rodam como quem chama, e register_sale não tem sobrecarga');

set local role authenticated;

-- ===========================================================================
-- Situação
-- ===========================================================================
select pg_temp.act_as('01');
select lives_ok($$ select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('01'), 'cancelled', null, '  Viajou  ', 'clinic') $$,
  'desmarcar pela função');
select is(pg_temp.charge('01'), '', 'desmarcado: a receita avulsa pendente some');
select is((select status_reason from public.appointments where id = pg_temp.appt('01')), 'Viajou',
  'o motivo fica no atendimento');
select lives_ok($$ select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('01'), 'scheduled', null, null) $$,
  'voltar a agendado');
select is(pg_temp.charge('01'), '25000,pending,avulso', 'voltar recria a receita');
select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('01'), 'no_show', null, null);
select is(pg_temp.charge('01'), '25000,pending,avulso', 'a falta mantém a receita');
select throws_ok($$ select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('01'), 'apagado', null, null) $$,
  'invalid_status', 'situação que não existe');
select throws_ok($$ select public.set_appointment_status(pg_temp.org('b'), pg_temp.appt('01'), 'done', null, null) $$,
  'appointment_not_found', 'atendimento de A pela clínica B não é achado');

select pg_temp.act_as('04');
select throws_ok($$ select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('02'), 'done', null, null) $$,
  'status_via_record', 'nível "pelo prontuário" não muda a situação');

select pg_temp.act_as('02');
select lives_ok($$ select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('02'), 'done', null, null) $$,
  'profissional muda a situação do próprio');
select throws_ok($$ select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('04'), 'done', null, null) $$,
  'appointment_not_found', '"só os meus" não alcança o atendimento de outro');

select pg_temp.act_as('07');
select throws_ok($$ select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('02'), 'cancelled', null, null) $$,
  'appointment_not_found', 'administrador de B não mexe em A');
select pg_temp.act_as('09');
select throws_ok($$ select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('02'), 'cancelled', null, null) $$,
  'appointment_not_found', 'sem permissão não acha');
select is(pg_temp.row_of('02'), 'done,single,25000,-,-', 'nada mudou pelas recusas');

-- ===========================================================================
-- Usar em um pacote
-- ===========================================================================
select pg_temp.act_as('01');
select lives_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('03'), pg_temp.sale('a2')) $$,
  'avulso passa para o pacote pago à vista');
select is(pg_temp.row_of('03'), 'scheduled,package,-,a2,03', 'cobrança, venda e responsável vêm da venda');
select is(pg_temp.charge('03'), '', 'a receita avulsa pendente é apagada');
select is((select b.scheduled from public.sale_balances(pg_temp.org('a'), array[pg_temp.sale('a2')]) b), 1,
  'o atendimento conta na venda');

select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('05'), pg_temp.sale('a1'));
select is(pg_temp.charge('05'), '13000,pending,a1', 'pacote por atendimento: a cobrança passa a ser o valor da sessão');
select lives_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('05'), pg_temp.sale('a1')) $$,
  'repetir o vínculo não faz nada');

select pg_temp.pay('06');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('06'), pg_temp.sale('a2')) $$,
  'charge_already_paid', 'cobrança paga não vira pacote');
select is(pg_temp.charge('06'), '25000,paid,avulso', 'o pagamento fica intacto');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('a3')) $$,
  'sale_service_mismatch', 'venda de outro serviço');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('a4')) $$,
  'sale_patient_mismatch', 'venda de outro paciente');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('b1')) $$,
  'sale_not_found', 'venda de outra clínica');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('a6')) $$,
  'sale_expired', 'pacote vencido no dia do atendimento');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('a2'), '2000-01-01T00:00:00Z') $$,
  'appointment_changed', 'atendimento mudado depois que a tela o leu');
select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('08'), pg_temp.sale('a5'));
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('a5')) $$,
  'sale_exhausted', 'pacote sem sessão livre');
select is(pg_temp.charge('07'), '25000,pending,avulso', 'recusa não mexe na cobrança');

select pg_temp.act_as('06');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('a2')) $$,
  '42501', 'forbidden', 'quem só muda a situação não troca a cobrança');
select pg_temp.act_as('05');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('a2')) $$,
  'appointment_not_found', 'sem editar a agenda não acha o atendimento');
select pg_temp.act_as('02');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('04'), pg_temp.sale('a2')) $$,
  'appointment_not_found', '"só os meus" não troca a cobrança do atendimento de outro');
select pg_temp.act_as('07');
select throws_ok($$ select public.move_appointment_to_sale(pg_temp.org('a'), pg_temp.appt('07'), pg_temp.sale('a2')) $$,
  'appointment_not_found', 'administrador de B não vincula nada em A');

-- ===========================================================================
-- Vender um pacote novo a partir do atendimento
-- ===========================================================================
select pg_temp.act_as('01');
select lives_ok($$ select pg_temp.reg_link('24000000-0000-4000-8000-00000000e001', '09') $$,
  'venda à vista ligada ao atendimento');
select is(
  (select concat_ws(',', a.charge_kind, (a.sale_id = s.id)::text, b.scheduled, b.unscheduled)
     from public.appointments a
     join public.sales s on s.client_request_id = '24000000-0000-4000-8000-00000000e001'
     cross join lateral public.sale_balances(pg_temp.org('a'), array[s.id]) b
    where a.id = pg_temp.appt('09')),
  'package,true,1,4', 'o atendimento vira a 1ª sessão');
select is(pg_temp.charge('09'), '', 'a receita avulsa some');
select lives_ok($$ select pg_temp.reg_link('24000000-0000-4000-8000-00000000e001', '09') $$,
  'pedido repetido devolve a mesma venda');
select is(pg_temp.sale_count('24000000-0000-4000-8000-00000000e001'), 1, 'uma venda só');
select pg_temp.reg_link('24000000-0000-4000-8000-00000000e002', '10', 'per_session');
select is((select split_part(pg_temp.charge('10'), ',', 1) || ',' || split_part(pg_temp.charge('10'), ',', 2)),
  '13000,pending', 'por atendimento: nasce a cobrança da sessão');

select pg_temp.pay('11');
select throws_ok($$ select pg_temp.reg_link('24000000-0000-4000-8000-00000000e003', '11') $$,
  'charge_already_paid', 'avulso já pago não vira 1ª sessão');
select is(pg_temp.sale_count('24000000-0000-4000-8000-00000000e003'), 0, 'e a venda inteira é desfeita');
select throws_ok($$ select pg_temp.reg_link('24000000-0000-4000-8000-00000000e004', '12', 'upfront', 'a2') $$,
  'sale_patient_mismatch', 'venda para outro paciente não leva o atendimento');
select public.set_appointment_status(pg_temp.org('a'), pg_temp.appt('12'), 'cancelled', null, null, 'clinic');
select throws_ok($$ select pg_temp.reg_link('24000000-0000-4000-8000-00000000e005', '12') $$,
  'appointment_cancelled', 'atendimento desmarcado não vira 1ª sessão');
select pg_temp.act_as('05');
select throws_ok($$ select pg_temp.reg_link('24000000-0000-4000-8000-00000000e006', '13') $$,
  'appointment_not_found', 'quem vende sem editar a agenda não leva o atendimento');
select is(pg_temp.sale_count('24000000-0000-4000-8000-00000000e006'), 0, 'e nada é vendido');
select pg_temp.act_as('07');
select throws_ok($$ select public.register_sale(pg_temp.org('b'),
    jsonb_build_object('client_request_id', '24000000-0000-4000-8000-00000000e007',
      'patient_id', 'f2400000-0000-4000-8000-0000000000b1',
      'service_id', 'e2400000-0000-4000-8000-0000000000b1', 'kind', 'package', 'quantity', 1,
      'full_price_cents', 100, 'discount_cents', 0, 'total_cents', 100, 'unit_price_cents', 100,
      'payment_mode', 'per_session'),
    '[]'::jsonb, '[]'::jsonb, pg_temp.appt('13')) $$,
  'appointment_not_found', 'venda de B não leva atendimento de A');
select is(pg_temp.charge('13'), '25000,pending,avulso', 'o atendimento de A não mudou');

-- Tela desatualizada: outra pessoa já mexeu no atendimento. Sem isto nasceriam duas vendas.
select pg_temp.act_as('01');
select throws_ok($$ select public.register_sale(pg_temp.org('a'),
    jsonb_build_object('client_request_id', '24000000-0000-4000-8000-00000000e008',
      'patient_id', 'f2400000-0000-4000-8000-0000000000a1',
      'service_id', 'e2400000-0000-4000-8000-0000000000a1', 'kind', 'package', 'quantity', 5,
      'full_price_cents', 65000, 'discount_cents', 0, 'total_cents', 65000,
      'unit_price_cents', 13000, 'payment_mode', 'per_session'),
    '[]'::jsonb, '[]'::jsonb, pg_temp.appt('13'), '2000-01-01T00:00:00Z'::timestamptz) $$,
  'appointment_changed', 'venda ligada com o atendimento já mudado é recusada');
select is(pg_temp.sale_count('24000000-0000-4000-8000-00000000e008'), 0, 'nada é vendido');
select is(pg_temp.charge('13'), '25000,pending,avulso', 'o atendimento segue como estava');

-- ===========================================================================
-- Exclusão
-- ===========================================================================
select pg_temp.act_as('01');
select pg_temp.pay('15');
select throws_ok($$ delete from public.appointments where id = pg_temp.appt('15') $$,
  'charge_already_paid', 'atendimento com receita paga não se exclui');
select lives_ok($$ delete from public.appointments where id = pg_temp.appt('16') $$,
  'com a receita pendente exclui');
select is(pg_temp.charge('16'), '', 'e leva a receita pendente');

-- ===========================================================================
-- Pendente ou Pago para quem vê a agenda, sem o valor
-- ===========================================================================
select pg_temp.act_as('02');
select is(public.appointment_charge_status(pg_temp.org('a'), pg_temp.appt('15')), 'paid',
  'profissional sem financeiro sabe que está pago');
select is(public.appointment_charge_status(pg_temp.org('a'), pg_temp.appt('13')), 'pending',
  'e que está pendente');
select is(public.appointment_charge_status(pg_temp.org('a'), pg_temp.appt('03')), null,
  'sem lançamento: nulo');
select is_empty($$ select 1 from public.finance_entries where organization_id = pg_temp.org('a') $$,
  'mas não lê lançamento nenhum');
select is_empty($$ select 1 from public.appointments where id = pg_temp.appt('14') $$,
  'nem o atendimento de outro profissional');
select is(public.appointment_charge_status(pg_temp.org('a'), pg_temp.appt('14')), null,
  'nem a situação da cobrança dele');
select pg_temp.act_as('07');
select throws_ok($$ select public.appointment_charge_status(pg_temp.org('a'), pg_temp.appt('13')) $$,
  '42501', 'forbidden', 'outra clínica não pergunta por A');
select is(public.appointment_charge_status(pg_temp.org('b'), pg_temp.appt('13')), null,
  'nem pela própria clínica sobre atendimento de A');
select pg_temp.act_as('09');
select throws_ok($$ select public.appointment_charge_status(pg_temp.org('a'), pg_temp.appt('13')) $$,
  '42501', 'forbidden', 'sem ver a agenda não pergunta');

-- ===========================================================================
-- Pacotes que podem receber o atendimento
-- ===========================================================================
select pg_temp.act_as('01');
select results_eq(
  $$ select right(sale_id::text, 2), payment_mode, unit_price_cents, unscheduled
       from public.appointment_sale_options(pg_temp.org('a'), pg_temp.appt('05'))
      where sale_id::text like '5a24%' order by 1 $$,
  $$ values ('a2', 'upfront', 13000::bigint, 4) $$,
  'só pacotes do paciente e do serviço, com saldo e validade, sem o atual');
select pg_temp.act_as('02');
select is(
  (select count(*)::integer from public.appointment_sale_options(pg_temp.org('a'), pg_temp.appt('13'))
    where unit_price_cents is not null), 0,
  'sem financeiro as opções vêm sem valor');
select isnt_empty($$ select 1 from public.appointment_sale_options(pg_temp.org('a'), pg_temp.appt('13')) $$,
  'mas vêm');
select throws_ok($$ select * from public.appointment_sale_options(pg_temp.org('a'), pg_temp.appt('14')) $$,
  '42501', 'forbidden', '"só os meus" não lê opções do atendimento de outro');
select pg_temp.act_as('06');
select throws_ok($$ select * from public.appointment_sale_options(pg_temp.org('a'), pg_temp.appt('13')) $$,
  '42501', 'forbidden', 'sem editar a agenda não lê opções');
select pg_temp.act_as('07');
select throws_ok($$ select * from public.appointment_sale_options(pg_temp.org('a'), pg_temp.appt('13')) $$,
  '42501', 'forbidden', 'outra clínica não lê opções de A');
select throws_ok($$ select * from public.appointment_sale_options(pg_temp.org('b'), pg_temp.appt('13')) $$,
  '42501', 'forbidden', 'nem pela própria clínica sobre atendimento de A');

-- Quem vê o financeiro do paciente lê o lançamento do atendimento.
select pg_temp.act_as('08');
select isnt_empty($$ select 1 from public.finance_entries where appointment_id = pg_temp.appt('13') $$,
  'patients.finance_view lê o lançamento do atendimento');

reset role;
select * from finish();
rollback;
