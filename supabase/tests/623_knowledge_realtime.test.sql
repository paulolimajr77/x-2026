-- Tarefa 2.12c (Onda 2): Realtime de public.knowledge_sources. Cobre: a tabela está na publicação
-- supabase_realtime (e só tabelas já aprovadas: nada de trechos, vetores, versões ou telemetria),
-- RLS ligada, REPLICA IDENTITY padrão, anon não lê, e as policies que o Realtime aplica a cada
-- evento isolam as clínicas e exigem ai_channels.agents_view + módulo ai_agent.
-- Duas clínicas (A com o módulo, B com o módulo) e uma sem o módulo (C). Tudo em begin/rollback.
begin;
select plan(11);

select ok(
  exists (select 1 from pg_publication_tables
           where pubname = 'supabase_realtime' and schemaname = 'public'
             and tablename = 'knowledge_sources'),
  'public.knowledge_sources está na publicação supabase_realtime');
select ok(
  not exists (select 1 from pg_publication_tables
               where pubname = 'supabase_realtime'
                 and (schemaname = 'app' or tablename ~ '^knowledge_' and tablename <> 'knowledge_sources')),
  'nada do schema app nem outra tabela de conhecimento (trechos, versões, buscas) na publicação');
select is(
  (select string_agg(tablename, ',' order by tablename) from pg_publication_tables
    where pubname = 'supabase_realtime'),
  'channels,conversations,knowledge_sources,messages',
  'a publicação tem exatamente canais, conversas, mensagens e materiais');
select is(
  (select relrowsecurity::text || ':' || relreplident::text
     from pg_class where oid = 'public.knowledge_sources'::regclass),
  'true:d',
  'RLS ligada e REPLICA IDENTITY padrão');
select ok(not has_table_privilege('anon', 'public.knowledge_sources', 'select'), 'anon não lê');

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a6230000-0000-4000-8000-00000000000a', 'RT A', 'teste-623-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('b6230000-0000-4000-8000-00000000000b', 'RT B', 'teste-623-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('c6230000-0000-4000-8000-00000000000c', 'RT C', 'teste-623-c', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
insert into public.org_modules (organization_id, module_key, enabled) values
  ('a6230000-0000-4000-8000-00000000000a', 'ai_agent', true),
  ('b6230000-0000-4000-8000-00000000000b', 'ai_agent', true);
insert into auth.users (id, email)
select ('62300000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste623.local'
  from unnest(array['01','02','03','04']) as n;
-- 01 vê materiais em A · 02 é de A sem a permissão · 03 vê em B · 04 vê em C (sem o módulo).
insert into public.roles (id, organization_id, name) values
  ('c6230000-0000-4000-8000-000000000001', 'a6230000-0000-4000-8000-00000000000a', 'Vê'),
  ('c6230000-0000-4000-8000-000000000002', 'a6230000-0000-4000-8000-00000000000a', 'Sem'),
  ('c6230000-0000-4000-8000-000000000003', 'b6230000-0000-4000-8000-00000000000b', 'Vê'),
  ('c6230000-0000-4000-8000-000000000004', 'c6230000-0000-4000-8000-00000000000c', 'Vê');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6230000-0000-4000-8000-000000000001', 'a6230000-0000-4000-8000-00000000000a', 'ai_channels.agents_view'),
  ('c6230000-0000-4000-8000-000000000003', 'b6230000-0000-4000-8000-00000000000b', 'ai_channels.agents_view'),
  ('c6230000-0000-4000-8000-000000000004', 'c6230000-0000-4000-8000-00000000000c', 'ai_channels.agents_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a6230000-0000-4000-8000-00000000000a', '62300000-0000-4000-8000-000000000001', 'administrative', 'active', 'c6230000-0000-4000-8000-000000000001'),
  ('a6230000-0000-4000-8000-00000000000a', '62300000-0000-4000-8000-000000000002', 'administrative', 'active', 'c6230000-0000-4000-8000-000000000002'),
  ('b6230000-0000-4000-8000-00000000000b', '62300000-0000-4000-8000-000000000003', 'administrative', 'active', 'c6230000-0000-4000-8000-000000000003'),
  ('c6230000-0000-4000-8000-00000000000c', '62300000-0000-4000-8000-000000000004', 'administrative', 'active', 'c6230000-0000-4000-8000-000000000004');

-- O caminho do arquivo é <clínica>/<uuid>.md.
insert into public.knowledge_sources (id, organization_id, name, kind, file_ext, file_size, blob_path) values
  ('d6230000-0000-4000-8000-00000000000a', 'a6230000-0000-4000-8000-00000000000a', 'Material A', 'text', 'md', 10,
   'a6230000-0000-4000-8000-00000000000a/d6230000-0000-4000-8000-0000000000a1.md'),
  ('d6230000-0000-4000-8000-00000000000b', 'b6230000-0000-4000-8000-00000000000b', 'Material B', 'text', 'md', 10,
   'b6230000-0000-4000-8000-00000000000b/d6230000-0000-4000-8000-0000000000b1.md'),
  ('d6230000-0000-4000-8000-00000000000c', 'c6230000-0000-4000-8000-00000000000c', 'Material C', 'text', 'md', 10,
   'c6230000-0000-4000-8000-00000000000c/d6230000-0000-4000-8000-0000000000c1.md');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '62300000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
-- Clínicas cujos materiais a pessoa enxerga (é o que o Realtime aplica a cada evento).
create function pg_temp.vejo() returns text language sql as $$
  select coalesce((select string_agg(left(organization_id::text, 1), '' order by organization_id)
                     from public.knowledge_sources where organization_id::text like '_623%'), '-')
$$;
grant execute on function pg_temp.act_as(text), pg_temp.vejo() to authenticated;

set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.vejo(), 'a', 'quem vê materiais em A vê só A');
select is_empty(
  $$select 1 from public.knowledge_sources where id = 'd6230000-0000-4000-8000-00000000000b'$$,
  'A não lê material de B nem pelo id');
select pg_temp.act_as('02');
select is(pg_temp.vejo(), '-', 'sem ai_channels.agents_view não vê nada');
select pg_temp.act_as('03');
select is(pg_temp.vejo(), 'b', 'quem vê materiais em B vê só B');
select pg_temp.act_as('04');
select is(pg_temp.vejo(), '-', 'clínica sem o módulo ai_agent não vê nada');
reset role;

-- Perder a permissão corta a leitura na hora (o Realtime reavalia a RLS a cada evento).
delete from public.role_permissions where role_id = 'c6230000-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.vejo(), '-', 'perdeu a permissão: não vê mais nada');
reset role;

select * from finish();
rollback;
