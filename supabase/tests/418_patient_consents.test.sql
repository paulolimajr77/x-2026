-- Aceite de privacidade do paciente (tarefa 1.47, PR B): public.patient_consents,
-- intake_link_submit(token, dados, consentimento), revoke_patient_consent, patient_consent_detail
-- e as colunas de aceite em patient_intake_history.
-- Cobre: RLS e GRANT (ninguém grava direto), aceite gravado na mesma transação do envio com a
-- clínica/paciente/país tirados da linha do link (nunca do consentimento), consent_required sem
-- gastar o link, ordem dos erros, isolamento entre duas clínicas, permissão (patients.edit; quem
-- só vê não lê), alcance "só os meus", chaves imutáveis, revogação com motivo, registro de
-- atividades e histórico.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(82);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a4180000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-418-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b4180000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-418-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-418-%';

insert into auth.users (id, email)
select ('41800000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste418.local'
  from unnest(array['01','02','03','07']) as n;
insert into public.user_profiles (user_id, full_name)
values ('41800000-0000-4000-8000-000000000001', 'Ana Admin');

insert into public.roles (id, organization_id, name) values
  ('c4180000-0000-4000-8000-000000000001', 'a4180000-0000-4000-8000-00000000000a', 'Só vê'),
  ('c4180000-0000-4000-8000-000000000002', 'a4180000-0000-4000-8000-00000000000a', 'Só os meus');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c4180000-0000-4000-8000-000000000001', 'a4180000-0000-4000-8000-00000000000a',
   'patients.view', 'team', null),
  ('c4180000-0000-4000-8000-000000000002', 'a4180000-0000-4000-8000-00000000000a',
   'patients.view', 'own', null),
  ('c4180000-0000-4000-8000-000000000002', 'a4180000-0000-4000-8000-00000000000a',
   'patients.edit', null, null);

-- 01 admin A · 02 "Só vê" (lê pacientes, não edita) · 03 "Só os meus" (edita só os seus) · 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('41800000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a4180000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a4180000-0000-4000-8000-00000000000a'::uuid, '02', 'administrative', 'Só vê'),
    ('a4180000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Só os meus'),
    ('b4180000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '41800000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.anonymous() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a4180000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b4180000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f4180000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.h(p text) returns text language sql immutable as $$
  select repeat(p, 64)
$$;
-- Consentimento válido do formulário público; os testes tiram ou trocam chaves dele.
create function pg_temp.consent() returns jsonb language sql immutable as $$
  select jsonb_build_object('text_version', '2026-12-v1', 'text_shown', 'Autorizo o tratamento dos meus dados.',
    'locale', 'pt-PT', 'ip', '203.0.113.9', 'user_agent', 'Mozilla/5.0 teste')
$$;
-- Uma célula de texto de uma consulta. Erro (função, tabela ou coluna que não existe) vira o
-- texto do erro: cada asserção falha sozinha em vez de abortar o arquivo.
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
-- Id do aceite de um paciente (lido como dono, para os perfis sem acesso também poderem usá-lo).
create function pg_temp.cid(p_patient text) returns uuid language plpgsql security definer as $$
declare
  v uuid;
begin
  execute format('select id from public.patient_consents where patient_id = %L', pg_temp.pid(p_patient)) into v;
  return v;
exception when others then
  return null;
end;
$$;
create function pg_temp.hist(p_org uuid, p_patient uuid, p_col text) returns text language sql as $$
  select pg_temp.val(format(
    'select coalesce(string_agg(coalesce(h.%I::text, ''-''), '','' ), ''vazio'')
       from public.patient_intake_history(%L, %L) h', p_col, p_org, p_patient))
$$;
grant execute on function pg_temp.act_as(text), pg_temp.anonymous(), pg_temp.a(), pg_temp.b(),
  pg_temp.pid(text), pg_temp.h(text), pg_temp.consent(), pg_temp.val(text), pg_temp.cid(text),
  pg_temp.hist(uuid, uuid, text) to authenticated, service_role;

-- 11 Ana (A) · 12 Beto (A) · 13 do "só os meus" · 14 Carla (link antigo, sem aceite) · 21 de B.
insert into public.patients (id, organization_id, full_name, phone_e164, created_by) values
  (pg_temp.pid('11'), pg_temp.a(), 'Ana Link', '+351910000011', null),
  (pg_temp.pid('12'), pg_temp.a(), 'Beto Link', '+351910000012', null),
  (pg_temp.pid('13'), pg_temp.a(), 'Meu Paciente', '+351910000013',
   '41800000-0000-4000-8000-000000000003'),
  (pg_temp.pid('14'), pg_temp.a(), 'Carla Link', '+351910000014', null),
  (pg_temp.pid('21'), pg_temp.b(), 'Paciente B', '+5511990000021', null);
-- Carla preencheu antes desta mudança: ligação usada, sem aceite gravado.
insert into public.patient_intake_links
  (organization_id, patient_id, token_sha256, channel, created_at, used_at, expires_at)
values (pg_temp.a(), pg_temp.pid('14'), pg_temp.h('9'), 'copy', now() - interval '5 days',
        now() - interval '4 days', now() + interval '2 days');

-- ---------------------------------------------------------------------------
-- Esquema, privilégios e travas
-- ---------------------------------------------------------------------------
select has_table('public', 'patient_consents', 'a tabela dos aceites existe');
select is(pg_temp.val($$ select relrowsecurity::text from pg_class
    where oid = to_regclass('public.patient_consents') $$), 'true', 'RLS ligada nos aceites');
select is(pg_temp.val($$ select (
      has_table_privilege('authenticated', 'public.patient_consents', 'SELECT')
      and not has_table_privilege('authenticated', 'public.patient_consents', 'INSERT, UPDATE, DELETE, TRUNCATE'))::text $$),
  'true', 'authenticated só lê (SELECT); não insere, não muda, não apaga');
select is(pg_temp.val($$ select (
      not has_table_privilege('anon', 'public.patient_consents', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'))::text $$),
  'true', 'anon não tem nenhum privilégio nos aceites');
select is(pg_temp.val($$ select (
      not has_table_privilege('service_role', 'public.patient_consents', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'))::text $$),
  'true', 'service_role não tem privilégio direto nos aceites (só pela função)');
select has_trigger('public', 'patient_consents', 'zz_guard_immutable_keys',
  'os aceites têm a guarda de chaves');
select has_trigger('public', 'patient_consents', 'audit_row_change',
  'os aceites entram no registro de atividades');
select hasnt_function('public', 'intake_link_submit', array['text', 'jsonb'],
  'a versão sem consentimento de intake_link_submit não existe mais');
select is(pg_temp.val($$ select (
      has_function_privilege('service_role', 'public.intake_link_submit(text, jsonb, jsonb)', 'EXECUTE')
      and not has_function_privilege('authenticated', 'public.intake_link_submit(text, jsonb, jsonb)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.intake_link_submit(text, jsonb, jsonb)', 'EXECUTE'))::text $$),
  'true', 'intake_link_submit com consentimento: só service_role executa');
select is(pg_temp.val($$ select (
      has_function_privilege('authenticated', 'public.revoke_patient_consent(uuid, uuid, text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.revoke_patient_consent(uuid, uuid, text)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.patient_consent_detail(uuid, uuid)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.patient_consent_detail(uuid, uuid)', 'EXECUTE'))::text $$),
  'true', 'revogar e ver o detalhe: authenticated executa, anon não');
select is(pg_temp.val($$ select (pg_get_function_result(
      'public.patient_intake_history(uuid, uuid)'::regprocedure) !~* '\mip\M|user_agent')::text $$),
  'true', 'o histórico não devolve IP nem navegador');

-- ---------------------------------------------------------------------------
-- Ligações abertas (administrador de A e de B)
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select lives_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('1'), 'copy') $$,
  'Ana: pedido aberto');
select public.create_intake_link(pg_temp.a(), pg_temp.pid('12'), pg_temp.h('2'), 'copy');
select public.create_intake_link(pg_temp.a(), pg_temp.pid('13'), pg_temp.h('3'), 'copy');
select pg_temp.act_as('07');
select public.create_intake_link(pg_temp.b(), pg_temp.pid('21'), pg_temp.h('b'), 'copy');
-- Sessão de usuário não envia pelo link, nem com consentimento.
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb, pg_temp.consent()) $$,
  '42501', null, 'sessão de usuário não envia pelo link');
-- Ninguém grava direto na tabela.
select throws_ok(
  $$ insert into public.patient_consents (organization_id, patient_id, kind, text_version, text_shown,
       locale, country, channel, page_path)
     values (pg_temp.b(), pg_temp.pid('21'), 'intake_privacy', 'v', 't', 'pt-BR', 'BR', 'public_form', '/c/x') $$,
  '42501', null, 'authenticated não insere aceite direto');
select throws_ok(
  $$ update public.patient_consents set revoke_reason = 'xxxxx' where organization_id = pg_temp.b() $$,
  '42501', null, 'authenticated não muda aceite direto');
select throws_ok(
  $$ delete from public.patient_consents where organization_id = pg_temp.b() $$,
  '42501', null, 'authenticated não apaga aceite direto');
reset role;

-- ---------------------------------------------------------------------------
-- Envio sem consentimento válido: recusado, nada gravado, link não gasto
-- ---------------------------------------------------------------------------
select pg_temp.anonymous();
set local role service_role;
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb, pg_temp.consent() - 'text_shown') $$,
  'P0001', 'consent_required', 'sem o texto mostrado: recusado');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb, pg_temp.consent() - 'text_version') $$,
  'P0001', 'consent_required', 'sem a versão do texto: recusado');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb,
       pg_temp.consent() || '{"text_shown":"   "}') $$,
  'P0001', 'consent_required', 'texto mostrado em branco: recusado');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb, null) $$,
  'P0001', 'consent_required', 'consentimento nulo: recusado');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb, '"aceito"'::jsonb) $$,
  'P0001', 'consent_required', 'consentimento que não é objeto: recusado');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb,
       pg_temp.consent() || '{"locale":"en-US"}') $$,
  'P0001', 'consent_required', 'idioma fora de pt-BR e pt-PT: recusado');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"birth_date":"ontem"}'::jsonb, null) $$,
  'P0001', 'consent_required', 'sem consentimento e com dado ruim: o erro é o do consentimento (vem antes)');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"birth_date":"ontem"}'::jsonb, pg_temp.consent()) $$,
  'P0001', 'invalid_data', 'com consentimento e dado ruim: invalid_data');
select throws_ok(
  $$ select public.intake_link_submit(repeat('e', 64), '{}'::jsonb, null) $$,
  'P0001', 'link_invalid', 'link que não existe: link_invalid vem antes do consentimento');
reset role;
select is(pg_temp.val($$ select concat_ws('|', p.street is null,
      (select l.used_at is null from public.patient_intake_links l where l.token_sha256 = repeat('1', 64)),
      (select count(*) from public.patient_consents)) from public.patients p
    where p.id = pg_temp.pid('11') $$),
  't|t|0', 'as recusas não gravaram dado da Ana, não gastaram o link e não criaram aceite');

-- ---------------------------------------------------------------------------
-- Envio com consentimento (chaves forjadas dentro do consentimento são ignoradas)
-- ---------------------------------------------------------------------------
select pg_temp.anonymous();
set local role service_role;
select lives_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb,
       pg_temp.consent() || jsonb_build_object('organization_id', pg_temp.b(), 'patient_id', pg_temp.pid('21'),
         'country', 'BR', 'kind', 'outro', 'channel', 'outro', 'page_path', '/c/forjado',
         'intake_link_id', pg_temp.pid('21'))) $$,
  'a Ana envia com consentimento (e chaves forjadas junto)');
select lives_ok(
  $$ select public.intake_link_submit(pg_temp.h('2'), '{"street":"Rua Dois"}'::jsonb,
       pg_temp.consent() || jsonb_build_object('ip', repeat('1', 100), 'user_agent', repeat('u', 600))) $$,
  'o Beto envia com IP e navegador enormes');
select lives_ok(
  $$ select public.intake_link_submit(pg_temp.h('3'), '{"street":"Rua Três"}'::jsonb, pg_temp.consent()) $$,
  'o "só os meus" tem o paciente dele preenchido');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb, pg_temp.consent()) $$,
  'P0001', 'link_used', 'segundo envio pelo mesmo link: link_used');
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"street":"Rua Um"}'::jsonb, null) $$,
  'P0001', 'link_used', 'link usado sem consentimento: link_used vem antes');
select lives_ok(
  $$ select public.intake_link_submit(pg_temp.h('b'), '{"street":"Rua B"}'::jsonb,
       pg_temp.consent() || '{"locale":"pt-BR"}') $$,
  'a clínica B recebe o aceite do paciente dela');
reset role;
select is(pg_temp.val($$ select count(*)::text from public.patient_consents $$), '4',
  'quatro aceites no total: um por ligação preenchida, nenhum a mais pelo segundo envio nem pelo forjado');
select is(pg_temp.val($$ select concat_ws('|', organization_id, patient_id, kind, channel, country, locale,
      text_version, text_shown, ip, user_agent, revoked_at is null)
    from public.patient_consents where patient_id = pg_temp.pid('11') $$),
  'a4180000-0000-4000-8000-00000000000a|f4180000-0000-4000-8000-000000000011|intake_privacy|public_form|PT|pt-PT|'
  || '2026-12-v1|Autorizo o tratamento dos meus dados.|203.0.113.9|Mozilla/5.0 teste|t',
  'o aceite da Ana: clínica, paciente, tipo, canal e país vêm da linha do link; o forjado foi ignorado');
select is(pg_temp.val($$ select (c.intake_link_id = l.id and c.page_path = '/c/' || l.id::text)::text
    from public.patient_consents c
    join public.patient_intake_links l on l.token_sha256 = repeat('1', 64)
   where c.patient_id = pg_temp.pid('11') $$),
  'true', 'o aceite aponta para o link e a página é /c/<id do link> (nunca o token)');
select is(pg_temp.val($$ select concat_ws('|', length(ip), length(user_agent)) from public.patient_consents
    where patient_id = pg_temp.pid('12') $$),
  '64|512', 'IP cortado em 64 e navegador em 512');
select is(pg_temp.val($$ select concat_ws('|', country, locale) from public.patient_consents
    where patient_id = pg_temp.pid('21') $$),
  'BR|pt-BR', 'o aceite da clínica B traz o país dela (BR)');
select is(pg_temp.val($$ select concat_ws('|', p.street, l.used_at is not null) from public.patients p
    join public.patient_intake_links l on l.token_sha256 = repeat('1', 64)
   where p.id = pg_temp.pid('11') $$),
  'Rua Um|t', 'dados e link gastos junto com o aceite');
select is(pg_temp.val($$ select concat_ws('|', l.origin, l.metadata ->> 'via', l.organization_id, l.actor_user_id is null)
    from app.audit_log l
   where l.entity = 'public.patient_consents' and l.action = 'insert'
     and l.entity_id = pg_temp.cid('11')::text $$),
  'api|intake_link|a4180000-0000-4000-8000-00000000000a|t',
  'o aceite aparece no registro de atividades: origem api, via intake_link, sem usuário');

-- ---------------------------------------------------------------------------
-- Chaves imutáveis (como dono do banco: só a guarda barra)
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ update public.patient_consents set organization_id = pg_temp.b() where patient_id = pg_temp.pid('11') $$,
  'P0L02', 'immutable_key', 'o aceite não muda de clínica');
select throws_ok(
  $$ update public.patient_consents set patient_id = pg_temp.pid('12') where patient_id = pg_temp.pid('11') $$,
  'P0L02', 'immutable_key', 'o aceite não muda de paciente');
select throws_ok(
  $$ update public.patient_consents set accepted_at = now() - interval '1 day' where patient_id = pg_temp.pid('11') $$,
  'P0L02', 'immutable_key', 'a data do aceite não muda');
select throws_ok(
  $$ update public.patient_consents set text_shown = 'outro texto' where patient_id = pg_temp.pid('11') $$,
  'P0L02', 'immutable_key', 'o texto mostrado não muda');
select throws_ok(
  $$ update public.patient_consents set ip = '1.1.1.1' where patient_id = pg_temp.pid('11') $$,
  'P0L02', 'immutable_key', 'o IP não muda');
select throws_ok(
  $$ update public.patient_consents set revoked_at = now() where patient_id = pg_temp.pid('11') $$,
  '23514', null, 'revogar sem motivo é recusado pela regra da tabela');

-- ---------------------------------------------------------------------------
-- Leitura: quem tem patients.edit lê; quem só vê, não; outra clínica, não; "só os meus"
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.val($$ select count(*)::text from public.patient_consents $$), '3',
  'administrador de A lê os três aceites da clínica A (e nenhum de B)');
select is(pg_temp.val($$ select concat_ws('|', text_version, locale, page_path ~ '^/c/', ip, user_agent, revoked_at is null, text_shown)
    from public.patient_consent_detail(pg_temp.a(), pg_temp.cid('11')) $$),
  '2026-12-v1|pt-PT|t|203.0.113.9|Mozilla/5.0 teste|t|Autorizo o tratamento dos meus dados.',
  'o detalhe mostra versão, texto, IP e navegador a quem pode');
select throws_ok(
  $$ select * from public.patient_consent_detail(pg_temp.a(), gen_random_uuid()) $$,
  'P0002', 'consent_not_found', 'aceite que não existe: consent_not_found');

select pg_temp.act_as('02');
select is(pg_temp.val($$ select count(*)::text from public.patients where id = pg_temp.pid('11') $$), '1',
  'o perfil "só vê" enxerga a Ana (a recusa abaixo não é por não enxergar)');
select is(pg_temp.val($$ select count(*)::text from public.patient_consents $$), '0',
  'quem só tem patients.view não lê os aceites');
select throws_ok(
  $$ select * from public.patient_consent_detail(pg_temp.a(), pg_temp.cid('11')) $$,
  '42501', 'forbidden', 'sem patients.edit o detalhe é recusado');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), 'pediu para retirar') $$,
  '42501', 'forbidden', 'sem patients.edit não revoga');

select pg_temp.act_as('03');
select is(pg_temp.val($$ select count(*)::text from public.patient_consents $$), '1',
  '"só os meus" lê só o aceite do próprio paciente');
select throws_ok(
  $$ select * from public.patient_consent_detail(pg_temp.a(), pg_temp.cid('11')) $$,
  'P0002', 'consent_not_found', '"só os meus" não vê o detalhe do aceite de paciente que não alcança');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), 'pediu para retirar') $$,
  'P0002', 'consent_not_found', '"só os meus" não revoga aceite de paciente que não alcança');
select lives_ok(
  $$ select * from public.patient_consent_detail(pg_temp.a(), pg_temp.cid('13')) $$,
  '"só os meus" vê o detalhe do aceite do próprio paciente');

select pg_temp.act_as('07');
select is(pg_temp.val($$ select count(*)::text from public.patient_consents $$), '1',
  'a clínica B lê só o aceite dela');
select is(pg_temp.val($$ select count(*)::text from public.patient_consents where organization_id = pg_temp.a() $$), '0',
  'e nenhum da clínica A, nem filtrando por ela');
select throws_ok(
  $$ select * from public.patient_consent_detail(pg_temp.a(), pg_temp.cid('11')) $$,
  '42501', 'forbidden', 'B não vê o detalhe do aceite de A passando o p_org de A');
select throws_ok(
  $$ select * from public.patient_consent_detail(pg_temp.b(), pg_temp.cid('11')) $$,
  'P0002', 'consent_not_found', 'B não vê o detalhe do aceite de A passando o p_org de B');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), 'pediu para retirar') $$,
  '42501', 'forbidden', 'B não revoga aceite de A passando o p_org de A');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.b(), pg_temp.cid('11'), 'pediu para retirar') $$,
  'P0002', 'consent_not_found', 'B não revoga aceite de A passando o p_org de B');

-- ---------------------------------------------------------------------------
-- Revogação
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), 'abcd') $$,
  '22023', 'invalid_reason', 'motivo de 4 letras é recusado');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), '   abc   ') $$,
  '22023', 'invalid_reason', 'motivo só com espaços em volta não conta');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), null) $$,
  '22023', 'invalid_reason', 'motivo nulo é recusado');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), repeat('x', 201)) $$,
  '22023', 'invalid_reason', 'motivo com mais de 200 letras é recusado');
select lives_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), '  Pediu para retirar  ') $$,
  'quem edita revoga com motivo válido');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('11'), 'Pediu para retirar') $$,
  '23514', 'already_revoked', 'revogar duas vezes é recusado');
select throws_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), gen_random_uuid(), 'Pediu para retirar') $$,
  'P0002', 'consent_not_found', 'revogar aceite que não existe: consent_not_found');
select pg_temp.act_as('03');
select lives_ok(
  $$ select public.revoke_patient_consent(pg_temp.a(), pg_temp.cid('13'), 'Paciente desistiu') $$,
  '"só os meus" revoga o aceite do próprio paciente');
select pg_temp.act_as('01');
select is(pg_temp.val($$ select concat_ws('|', revoked_by, revoke_reason, revoked_at is not null, text_shown,
      (select count(*) from public.patient_consents))
    from public.patient_consents where patient_id = pg_temp.pid('11') $$),
  '41800000-0000-4000-8000-000000000001|Pediu para retirar|t|Autorizo o tratamento dos meus dados.|3',
  'a revogação guarda quem, o motivo sem espaços e a data; o aceite e o texto continuam, nada foi apagado');
select is(pg_temp.val($$ select concat_ws('|', l.actor_user_id, l.after ->> 'revoke_reason', l.organization_id)
    from app.audit_log l
   where l.entity = 'public.patient_consents' and l.action = 'update'
     and l.entity_id = pg_temp.cid('11')::text $$),
  '41800000-0000-4000-8000-000000000001|Pediu para retirar|a4180000-0000-4000-8000-00000000000a',
  'a revogação aparece no registro de atividades com o usuário que revogou');
select is(pg_temp.val($$ select concat_ws('|', revoke_reason, revoked_at is not null)
    from public.patient_consent_detail(pg_temp.a(), pg_temp.cid('11')) $$),
  'Pediu para retirar|t', 'o detalhe mostra a revogação');

-- ---------------------------------------------------------------------------
-- Histórico do pedido de dados com as colunas de aceite
-- ---------------------------------------------------------------------------
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('11'), 'consent_text_version'), '2026-12-v1',
  'o histórico da Ana mostra a versão do texto aceito');
select is(pg_temp.val($$ select (consent_id = pg_temp.cid('11') and consent_accepted_at is not null)::text
    from public.patient_intake_history(pg_temp.a(), pg_temp.pid('11')) $$),
  'true', 'o histórico traz o id e a data do aceite');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('11'), 'consent_revoked_by_name'), 'Ana Admin',
  'revogado: o histórico mostra o nome de quem revogou');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('11'), 'consent_revoke_reason'), 'Pediu para retirar',
  'revogado: o histórico mostra o motivo');
select is(pg_temp.val($$ select (consent_revoked_at is not null)::text
    from public.patient_intake_history(pg_temp.a(), pg_temp.pid('11')) $$),
  'true', 'revogado: o histórico mostra a data da revogação');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('12'), 'consent_revoked_at'), '-',
  'aceite não revogado: data de revogação nula');
select is(pg_temp.val($$ select (consent_id is not null)::text
    from public.patient_intake_history(pg_temp.a(), pg_temp.pid('12')) $$),
  'true', 'o Beto tem aceite no histórico');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('14'), 'status'), 'filled',
  'a Carla (link antigo) continua listada como preenchida');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('14'), 'consent_id'), '-',
  'e sem aceite: as colunas de aceite vêm nulas');

select * from finish();
rollback;
