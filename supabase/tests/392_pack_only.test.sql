-- Tarefa 1.33: pacote fechado (só número de sessões e valor do pack).
--  - serviço só de pacote não exige preço avulso; avulso continua exigindo o seu preço;
--  - o teto "pack <= avulso x sessões" (pack_above_full_price) sai, também por profissional;
--  - save_service com pacote exige >= 1 pack ativo (package_needs_pack), não lê nem apaga as
--    faixas antigas e grava package_discount_enabled = false;
--  - venda de pacote nova: pack_required, pack_mismatch, pack_price_mismatch (só no insert);
--    unit_price_cents diferente de floor(total / sessões) também é pack_price_mismatch;
--  - depois do ajuste, cada sessão marcada cobra a unidade ajustada, nunca mais do que falta;
--  - app.sale_session_amount: a última sessão da venda por atendimento leva os centavos;
--  - o ajuste da venda mantém o total exato, o último pendente leva a sobra;
--  - 1.33 parte 2: o valor do pack é só o do serviço (preço por profissional não vale);
--  - venda de pack ajustada para baixo fica com desconto; venda antiga (sem pack) segue ajustável;
--  - isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste. O teste usa o gatilho
-- public.sales.sales_check_pack só para criar "venda antiga" (sem pack): o nome do gatilho tem de
-- continuar o mesmo.
begin;
select plan(118);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- 1.27: este teste não é sobre o motivo. Quem muda para Falta ou Desmarcado sem um recebe "Outro".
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
  ('a3920000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-392-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b3920000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-392-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-392-%';

insert into auth.users (id, email)
select ('39200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste392.local'
  from unnest(array['01','02','03','04']) as n;

-- 01 admin A; 02 Ana e 03 Rui profissionais de A; 04 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('39200000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3920000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a3920000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a3920000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Profissional'),
    ('b3920000-0000-4000-8000-00000000000b'::uuid, '04', 'administrative', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3920000-0000-4000-8000-0000000000a1', 'a3920000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3920000-0000-4000-8000-0000000000b1', 'b3920000-0000-4000-8000-00000000000b', 'Paciente de B');

-- a4 Pack único: serve só aos testes de package_needs_pack (não mexer nele em outro lugar).
-- a1 Fisio: avulso (60 €) e pacote, com Ana e Rui na lista. a2 Pilates: só pacote (o avulso 100 €
-- é resto do cadastro antigo). a3 Só avulso (50 €). b1 de B.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e3920000-0000-4000-8000-0000000000a1', 'a3920000-0000-4000-8000-00000000000a', 'Fisio', 30, true, true, false, 6000),
  ('e3920000-0000-4000-8000-0000000000a2', 'a3920000-0000-4000-8000-00000000000a', 'Pilates', 30, false, true, false, 10000),
  ('e3920000-0000-4000-8000-0000000000a3', 'a3920000-0000-4000-8000-00000000000a', 'Só avulso', 30, true, false, false, 5000),
  ('e3920000-0000-4000-8000-0000000000a4', 'a3920000-0000-4000-8000-00000000000a', 'Pack único', 30, true, true, false, 5000),
  ('e3920000-0000-4000-8000-0000000000b1', 'b3920000-0000-4000-8000-00000000000b', 'Serviço de B', 30, true, true, false, 4000);

-- Packs dentro do teto de hoje (os de teste do "acima do teto" entram pela função, depois).
insert into public.service_packs (id, organization_id, service_id, sessions, total_cents, sort) values
  ('b3920000-0000-4000-8000-0000000000a1', 'a3920000-0000-4000-8000-00000000000a', 'e3920000-0000-4000-8000-0000000000a1', 5, 30000, 0),
  ('b3920000-0000-4000-8000-0000000000a2', 'a3920000-0000-4000-8000-00000000000a', 'e3920000-0000-4000-8000-0000000000a2', 6, 50000, 0),
  ('b3920000-0000-4000-8000-0000000000a3', 'a3920000-0000-4000-8000-00000000000a', 'e3920000-0000-4000-8000-0000000000a2', 10, 80000, 1),
  ('b3920000-0000-4000-8000-0000000000a4', 'a3920000-0000-4000-8000-00000000000a', 'e3920000-0000-4000-8000-0000000000a4', 5, 20000, 0);
insert into public.service_professionals (organization_id, service_id, user_id) values
  ('a3920000-0000-4000-8000-00000000000a', 'e3920000-0000-4000-8000-0000000000a1', '39200000-0000-4000-8000-000000000002'),
  ('a3920000-0000-4000-8000-00000000000a', 'e3920000-0000-4000-8000-0000000000a1', '39200000-0000-4000-8000-000000000003');
-- Linha antiga de preço próprio (Rui, 280 €): desde a 1.33 parte 2 tem de ser ignorada.
insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents) values
  ('a3920000-0000-4000-8000-00000000000a', 'b3920000-0000-4000-8000-0000000000a1', '39200000-0000-4000-8000-000000000003', 28000);

-- Ajudantes ------------------------------------------------------------------
create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '39200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '3920000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('39200000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.u(text) to authenticated;

create function pg_temp.svc(p text) returns uuid language sql immutable as $$
  select ('e3920000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.svc(text) to authenticated;

create function pg_temp.appt(p int) returns uuid language sql immutable as $$
  select ('aa392000-0000-4000-8000-0000000000' || lpad(p::text, 2, '0'))::uuid
$$;
grant execute on function pg_temp.appt(int) to authenticated;

-- O pack do serviço pela quantidade de sessões (lido como dono).
create function pg_temp.pack(p_service text, p_sessions int) returns uuid
language sql stable security definer as $$
  select p.id from public.service_packs p
   where p.service_id = pg_temp.svc(p_service) and p.sessions = p_sessions
$$;
grant execute on function pg_temp.pack(text, int) to authenticated;

-- Executa e devolve o resultado em texto; um erro vira 'ERR: <mensagem>' (não derruba o teste).
create function pg_temp.q(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERR: ' || sqlerrm;
end
$$;
grant execute on function pg_temp.q(text) to authenticated;

create function pg_temp.run(p_sql text) returns void language plpgsql as $$
begin
  execute p_sql;
exception when others then
  null;
end
$$;
grant execute on function pg_temp.run(text) to authenticated;

create temp table keep (k text primary key, v uuid);
grant all on keep to authenticated;
create function pg_temp.k(p text) returns uuid language sql stable as $$
  select v from keep where k = p
$$;
grant execute on function pg_temp.k(text) to authenticated;

-- JSON do serviço como o editor manda.
create function pg_temp.svc_json(p_id text, p_name text, p_single boolean, p_pkg boolean,
    p_price bigint, p_extra jsonb default '{}')
returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object('id', case when p_id is null then null else pg_temp.svc(p_id) end,
    'name', p_name, 'duration_min', 30, 'sells_single', p_single, 'sells_package', p_pkg,
    'sells_plan', false, 'single_price_cents', p_price)) || p_extra
$$;
grant execute on function pg_temp.svc_json(text, text, boolean, boolean, bigint, jsonb) to authenticated;

-- Venda de pacote por atendimento: valor cheio = total, sem desconto, valor da sessão = floor.
create function pg_temp.sale_json(p_req text, p_service text, p_qty int, p_total bigint,
    p_extra jsonb default '{}')
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'client_request_id', ('ce392000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f3920000-0000-4000-8000-0000000000a1',
    'service_id', pg_temp.svc(p_service),
    'kind', 'package', 'quantity', p_qty,
    'full_price_cents', p_total, 'discount_cents', 0, 'total_cents', p_total,
    'unit_price_cents', p_total / p_qty, 'payment_mode', 'per_session') || p_extra
$$;
grant execute on function pg_temp.sale_json(text, text, int, bigint, jsonb) to authenticated;

create function pg_temp.reg(p_req text, p_service text, p_qty int, p_total bigint,
    p_extra jsonb default '{}')
returns uuid language sql as $$
  select public.register_sale(pg_temp.org('a'), pg_temp.sale_json(p_req, p_service, p_qty, p_total, p_extra),
    '[]'::jsonb, '[]'::jsonb)
$$;
grant execute on function pg_temp.reg(text, text, int, bigint, jsonb) to authenticated;

-- Atendimentos de pacote da venda, em ordem, um por hora (cada um lança a sua cobrança).
create function pg_temp.mk_range(p_from int, p_to int, p_service text, p_prof text, p_sale uuid)
returns void language plpgsql as $$
begin
  for i in p_from .. p_to loop
    insert into public.appointments (id, organization_id, patient_id, service_id,
        professional_user_id, starts_at, duration_min, charge_kind, sale_id)
    values (pg_temp.appt(i), pg_temp.org('a'), 'f3920000-0000-4000-8000-0000000000a1',
        pg_temp.svc(p_service), pg_temp.u(p_prof),
        '2027-03-01 08:00+00'::timestamptz + (i * interval '1 hour'), 30, 'package', p_sale);
  end loop;
end
$$;
grant execute on function pg_temp.mk_range(int, int, text, text, uuid) to authenticated;

-- Lançamentos das sessões da venda, na ordem das sessões ("valor,valor,..."), lidos como dono.
create function pg_temp.entries(p_sale uuid) returns text language sql security definer as $$
  select coalesce(string_agg(e.amount_cents::text, ',' order by a.starts_at, e.id), '')
    from public.finance_entries e
    join public.appointments a on a.id = e.appointment_id
   where e.sale_id = p_sale
$$;
grant execute on function pg_temp.entries(uuid) to authenticated;

create function pg_temp.entries_sum(p_sale uuid) returns bigint language sql security definer as $$
  select coalesce(sum(e.amount_cents), 0)::bigint from public.finance_entries e where e.sale_id = p_sale
$$;
grant execute on function pg_temp.entries_sum(uuid) to authenticated;

-- Marca como paga a cobrança da primeira sessão da venda.
create function pg_temp.pay_first(p_sale uuid) returns void language sql security definer as $$
  update public.finance_entries e set status = 'paid', paid_at = now(), paid_method = 'cash'
   where e.id = (select e2.id from public.finance_entries e2
                   join public.appointments a on a.id = e2.appointment_id
                  where e2.sale_id = p_sale order by a.starts_at, e2.id limit 1)
$$;
grant execute on function pg_temp.pay_first(uuid) to authenticated;

-- Marca como pagas todas as cobranças de sessão que a venda tem agora.
create function pg_temp.pay_all(p_sale uuid) returns void language sql security definer as $$
  update public.finance_entries e set status = 'paid', paid_at = now(), paid_method = 'cash'
   where e.sale_id = p_sale and e.appointment_id is not null
$$;
grant execute on function pg_temp.pay_all(uuid) to authenticated;

-- Altera à mão (como dono) o valor da cobrança de um atendimento.
create function pg_temp.set_entry(p_appt uuid, p_amount bigint) returns void
language sql security definer as $$
  update public.finance_entries e set amount_cents = p_amount where e.appointment_id = p_appt
$$;
grant execute on function pg_temp.set_entry(uuid, bigint) to authenticated;

-- Versão da venda vista pela tela.
create function pg_temp.ver(p_sale uuid) returns timestamptz language sql security definer as $$
  select s.updated_at from public.sales s where s.id = p_sale
$$;
grant execute on function pg_temp.ver(uuid) to authenticated;

-- Valores da venda pela função da tela: "cheio,desconto,total,unitário".
create function pg_temp.amounts(p_sale uuid) returns text language sql as $$
  select row(a.full_price_cents, a.discount_cents, a.total_cents, a.unit_price_cents)::text
    from public.sale_amounts(pg_temp.org('a'), p_sale) a
$$;
grant execute on function pg_temp.amounts(uuid) to authenticated;

-- ===========================================================================
-- Estrutura e privilégios
-- ===========================================================================
select has_function('app', 'sale_session_amount', array['uuid', 'uuid', 'uuid'],
  'app.sale_session_amount(org, venda, atendimento) existe');
-- Interna, como as app.* vizinhas (appointment_charge_amount, sale_payment_status): revoke all de
-- public, anon, authenticated e service_role; só funções do dono e gatilhos a chamam.
select is(
  pg_temp.q($$ select has_function_privilege('authenticated', 'app.sale_session_amount(uuid, uuid, uuid)', 'EXECUTE')::text $$),
  'false', 'a sessão (authenticated) não executa app.sale_session_amount direto');
select is(
  pg_temp.q($$ select has_function_privilege('anon', 'app.sale_session_amount(uuid, uuid, uuid)', 'EXECUTE')::text $$),
  'false', 'anon não executa app.sale_session_amount');
select ok(
  exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.tablename = 'sales'
            and i.indexdef like '%service_pack_id%'),
  'índice em sales.service_pack_id');

-- ===========================================================================
-- Serviço: preço avulso só quando vende avulso
-- ===========================================================================
select pg_temp.act_as('01');
set local role authenticated;

select lives_ok(
  $$ insert into keep select 'solo', public.save_service(pg_temp.org('a'),
       pg_temp.svc_json(null, 'Só pacote', false, true, null), '[]', '[]',
       '[{"sessions":6,"total_cents":50000,"sort":0}]') $$,
  'serviço só de pacote, sem preço avulso, é aceito');
reset role;
select is(
  (select s.single_price_cents is null and s.sells_package and not s.sells_single
     from public.services s where s.id = pg_temp.k('solo')),
  true, 'o serviço só de pacote ficou sem preço avulso');
set local role authenticated;
select throws_ok(
  $$ select public.save_service(pg_temp.org('a'),
       pg_temp.svc_json(null, 'Avulso sem preço', true, false, null), '[]', '[]', null) $$,
  '23514', null, 'serviço que vende avulso sem preço avulso é recusado');
select throws_ok(
  $$ select public.save_service(pg_temp.org('a'),
       pg_temp.svc_json(null, 'Avulso e pacote sem preço', true, true, null), '[]', '[]',
       '[{"sessions":6,"total_cents":50000,"sort":0}]') $$,
  '23514', null, 'vende avulso e pacote, sem preço avulso: recusado');

-- ===========================================================================
-- Serviço com pacote precisa de pack ativo
-- ===========================================================================
select throws_like(
  $$ select public.save_service(pg_temp.org('a'),
       pg_temp.svc_json('a4', 'Pack único', true, true, 5000), '[]', '[]', '[]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a4'))) $$,
  '%package_needs_pack%', 'pacote com a lista de packs vazia: package_needs_pack');
select throws_like(
  $$ select public.save_service(pg_temp.org('a'),
       pg_temp.svc_json('a4', 'Pack único', true, true, 5000), '[]', '[]',
       '[{"sessions":5,"total_cents":20000,"active":false}]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a4'))) $$,
  '%package_needs_pack%', 'só pack desligado na lista: package_needs_pack');
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'),
       pg_temp.svc_json('a3', 'Só avulso', true, false, 5000), '[]', '[]', '[]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a3'))) $$,
  'serviço que não vende pacote guarda sem pack');

-- ===========================================================================
-- Venda de pacote: o pack prende quantidade e valor (só ao criar a venda)
-- ===========================================================================
select throws_like(
  $$ select pg_temp.reg('01', 'a2', 6, 50000) $$,
  '%pack_required%', 'venda de pacote sem pack é recusada');
select throws_like(
  $$ select pg_temp.reg('02', 'a2', 7, 50000, jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  '%pack_mismatch%', 'quantidade diferente das sessões do pack: pack_mismatch');
select throws_like(
  $$ select pg_temp.reg('03', 'a2', 6, 50001, jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  '%pack_price_mismatch%', 'total diferente do valor do pack: pack_price_mismatch');
select throws_like(
  $$ select pg_temp.reg('04', 'a2', 6, 50000, jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6),
       'full_price_cents', 55000, 'discount_cents', 5000)) $$,
  '%pack_price_mismatch%', 'venda de pack com desconto: pack_price_mismatch');
select lives_ok(
  $$ insert into keep select 'S1', pg_temp.reg('05', 'a2', 6, 50000,
       jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'venda de 6 sessões por 500,00 com o pack certo é gravada');
select is(
  (select s.service_pack_id from public.sales s where s.id = pg_temp.k('S1')),
  pg_temp.pack('a2', 6), 'a venda guarda o pack');
select is(pg_temp.amounts(pg_temp.k('S1')), row(50000::bigint, 0::bigint, 50000::bigint, 8333::bigint)::text,
  'valor cheio = total = valor do pack, sem desconto, sessão de 83,33');

-- O valor é o do pack do serviço (300 €), seja qual for o profissional.
select throws_like(
  $$ select pg_temp.reg('06', 'a1', 5, 28000, jsonb_build_object('service_pack_id', pg_temp.pack('a1', 5),
       'professional_user_id', pg_temp.u('03'))) $$,
  '%pack_price_mismatch%', 'o antigo preço próprio do Rui (280 €) não vale mais');
select lives_ok(
  $$ select pg_temp.reg('07', 'a1', 5, 30000, jsonb_build_object('service_pack_id', pg_temp.pack('a1', 5),
       'professional_user_id', pg_temp.u('03'))) $$,
  'Rui vende pelo valor do pack do serviço (300 €)');
select lives_ok(
  $$ insert into keep select 'S2', pg_temp.reg('08', 'a1', 5, 30000, jsonb_build_object(
       'service_pack_id', pg_temp.pack('a1', 5), 'professional_user_id', pg_temp.u('02'))) $$,
  'Ana vende pelo mesmo valor do pack do serviço (300 €)');
select throws_like(
  $$ select pg_temp.reg('09', 'a1', 5, 28000, jsonb_build_object('service_pack_id', pg_temp.pack('a1', 5),
       'professional_user_id', pg_temp.u('02'))) $$,
  '%pack_price_mismatch%', 'Ana com outro valor é recusada');

-- ===========================================================================
-- Venda antiga (sem pack): continua legível e ajustável
-- ===========================================================================
reset role;
select pg_temp.run($$ alter table public.sales disable trigger sales_check_pack $$);
select pg_temp.run($$
  insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
      full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
      client_request_id)
  values ('d3920000-0000-4000-8000-0000000000a1', 'a3920000-0000-4000-8000-00000000000a',
      'f3920000-0000-4000-8000-0000000000a1', 'e3920000-0000-4000-8000-0000000000a2', 'package', 5,
      11000, 1000, 10000, 2000, 'per_session', '2030-06-01', 'ce392000-0000-4000-8000-0000000000f1') $$);
select pg_temp.run($$ alter table public.sales enable trigger sales_check_pack $$);
select is(
  (select count(*)::int from public.sales where id = 'd3920000-0000-4000-8000-0000000000a1'),
  1, 'a venda antiga sem pack existe');
select throws_like(
  $$ insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
         full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
         client_request_id)
     values ('a3920000-0000-4000-8000-00000000000a', 'f3920000-0000-4000-8000-0000000000a1',
         'e3920000-0000-4000-8000-0000000000a2', 'package', 5, 10000, 0, 10000, 2000, 'per_session',
         '2030-06-02', 'ce392000-0000-4000-8000-0000000000f2') $$,
  '%pack_required%', 'o gatilho voltou: nem o dono do banco insere venda de pacote sem pack');

select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.amounts('d3920000-0000-4000-8000-0000000000a1'),
  row(11000::bigint, 1000::bigint, 10000::bigint, 2000::bigint)::text,
  'a venda antiga continua legível, como estava');
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), 'd3920000-0000-4000-8000-0000000000a1', 12000, null,
       'Ajuste de venda antiga', pg_temp.ver('d3920000-0000-4000-8000-0000000000a1')) $$,
  'a venda antiga sem pack se ajusta pelo painel');
select is(pg_temp.amounts('d3920000-0000-4000-8000-0000000000a1'),
  row(12000::bigint, 0::bigint, 12000::bigint, 2400::bigint)::text,
  'ajustada para cima: o cheio passa a ser o total, sem desconto');

-- ===========================================================================
-- Venda por atendimento: 500,00 € em 6 sessões (5 x 83,33 + 83,35)
-- ===========================================================================
select lives_ok($$ select pg_temp.mk_range(1, 6, 'a2', '02', pg_temp.k('S1')) $$,
  'seis atendimentos do pacote de 500 €');
select is(pg_temp.entries(pg_temp.k('S1')), '8333,8333,8333,8333,8333,8335',
  'cinco cobranças de 83,33 e a sexta de 83,35');
select is(pg_temp.entries_sum(pg_temp.k('S1')), 50000::bigint, 'as cobranças somam 500,00 €');
reset role;
select is(
  pg_temp.q($$ select app.sale_session_amount(pg_temp.org('a'), pg_temp.k('S1'), pg_temp.appt(6))::text $$),
  '8335', 'app.sale_session_amount: a sexta sessão leva a sobra (83,35)');
select pg_temp.act_as('01');
set local role authenticated;

-- Desmarcar a 2.ª e marcar outra: a soma continua 500,00 €.
select lives_ok(
  $$ update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic' where id = pg_temp.appt(2) $$,
  'desmarcar a segunda sessão');
select is(pg_temp.entries(pg_temp.k('S1')), '8333,8333,8333,8333,8335',
  'a cobrança da sessão desmarcada some');
select lives_ok($$ select pg_temp.mk_range(7, 7, 'a2', '02', pg_temp.k('S1')) $$,
  'marcar outra sessão no lugar');
select is(pg_temp.entries_sum(pg_temp.k('S1')), 50000::bigint,
  'depois da desmarcação e da nova marcação a soma segue em 500,00 €');
reset role;
select is(
  pg_temp.q($$ select app.sale_session_amount(pg_temp.org('a'), pg_temp.k('S1'), pg_temp.appt(7))::text $$),
  '8333', 'a nova sessão cobra 83,33 (a sobra já está na sexta)');
select pg_temp.act_as('01');
set local role authenticated;

-- ===========================================================================
-- Ajuste para cima com 1 sessão paga: total exato, o último pendente leva a sobra
-- ===========================================================================
select lives_ok($$ select pg_temp.mk_range(11, 15, 'a1', '02', pg_temp.k('S2')) $$,
  'cinco atendimentos do pacote de 300 € com a Ana');
select is(pg_temp.entries(pg_temp.k('S2')), '6000,6000,6000,6000,6000', 'cinco cobranças de 60 €');
reset role;
select pg_temp.pay_first(pg_temp.k('S2'));
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S2'), 30003, null,
       'Ajuste de centavos', pg_temp.ver(pg_temp.k('S2'))) $$,
  'ajuste do total para 300,03 com uma sessão paga');
select is(pg_temp.amounts(pg_temp.k('S2')),
  row(30003::bigint, 0::bigint, 30003::bigint, 6000::bigint)::text,
  'o total fica exato em 300,03 (não é cortado para pago + unidade x sessões)');
select is(pg_temp.entries(pg_temp.k('S2')), '6000,6000,6000,6000,6003',
  'a paga fica; o último pendente leva a sobra');

-- ===========================================================================
-- Ajuste da venda com 1 sessão paga; pack ajustado para baixo vira desconto
-- ===========================================================================
select lives_ok($$ insert into keep select 'S3', pg_temp.reg('10', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'outra venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(21, 26, 'a2', '02', pg_temp.k('S3')) $$,
  'seis atendimentos dessa venda');
reset role;
select pg_temp.pay_first(pg_temp.k('S3'));
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S3'), 45002, null,
       'Desconto combinado com o paciente', pg_temp.ver(pg_temp.k('S3'))) $$,
  'venda de pack ajustada para baixo (450,02) não é recusada');
select is(pg_temp.amounts(pg_temp.k('S3')),
  row(50000::bigint, 4998::bigint, 45002::bigint, 7333::bigint)::text,
  'o valor cheio do pack fica e a diferença vira desconto; o total é exato');
select is(pg_temp.entries(pg_temp.k('S3')), '8333,7333,7333,7333,7333,7337',
  'a paga fica; o último pendente leva a sobra');

-- Ainda faltam lançamentos: a sobra fica para a última sessão.
select lives_ok($$ insert into keep select 'S4', pg_temp.reg('11', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'mais uma venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(31, 32, 'a2', '02', pg_temp.k('S4')) $$,
  'só duas sessões marcadas');
reset role;
select pg_temp.pay_first(pg_temp.k('S4'));
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S4'), 50004, null,
       'Ajuste de centavos', pg_temp.ver(pg_temp.k('S4'))) $$,
  'ajuste do total para 500,04 com sessões ainda sem cobrança');
select is((select a.total_cents from public.sale_amounts(pg_temp.org('a'), pg_temp.k('S4')) a),
  50004::bigint, 'o total fica em 500,04 (não é cortado)');
select lives_ok($$ select pg_temp.mk_range(33, 36, 'a2', '02', pg_temp.k('S4')) $$,
  'marcar as quatro sessões que faltavam');
select is(pg_temp.entries_sum(pg_temp.k('S4')), 50004::bigint,
  'as seis cobranças somam exatamente o total (a última leva a sobra)');

-- ===========================================================================
-- Depois do ajuste, a sessão marcada cobra a unidade ajustada (não floor(total / sessões))
-- ===========================================================================
-- a) 500,00 em 6, três pagas (3 x 83,33), total 260,00: restam 3,33, 3,33 e 3,35.
select lives_ok($$ insert into keep select 'S5', pg_temp.reg('20', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'a) venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(41, 43, 'a2', '02', pg_temp.k('S5')) $$,
  'a) três sessões marcadas');
select pg_temp.pay_all(pg_temp.k('S5'));
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S5'), 26000, null,
       'Acordo com o paciente', pg_temp.ver(pg_temp.k('S5'))) $$,
  'a) total ajustado para 260,00');
select is(pg_temp.amounts(pg_temp.k('S5')),
  row(50000::bigint, 24000::bigint, 26000::bigint, 333::bigint)::text,
  'a) a unidade da venda passa a 3,33');
select lives_ok($$ select pg_temp.mk_range(44, 44, 'a2', '02', pg_temp.k('S5')) $$, 'a) quarta sessão');
select is(pg_temp.entries(pg_temp.k('S5')), '8333,8333,8333,333', 'a) a quarta cobra 3,33');
select lives_ok($$ select pg_temp.mk_range(45, 45, 'a2', '02', pg_temp.k('S5')) $$, 'a) quinta sessão');
select is(pg_temp.entries(pg_temp.k('S5')), '8333,8333,8333,333,333', 'a) a quinta cobra 3,33');
select lives_ok($$ select pg_temp.mk_range(46, 46, 'a2', '02', pg_temp.k('S5')) $$, 'a) sexta sessão');
select is(pg_temp.entries(pg_temp.k('S5')), '8333,8333,8333,333,333,335', 'a) a sexta cobra 3,35');
select is(pg_temp.entries_sum(pg_temp.k('S5')), 26000::bigint, 'a) as seis somam 260,00');

-- b) duas pagas, total reduzido para 300,00: (300,00 - 166,66) / 4 = 33,33 e a última 33,35.
select lives_ok($$ insert into keep select 'S6', pg_temp.reg('21', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'b) venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(51, 52, 'a2', '02', pg_temp.k('S6')) $$,
  'b) duas sessões marcadas');
select pg_temp.pay_all(pg_temp.k('S6'));
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S6'), 30000, null,
       'Acordo com o paciente', pg_temp.ver(pg_temp.k('S6'))) $$,
  'b) total reduzido para 300,00');
select lives_ok($$ select pg_temp.mk_range(53, 56, 'a2', '02', pg_temp.k('S6')) $$,
  'b) marcar as quatro que faltam');
select is(pg_temp.entries(pg_temp.k('S6')), '8333,8333,3333,3333,3333,3335',
  'b) cada sessão nova cobra 33,33 e a última 33,35: nenhuma negativa nem de graça');
select is(pg_temp.entries_sum(pg_temp.k('S6')), 30000::bigint, 'b) a soma é 300,00');

-- c) duas pagas, total aumentado para 600,00: (600,00 - 166,66) / 4 = 108,33 e a última 108,35.
select lives_ok($$ insert into keep select 'S7', pg_temp.reg('22', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'c) venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(61, 62, 'a2', '02', pg_temp.k('S7')) $$,
  'c) duas sessões marcadas');
select pg_temp.pay_all(pg_temp.k('S7'));
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S7'), 60000, null,
       'Acordo com o paciente', pg_temp.ver(pg_temp.k('S7'))) $$,
  'c) total aumentado para 600,00');
select lives_ok($$ select pg_temp.mk_range(63, 66, 'a2', '02', pg_temp.k('S7')) $$,
  'c) marcar as quatro que faltam');
select is(pg_temp.entries(pg_temp.k('S7')), '8333,8333,10833,10833,10833,10835',
  'c) cada sessão nova cobra 108,33 e a última 108,35');
select is(pg_temp.entries_sum(pg_temp.k('S7')), 60000::bigint, 'c) a soma é 600,00');

-- d) ajuste para 300,00 (unidade 33,33) e depois só as sessões, de 6 para 8: total 366,66.
select lives_ok($$ insert into keep select 'S8', pg_temp.reg('23', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'd) venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(71, 72, 'a2', '02', pg_temp.k('S8')) $$,
  'd) duas sessões marcadas');
select pg_temp.pay_all(pg_temp.k('S8'));
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S8'), 30000, null,
       'Acordo com o paciente', pg_temp.ver(pg_temp.k('S8'))) $$,
  'd) total reduzido para 300,00');
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S8'), null, 8,
       'Mais duas sessões', pg_temp.ver(pg_temp.k('S8'))) $$,
  'd) só as sessões mudam, para 8');
select is(
  (select row(a.total_cents, a.unit_price_cents)::text
     from public.sale_amounts(pg_temp.org('a'), pg_temp.k('S8')) a),
  row(36666::bigint, 3333::bigint)::text, 'd) total 366,66 e unidade 33,33');
select lives_ok($$ select pg_temp.mk_range(73, 78, 'a2', '02', pg_temp.k('S8')) $$,
  'd) marcar as seis que faltam');
select is(pg_temp.entries(pg_temp.k('S8')), '8333,8333,3333,3333,3333,3333,3333,3335',
  'd) cada sessão nova cobra 33,33 e a última 33,35');
select is(pg_temp.entries_sum(pg_temp.k('S8')), 36666::bigint, 'd) a soma é 366,66');

-- e) uma cobrança alterada à mão para 400,00: faltam só 16,67, mesmo não sendo a última sessão.
select lives_ok($$ insert into keep select 'S9', pg_temp.reg('24', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'e) venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(81, 82, 'a2', '02', pg_temp.k('S9')) $$,
  'e) duas sessões marcadas');
select pg_temp.set_entry(pg_temp.appt(81), 40000);
select is(pg_temp.entries(pg_temp.k('S9')), '40000,8333', 'e) a primeira cobrança foi alterada à mão');
select lives_ok($$ select pg_temp.mk_range(83, 83, 'a2', '02', pg_temp.k('S9')) $$, 'e) terceira sessão');
select is(pg_temp.entries(pg_temp.k('S9')), '40000,8333,1667',
  'e) a terceira cobra só o que falta (16,67), não 83,33');
select lives_ok($$ select pg_temp.mk_range(84, 86, 'a2', '02', pg_temp.k('S9')) $$,
  'e) marcar as três que faltam');
select is(pg_temp.entries(pg_temp.k('S9')), '40000,8333,1667',
  'e) com o total já lançado, as seguintes não lançam nada (nem negativo)');
select is(pg_temp.entries_sum(pg_temp.k('S9')), 50000::bigint, 'e) a soma não passa de 500,00');

-- f) na criação, o valor da sessão do pacote é floor(total / sessões).
select throws_like(
  $$ select pg_temp.reg('25', 'a2', 6, 50000, jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6),
       'unit_price_cents', 50000)) $$,
  '%pack_price_mismatch%', 'f) register_sale com a sessão valendo o pacote inteiro é recusado');
select throws_like(
  $$ select pg_temp.reg('26', 'a2', 6, 50000, jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6),
       'unit_price_cents', 8334)) $$,
  '%pack_price_mismatch%', 'f) um centavo acima de floor(total / sessões) é recusado');
select throws_like(
  $$ select pg_temp.reg('27', 'a2', 6, 50000, jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6),
       'unit_price_cents', 8332)) $$,
  '%pack_price_mismatch%', 'f) um centavo abaixo é recusado');
reset role;
select throws_like(
  $$ insert into public.sales (organization_id, patient_id, service_id, service_pack_id, kind, quantity,
         full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
         client_request_id)
     values (pg_temp.org('a'), 'f3920000-0000-4000-8000-0000000000a1', pg_temp.svc('a2'),
         pg_temp.pack('a2', 6), 'package', 6, 50000, 0, 50000, 100, 'per_session', '2030-06-03',
         'ce392000-0000-4000-8000-0000000000f3') $$,
  '%pack_price_mismatch%', 'f) o insert direto na tabela também é recusado');
select pg_temp.act_as('01');
set local role authenticated;

-- g) todas as sessões que sobram já estão pagas: o total passa a ser o recebido (sem centavos soltos).
select lives_ok($$ insert into keep select 'S10', pg_temp.reg('28', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'g) venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(91, 95, 'a2', '02', pg_temp.k('S10')) $$,
  'g) cinco sessões marcadas');
select pg_temp.pay_all(pg_temp.k('S10'));
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S10'), null, 5,
       'Paciente desistiu da sexta', pg_temp.ver(pg_temp.k('S10'))) $$,
  'g) reduzir para as 5 sessões pagas');
select is(
  (select a.total_cents from public.sale_amounts(pg_temp.org('a'), pg_temp.k('S10')) a),
  41665::bigint, 'g) o total é o recebido (416,65), não 416,67');

-- h) o último pendente ficaria zero ou negativo: recusa com o erro da tela, sem erro cru.
select lives_ok($$ insert into keep select 'S11', pg_temp.reg('29', 'a2', 6, 50000,
    jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))) $$,
  'h) venda de 500 € em 6 sessões');
select lives_ok($$ select pg_temp.mk_range(16, 16, 'a2', '02', pg_temp.k('S11')) $$,
  'h) primeira sessão');
select pg_temp.set_entry(pg_temp.appt(16), 8400);
select pg_temp.pay_all(pg_temp.k('S11'));
select lives_ok($$ update public.appointments set status = 'cancelled', cancel_requested_by = 'clinic' where id = pg_temp.appt(16) $$,
  'h) a primeira é desmarcada (a cobrança paga fica)');
select lives_ok($$ select pg_temp.mk_range(17, 20, 'a2', '02', pg_temp.k('S11')) $$,
  'h) marcar outras quatro');
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S11'), null, 4,
       'Menos duas sessões', pg_temp.ver(pg_temp.k('S11'))) $$,
  '%pending_too_small%', 'h) o ajuste é recusado com pending_too_small');

-- ===========================================================================
-- Sem o teto "pack <= avulso x sessões"; faixas antigas ficam guardadas
-- ===========================================================================
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.svc_json('a1', 'Fisio', true, true, 6000),
       '[]', '[]', '[{"sessions":5,"total_cents":36000,"sort":0}]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  'pack de 360 € para 5 sessões de avulso 60 € (acima de avulso x sessões) é aceito');
reset role;
select is((select p.total_cents from public.service_packs p where p.id = pg_temp.pack('a1', 5)),
  36000::bigint, 'o pack guardou 360 €');
set local role authenticated;
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.svc_json('a1', 'Fisio', true, true, 6000),
       '[]', '[]', null,
       jsonb_build_array(
         jsonb_build_object('user_id', pg_temp.u('02'), 'single_price_cents', null,
           'packs', jsonb_build_array(jsonb_build_object('sessions', 5, 'total_cents', 31000))),
         jsonb_build_object('user_id', pg_temp.u('03'), 'single_price_cents', null,
           'packs', jsonb_build_array(jsonb_build_object('sessions', 5, 'total_cents', 40000)))),
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  'guardar com preços de pack por profissional não dá erro');
reset role;
select is(
  (select count(*)::int from public.service_pack_prices pp
    where pp.pack_id = pg_temp.pack('a1', 5) and pp.total_cents in (31000, 40000)),
  0, 'os preços por profissional mandados não são gravados');
set local role authenticated;

reset role;
update public.services set package_discount_enabled = true
 where id = pg_temp.svc('a1');
insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents) values
  (pg_temp.org('a'), pg_temp.svc('a1'), 3, 5000),
  (pg_temp.org('a'), pg_temp.svc('a1'), 5, 4500);
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'),
       pg_temp.svc_json('a1', 'Fisio', true, true, 6000, '{"package_discount_enabled": true}'),
       '[]', '[]', '[{"sessions":5,"total_cents":36000,"sort":0}]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  'guardar o serviço com pack e sem faixas na lista');
select is(
  (select count(*)::int from public.service_package_tiers t where t.service_id = pg_temp.svc('a1')),
  2, 'as faixas antigas continuam guardadas (nada se apaga)');
select is(
  (select s.package_discount_enabled from public.services s where s.id = pg_temp.svc('a1')),
  false, 'package_discount_enabled passa a false');

-- ===========================================================================
-- Isolamento: a clínica B não usa pack nem venda da A
-- ===========================================================================
reset role;
select pg_temp.act_as('04');
set local role authenticated;
select is(
  (select count(*)::int from public.service_packs p where p.organization_id = pg_temp.org('a')),
  0, 'clínica B não lê os packs de A');
select throws_like(
  $$ select public.register_sale(pg_temp.org('b'), jsonb_build_object(
       'client_request_id', 'ce392000-0000-4000-8000-0000000000b1',
       'patient_id', 'f3920000-0000-4000-8000-0000000000b1',
       'service_id', 'e3920000-0000-4000-8000-0000000000b1',
       'kind', 'package', 'quantity', 6, 'full_price_cents', 50000, 'discount_cents', 0,
       'total_cents', 50000, 'unit_price_cents', 8333, 'payment_mode', 'per_session',
       'service_pack_id', pg_temp.pack('a2', 6)), '[]', '[]') $$,
  '%pack_mismatch%', 'clínica B não usa pack de A na venda de B');
select matches(
  pg_temp.q($$ select public.register_sale(pg_temp.org('a'), pg_temp.sale_json('b2', 'a2', 6, 50000,
       jsonb_build_object('service_pack_id', pg_temp.pack('a2', 6))), '[]', '[]')::text $$),
  '^ERR', 'clínica B não vende com pack e serviço de A passando o p_org de A');
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('S1'), 40000, null, 'Invasão de B',
       pg_temp.ver(pg_temp.k('S1'))) $$,
  '%forbidden%', 'clínica B não ajusta venda de A');
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('b'), pg_temp.k('S1'), 40000, null, 'Invasão de B',
       pg_temp.ver(pg_temp.k('S1'))) $$,
  '%sale_not_found%', 'nem passando a própria clínica com o id da venda de A');
reset role;
select is(
  pg_temp.q($$ select app.sale_session_amount(pg_temp.org('b'), pg_temp.k('S1'), pg_temp.appt(1))::text $$),
  null, 'app.sale_session_amount não devolve valor de venda de outra clínica');
select is(
  (select count(*)::int from public.sales where organization_id = pg_temp.org('b')),
  0, 'nenhuma venda foi gravada na clínica B');

select * from finish();
rollback;
