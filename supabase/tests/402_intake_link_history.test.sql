-- Histórico do pedido de dados ao paciente (tarefa 1.38): canal gravado em create_intake_link
-- (4º argumento), public.patient_intake_history e o filtro 'intake_pending' de public.patient_list.
-- Cobre: canal gravado e canal inválido recusado; a versão de 3 parâmetros não existe mais; as
-- quatro situações (preenchido, substituído, venceu sem resposta, aberto); quem lê a lista de
-- pacientes mas não tem patients.edit é recusado; isolamento entre duas clínicas (inclusive com
-- o p_org da outra); alcance "só os meus"; filtro; GRANT; chave imutável.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(51);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a4020000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-402-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b4020000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-402-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-402-%';

insert into auth.users (id, email)
select ('40200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste402.local'
  from unnest(array['01','02','03','07','08']) as n;
insert into public.user_profiles (user_id, full_name)
values ('40200000-0000-4000-8000-000000000001', 'Ana Admin');

insert into public.roles (id, organization_id, name) values
  ('c4020000-0000-4000-8000-000000000003', 'a4020000-0000-4000-8000-00000000000a', 'Edita sem equipe'),
  ('c4020000-0000-4000-8000-000000000001', 'a4020000-0000-4000-8000-00000000000a', 'Só vê'),
  ('c4020000-0000-4000-8000-000000000002', 'a4020000-0000-4000-8000-00000000000a', 'Só os meus');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c4020000-0000-4000-8000-000000000003', 'a4020000-0000-4000-8000-00000000000a',
   'patients.view', 'team', null),
  ('c4020000-0000-4000-8000-000000000003', 'a4020000-0000-4000-8000-00000000000a',
   'patients.edit', null, null),
  ('c4020000-0000-4000-8000-000000000001', 'a4020000-0000-4000-8000-00000000000a',
   'patients.view', 'team', null),
  ('c4020000-0000-4000-8000-000000000002', 'a4020000-0000-4000-8000-00000000000a',
   'patients.view', 'own', null),
  ('c4020000-0000-4000-8000-000000000002', 'a4020000-0000-4000-8000-00000000000a',
   'patients.edit', null, null);

-- 01 admin A · 02 "Só vê" (lê a lista, não edita) · 03 "Só os meus" · 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('40200000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a4020000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a4020000-0000-4000-8000-00000000000a'::uuid, '02', 'administrative', 'Só vê'),
    ('a4020000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Só os meus'),
    ('a4020000-0000-4000-8000-00000000000a'::uuid, '08', 'administrative', 'Edita sem equipe'),
    ('b4020000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '40200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.anonymous() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a4020000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b4020000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f4020000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.h(p text) returns text language sql immutable as $$
  select repeat(p, 64)
$$;
-- Uma célula de texto de uma consulta. Erro (função ou coluna que não existe) vira o texto do
-- erro: cada asserção falha sozinha em vez de abortar o arquivo.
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
-- Situação e canal das ligações do paciente, da mais nova para a mais antiga.
create function pg_temp.hist(p_org uuid, p_patient uuid, p_col text) returns text language sql as $$
  select pg_temp.val(format(
    'select coalesce(string_agg(coalesce(h.%I::text, ''-''), '','' ), ''vazio'')
       from public.patient_intake_history(%L, %L) h', p_col, p_org, p_patient))
$$;
create function pg_temp.names(p_org uuid, p_filter text) returns text language sql as $$
  select pg_temp.val(format(
    'select string_agg(full_name, '', '' order by full_name)
       from public.patient_list(%L, %L, null, 100, 0)', p_org, p_filter))
$$;
-- Ligação gravada direto (o histórico precisa de datas antigas). Se a coluna do canal ainda não
-- existe, grava sem ela, para os demais testes falharem um a um.
create function pg_temp.seed_link(
  p_org uuid, p_patient uuid, p_hash text, p_channel text, p_created interval,
  p_used interval, p_revoked interval, p_expires interval, p_by uuid
) returns void language plpgsql as $$
begin
  insert into public.patient_intake_links
    (organization_id, patient_id, token_sha256, channel, created_at, used_at, revoked_at,
     expires_at, created_by)
  values (p_org, p_patient, p_hash, p_channel, now() + p_created, now() + p_used,
          now() + p_revoked, now() + p_expires, p_by);
exception when undefined_column then
  insert into public.patient_intake_links
    (organization_id, patient_id, token_sha256, created_at, used_at, revoked_at, expires_at,
     created_by)
  values (p_org, p_patient, p_hash, now() + p_created, now() + p_used, now() + p_revoked,
          now() + p_expires, p_by);
end;
$$;
-- 1.47: o envio pelo link agora leva o aceite de privacidade como 3º argumento.
create function pg_temp.consent() returns jsonb language sql immutable as $$
  select jsonb_build_object('text_version', '2026-12-v1', 'text_shown', 'Autorizo o tratamento dos meus dados.',
    'locale', 'pt-PT', 'ip', '203.0.113.9', 'user_agent', 'Mozilla/5.0 teste')
$$;
grant execute on function pg_temp.act_as(text), pg_temp.anonymous(), pg_temp.a(), pg_temp.b(),
  pg_temp.pid(text), pg_temp.h(text), pg_temp.val(text), pg_temp.hist(uuid, uuid, text),
  pg_temp.names(uuid, text), pg_temp.consent() to authenticated, service_role;

-- 11 Ana (as quatro situações) · 12 Beto (dois pedidos pela função) · 13 do "só os meus" ·
-- 14 Carla (substituído e depois preenchido) · 15 Dora (nenhum pedido) · 21 paciente de B.
insert into public.patients (id, organization_id, full_name, phone_e164, created_by) values
  (pg_temp.pid('11'), pg_temp.a(), 'Ana Link', '+351910000011', null),
  (pg_temp.pid('12'), pg_temp.a(), 'Beto Link', '+351910000012', null),
  (pg_temp.pid('13'), pg_temp.a(), 'Meu Paciente', '+351910000013',
   '40200000-0000-4000-8000-000000000003'),
  (pg_temp.pid('14'), pg_temp.a(), 'Carla Link', '+351910000014', null),
  (pg_temp.pid('15'), pg_temp.a(), 'Dora Link', '+351910000015', null),
  (pg_temp.pid('21'), pg_temp.b(), 'Paciente B', '+5511990000021', null);

-- Ana, da mais antiga à mais nova (a quarta nasce pela função, mais abaixo):
--  1: venceu sem resposta (e-mail, sem autor), nunca revogada à mão;
--  2: preenchida (WhatsApp);
--  3: substituída (canal não registrado, de antes da 1.38).
select pg_temp.seed_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('1'), 'email',
  interval '-30 days', null, null, interval '-23 days', null);
select pg_temp.seed_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('2'), 'whatsapp',
  interval '-20 days', interval '-19 days', null, interval '-13 days',
  '40200000-0000-4000-8000-000000000001');
select pg_temp.seed_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('3'), null,
  interval '-10 days', null, interval '-9 days', interval '-3 days',
  '40200000-0000-4000-8000-000000000001');
-- Carla: substituída e depois preenchida.
select pg_temp.seed_link(pg_temp.a(), pg_temp.pid('14'), pg_temp.h('8'), 'copy',
  interval '-10 days', null, interval '-9 days', interval '-3 days', null);
select pg_temp.seed_link(pg_temp.a(), pg_temp.pid('14'), pg_temp.h('9'), 'copy',
  interval '-5 days', interval '-4 days', null, interval '2 days', null);

-- ---------------------------------------------------------------------------
-- Esquema, privilégios e travas
-- ---------------------------------------------------------------------------
select has_column('public', 'patient_intake_links', 'channel', 'a ligação guarda o canal');
select hasnt_function('public', 'create_intake_link', array['uuid', 'uuid', 'text'],
  'a versão de 3 parâmetros de create_intake_link não existe mais');
select has_function('public', 'create_intake_link', array['uuid', 'uuid', 'text', 'text'],
  'create_intake_link recebe o canal como 4º argumento');
select has_function('public', 'patient_intake_history', array['uuid', 'uuid'],
  'existe patient_intake_history(p_org, p_patient_id)');
select ok(
  pg_temp.val($$ select (
      has_function_privilege('authenticated',
        'public.create_intake_link(uuid, uuid, text, text)', 'EXECUTE')
      and has_function_privilege('authenticated',
        'public.patient_intake_history(uuid, uuid)', 'EXECUTE')
      and not has_function_privilege('anon',
        'public.create_intake_link(uuid, uuid, text, text)', 'EXECUTE')
      and not has_function_privilege('anon',
        'public.patient_intake_history(uuid, uuid)', 'EXECUTE')
      and not has_function_privilege('service_role',
        'public.patient_intake_history(uuid, uuid)', 'EXECUTE'))::text $$) = 'true',
  'GRANT explícito: authenticated executa as duas; anon e service_role não executam o histórico'
);
select ok(
  pg_temp.val($$ select (pg_get_function_result(
      'public.patient_intake_history(uuid, uuid)'::regprocedure) !~* 'token')::text $$) = 'true',
  'o histórico não devolve o token nem o hash'
);
select throws_ok(
  $$ insert into public.patient_intake_links
       (organization_id, patient_id, token_sha256, channel, expires_at)
     values (pg_temp.a(), pg_temp.pid('15'), pg_temp.h('d'), 'sms', now() + interval '1 day') $$,
  '23514', null, 'a tabela só aceita whatsapp, copy ou email no canal'
);

-- ---------------------------------------------------------------------------
-- Criar com canal (administrador de A)
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select lives_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('4'), 'copy') $$,
  'Ana: pedido por Copiar'
);
select is(
  pg_temp.val($$ select channel from public.patient_intake_links where token_sha256 = repeat('4', 64) $$),
  'copy', 'o canal fica gravado na ligação'
);
select lives_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('12'), pg_temp.h('5'), 'whatsapp') $$,
  'Beto: pedido por WhatsApp'
);
select lives_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('12'), pg_temp.h('6'), 'email') $$,
  'Beto: outro pedido, por e-mail (substitui o anterior)'
);
select is(
  pg_temp.val($$ select string_agg(channel, ',' order by channel)
                   from public.patient_intake_links where patient_id = 'f4020000-0000-4000-8000-000000000012' $$),
  'email,whatsapp', 'os dois canais ficam gravados'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('12'), pg_temp.h('d'), 'sms') $$,
  '22023', 'invalid_channel', 'canal fora da lista é recusado'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('12'), pg_temp.h('d'), null) $$,
  '22023', 'invalid_channel', 'canal nulo é recusado'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('12'), pg_temp.h('d'), '') $$,
  '22023', 'invalid_channel', 'canal vazio é recusado'
);
select is(
  (select count(*)::int from public.patient_intake_links where patient_id = pg_temp.pid('12')),
  2, 'canal inválido não criou ligação nem cancelou a aberta'
);

-- ---------------------------------------------------------------------------
-- O histórico: as quatro situações, mais nova primeiro
-- ---------------------------------------------------------------------------
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('11'), 'status'),
  'open,replaced,filled,expired',
  'aberto, substituído, preenchido e venceu sem resposta (a que venceu e depois foi cancelada por uma nova continua "venceu")');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('11'), 'channel'),
  'copy,-,whatsapp,email', 'canal de cada pedido; o antigo aparece sem canal');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('11'), 'created_by_name'),
  'Ana Admin,Ana Admin,Ana Admin,-', 'nome de quem criou; sem autor, nulo');
select is(pg_temp.val($$ select string_agg((h.used_at is not null)::text, ',')
    from public.patient_intake_history(pg_temp.a(), pg_temp.pid('11')) h $$),
  'false,false,true,false', 'só o preenchido traz a data do preenchimento');
select is(pg_temp.val($$ select count(*)::text
    from public.patient_intake_history(pg_temp.a(), pg_temp.pid('12')) $$),
  '2', 'Beto tem dois pedidos');
select is(pg_temp.val($$ select count(*)::text
    from public.patient_intake_history(pg_temp.a(), pg_temp.pid('15')) $$),
  '0', 'paciente sem pedido: histórico vazio');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('14'), 'status'),
  'filled,replaced', 'Carla: preenchido depois de substituído');

-- ---------------------------------------------------------------------------
-- Filtro da lista (administrador de A)
-- ---------------------------------------------------------------------------
select is(pg_temp.names(pg_temp.a(), 'intake_pending'),
  'Ana Link, Beto Link',
  'sem resposta: Ana e Beto (Carla preencheu; Dora nunca foi pedida)');
select is(pg_temp.val($$ select min(total_count)::text
    from public.patient_list(pg_temp.a(), 'intake_pending', null, 100, 0) $$),
  '2', 'o total do filtro bate com as linhas');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'filtro_que_nao_existe', null, 100, 0) $$,
  '22023', 'invalid_filter', 'filtro desconhecido continua recusado'
);

-- ---------------------------------------------------------------------------
-- Quem lê pacientes mas não edita (02)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('02');
select is(
  (select count(*)::int from public.patient_list(pg_temp.a(), 'active', null, 100, 0)
    where full_name = 'Ana Link'),
  1, 'o perfil "só vê" enxerga a Ana na lista (a recusa abaixo não é por não enxergar)'
);
select throws_ok(
  $$ select * from public.patient_intake_history(pg_temp.a(), pg_temp.pid('11')) $$,
  '42501', 'forbidden', 'sem patients.edit o histórico é recusado'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('d'), 'copy') $$,
  '42501', 'forbidden', 'sem patients.edit não se cria pedido'
);
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'intake_pending', null, 100, 0) $$,
  '42501', 'forbidden', 'sem patients.edit o filtro de pedidos sem resposta é recusado'
);

-- ---------------------------------------------------------------------------
-- "Só os meus" (03)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('03');
select throws_ok(
  $$ select * from public.patient_intake_history(pg_temp.a(), pg_temp.pid('12')) $$,
  'P0002', 'patient_not_found', '"só os meus" não lê o histórico de paciente que não vê'
);
select throws_ok(
  $$ select * from public.patient_intake_history(pg_temp.a(), pg_temp.pid('11')) $$,
  'P0002', 'patient_not_found', 'nem o da Ana'
);
select lives_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('13'), pg_temp.h('7'), 'copy') $$,
  '"só os meus" pede dados do próprio paciente'
);
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('13'), 'status'), 'open',
  '"só os meus" lê o histórico do próprio paciente');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('13'), 'created_by_name'), 'u03',
  'quem criou sem perfil gravado aparece como o org_directory mostra (a parte do e-mail antes do @)');
select pg_temp.act_as('08');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('13'), 'created_by_name'), '-',
  'quem lê sem clinic_settings.team_view não vê a parte do e-mail de um colega (1.32-J2)');
select pg_temp.act_as('03');
select is(pg_temp.names(pg_temp.a(), 'intake_pending'), 'Meu Paciente',
  '"só os meus": o filtro só traz os próprios pacientes');

-- ---------------------------------------------------------------------------
-- Isolamento entre as clínicas (07 é administrador de B)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('07');
select throws_ok(
  $$ select * from public.patient_intake_history(pg_temp.b(), pg_temp.pid('11')) $$,
  'P0002', 'patient_not_found', 'a clínica B não lê o histórico de paciente da A'
);
select throws_ok(
  $$ select * from public.patient_intake_history(pg_temp.a(), pg_temp.pid('11')) $$,
  '42501', 'forbidden', 'nem passando o p_org da clínica A'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('d'), 'copy') $$,
  '42501', 'forbidden', 'nem cria pedido na clínica A'
);
select lives_ok(
  $$ select public.create_intake_link(pg_temp.b(), pg_temp.pid('21'), pg_temp.h('b'), 'email') $$,
  'a clínica B pede dados do paciente dela'
);
select is(pg_temp.hist(pg_temp.b(), pg_temp.pid('21'), 'status'), 'open',
  'B lê o histórico do próprio paciente');
select is(pg_temp.names(pg_temp.b(), 'intake_pending'), 'Paciente B',
  'o filtro de B traz só pacientes de B');
select throws_ok(
  $$ select * from public.patient_list(pg_temp.a(), 'intake_pending', null, 100, 0) $$,
  '42501', 'forbidden', 'o filtro com o p_org de A é recusado para quem é de B'
);
select pg_temp.act_as('01');
select throws_ok(
  $$ select * from public.patient_intake_history(pg_temp.a(), pg_temp.pid('21')) $$,
  'P0002', 'patient_not_found', 'a clínica A não lê o histórico de paciente da B'
);
select throws_ok(
  $$ select * from public.patient_intake_history(pg_temp.b(), pg_temp.pid('21')) $$,
  '42501', 'forbidden', 'nem passando o p_org da clínica B'
);
reset role;

-- ---------------------------------------------------------------------------
-- Preencher tira a pessoa do filtro; o canal não muda depois de gravado
-- ---------------------------------------------------------------------------
select pg_temp.anonymous();
set local role service_role;
select lives_ok(
  $$ select public.intake_link_submit(pg_temp.h('4'), '{"city":"Lisboa"}', pg_temp.consent()) $$,
  'a Ana preenche pelo link de Copiar'
);
reset role;
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('11'), 'status'),
  'filled,replaced,filled,expired', 'a mais nova da Ana agora é "preenchido"');
select is(pg_temp.hist(pg_temp.a(), pg_temp.pid('11'), 'consent_text_version'), '2026-12-v1,-,-,-',
  '1.47: só o pedido preenchido agora traz o aceite; os antigos continuam listados com aceite nulo');
-- Meu Paciente (pedido aberto, criado pelo "só os meus" acima) também está sem resposta.
select is(pg_temp.names(pg_temp.a(), 'intake_pending'), 'Beto Link, Meu Paciente',
  'depois do preenchimento a Ana sai do filtro');
reset role;
select throws_ok(
  $$ update public.patient_intake_links set channel = 'email' where token_sha256 = repeat('4', 64) $$,
  'P0L02', 'immutable_key', 'o canal de uma ligação criada não muda'
);

select * from finish();
rollback;
