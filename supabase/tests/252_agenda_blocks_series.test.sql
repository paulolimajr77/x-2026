-- Série de bloqueios (tarefas 1.17-a e 1.17-b): "toda a série" muda tudo ou nada e diz quantos;
-- a edição confere a versão vista (updated_at). Isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(18);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2520000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-252-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b2520000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-252-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-252-%';

insert into auth.users (id, email)
select ('25200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste252.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;

insert into public.roles (id, organization_id, name)
select ('c2520000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2520000-0000-4000-8000-00000000000a', v.name
  from (values ('04', 'Sem excluir'), ('05', 'Só ver'), ('08', 'Vê tudo, mexe no seu')) as v(n, name);

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
select ('c2520000-0000-4000-8000-0000000000' || v.n)::uuid, 'a2520000-0000-4000-8000-00000000000a',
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
select v.org, ('25200000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2520000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'active', 'Administrador(a)'),
    ('a2520000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'active', 'Profissional'),
    ('a2520000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'active', 'Profissional'),
    ('a2520000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'active', 'Sem excluir'),
    ('a2520000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', 'active', 'Só ver'),
    ('a2520000-0000-4000-8000-00000000000a'::uuid, '06', 'health_professional', 'inactive', 'Profissional'),
    ('b2520000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'active', 'Administrador(a)'),
    ('a2520000-0000-4000-8000-00000000000a'::uuid, '08', 'health_professional', 'active', 'Vê tudo, mexe no seu')
  ) as v(org, n, kind, status, role_name);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '25200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '2520000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.usr(p text) returns uuid language sql immutable as $$
  select ('25200000-0000-4000-8000-0000000000' || p)::uuid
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

-- Item do pedido de criação.
create function pg_temp.item(p_pro text, p_day integer) returns jsonb language sql as $$
  select jsonb_build_object('professional_user_id', pg_temp.usr(p_pro),
    'starts_at', make_timestamptz(2027, 4, p_day, 12, 0, 0, 'UTC'),
    'ends_at', make_timestamptz(2027, 4, p_day, 13, 0, 0, 'UTC'), 'reason', 'Curso')
$$;
grant execute on function pg_temp.item(text, integer) to authenticated;


-- Série 1: três bloqueios, dois do 02 e um do 03. Série 2: só do 02.
create function pg_temp.series(p text) returns uuid language sql immutable as $$
  select ('5e252000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.series(text) to authenticated;

select pg_temp.mk('a1', 1, '02'), pg_temp.mk('a2', 2, '02'), pg_temp.mk('a3', 3, '03'),
       pg_temp.mk('c1', 4, '02'), pg_temp.mk('c2', 5, '02');
update public.agenda_blocks set series_id = pg_temp.series('1')
 where id in (pg_temp.blk('a1'), pg_temp.blk('a2'), pg_temp.blk('a3'));
update public.agenda_blocks set series_id = pg_temp.series('2')
 where id in (pg_temp.blk('c1'), pg_temp.blk('c2'));

-- Série 3: dois do 08 (vê tudo, mexe só no seu) e um do 03.
select pg_temp.mk('d1', 8, '08'), pg_temp.mk('d2', 9, '08'), pg_temp.mk('d3', 10, '03');
update public.agenda_blocks set series_id = pg_temp.series('3')
 where id in (pg_temp.blk('d1'), pg_temp.blk('d2'), pg_temp.blk('d3'));
-- Na vida real a gravação é anterior à edição: sem isto, dentro de uma transação só, o now() do
-- gatilho é igual à versão antiga e esconde a diferença.
alter table public.agenda_blocks disable trigger agenda_blocks_touch;
update public.agenda_blocks set updated_at = now() - interval '1 day';
alter table public.agenda_blocks enable trigger agenda_blocks_touch;

-- Pedido de edição com a versão que está gravada (ou uma velha).
create function pg_temp.change(p_id text, p_stale boolean default false)
returns jsonb language sql security definer as $$
  select jsonb_build_object('id', b.id, 'professional_user_id', b.professional_user_id,
    'starts_at', b.starts_at, 'ends_at', b.ends_at, 'reason', 'Novo',
    'updated_at', case when p_stale then b.updated_at - interval '1 hour' else b.updated_at end)
    from public.agenda_blocks b where b.id = pg_temp.blk(p_id)
$$;
grant execute on function pg_temp.change(text, boolean) to authenticated;

select ok(
  not has_function_privilege('anon', 'public.update_agenda_blocks(uuid, jsonb, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.delete_agenda_series(uuid, uuid)', 'execute'),
  'anon não executa as funções da série');

set local role authenticated;

-- 02 é Profissional (mexe só no seu); a série 1 tem um bloqueio do 03.
select pg_temp.act_as('02');
select throws_ok(
  $$ select public.delete_agenda_series(pg_temp.org('a'), pg_temp.series('1')) $$,
  '23514', 'series_partial', 'quem só mexe no seu não apaga a série com bloqueio de colega');
select throws_ok(
  $$ select public.update_agenda_blocks(pg_temp.org('a'),
       jsonb_build_array(pg_temp.change('a1'), pg_temp.change('a2')), pg_temp.series('1')) $$,
  '23514', 'series_partial', 'nem edita a série deixando o do colega de fora');
select is(pg_temp.total('a'), 8::bigint, 'nada foi apagado');
select is(pg_temp.reason_of('a1'), 'Almoço', 'nada foi alterado');

-- Quem vê a série inteira e manda os três, mas só pode mudar os seus.
select pg_temp.act_as('08');
select throws_ok(
  $$ select public.update_agenda_blocks(pg_temp.org('a'), jsonb_build_array(
       pg_temp.change('d1'), pg_temp.change('d2'), pg_temp.change('d3')), pg_temp.series('3')) $$,
  '23514', 'series_partial', 'vê tudo e mexe no seu: o aviso é o da série, não "mudou"');
select is(pg_temp.reason_of('d1'), 'Almoço', 'e os dele também não mudaram');

-- Versão vista.
select pg_temp.act_as('01');
select throws_ok(
  $$ select public.update_agenda_blocks(pg_temp.org('a'),
       jsonb_build_array(pg_temp.change('a1', true))) $$,
  'P0002', 'block_changed', 'versão antiga é recusada');
select throws_ok(
  $$ select public.update_agenda_blocks(pg_temp.org('a'),
       jsonb_build_array(pg_temp.change('a1') - 'updated_at')) $$,
  'P0002', 'block_changed', 'sem a versão vista é recusado');
select throws_ok(
  $$ select public.update_agenda_blocks(pg_temp.org('a'), jsonb_build_array(
       pg_temp.change('a1'), pg_temp.change('a2', true), pg_temp.change('a3')),
       pg_temp.series('1')) $$,
  'P0002', 'block_changed', 'um da série mudou: nada muda');
select is(pg_temp.reason_of('a1'), 'Almoço', 'e o primeiro continua como era');
select is(
  public.update_agenda_blocks(pg_temp.org('a'), jsonb_build_array(
    pg_temp.change('a1'), pg_temp.change('a2'), pg_temp.change('a3')), pg_temp.series('1')),
  3, 'quem mexe na equipe toda muda os três e recebe a contagem');
select is(pg_temp.reason_of('a3'), 'Novo', 'o do colega também mudou');

-- Isolamento: admin de B.
select pg_temp.act_as('07');
select throws_ok(
  $$ select public.delete_agenda_series(pg_temp.org('a'), pg_temp.series('2')) $$,
  'P0002', 'block_changed', 'B não apaga a série de A');
select throws_ok(
  $$ select public.delete_agenda_series(pg_temp.org('b'), pg_temp.series('2')) $$,
  'P0002', 'block_changed', 'nem pela própria clínica com a série de A');
select is(pg_temp.total('a'), 8::bigint, 'os bloqueios de A seguem lá');

-- Quem pode a série inteira apaga tudo.
select pg_temp.act_as('02');
select is(public.delete_agenda_series(pg_temp.org('a'), pg_temp.series('2')), 2,
  'a série só dele é apagada, com a contagem');
select is(pg_temp.total('a'), 6::bigint, 'sobraram os das outras séries');

select * from finish();
rollback;
