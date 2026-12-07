-- Bloqueios de agenda (tarefa 1.17): public.agenda_blocks, public.create_agenda_blocks e
-- public.update_agenda_blocks. Isolamento A x B, alcance "só os meus" e quem não pode apagar.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(41);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2500000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-250-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2500000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-250-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-250-%';

insert into auth.users (id, email)
select ('25000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste250.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;

insert into public.roles (id, organization_id, name)
select ('c2500000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2500000-0000-4000-8000-00000000000a', v.name
  from (values ('04', 'Sem excluir'), ('05', 'Só ver'), ('08', 'Vê tudo, mexe no seu')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c2500000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2500000-0000-4000-8000-00000000000a',
       v.key, v.scope, null
  from (values
    ('04', 'agenda.view', 'team'), ('04', 'agenda.blocks_create', 'team'),
    ('04', 'agenda.blocks_edit', 'team'), ('05', 'agenda.view', 'team'),
    ('08', 'agenda.view', 'team'), ('08', 'agenda.blocks_edit', 'own'),
    ('08', 'agenda.blocks_delete', 'own')
  ) as v(n, key, scope);

-- 01 admin A; 02 e 03 Profissional A; 04 sem excluir; 05 só ver; 06 inativo em A;
-- 07 admin de B; 08 vê a agenda toda, mas só edita e apaga o próprio bloqueio.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('25000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2500000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'active', 'Administrador(a)'),
    ('a2500000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'active', 'Profissional'),
    ('a2500000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'active', 'Profissional'),
    ('a2500000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'active', 'Sem excluir'),
    ('a2500000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'active', 'Só ver'),
    ('a2500000-0000-4000-8000-00000000000a'::uuid, '06', 'health_professional', 'inactive', 'Profissional'),
    ('b2500000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'active', 'Administrador(a)'),
    ('a2500000-0000-4000-8000-00000000000a'::uuid, '08', 'health_professional', 'active', 'Vê tudo, mexe no seu')
  ) as v(org, n, kind, status, role_name);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '25000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '2500000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.usr(p text) returns uuid language sql immutable as $$
  select ('25000000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.usr(text) to authenticated;

create function pg_temp.blk(p text) returns uuid language sql immutable as $$
  select ('bb250000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.blk(text) to authenticated;

-- Um bloqueio de 12h às 13h num dia de março de 2027.
create function pg_temp.mk(p_id text, p_day integer, p_pro text, p_org text default 'a')
returns void language sql as $$
  insert into public.agenda_blocks (id, organization_id, professional_user_id, starts_at, ends_at, reason)
  values (pg_temp.blk(p_id), pg_temp.org(p_org), pg_temp.usr(p_pro),
      make_timestamptz(2027, 3, p_day, 12, 0, 0, 'UTC'),
      make_timestamptz(2027, 3, p_day, 13, 0, 0, 'UTC'), 'Almoço')
$$;
grant execute on function pg_temp.mk(text, integer, text, text) to authenticated;

-- Quantos bloqueios a clínica tem, sem RLS.
create function pg_temp.total(p text) returns bigint language sql security definer as $$
  select count(*) from public.agenda_blocks b where b.organization_id = pg_temp.org(p)
$$;
grant execute on function pg_temp.total(text) to authenticated;

create function pg_temp.reason_of(p text) returns text language sql security definer as $$
  select b.reason from public.agenda_blocks b where b.id = pg_temp.blk(p)
$$;
grant execute on function pg_temp.reason_of(text) to authenticated;

-- A versão gravada, para os pedidos de edição.
create function pg_temp.ver(p text) returns timestamptz language sql security definer as $$
  select b.updated_at from public.agenda_blocks b where b.id = pg_temp.blk(p)
$$;
grant execute on function pg_temp.ver(text) to authenticated;

-- Item do pedido de criação.
create function pg_temp.item(p_pro text, p_day integer) returns jsonb language sql as $$
  select jsonb_build_object('professional_user_id', pg_temp.usr(p_pro),
    'starts_at', make_timestamptz(2027, 4, p_day, 12, 0, 0, 'UTC'),
    'ends_at', make_timestamptz(2027, 4, p_day, 13, 0, 0, 'UTC'), 'reason', 'Curso')
$$;
grant execute on function pg_temp.item(text, integer) to authenticated;

select ok(not has_table_privilege('anon', 'public.agenda_blocks', 'select'),
  'anon não lê bloqueios');
select ok(
  not has_function_privilege('anon', 'public.create_agenda_blocks(uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.update_agenda_blocks(uuid, jsonb, uuid)', 'execute'),
  'anon não executa as funções de bloqueio');

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Admin de A cria; as travas da linha
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select lives_ok($$ select pg_temp.mk('a2', 1, '02') $$, 'admin bloqueia o profissional 02');
select lives_ok($$ select pg_temp.mk('a3', 2, '03') $$, 'admin bloqueia o profissional 03');
select is((select created_by from public.agenda_blocks where id = pg_temp.blk('a2')),
  pg_temp.usr('01'), 'o banco preenche quem criou');
select throws_ok(
  $$ update public.agenda_blocks set ends_at = starts_at where id = pg_temp.blk('a2') $$,
  '23514', null, 'fim igual ao início é recusado');
select throws_ok(
  $$ update public.agenda_blocks set reason = repeat('x', 121) where id = pg_temp.blk('a2') $$,
  '23514', null, 'motivo com mais de 120 letras é recusado');
select throws_ok($$ select pg_temp.mk('e1', 3, '07') $$, '23514', 'invalid_professional',
  'profissional de outra clínica é recusado');
select throws_ok($$ select pg_temp.mk('e2', 3, '06') $$, '23514', 'invalid_professional',
  'vínculo inativo é recusado');
select throws_ok(
  $$ update public.agenda_blocks set organization_id = pg_temp.org('b') where id = pg_temp.blk('a2') $$,
  null, null, 'a clínica do bloqueio não muda');
select throws_ok($$ select pg_temp.mk('e3', 3, '07', 'b') $$, '42501', null,
  'admin de A não cria na clínica B');

-- ---------------------------------------------------------------------------
-- Isolamento: admin de B
-- ---------------------------------------------------------------------------
select pg_temp.act_as('07');
select is((select count(*) from public.agenda_blocks), 0::bigint, 'B não vê bloqueio de A');
select lives_ok($$ select pg_temp.mk('b7', 1, '07', 'b') $$, 'B bloqueia na própria clínica');
update public.agenda_blocks set reason = 'invadido' where id = pg_temp.blk('a2');
delete from public.agenda_blocks where id = pg_temp.blk('a3');
select is(pg_temp.reason_of('a2'), 'Almoço', 'B não edita bloqueio de A');
select is(pg_temp.total('a'), 2::bigint, 'B não apaga bloqueio de A');
select throws_ok(
  $$ select public.create_agenda_blocks(pg_temp.org('a'), jsonb_build_array(pg_temp.item('02', 1))) $$,
  '42501', null, 'B não cria em A pela função (e não aprende se o profissional é de A)');
select throws_ok(
  $$ select public.update_agenda_blocks(pg_temp.org('a'), jsonb_build_array(
       pg_temp.item('02', 1) || jsonb_build_object('id', pg_temp.blk('a2'), 'updated_at', pg_temp.ver('a2')))) $$,
  'P0002', 'block_changed', 'B não edita em A pela função');

-- ---------------------------------------------------------------------------
-- Profissional "só os meus" (02)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('02');
select is((select array_agg(id order by id) from public.agenda_blocks), array[pg_temp.blk('a2')],
  'o Profissional vê só os próprios bloqueios');
select lives_ok($$ select pg_temp.mk('f2', 4, '02') $$, 'o Profissional bloqueia a própria agenda');
select throws_ok($$ select pg_temp.mk('e4', 5, '03') $$, '42501', null,
  'o Profissional não bloqueia outro profissional');
select throws_ok(
  $$ update public.agenda_blocks set professional_user_id = pg_temp.usr('03') where id = pg_temp.blk('f2') $$,
  '42501', null, 'nem passa o próprio bloqueio para outro');
delete from public.agenda_blocks where id = pg_temp.blk('a3');
select is(pg_temp.total('a'), 3::bigint, 'nem apaga o de outro');

-- ---------------------------------------------------------------------------
-- Sem blocks_delete (04) e só leitura (05)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('04');
delete from public.agenda_blocks where id = pg_temp.blk('a2');
select is(pg_temp.total('a'), 3::bigint, 'sem blocks_delete não apaga');
select pg_temp.act_as('05');
select is((select count(*) from public.agenda_blocks), 3::bigint, 'quem só vê a agenda lê os bloqueios');
select throws_ok($$ select pg_temp.mk('e5', 6, '02') $$, '42501', null, 'e não cria');
update public.agenda_blocks set reason = 'mudado' where id = pg_temp.blk('a2');
select is(pg_temp.reason_of('a2'), 'Almoço', 'nem edita');

-- ---------------------------------------------------------------------------
-- Vê a agenda toda (08), mas edita e apaga só o próprio: a leitura não é o que segura
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select lives_ok($$ select pg_temp.mk('f8', 7, '08') $$, 'admin bloqueia o profissional 08');
select pg_temp.act_as('08');
update public.agenda_blocks set reason = 'mudado' where id = pg_temp.blk('a2');
select is(pg_temp.reason_of('a2'), 'Almoço', 'com edição "só os meus" não edita o de colega');
delete from public.agenda_blocks where id = pg_temp.blk('a3');
select is(pg_temp.total('a'), 4::bigint, 'com exclusão "só os meus" não apaga o de colega');
delete from public.agenda_blocks where id = pg_temp.blk('f8');
select is(pg_temp.total('a'), 3::bigint, 'e apaga o próprio');

-- ---------------------------------------------------------------------------
-- Criar em lote
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select is(
  public.create_agenda_blocks(pg_temp.org('a'),
    jsonb_build_array(pg_temp.item('02', 6), pg_temp.item('02', 13))),
  2, 'cria o lote e devolve quantos');
select throws_ok(
  $$ select public.create_agenda_blocks(pg_temp.org('a'),
       (select jsonb_agg(pg_temp.item('02', 1)) from generate_series(1, 367))) $$,
  '22023', 'too_many_occurrences', 'mais de 366 é recusado');
select throws_ok($$ select public.create_agenda_blocks(pg_temp.org('a'), '[]'::jsonb) $$,
  '22023', 'invalid_blocks', 'lote vazio é recusado');
select pg_temp.act_as('02');
select throws_ok(
  $$ select public.create_agenda_blocks(pg_temp.org('a'),
       jsonb_build_array(pg_temp.item('02', 20), pg_temp.item('03', 20))) $$,
  '42501', null, 'um item fora do alcance recusa o lote');
select is(pg_temp.total('a'), 5::bigint, 'e nada do lote recusado fica');

-- ---------------------------------------------------------------------------
-- Editar em lote: tudo ou nada
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select public.update_agenda_blocks(pg_temp.org('a'), jsonb_build_array(
       pg_temp.item('02', 1) || jsonb_build_object('id', pg_temp.blk('a2'), 'updated_at', pg_temp.ver('a2')),
       pg_temp.item('02', 2) || jsonb_build_object('id', pg_temp.blk('a3'), 'updated_at', pg_temp.ver('a3')))) $$,
  'P0002', 'block_changed', 'um item que não é seu desfaz a edição inteira');
select is(pg_temp.reason_of('a2'), 'Almoço', 'o item permitido também não mudou');
select is(
  public.update_agenda_blocks(pg_temp.org('a'), jsonb_build_array(
    pg_temp.item('02', 1) || jsonb_build_object('id', pg_temp.blk('a2'), 'updated_at', pg_temp.ver('a2')))),
  1, 'edita o próprio e devolve quantos');
select is(pg_temp.reason_of('a2'), 'Curso', 'o motivo mudou');

select pg_temp.act_as('01');
delete from public.agenda_blocks where id = pg_temp.blk('a3');
select is(pg_temp.total('a'), 4::bigint, 'quem tem blocks_delete apaga');

reset role;
select ok(
  exists (select 1 from pg_trigger t where t.tgrelid = 'public.agenda_blocks'::regclass
           and t.tgname = 'zz_guard_immutable_keys'),
  'a tabela tem a guarda de chaves');

select * from finish();
rollback;
