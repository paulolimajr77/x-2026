-- Tarefa 2.10b (Onda 2): contato interno (set_contact_internal, is_internal na caixa) e a chave
-- exclude_origin_channel_ids de trigger_config. Cada recusa de permissão e de outra clínica.
-- Tudo em begin/rollback.
begin;
select plan(34);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6250000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-625-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6250000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-625-b', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-625-%';

insert into auth.users (id, email)
select ('62500000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste625.local'
  from unnest(array['01','02','03','04']) as n;

-- 01 A ver + responder · 02 A só ver · 03 B ver + responder · 04 A sem nada de conversas.
insert into public.roles (id, organization_id, name) values
  ('c6250000-0000-4000-8000-000000000001', 'a6250000-0000-4000-8000-00000000000a', 'Recepção'),
  ('c6250000-0000-4000-8000-000000000002', 'a6250000-0000-4000-8000-00000000000a', 'Leitura'),
  ('c6250000-0000-4000-8000-000000000003', 'b6250000-0000-4000-8000-00000000000b', 'Recepção'),
  ('c6250000-0000-4000-8000-000000000004', 'a6250000-0000-4000-8000-00000000000a', 'Sem conversas');
insert into public.role_permissions (role_id, organization_id, permission_key)
select ('c6250000-0000-4000-8000-0000000000' || n)::uuid, o::uuid, k from (values
  ('01', 'a6250000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view'),
  ('01', 'a6250000-0000-4000-8000-00000000000a', 'ai_channels.conversations_reply'),
  ('02', 'a6250000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view'),
  ('03', 'b6250000-0000-4000-8000-00000000000b', 'ai_channels.conversations_view'),
  ('03', 'b6250000-0000-4000-8000-00000000000b', 'ai_channels.conversations_reply')
) v(n, o, k);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select o::uuid, ('62500000-0000-4000-8000-0000000000' || u)::uuid, 'administrative', 'active',
       ('c6250000-0000-4000-8000-0000000000' || role)::uuid
  from (values
    ('01', 'a6250000-0000-4000-8000-00000000000a', '01'),
    ('02', 'a6250000-0000-4000-8000-00000000000a', '02'),
    ('03', 'b6250000-0000-4000-8000-00000000000b', '03'),
    ('04', 'a6250000-0000-4000-8000-00000000000a', '04')) v(u, o, role);

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6250000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6250000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('f6250000-0000-4000-8000-0000000000' || p)::uuid $$;
create function pg_temp.lc(p integer) returns uuid language sql immutable as $$
  select ('d6250000-0000-4000-8000-0000000000' || lpad(p::text, 2, '0'))::uuid $$;

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  (pg_temp.id('d1'), pg_temp.a(), 'whatsapp_waha', 'Recepção', 'connected', repeat('5', 64)),
  (pg_temp.id('d2'), pg_temp.a(), 'whatsapp_waha', 'Marketing', 'connected', repeat('7', 64)),
  (pg_temp.id('db'), pg_temp.b(), 'whatsapp_waha', 'B', 'connected', repeat('6', 64));
insert into public.contacts (id, organization_id, address_kind, address, display_name) values
  (pg_temp.id('21'), pg_temp.a(), 'phone', '+351910006251', 'Contato 1'),
  (pg_temp.id('22'), pg_temp.a(), 'phone', '+351910006252', 'Contato 2'),
  (pg_temp.id('2b'), pg_temp.b(), 'phone', '+351910006259', 'De B');
insert into public.conversations (id, organization_id, channel_id, contact_id, status) values
  (pg_temp.id('11'), pg_temp.a(), pg_temp.id('d1'), pg_temp.id('21'), 'open'),
  (pg_temp.id('12'), pg_temp.a(), pg_temp.id('d1'), pg_temp.id('22'), 'open'),
  (pg_temp.id('13'), pg_temp.a(), pg_temp.id('d2'), pg_temp.id('21'), 'open'),
  (pg_temp.id('1b'), pg_temp.b(), pg_temp.id('db'), pg_temp.id('2b'), 'open');
insert into public.lead_channels (id, organization_id, name) values
  (pg_temp.lc(1), pg_temp.a(), 'Instagram'), (pg_temp.lc(2), pg_temp.b(), 'Indicação de B');

create function pg_temp.act_as(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '62500000-0000-4000-8000-0000000000' || u, 'role', 'authenticated')::text, true) $$;
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end;
$$;
-- Lê direto (security definer do teste), sem a RLS do papel.
create function pg_temp.val(p_sql text) returns text language plpgsql security definer as $$
declare r text;
begin
  execute p_sql into r;
  return r;
end;
$$;
create function pg_temp.audits(p text) returns text language sql security definer as $$
  select count(*)::text from app.audit_log
   where entity = 'public.contacts' and entity_id = pg_temp.id(p)::text and action = 'update'
     and after ? 'is_internal' $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.id(text), pg_temp.lc(integer),
  pg_temp.act_as(text), pg_temp.code(text), pg_temp.val(text), pg_temp.audits(text)
  to authenticated, service_role;

-- ------------------------------------------------------------ permissão do banco
select is(has_function_privilege('anon', 'public.set_contact_internal(uuid, uuid, boolean)', 'execute'),
  false, 'anon não executa set_contact_internal');
select is(has_function_privilege('authenticated', 'public.set_contact_internal(uuid, uuid, boolean)', 'execute'),
  true, 'authenticated executa (a permissão é conferida dentro)');

set local role authenticated;

-- ------------------------------------------------------------ recusas
select pg_temp.act_as('02');
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('11'), true) $$),
  '42501:forbidden', 'só ver: não marca');
select pg_temp.act_as('04');
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('11'), true) $$),
  '42501:forbidden', 'sem permissão de conversas: não marca');
select pg_temp.act_as('03');
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('11'), true) $$),
  '42501:forbidden', 'B não marca em A');
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.b(), pg_temp.id('11'), true) $$),
  '22023:conversation_not_found', 'B não marca a conversa de A pelo id');
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_contact_internal(null, pg_temp.id('11'), true) $$),
  '42501:forbidden', 'clínica nula');
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('1b'), true) $$),
  '22023:conversation_not_found', 'A não marca a conversa de B pelo id');
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('ee'), true) $$),
  '22023:conversation_not_found', 'conversa que não existe');
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('11'), null) $$),
  '22023:invalid_value', 'valor nulo');
select is(pg_temp.val($$ select count(*)::text from public.contacts where is_internal $$), '0',
  'nada mudou depois das recusas');

-- ------------------------------------------------------------ marcar
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('11'), true) $$),
  'ok', 'recepção marca');
select is(pg_temp.val($$ select is_internal::text from public.contacts where id = pg_temp.id('21') $$),
  'true', 'a marca está no contato');
select is(pg_temp.val($$ select (internal_changed_at is not null)::text from public.conversations
    where id = pg_temp.id('11') $$), 'true', 'a conversa foi tocada (o Realtime relê)');
select is(pg_temp.val($$ select (internal_changed_at is not null)::text from public.conversations
    where id = pg_temp.id('13') $$), 'true', 'a conversa do mesmo contato em outro canal também relê');
select is(pg_temp.val($$ select is_internal::text from public.contacts where id = pg_temp.id('22') $$),
  'false', 'o outro contato da clínica não mudou');
select is(pg_temp.val($$ select is_internal::text from public.contacts where id = pg_temp.id('2b') $$),
  'false', 'o contato de B não mudou');
select is(pg_temp.audits('21'), '1', 'a auditoria registra a mudança');
select is(pg_temp.val($$ select actor_user_id::text from app.audit_log where entity = 'public.contacts'
    and entity_id = pg_temp.id('21')::text and action = 'update' and after ? 'is_internal' $$),
  '62500000-0000-4000-8000-000000000001', 'e quem marcou');
select pg_temp.val($$ update public.conversations set internal_changed_at = '2020-01-01 00:00:00+00'
    where id = pg_temp.id('11') returning 'x' $$);
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('11'), true) $$),
  'ok', 'marcar de novo é aceito');
select is(pg_temp.audits('21'), '1', 'e não duplica a auditoria');
select is(pg_temp.val($$ select internal_changed_at::text from public.conversations
    where id = pg_temp.id('11') $$), '2020-01-01 00:00:00+00', 'nem avisa o Realtime à toa');

-- ------------------------------------------------------------ leitura da caixa
select is((select is_internal::text from public.inbox_conversation(pg_temp.a(), pg_temp.id('11'))),
  'true', 'inbox_conversation devolve is_internal');
select is((select string_agg(r.id::text || '=' || r.is_internal::text, ',' order by r.id)
             from public.inbox_list(pg_temp.a(), 'all', null, '', null, 50) r),
  pg_temp.id('11')::text || '=true,' || pg_temp.id('12')::text || '=false,' || pg_temp.id('13')::text || '=true',
  'inbox_list devolve is_internal de cada linha');

-- ------------------------------------------------------------ desmarcar
select is(pg_temp.code($$ select public.set_contact_internal(pg_temp.a(), pg_temp.id('11'), false) $$),
  'ok', 'desmarca');
select is(pg_temp.val($$ select is_internal::text from public.contacts where id = pg_temp.id('21') $$),
  'false', 'a marca saiu');
select is(pg_temp.audits('21'), '2', 'e a auditoria tem as duas mudanças');

-- ------------------------------------------------------------ trigger_config: exclusão por origem
reset role;
select is(app.ai_trigger_config_valid(jsonb_build_object('exclude_origin_channel_ids',
    jsonb_build_array(pg_temp.lc(1)))), true, 'exclude_origin_channel_ids com uuid vale');
select is(app.ai_trigger_config_valid('{"exclude_origin_channel_ids":"x"}'), false, 'não é lista');
select is(app.ai_trigger_config_valid('{"exclude_origin_channel_ids":["x"]}'), false, 'não é uuid');
select is(app.ai_trigger_config_valid(jsonb_build_object('exclude_origin_channel_ids',
    (select jsonb_agg(gen_random_uuid()) from generate_series(1, 51)))), false, 'mais de 50');
select is(app.ai_trigger_config_valid('{"outra_chave":[]}'), false, 'chave desconhecida continua recusada');
select is(app.ai_trigger_config_channels_ok(pg_temp.a(), jsonb_build_object('exclude_origin_channel_ids',
    jsonb_build_array(pg_temp.lc(1), pg_temp.lc(2)))), false, 'canal de origem de outra clínica na exclusão');
select is(app.ai_trigger_config_channels_ok(pg_temp.a(), jsonb_build_object(
    'origin_channel_ids', jsonb_build_array(pg_temp.lc(1)),
    'exclude_origin_channel_ids', jsonb_build_array(pg_temp.lc(1)))), true, 'canais da própria clínica nas duas listas');

select * from finish();
rollback;
