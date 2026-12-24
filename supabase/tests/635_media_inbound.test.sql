-- Tarefa 2.1r (Onda 2), PR A: mídia recebida guardada. Cobre as colunas novas de messages, o pedido de
-- guarda (job media_persist) na mesma gravação da mensagem, public.message_media_stored (só
-- service_role, escreve uma vez, só no caminho da própria mensagem), o isolamento entre duas clínicas
-- e o bucket privado conversation-media. Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(33);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a6350000-0000-4000-8000-00000000000a', 'Mídia A', 'teste-635-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('b6350000-0000-4000-8000-00000000000b', 'Mídia B', 'teste-635-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
update public.organizations set max_users = 20 where slug like 'teste-635-%';
select app.seed_default_roles(id) from public.organizations where slug like 'teste-635-%';
-- 01 vê conversas em A · 02 administrador de B · 03 de A sem ver conversas
insert into auth.users (id, email)
select ('63500000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste635.local'
  from unnest(array['01','02','03']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6350000-0000-4000-8000-000000000001', 'a6350000-0000-4000-8000-00000000000a', 'Conversas'),
  ('c6350000-0000-4000-8000-000000000003', 'a6350000-0000-4000-8000-00000000000a', 'Sem conversas');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6350000-0000-4000-8000-000000000001', 'a6350000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view'),
  ('c6350000-0000-4000-8000-000000000003', 'a6350000-0000-4000-8000-00000000000a', 'clinic_settings.profile_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a6350000-0000-4000-8000-00000000000a', '63500000-0000-4000-8000-000000000001', 'administrative', 'active', 'c6350000-0000-4000-8000-000000000001'),
  ('a6350000-0000-4000-8000-00000000000a', '63500000-0000-4000-8000-000000000003', 'administrative', 'active', 'c6350000-0000-4000-8000-000000000003');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'b6350000-0000-4000-8000-00000000000b', '63500000-0000-4000-8000-000000000002',
       'administrative', 'active', r.id
  from public.roles r where r.organization_id = 'b6350000-0000-4000-8000-00000000000b' and r.is_protected;

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6350000-0000-4000-8000-00000000000a', 'a6350000-0000-4000-8000-00000000000a', 'whatsapp_waha', 'Recepção', 'connected', repeat('a', 64)),
  ('d6350000-0000-4000-8000-00000000000b', 'b6350000-0000-4000-8000-00000000000b', 'whatsapp_waha', 'Outra', 'connected', repeat('b', 64));

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '63500000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true) $$;
-- Ingestão com mídia: devolve o id da mensagem (como dono, que é quem a chama no teste).
create function pg_temp.ing(p_ch text, p_ext text, p_kind text, p_url text, p_phone text default '+351910000001')
returns uuid language sql as $$
  select message_id from public.ingest_inbound_message(
    ('d6350000-0000-4000-8000-00000000000' || p_ch)::uuid, 'phone', p_phone, 'Contato', p_ext, 'legenda',
    p_kind, null, now(), false, p_url, 'image/jpeg', '  foto.jpg  ') $$;
create function pg_temp.jobs(p_msg uuid) returns bigint language sql as $$
  select count(*) from app.jobs where kind = 'media_persist' and payload ->> 'message_id' = p_msg::text $$;
grant execute on function pg_temp.act_as(text), pg_temp.ing(text, text, text, text, text),
  pg_temp.jobs(uuid) to authenticated, anon;

-- Colunas novas
select is((select count(*)::int from information_schema.columns
            where table_schema = 'public' and table_name = 'messages'
              and column_name in ('media_storage_path', 'media_mime', 'media_size_bytes', 'media_filename',
                                  'media_derived_text', 'media_derived_status', 'media_expired_at',
                                  'revoked_at', 'revoked_by', 'edited_at', 'edited_text')),
          11, 'messages ganhou as 11 colunas da mídia, da apagada e da editada');

-- Ingestão pede a guarda na mesma gravação
select pg_temp.ing('a', 'ext-img-1', 'image', 'http://waha:3000/api/files/sess/ext-img-1.jpg') as m1 \gset
select is(pg_temp.jobs(:'m1'), 1::bigint, 'mensagem com mídia enfileira um media_persist');
select is((select j.organization_id::text || '|' || j.dedup_key || '|' || (j.payload ->> 'url') || '|'
                  || (j.payload ->> 'filename') || '|' || (j.payload ->> 'mime')
             from app.jobs j where j.kind = 'media_persist' and j.payload ->> 'message_id' = :'m1'),
          'a6350000-0000-4000-8000-00000000000a|media:' || :'m1'
            || '|http://waha:3000/api/files/sess/ext-img-1.jpg|foto.jpg|image/jpeg',
          'o job leva a clínica da linha do canal, a chave media:<mensagem>, a URL, o tipo e o nome limpo');
select ok(not exists (select 1 from app.jobs where kind = 'media_persist' and payload ? 'organization_id'),
          'a clínica nunca vai no payload do job');
select is((select m.media_meta::text from public.messages m where m.id = :'m1'::uuid), null,
          'a URL do WAHA não vai para a mensagem (o navegador lê a tabela)');
select ok(not exists (select 1 from public.messages m where m.id = :'m1'::uuid
                        and row_to_json(m)::text like '%ext-img-1.jpg%'),
          'a URL do WAHA não está em nenhuma coluna da mensagem');
select pg_temp.ing('a', 'ext-img-1', 'image', 'http://waha:3000/api/files/sess/ext-img-1.jpg') as dup \gset
select is(pg_temp.jobs(:'m1'), 1::bigint, 'o mesmo evento chegando de novo não cria segundo job');
select pg_temp.ing('a', 'ext-txt-1', 'none', null) as m2 \gset
select is(pg_temp.jobs(:'m2'), 0::bigint, 'texto sem mídia não enfileira nada');
select pg_temp.ing('a', 'ext-loc-1', 'location', 'http://waha:3000/api/files/sess/x.jpg') as m3 \gset
select is(pg_temp.jobs(:'m3'), 0::bigint, 'localização não tem arquivo: não enfileira');
select pg_temp.ing('b', 'ext-doc-1', 'document', 'http://waha:3000/api/files/sessb/doc.pdf', '+351910000002') as mb \gset
select is((select j.organization_id::text from app.jobs j
            where j.kind = 'media_persist' and j.payload ->> 'message_id' = :'mb'),
          'b6350000-0000-4000-8000-00000000000b', 'a mídia da clínica B vira job da clínica B');

-- Funções: só service_role
select ok(has_function_privilege('service_role',
            'public.message_media_stored(uuid, uuid, text, text, bigint, text)', 'execute')
          and not has_function_privilege('authenticated',
            'public.message_media_stored(uuid, uuid, text, text, bigint, text)', 'execute')
          and not has_function_privilege('anon',
            'public.message_media_stored(uuid, uuid, text, text, bigint, text)', 'execute'),
          'message_media_stored: só service_role executa');
select ok((select p.prosecdef and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c
                                           where c in ('search_path=""', 'search_path='))
             from pg_proc p
            where p.oid = 'public.message_media_stored(uuid, uuid, text, text, bigint, text)'::regprocedure),
          'message_media_stored é security definer com search_path vazio');
select ok(has_function_privilege('service_role',
            'public.ingest_inbound_message(uuid, text, text, text, text, text, text, jsonb, timestamptz, boolean, text, text, text)',
            'execute')
          and not has_function_privilege('authenticated',
            'public.ingest_inbound_message(uuid, text, text, text, text, text, text, jsonb, timestamptz, boolean, text, text, text)',
            'execute'),
          'a ingestão com mídia segue só para service_role');

-- Gravar o caminho: uma vez só, só o caminho da própria mensagem
select is(public.message_media_stored('a6350000-0000-4000-8000-00000000000a', :'m1'::uuid,
            (select m.organization_id || '/' || m.conversation_id || '/' || m.id || '.jpg'
               from public.messages m where m.id = :'m1'::uuid),
            'image/jpeg', 1234, '  foto.jpg '),
          true, 'grava o caminho, o tipo, o tamanho e o nome');
select is((select m.media_storage_path = m.organization_id || '/' || m.conversation_id || '/' || m.id || '.jpg'
                  and m.media_mime = 'image/jpeg' and m.media_size_bytes = 1234 and m.media_filename = 'foto.jpg'
             from public.messages m where m.id = :'m1'::uuid),
          true, 'as quatro colunas ficaram gravadas, com o nome aparado');
select is(public.message_media_stored('a6350000-0000-4000-8000-00000000000a', :'m1'::uuid,
            (select m.organization_id || '/' || m.conversation_id || '/' || m.id || '.png'
               from public.messages m where m.id = :'m1'::uuid),
            'image/png', 99, 'outra.png'),
          false, 'gravar de novo não troca o caminho (devolve falso)');
select is((select m.media_storage_path like '%.jpg' and m.media_size_bytes = 1234
             from public.messages m where m.id = :'m1'::uuid),
          true, 'o caminho e o tamanho continuam os da primeira vez');
select is(public.message_media_stored('a6350000-0000-4000-8000-00000000000a', :'mb'::uuid,
            'b6350000-0000-4000-8000-00000000000b/x/' || :'mb' || '.pdf', 'application/pdf', 10, null),
          false, 'a clínica errada para a mensagem não grava');
select is(public.message_media_stored('b6350000-0000-4000-8000-00000000000b', :'mb'::uuid,
            'a6350000-0000-4000-8000-00000000000a/x/' || :'mb' || '.pdf', 'application/pdf', 10, null),
          false, 'caminho de outra clínica não grava');
select is(public.message_media_stored('b6350000-0000-4000-8000-00000000000b', :'mb'::uuid,
            (select m.organization_id || '/' || m.conversation_id || '/../' || m.id || '.pdf'
               from public.messages m where m.id = :'mb'::uuid), 'application/pdf', 10, null),
          false, 'caminho com ".." não grava');
select is((select m.media_storage_path is null from public.messages m where m.id = :'mb'::uuid),
          true, 'nenhuma das três tentativas deixou caminho na mensagem da clínica B');

-- Sessão: quem vê a conversa lê as colunas; a outra clínica e quem não vê conversas, não
set local role authenticated;
select pg_temp.act_as('01');
select is((select count(*)::int from public.messages where id = :'m1'::uuid and media_storage_path is not null),
          1, 'quem vê as conversas de A lê o caminho da mídia de A');
select is((select count(*)::int from public.messages where id = :'mb'::uuid), 0,
          'o mesmo usuário de A não enxerga a mensagem da clínica B');
select is((select t.media_storage_path is not null and t.media_mime = 'image/jpeg' and t.media_filename = 'foto.jpg'
                  and t.media_expired_at is null
             from public.inbox_thread('a6350000-0000-4000-8000-00000000000a',
                    (select conversation_id from public.messages where id = :'m1'::uuid), null, 50) t
            where t.id = :'m1'::uuid),
          true, 'o fio da caixa traz o caminho, o tipo, o nome e a marca de expirada da mídia');
select is((select count(*)::int from public.inbox_thread('a6350000-0000-4000-8000-00000000000a',
                    (select conversation_id from public.messages where id = :'m1'::uuid), null, 50) t
            where t.id = :'m2'::uuid and t.media_storage_path is not null), 0,
          'mensagem sem mídia guardada vem sem caminho');
select pg_temp.act_as('02');
select is((select count(*)::int from public.messages where id = :'m1'::uuid), 0,
          'o administrador de B não enxerga a mensagem de A (nem as colunas da mídia)');
select throws_ok($$ select * from public.inbox_thread('a6350000-0000-4000-8000-00000000000a',
                    (select conversation_id from public.messages where id = $$ || quote_literal(:'m1') || $$::uuid), null, 50) $$,
          '42501', 'forbidden', 'o administrador de B não lê o fio de A (nem a mídia)');
select pg_temp.act_as('03');
select is((select count(*)::int from public.messages where id = :'m1'::uuid), 0,
          'quem é de A mas não vê conversas não lê a mídia');
select throws_ok($$ update public.messages set media_storage_path = 'x/y/z.jpg' where id = $$ || quote_literal(:'m1') || $$::uuid $$,
          '42501', null, 'a sessão não grava as colunas da mídia');
select throws_ok($$ select public.message_media_stored('a6350000-0000-4000-8000-00000000000a', $$ || quote_literal(:'m1') || $$::uuid, 'a/b/c.jpg', 'image/jpeg', 1, null) $$,
          '42501', null, 'a sessão não executa message_media_stored');
reset role;

-- Bucket privado do Storage (só onde o Storage já subiu)
select ok(case when to_regclass('storage.buckets') is null then true
  else (select coalesce(bool_and(not b.public and b.file_size_limit = 52428800), false)
          from storage.buckets b where b.id = 'conversation-media') end,
  'bucket conversation-media: privado e de 50 MB');
select ok(case when to_regclass('storage.objects') is null then true
  else not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                    and coalesce(qual, '') || coalesce(with_check, '') like '%conversation-media%') end,
  'nenhuma política do Storage abre o conversation-media à sessão: só o app, com a chave de serviço');
select ok(not has_table_privilege('service_role', 'public.messages', 'UPDATE'),
  'service_role não atualiza messages direto: só pelas funções');

select * from finish();
rollback;
