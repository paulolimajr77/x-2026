-- Tarefa 1.36 (correções acumuladas, parte 2), parte de banco:
--  a) "Cobrança a definir" só em serviço sem venda avulsa (pending_requires_package_only), salvo
--     quando a origem da escrita é a IA ('ai_agent' ou 'assistant');
--  f) save_service confere o updated_at visto (service_changed);
--  g) lançamento "ajuste da venda" não leva forma de pagamento desligada na clínica;
--  h) motivos de fábrica no idioma da clínica ("sem contacto" em pt-PT);
--  i) public.change_appointment_status_reason: troca só o motivo de Falta/Desmarcado.
-- Inclui permissão, "só os meus" e isolamento A x B. Tudo dentro de begin/rollback.
begin;
select plan(63);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- As vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack é do 392.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal (pt-PT), B = Brasil (pt-BR)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3980000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-398-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b3980000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-398-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-398-%';

insert into auth.users (id, email)
select ('39800000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste398.local'
  from unnest(array['1', '2', '3', '4']) as n;

insert into public.roles (id, organization_id, name) values
  ('c3980000-0000-4000-8000-000000000002', 'a3980000-0000-4000-8000-00000000000a', 'Só situação'),
  ('c3980000-0000-4000-8000-000000000003', 'a3980000-0000-4000-8000-00000000000a', 'Só os meus');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  -- 2 lê a agenda toda e muda a situação, mas não edita atendimento.
  ('c3980000-0000-4000-8000-000000000002', 'a3980000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3980000-0000-4000-8000-000000000002', 'a3980000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free'),
  -- 3 lê a agenda toda, edita só os próprios atendimentos.
  ('c3980000-0000-4000-8000-000000000003', 'a3980000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3980000-0000-4000-8000-000000000003', 'a3980000-0000-4000-8000-00000000000a', 'agenda.edit', 'own', null);

-- 1 admin A; 2 só situação A; 3 "só os meus" A; 4 admin B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('39800000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3980000-0000-4000-8000-00000000000a'::uuid, '1', 'health_professional', 'Administrador(a)'),
    ('a3980000-0000-4000-8000-00000000000a'::uuid, '2', 'administrative', 'Só situação'),
    ('a3980000-0000-4000-8000-00000000000a'::uuid, '3', 'health_professional', 'Só os meus'),
    ('b3980000-0000-4000-8000-00000000000b'::uuid, '4', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3980000-0000-4000-8000-0000000000a1', 'a3980000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3980000-0000-4000-8000-0000000000b1', 'b3980000-0000-4000-8000-00000000000b', 'Bia Brito');

-- a1 Fisio: avulso e pacote. a2 Pilates: só pacote. a3 Só avulso. a4 Pacote antigo: só pacote
-- (vira avulso depois, para o caso da linha antiga). b1 de B. Os de A com IVA (Portugal).
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, vat_mode, vat_rate_bp) values
  ('e3980000-0000-4000-8000-0000000000a1', 'a3980000-0000-4000-8000-00000000000a', 'Fisio', 30, true, true, false, 4000, 'rate', 2300),
  ('e3980000-0000-4000-8000-0000000000a2', 'a3980000-0000-4000-8000-00000000000a', 'Pilates', 30, false, true, false, 4000, 'rate', 2300),
  ('e3980000-0000-4000-8000-0000000000a3', 'a3980000-0000-4000-8000-00000000000a', 'Só avulso', 30, true, false, false, 4000, 'rate', 2300),
  ('e3980000-0000-4000-8000-0000000000a4', 'a3980000-0000-4000-8000-00000000000a', 'Pacote antigo', 30, false, true, false, 4000, 'rate', 2300),
  ('e3980000-0000-4000-8000-0000000000b1', 'b3980000-0000-4000-8000-00000000000b', 'Serviço B', 30, true, true, false, 4000, null, null);

-- Ajudantes ------------------------------------------------------------------
create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '39800000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '3980000-0000-4000-8000-00000000000' || p)::uuid
$$;
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('39800000-0000-4000-8000-00000000000' || p)::uuid
$$;
create function pg_temp.svc(p text) returns uuid language sql immutable as $$
  select ('e3980000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.appt(p text) returns uuid language sql immutable as $$
  select ('d3980000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.sid(p text) returns uuid language sql immutable as $$
  select ('5a398000-0000-4000-8000-0000000000' || p)::uuid
$$;
-- Id de um motivo pelo texto (definer: lido como dono, também onde a RLS esconde).
create function pg_temp.reason(p_label text, p_org text default 'a') returns uuid
language sql stable security definer as $$
  select id from public.appointment_status_reasons
   where organization_id = pg_temp.org(p_org) and label = p_label
$$;
-- O que a troca de motivo não pode mexer: situação, cobrança, preço e lançamentos.
create function pg_temp.snap(p text) returns text language sql stable security definer as $$
  select a.status || '|' || a.charge_kind || '|' || coalesce(a.price_cents::text, '-') || '|'
         || coalesce((select string_agg(e.amount_cents || ',' || e.status, ';' order by e.id)
                        from public.finance_entries e where e.appointment_id = a.id), '')
    from public.appointments a where a.id = pg_temp.appt(p)
$$;
-- Motivo e observação do atendimento (definer).
create function pg_temp.why(p text) returns text language sql stable security definer as $$
  select coalesce(a.status_reason_id::text, '-') || '|' || coalesce(a.status_reason, '-')
    from public.appointments a where a.id = pg_temp.appt(p)
$$;
create function pg_temp.svc_at(p text) returns timestamptz language sql stable security definer as $$
  select s.updated_at from public.services s where s.id = pg_temp.svc(p)
$$;
create function pg_temp.ver(p text) returns timestamptz language sql stable security definer as $$
  select s.updated_at from public.sales s where s.id = pg_temp.sid(p)
$$;
-- INSERT de um atendimento de A (sem situação: agendado).
create function pg_temp.mk(p_id text, p_kind text, p_service text, p_price bigint default null)
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id,
      professional_user_id, starts_at, duration_min, charge_kind, price_cents)
  values (pg_temp.appt(p_id), pg_temp.org('a'), 'f3980000-0000-4000-8000-0000000000a1',
      pg_temp.svc(p_service), pg_temp.u('1'),
      '2027-04-05 08:00+00'::timestamptz + (p_id::int * interval '1 hour'), 30, p_kind, p_price)
$$;
-- A troca de motivo, como a tela chama.
create function pg_temp.swap(p_id text, p_reason uuid, p_note text default null, p_org text default 'a')
returns void language plpgsql as $$
begin
  perform public.change_appointment_status_reason(pg_temp.org(p_org), pg_temp.appt(p_id), p_reason, p_note);
end;
$$;
-- save_service do Fisio com o updated_at visto.
create function pg_temp.save_fisio(p_org text, p_name text, p_seen timestamptz)
returns uuid language plpgsql as $$
begin
  return public.save_service(pg_temp.org(p_org),
    jsonb_build_object('id', pg_temp.svc('a1'), 'name', p_name, 'duration_min', 30,
      'sells_single', true, 'sells_package', true, 'sells_plan', false, 'single_price_cents', 4000,
      'vat_mode', 'rate', 'vat_rate_bp', 2300),
    '[]', '[]', '[{"sessions":5,"total_cents":18000,"sort":0}]', null,
    p_expected_updated_at => p_seen);
end;
$$;
grant execute on function pg_temp.act_as(text), pg_temp.org(text), pg_temp.u(text), pg_temp.svc(text),
  pg_temp.appt(text), pg_temp.sid(text), pg_temp.reason(text, text), pg_temp.snap(text), pg_temp.why(text),
  pg_temp.svc_at(text), pg_temp.ver(text), pg_temp.mk(text, text, text, bigint),
  pg_temp.swap(text, uuid, text, text), pg_temp.save_fisio(text, text, timestamptz)
  to authenticated, service_role;

create temp table keep (k text primary key, v text);
grant all on keep to authenticated;

-- ===========================================================================
-- (h) Motivos de fábrica no idioma da clínica
-- ===========================================================================
select results_eq(
  $$ select label from public.appointment_status_reasons
      where organization_id = pg_temp.org('a') and system_key is null order by sort $$,
  $$ values ('Esqueceu'::text), ('Não avisou / sem contacto'), ('Imprevisto pessoal ou familiar'),
            ('Problema de saúde'), ('Trabalho ou compromisso'), ('Trânsito, transporte ou clima'),
            ('Desistiu do tratamento'), ('Outro') $$,
  'clínica nova de Portugal: "sem contacto"; os outros rótulos iguais');
select is(
  (select string_agg(system_key, ',' order by sort) from public.appointment_status_reasons
    where organization_id = pg_temp.org('a') and system_key is not null),
  'patient_archived,sale_cancelled,payment_expired', 'clínica de Portugal mantém os três motivos de sistema');
select is(
  (select label from public.appointment_status_reasons
    where organization_id = pg_temp.org('b') and sort = 2 and system_key is null),
  'Não avisou / sem contato', 'clínica nova do Brasil continua "sem contato"');
-- A migration corrige as clínicas de Portugal que já existiam (rótulo de fábrica não editado).
select is(
  (select count(*)::int from public.appointment_status_reasons r
     join public.organizations o on o.id = r.organization_id
    where o.locale = 'pt-PT' and o.slug not like 'teste-398-%'
      and r.system_key is null and r.label = 'Não avisou / sem contato'),
  0, 'nenhuma clínica de Portugal já criada fica com "sem contato"');
select is(
  (select count(*)::int from public.appointment_status_reasons r
     join public.organizations o on o.id = r.organization_id
    where o.locale = 'pt-BR' and o.slug not like 'teste-398-%' and r.label = 'Não avisou / sem contacto'),
  0, 'clínica do Brasil já criada não ganha "sem contacto"');
-- Rótulo editado pela clínica não muda ao semear de novo.
update public.appointment_status_reasons set label = 'Sem resposta ao telefone'
 where organization_id = pg_temp.org('a') and sort = 2 and system_key is null;
select app.seed_clinic_defaults(pg_temp.org('a'));
select results_eq(
  $$ select count(*)::int,
            count(*) filter (where label = 'Sem resposta ao telefone')::int,
            count(*) filter (where label like 'Não avisou%')::int
       from public.appointment_status_reasons where organization_id = pg_temp.org('a') $$,
  $$ values (11, 1, 0) $$,
  'rótulo editado pela clínica fica como está (semear de novo não o troca nem duplica)');

-- ===========================================================================
-- (a) "Cobrança a definir" só em serviço sem venda avulsa
-- ===========================================================================
select pg_temp.act_as('1');
set local role authenticated;

select lives_ok($$ select pg_temp.mk('01', 'pending', 'a2') $$,
  'a definir em serviço só de pacote é gravado');
select throws_ok($$ select pg_temp.mk('02', 'pending', 'a1') $$,
  '23514', 'pending_requires_package_only', 'a definir em serviço que vende avulso e pacote é recusado');
select throws_ok($$ select pg_temp.mk('03', 'pending', 'a3') $$,
  '23514', 'pending_requires_package_only', 'a definir em serviço só avulso é recusado');
select throws_ok(
  $$ select public.create_appointment(pg_temp.org('a'), jsonb_build_object(
       'client_request_id', '99398000-0000-4000-8000-000000000001',
       'patient_id', 'f3980000-0000-4000-8000-0000000000a1', 'service_id', pg_temp.svc('a1'),
       'professional_user_id', pg_temp.u('1'), 'starts_at', '2027-04-06T09:00:00Z',
       'duration_min', 30, 'charge_kind', 'pending')) $$,
  '23514', 'pending_requires_package_only', 'o Agendar (create_appointment) também recusa');
select lives_ok($$ select pg_temp.mk('04', 'courtesy', 'a1') $$, 'cortesia em serviço avulso (para mudar)');
select throws_ok(
  $$ update public.appointments set charge_kind = 'pending' where id = pg_temp.appt('04') $$,
  '23514', 'pending_requires_package_only', 'mudar a cobrança para "a definir" em serviço avulso é recusado');
select throws_ok(
  $$ update public.appointments set service_id = pg_temp.svc('a1') where id = pg_temp.appt('01') $$,
  '23514', 'pending_requires_package_only', 'trocar o serviço de um "a definir" para serviço avulso é recusado');
select is(
  (select service_id || ':' || charge_kind from public.appointments where id = pg_temp.appt('04'))
  || '/' || (select service_id || ':' || charge_kind from public.appointments where id = pg_temp.appt('01')),
  pg_temp.svc('a1') || ':courtesy/' || pg_temp.svc('a2') || ':pending', 'as duas linhas ficam como estavam');

-- Linha antiga: "a definir" gravada quando o serviço era só de pacote; o serviço passa a vender avulso.
select lives_ok($$ select pg_temp.mk('05', 'pending', 'a4') $$, '"a definir" no Pacote antigo');
reset role;
update public.services set sells_single = true where id = pg_temp.svc('a4');
select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ update public.appointments set notes = 'revisto', duration_min = 45 where id = pg_temp.appt('05') $$,
  'linha antiga: editar sem mexer na cobrança nem no serviço passa');
select is((select charge_kind from public.appointments where id = pg_temp.appt('05')), 'pending',
  'a linha antiga continua "a definir"');

-- Outra clínica.
reset role;
select pg_temp.act_as('4');
set local role authenticated;
select throws_ok($$ select pg_temp.mk('06', 'pending', 'a2') $$, null, null,
  'clínica B não grava atendimento em A');

-- A IA (lei 5: nunca grava dinheiro) marca "a definir" em qualquer serviço; outras origens não.
reset role;
select set_config('request.jwt.claims', '', true);
select app.set_audit_context('ai_agent', null, null);
select lives_ok($$ select pg_temp.mk('07', 'pending', 'a1') $$,
  'origem ai_agent: "a definir" em serviço que vende avulso é aceito');
select app.set_audit_context('assistant', null, null, pg_temp.u('1'), pg_temp.u('1'));
select lives_ok($$ select pg_temp.mk('08', 'pending', 'a3') $$,
  'origem assistant: "a definir" em serviço só avulso é aceito');
select app.set_audit_context('system', null, null);
select throws_ok($$ select pg_temp.mk('09', 'pending', 'a1') $$,
  '23514', 'pending_requires_package_only', 'origem system (fora da IA) é recusada');
select app.set_audit_context('ui', null, null);

-- ===========================================================================
-- (g) Lançamento "ajuste da venda" com forma de pagamento desligada
-- ===========================================================================
-- 01 parcelada em MB WAY, tudo pago (o ajuste cria lançamento novo); 02 igual, em dinheiro.
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, payment_method,
    sold_on, client_request_id)
values
  (pg_temp.sid('01'), pg_temp.org('a'), 'f3980000-0000-4000-8000-0000000000a1', pg_temp.svc('a2'),
   'package', 5, 20000, 0, 20000, 4000, 'installments', 'mbway', '2027-04-01', gen_random_uuid()),
  (pg_temp.sid('02'), pg_temp.org('a'), 'f3980000-0000-4000-8000-0000000000a1', pg_temp.svc('a2'),
   'package', 5, 20000, 0, 20000, 4000, 'installments', 'cash', '2027-04-01', gen_random_uuid());
insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
    category_id, status, paid_at, patient_id, sale_id)
select pg_temp.org('a'), 'income', 'Pilates ' || n || '/2', 10000, '2027-04-01'::date + n,
       c.id, 'paid', now(), 'f3980000-0000-4000-8000-0000000000a1', s.sid
  from public.finance_categories c,
       (values (pg_temp.sid('01')), (pg_temp.sid('02'))) as s(sid),
       generate_series(1, 2) as n
 where c.organization_id = pg_temp.org('a') and c.kind = 'income' and c.default_key = 'sales';
-- A clínica desliga o MB WAY depois da venda.
insert into public.org_payment_methods (organization_id, method_key, accepted)
values (pg_temp.org('a'), 'mbway', false);

select pg_temp.act_as('1');
set local role authenticated;
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.sid('01'), 24000, null, 'Sessão extra combinada', pg_temp.ver('01')) $$,
  'ajuste da venda em MB WAY (desligado) é gravado');
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.sid('02'), 24000, null, 'Sessão extra combinada', pg_temp.ver('02')) $$,
  'ajuste da venda em dinheiro é gravado');
reset role;
select results_eq(
  $$ select amount_cents, planned_method from public.finance_entries
      where sale_id = pg_temp.sid('01') and status = 'pending' $$,
  $$ values (4000::bigint, null::text) $$,
  'forma desligada: o lançamento "ajuste da venda" nasce sem forma prevista');
select results_eq(
  $$ select amount_cents, planned_method from public.finance_entries
      where sale_id = pg_temp.sid('02') and status = 'pending' $$,
  $$ values (4000::bigint, 'cash'::text) $$,
  'forma ligada: o lançamento leva a forma da venda');

-- ===========================================================================
-- (f) save_service confere o updated_at visto
-- ===========================================================================
select has_function('public', 'save_service',
  array['uuid', 'jsonb', 'jsonb', 'jsonb', 'jsonb', 'jsonb', 'timestamptz'],
  'save_service tem o parâmetro do updated_at visto');
select hasnt_function('public', 'save_service',
  array['uuid', 'jsonb', 'jsonb', 'jsonb', 'jsonb', 'jsonb'],
  'a assinatura antiga, sem o updated_at, deixou de existir');
select ok(
  coalesce((select has_function_privilege('authenticated', f.oid, 'execute')
                   and not has_function_privilege('anon', f.oid, 'execute')
              from (select to_regprocedure('public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz)') as oid) f
             where f.oid is not null), false),
  'GRANT: authenticated executa o save_service novo; anon não');

insert into keep values ('seen', pg_temp.svc_at('a1')::text);
select pg_temp.act_as('1');
set local role authenticated;
select throws_ok(
  $$ select pg_temp.save_fisio('a', 'Fisio velho', pg_temp.svc_at('a1') - interval '1 minute') $$,
  '22023', 'service_changed', 'valor visto velho: service_changed');
select throws_ok(
  $$ select pg_temp.save_fisio('a', 'Fisio nulo', null) $$,
  '22023', 'service_changed', 'serviço existente sem o valor visto: service_changed');
select is((select name from public.services where id = pg_temp.svc('a1')), 'Fisio',
  'recusado, o serviço não muda');
select lives_ok(
  $$ select pg_temp.save_fisio('a', 'Fisio novo', pg_temp.svc_at('a1')) $$,
  'com o valor visto igual ao atual, grava');
select is((select name from public.services where id = pg_temp.svc('a1')), 'Fisio novo',
  'o nome novo foi gravado');
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'),
       jsonb_build_object('name', 'Serviço novo', 'duration_min', 30, 'sells_single', true,
         'sells_package', false, 'sells_plan', false, 'single_price_cents', 3000,
         'vat_mode', 'rate', 'vat_rate_bp', 2300),
       '[]', '[]', null, null, p_expected_updated_at => null) $$,
  'serviço novo não confere o valor visto');

-- Sem permissão de editar serviço (lê a agenda e os serviços).
reset role;
select pg_temp.act_as('2');
set local role authenticated;
select throws_ok(
  $$ select pg_temp.save_fisio('a', 'Fisio invadido', pg_temp.svc_at('a1')) $$,
  null, null, 'quem não edita serviços não grava, mesmo com o valor visto certo');

-- Outra clínica.
reset role;
select pg_temp.act_as('4');
set local role authenticated;
select throws_ok(
  $$ select pg_temp.save_fisio('a', 'Fisio invadido', pg_temp.svc_at('a1')) $$,
  null, null, 'clínica B não grava o serviço de A passando o p_org de A');
select throws_like(
  $$ select pg_temp.save_fisio('b', 'Fisio invadido', pg_temp.svc_at('a1')) $$,
  '%service_not_found%', 'nem passando a própria clínica com o id do serviço de A');
reset role;
select is((select name from public.services where id = pg_temp.svc('a1')), 'Fisio novo',
  'o serviço de A não mudou com as tentativas');

-- ===========================================================================
-- (i) Trocar motivo
-- ===========================================================================
select has_function('public', 'change_appointment_status_reason', array['uuid', 'uuid', 'uuid', 'text'],
  'existe public.change_appointment_status_reason');
select ok(
  coalesce((select has_function_privilege('authenticated', f.oid, 'execute')
                   and not has_function_privilege('anon', f.oid, 'execute')
                   and not has_function_privilege('service_role', f.oid, 'execute')
              from (select to_regprocedure('public.change_appointment_status_reason(uuid, uuid, uuid, text)') as oid) f
             where f.oid is not null), false),
  'GRANT: só authenticated executa a troca de motivo');
select ok(
  coalesce((select p.prosecdef and 'search_path=""' = any (p.proconfig)
              from pg_proc p where p.oid = to_regprocedure('public.change_appointment_status_reason(uuid, uuid, uuid, text)')), false),
  'a troca de motivo é security definer com search_path vazio');

-- 21 Falta avulsa com preço (prof. 1); 22 Desmarcado (prof. 3); 23 Falta antiga sem motivo;
-- 24 Agendado; 25 Desmarcado (prof. 1); 91 Desmarcado de B.
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents, status, status_reason_id, status_reason)
values
  (pg_temp.appt('21'), pg_temp.org('a'), 'f3980000-0000-4000-8000-0000000000a1', pg_temp.svc('a3'),
   pg_temp.u('1'), '2027-05-03 09:00+00', 30, 'single', 4000, 'no_show', pg_temp.reason('Esqueceu'), 'nota antiga'),
  (pg_temp.appt('22'), pg_temp.org('a'), 'f3980000-0000-4000-8000-0000000000a1', pg_temp.svc('a3'),
   pg_temp.u('3'), '2027-05-03 10:00+00', 30, 'courtesy', null, 'cancelled', pg_temp.reason('Outro'), null),
  (pg_temp.appt('23'), pg_temp.org('a'), 'f3980000-0000-4000-8000-0000000000a1', pg_temp.svc('a3'),
   pg_temp.u('1'), '2027-05-03 11:00+00', 30, 'courtesy', null, 'no_show', null, null),
  (pg_temp.appt('24'), pg_temp.org('a'), 'f3980000-0000-4000-8000-0000000000a1', pg_temp.svc('a3'),
   pg_temp.u('1'), '2027-05-03 12:00+00', 30, 'courtesy', null, 'scheduled', null, null),
  (pg_temp.appt('25'), pg_temp.org('a'), 'f3980000-0000-4000-8000-0000000000a1', pg_temp.svc('a3'),
   pg_temp.u('1'), '2027-05-03 13:00+00', 30, 'courtesy', null, 'cancelled', pg_temp.reason('Outro'), null),
  (pg_temp.appt('91'), pg_temp.org('b'), 'f3980000-0000-4000-8000-0000000000b1', pg_temp.svc('b1'),
   pg_temp.u('4'), '2027-05-03 09:00+00', 30, 'courtesy', null, 'cancelled', pg_temp.reason('Outro', 'b'), null);
insert into keep values ('snap21', pg_temp.snap('21')), ('why91', pg_temp.why('91'));

select pg_temp.act_as('1');
set local role authenticated;
select lives_ok($$ select pg_temp.swap('21', pg_temp.reason('Problema de saúde'), 'ligou depois') $$,
  'admin troca o motivo da Falta');
select is(pg_temp.why('21'), pg_temp.reason('Problema de saúde')::text || '|ligou depois',
  'grava o motivo novo e a observação');
select is(pg_temp.snap('21'), (select v from keep where k = 'snap21'),
  'não muda situação, cobrança, preço nem lançamentos');
select lives_ok($$ select pg_temp.swap('23', pg_temp.reason('Esqueceu'), null) $$,
  'Falta antiga "sem motivo registrado" ganha motivo');
select is(pg_temp.why('23'), pg_temp.reason('Esqueceu')::text || '|-', 'o motivo da falta antiga foi gravado');
select throws_ok($$ select pg_temp.swap('24', pg_temp.reason('Outro')) $$,
  '22023', 'invalid_status', 'atendimento Agendado não troca motivo');
select throws_ok($$ select pg_temp.swap('21', null) $$,
  '23514', 'status_reason_required', 'Falta não fica sem motivo');
select throws_ok($$ select pg_temp.swap('25', pg_temp.reason('Esqueceu')) $$,
  '23514', 'status_reason_invalid', 'motivo só de Falta é recusado em Desmarcado');
select throws_ok($$ select pg_temp.swap('25', pg_temp.reason('Paciente excluído')) $$,
  '23514', 'status_reason_invalid', 'motivo de sistema não se escolhe');
select throws_ok($$ select pg_temp.swap('25', pg_temp.reason('Outro', 'b')) $$,
  '23514', 'status_reason_invalid', 'motivo de outra clínica é recusado');
select throws_ok($$ select pg_temp.swap('91', pg_temp.reason('Outro')) $$,
  'P0002', 'not_found', 'admin de A com atendimento de B: not_found');

reset role;
select ok(
  exists (select 1 from app.audit_log l
           where l.entity = 'public.appointments' and l.entity_id = pg_temp.appt('21')::text
             and l.action = 'update' and l.actor_user_id = pg_temp.u('1')
             and 'status_reason_id' = any (l.changed_fields)),
  'a troca fica no registro de atividades, com quem fez');

-- Quem lê o atendimento e muda a situação, mas não edita: forbidden.
select pg_temp.act_as('2');
set local role authenticated;
select is((select count(*)::int from public.appointments where id = pg_temp.appt('25')), 1,
  '"só situação" lê o atendimento');
select throws_ok($$ select pg_temp.swap('25', pg_temp.reason('Problema de saúde')) $$,
  '42501', 'forbidden', 'sem agenda.edit: forbidden');

-- "Só os meus": troca no próprio atendimento, não no dos outros (que ele lê).
reset role;
select pg_temp.act_as('3');
set local role authenticated;
select lives_ok($$ select pg_temp.swap('22', pg_temp.reason('Problema de saúde')) $$,
  '"só os meus" troca o motivo do próprio atendimento');
select is((select count(*)::int from public.appointments where id = pg_temp.appt('25')), 1,
  '"só os meus" lê o atendimento do colega');
select throws_ok($$ select pg_temp.swap('25', pg_temp.reason('Problema de saúde')) $$,
  '42501', 'forbidden', '"só os meus" não troca o motivo do atendimento do colega');

-- Outra clínica.
reset role;
select pg_temp.act_as('4');
set local role authenticated;
select throws_ok($$ select pg_temp.swap('25', pg_temp.reason('Problema de saúde')) $$,
  null, null, 'clínica B não troca motivo em A passando o p_org de A');
select throws_ok($$ select pg_temp.swap('25', pg_temp.reason('Outro', 'b'), null, 'b') $$,
  'P0002', 'not_found', 'nem passando a própria clínica com o atendimento de A (not_found)');

reset role;
select is(pg_temp.why('25'), pg_temp.reason('Outro')::text || '|-',
  'o atendimento 25 continua com o motivo de antes (nenhuma tentativa gravou)');
select is(pg_temp.why('91'), (select v from keep where k = 'why91'), 'o atendimento de B não mudou');
select is(pg_temp.snap('22'), 'cancelled|courtesy|-|', 'a troca do "só os meus" não mudou a situação');

select * from finish();
rollback;
