-- Ficha do paciente (tarefa 1.11): revelação do documento e resumo.
begin;
select plan(24);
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

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2800000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-280-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10),
  ('b2800000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-280-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10);

select app.seed_default_roles('a2800000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b2800000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('28000000-0000-4000-8000-000000000001', 'admin.a@teste280.local'),
  ('28000000-0000-4000-8000-000000000002', 'prof.a@teste280.local');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, 'administrative', 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = 'Administrador(a)')
  from (values
    ('a2800000-0000-4000-8000-00000000000a'::uuid, '28000000-0000-4000-8000-000000000001'::uuid)
  ) as v(org, usr);

-- role com patients.view own para profissional: usar Profissional padrão (own)
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a2800000-0000-4000-8000-00000000000a'::uuid, '28000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'active',
       (select r.id from public.roles r where r.organization_id = 'a2800000-0000-4000-8000-00000000000a' and r.name = 'Profissional');

insert into public.patients (id, organization_id, full_name, tax_id, phone_e164) values
  ('f2800000-0000-4000-8000-0000000000a1', 'a2800000-0000-4000-8000-00000000000a', 'Ana', '123456789', '+351912345678');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '28000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

-- admin revela e registra
set local role authenticated;
select pg_temp.act_as('1');
select is(public.reveal_patient_tax_id('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1'), '123456789', 'revela documento');
select ok(exists (select 1 from app.audit_log where entity = 'patient.tax_id' and action = 'read' and organization_id = 'a2800000-0000-4000-8000-00000000000a'), 'registra leitura');

-- paciente sem documento não registra (inserir outro)
reset role;
insert into public.patients (id, organization_id, full_name) values ('f2800000-0000-4000-8000-0000000000a2', 'a2800000-0000-4000-8000-00000000000a', 'Sem Doc');
set local role authenticated;
select pg_temp.act_as('1');
select is(public.reveal_patient_tax_id('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a2'), null, 'sem documento retorna null');

-- testar outra clínica
select throws_ok(
  $$ select public.reveal_patient_tax_id('b2800000-0000-4000-8000-00000000000b', 'f2800000-0000-4000-8000-0000000000a1') $$,
  '42501', 'forbidden', 'outra clínica recusada'
);

-- admin recebe todos os blocos
select pg_temp.act_as('1');
select ok(public.patient_summary('a2800000-0000-4000-8000-00000000000a','f2800000-0000-4000-8000-0000000000a1') ?& array['next_appointment','last_visit','sales','finance_open_cents'], 'admin recebe o resumo completo');

-- profissional "só os meus" não alcança paciente alheio
select pg_temp.act_as('2');
select throws_ok($$ select public.reveal_patient_tax_id('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1') $$, '42501', 'forbidden', 'documento de paciente alheio recusado');
select throws_ok($$ select public.patient_summary('a2800000-0000-4000-8000-00000000000a','f2800000-0000-4000-8000-0000000000a1') $$, '42501', 'forbidden', 'resumo de paciente alheio recusado');

-- sem patients.finance_view o resumo vem sem dinheiro (perfil próprio, só com patients.view)
reset role;
insert into public.roles (id, organization_id, name) values ('28000000-0000-4000-8000-0000000000f1', 'a2800000-0000-4000-8000-00000000000a', 'Só cadastro');
insert into public.role_permissions (role_id, organization_id, permission_key, scope)
values ('28000000-0000-4000-8000-0000000000f1', 'a2800000-0000-4000-8000-00000000000a', 'patients.view', 'team');
insert into auth.users (id, email) values ('28000000-0000-4000-8000-000000000003', 'cadastro.a@teste280.local');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
values ('a2800000-0000-4000-8000-00000000000a', '28000000-0000-4000-8000-000000000003', 'administrative', 'active', '28000000-0000-4000-8000-0000000000f1');
set local role authenticated;
select pg_temp.act_as('3');
select is(public.patient_summary('a2800000-0000-4000-8000-00000000000a','f2800000-0000-4000-8000-0000000000a1') ?| array['finance_open_cents','finance_overdue_cents','finance_overdue_count'], false, 'sem finance_view sem chaves de dinheiro');

-- a validade do pacote aparece no resumo
reset role;
insert into public.services (id, organization_id, name, duration_min, sells_package, single_price_cents)
values ('28000000-0000-4000-8000-0000000000e1', 'a2800000-0000-4000-8000-00000000000a', 'Fisioterapia', 60, true, 15000);
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity, full_price_cents,
  discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id, valid_until)
values ('28000000-0000-4000-8000-0000000000c1', 'a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', '28000000-0000-4000-8000-0000000000e1',
  'package', 5, 65000, 0, 65000, 13000, 'upfront', gen_random_uuid(), date '2027-06-30');
set local role authenticated;
select pg_temp.act_as('1');
select is(public.patient_summary('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1') #>> '{sales,0,valid_until}', '2027-06-30', 'validade do pacote no resumo');

-- saldo do pacote (realizados e marcados) e quantidade de parcelas vencidas
reset role;
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
  starts_at, duration_min, status, charge_kind, sale_id)
select 'a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', '28000000-0000-4000-8000-0000000000e1', '28000000-0000-4000-8000-000000000002',
  v.at, 60, v.status, 'package', '28000000-0000-4000-8000-0000000000c1'
  from (values (timestamptz '2026-01-05 09:00+00', 'done'), (timestamptz '2027-05-05 09:00+00', 'scheduled'),
    (timestamptz '2027-05-06 09:00+00', 'cancelled')) as v(at, status);
insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date, status, patient_id, category_id)
select 'a2800000-0000-4000-8000-00000000000a', 'income', v.d, 1000, v.due, 'pending', 'f2800000-0000-4000-8000-0000000000a1',
  (select id from public.finance_categories where organization_id = 'a2800000-0000-4000-8000-00000000000a' and kind = 'income' limit 1)
  from (values ('vencida 1', date '2020-01-01'), ('vencida 2', date '2020-02-01'), ('futura', date '2099-01-01')) as v(d, due);
set local role authenticated;
select pg_temp.act_as('1');
select is(public.patient_summary('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1') #>> '{sales,0,done}', '1', 'realizados do pacote');
select is(public.patient_summary('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1') #>> '{sales,0,scheduled}', '1', 'marcados do pacote');
select is(public.patient_summary('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1') #>> '{sales,0,remaining}', '4', 'restantes do pacote');
select is(public.patient_summary('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1') ->> 'finance_overdue_count', '2', 'parcelas vencidas');
reset role;
delete from public.finance_entries where organization_id = 'a2800000-0000-4000-8000-00000000000a' and patient_id = 'f2800000-0000-4000-8000-0000000000a1';
delete from public.appointments where organization_id = 'a2800000-0000-4000-8000-00000000000a' and sale_id = '28000000-0000-4000-8000-0000000000c1';

-- paciente com atendimento em aberto não é arquivado
reset role;
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
  starts_at, duration_min, status, charge_kind)
values ('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', '28000000-0000-4000-8000-0000000000e1', '28000000-0000-4000-8000-000000000002',
  timestamptz '2027-03-01 09:00+00', 60, 'scheduled', 'courtesy');
set local role authenticated;
select pg_temp.act_as('1');
select throws_ok($$ update public.patients set archived_at = now() where organization_id = 'a2800000-0000-4000-8000-00000000000a' and id = 'f2800000-0000-4000-8000-0000000000a1' $$,
  '23514', 'patient_has_open_appointments', 'com atendimento em aberto não arquiva');
reset role;
update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic' where organization_id = 'a2800000-0000-4000-8000-00000000000a' and patient_id = 'f2800000-0000-4000-8000-0000000000a1';
set local role authenticated;
select pg_temp.act_as('1');
select lives_ok($$ update public.patients set archived_at = now() where organization_id = 'a2800000-0000-4000-8000-00000000000a' and id = 'f2800000-0000-4000-8000-0000000000a1' $$,
  'sem atendimento em aberto arquiva');

-- desmarcar todos e arquivar, numa só operação
reset role;
update public.patients set archived_at = null where organization_id = 'a2800000-0000-4000-8000-00000000000a' and id = 'f2800000-0000-4000-8000-0000000000a1';
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
  starts_at, duration_min, status, charge_kind)
values ('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', '28000000-0000-4000-8000-0000000000e1', '28000000-0000-4000-8000-000000000002',
  timestamptz '2027-04-01 09:00+00', 60, 'scheduled', 'courtesy');
set local role authenticated;
select pg_temp.act_as('1');
select is(public.archive_patient_cancelling('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', (select updated_at from public.patients where id = 'f2800000-0000-4000-8000-0000000000a1'), 1, 'motivo'), 1,
  'desmarca o atendimento em aberto e arquiva');
reset role;
select ok(
  (select archived_at is not null from public.patients where id = 'f2800000-0000-4000-8000-0000000000a1')
  and not exists (select 1 from public.appointments where organization_id = 'a2800000-0000-4000-8000-00000000000a' and patient_id = 'f2800000-0000-4000-8000-0000000000a1' and status = 'scheduled'),
  'ficou arquivado e sem atendimento em aberto');

-- arquivado não ganha atendimento nem reabre um desmarcado
select throws_ok($$ insert into public.appointments (organization_id, patient_id, service_id, professional_user_id, starts_at, duration_min, status, charge_kind)
  values ('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', '28000000-0000-4000-8000-0000000000e1', '28000000-0000-4000-8000-000000000002', timestamptz '2027-07-01 09:00+00', 60, 'scheduled', 'courtesy') $$,
  '23514', 'patient_archived', 'arquivado não ganha atendimento');
select throws_ok($$ update public.appointments set status = 'scheduled' where organization_id = 'a2800000-0000-4000-8000-00000000000a' and patient_id = 'f2800000-0000-4000-8000-0000000000a1' and starts_at = timestamptz '2027-04-01 09:00+00' $$,
  '23514', 'patient_archived', 'desmarcado de arquivado não reabre');

-- quantidade diferente da confirmada, cadastro mudado, outra clínica e agenda "só a minha"
update public.patients set archived_at = null where id = 'f2800000-0000-4000-8000-0000000000a1';
update public.appointments set status = 'scheduled' where organization_id = 'a2800000-0000-4000-8000-00000000000a' and patient_id = 'f2800000-0000-4000-8000-0000000000a1' and starts_at = timestamptz '2027-04-01 09:00+00';
set local role authenticated;
select pg_temp.act_as('1');
select throws_ok($$ select public.archive_patient_cancelling('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', (select updated_at from public.patients where id = 'f2800000-0000-4000-8000-0000000000a1'), 0, 'motivo') $$,
  '23514', 'patient_open_changed', 'quantidade diferente da confirmada não desmarca');
select throws_ok($$ select public.archive_patient_cancelling('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', timestamptz '2000-01-01', 1, 'motivo') $$,
  '23514', 'patient_changed', 'cadastro mudado avisa para recarregar');
select throws_ok($$ select public.archive_patient_cancelling('b2800000-0000-4000-8000-00000000000b', 'f2800000-0000-4000-8000-0000000000a1', now(), 1, 'motivo') $$,
  '23514', 'patient_open_changed', 'outra clínica não alcança nada');
reset role;
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select '28000000-0000-4000-8000-0000000000f1', 'a2800000-0000-4000-8000-00000000000a', k, s, l
  from (values ('patients.edit', null, null), ('patients.archive', null, null), ('agenda.view', 'own', null),
    ('agenda.change_status', 'own', 'free')) as v(k, s, l);
set local role authenticated;
select pg_temp.act_as('3');
select throws_ok($$ select public.archive_patient_cancelling('a2800000-0000-4000-8000-00000000000a', 'f2800000-0000-4000-8000-0000000000a1', (select updated_at from public.patients where id = 'f2800000-0000-4000-8000-0000000000a1'), 0, 'motivo') $$,
  '23514', 'patient_has_open_appointments', 'com agenda só a minha, atendimento alheio trava tudo');
reset role;

-- anon não executa
reset role;
select ok(
  not has_function_privilege('anon', 'public.reveal_patient_tax_id(uuid,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.patient_summary(uuid,uuid)', 'EXECUTE'),
  'anon não executa'
);

select * from finish();
rollback;