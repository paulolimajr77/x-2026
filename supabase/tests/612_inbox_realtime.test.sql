-- Tarefa 2.4r1 (Onda 2): Realtime da caixa de entrada. Cobre: a publicação supabase_realtime tem
-- SÓ as conversas e as mensagens (nada de paciente, dinheiro ou prontuário), RLS ligada nas duas,
-- as policies que o Realtime aplica isolam as clínicas e exigem ai_channels.conversations_view,
-- anon não lê, e o schema _realtime (onde o serviço guarda o inquilino) existe.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(12);

select ok(
  exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables),
  'publicação supabase_realtime existe e não é FOR ALL TABLES');
select is(
  (select coalesce(string_agg(schemaname || '.' || tablename, ',' order by tablename), '-')
     from pg_publication_tables where pubname = 'supabase_realtime'
      -- Os materiais do acervo entram na 2.12c (migration 001405, teste 623).
      and tablename <> 'knowledge_sources'),
  'public.channels,public.conversations,public.messages',
  'a publicação tem exatamente channels (2.2r), conversations e messages (fora os materiais)');
select is(
  (select string_agg(relname || ':' || relrowsecurity || ':' || relreplident::text, ',' order by relname)
     from pg_class where oid in ('public.conversations'::regclass, 'public.messages'::regclass)),
  'conversations:true:d,messages:true:d',
  'RLS ligada e REPLICA IDENTITY padrão nas duas');
select has_schema('_realtime', 'o schema do serviço Realtime existe');
select ok(
  not has_table_privilege('anon', 'public.conversations', 'select')
  and not has_table_privilege('anon', 'public.messages', 'select'),
  'anon não lê conversas nem mensagens');

-- Duas clínicas, três pessoas: 01 vê conversas em A, 02 é de A sem a permissão, 03 vê em B.
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a6120000-0000-4000-8000-00000000000a', 'RT A', 'teste-612-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('b6120000-0000-4000-8000-00000000000b', 'RT B', 'teste-612-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
insert into auth.users (id, email)
select ('61200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste612.local'
  from unnest(array['01','02','03']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6120000-0000-4000-8000-000000000001', 'a6120000-0000-4000-8000-00000000000a', 'Conversas'),
  ('c6120000-0000-4000-8000-000000000002', 'a6120000-0000-4000-8000-00000000000a', 'Sem'),
  ('c6120000-0000-4000-8000-000000000003', 'b6120000-0000-4000-8000-00000000000b', 'Conversas');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6120000-0000-4000-8000-000000000001', 'a6120000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view'),
  ('c6120000-0000-4000-8000-000000000003', 'b6120000-0000-4000-8000-00000000000b', 'ai_channels.conversations_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a6120000-0000-4000-8000-00000000000a', '61200000-0000-4000-8000-000000000001', 'administrative', 'active', 'c6120000-0000-4000-8000-000000000001'),
  ('a6120000-0000-4000-8000-00000000000a', '61200000-0000-4000-8000-000000000002', 'administrative', 'active', 'c6120000-0000-4000-8000-000000000002'),
  ('b6120000-0000-4000-8000-00000000000b', '61200000-0000-4000-8000-000000000003', 'administrative', 'active', 'c6120000-0000-4000-8000-000000000003');

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6120000-0000-4000-8000-00000000000a', 'a6120000-0000-4000-8000-00000000000a', 'whatsapp_waha', 'A', 'connected', repeat('a', 64)),
  ('d6120000-0000-4000-8000-00000000000b', 'b6120000-0000-4000-8000-00000000000b', 'whatsapp_waha', 'B', 'connected', repeat('b', 64));
insert into public.contacts (id, organization_id, address_kind, address) values
  ('e6120000-0000-4000-8000-00000000000a', 'a6120000-0000-4000-8000-00000000000a', 'phone', '+351910000001'),
  ('e6120000-0000-4000-8000-00000000000b', 'b6120000-0000-4000-8000-00000000000b', 'phone', '+351910000002');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  ('f6120000-0000-4000-8000-00000000000a', 'a6120000-0000-4000-8000-00000000000a', 'd6120000-0000-4000-8000-00000000000a', 'e6120000-0000-4000-8000-00000000000a'),
  ('f6120000-0000-4000-8000-00000000000b', 'b6120000-0000-4000-8000-00000000000b', 'd6120000-0000-4000-8000-00000000000b', 'e6120000-0000-4000-8000-00000000000b');
insert into public.messages (organization_id, conversation_id, direction, author_kind, status)
select organization_id, id, 'in', 'contact', 'received' from public.conversations
 where id in ('f6120000-0000-4000-8000-00000000000a', 'f6120000-0000-4000-8000-00000000000b');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '61200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
-- Organizações que a pessoa enxerga nas duas tabelas publicadas (é o que o Realtime aplica).
create function pg_temp.vejo() returns text language sql as $$
  select coalesce((select string_agg(distinct left(organization_id::text, 1), '') from public.conversations
                    where organization_id::text like '_612%'), '-')
      || coalesce((select string_agg(distinct left(organization_id::text, 1), '') from public.messages
                    where organization_id::text like '_612%'), '-')
$$;
grant execute on function pg_temp.act_as(text), pg_temp.vejo() to authenticated;

set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.vejo(), 'aa', 'quem vê conversas em A vê só A');
select is_empty(
  $$select 1 from public.messages where conversation_id = 'f6120000-0000-4000-8000-00000000000b'$$,
  'A não lê mensagem de B nem pelo id da conversa');
select pg_temp.act_as('02');
select is(pg_temp.vejo(), '--', 'sem ai_channels.conversations_view não vê nada');
select pg_temp.act_as('03');
select is(pg_temp.vejo(), 'bb', 'quem vê conversas em B vê só B');
select is_empty(
  $$select 1 from public.conversations where id = 'f6120000-0000-4000-8000-00000000000a'$$,
  'B não lê conversa de A');
reset role;

-- Perder a permissão corta a leitura na hora (o Realtime reavalia a RLS a cada evento).
delete from public.role_permissions where role_id = 'c6120000-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.vejo(), '--', 'perdeu a permissão: não vê mais nada');
reset role;

select ok(
  not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
              and tablename in ('patients', 'contacts', 'sales', 'receivables')),
  'nenhuma tabela de paciente ou dinheiro publicada');

select * from finish();
rollback;
