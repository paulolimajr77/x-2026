-- Tarefa 2.12a (porte do DeskcommCRM): acervo de conhecimento da clínica (fontes, versões de índice, 
-- trechos, telemetria), funções de tela e do worker, busca por similaridade e as colunas de
-- conhecimento da versão do agente. Três clínicas: A (módulo ligado), B (módulo ligado), C (sem módulo).
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(237);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('a6200000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-620-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active'),
  ('b6200000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-620-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30, 'active'),
  ('c6200000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-620-c', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active');
select app.seed_default_roles(id) from public.organizations where slug like 'teste-620-%';
-- C não tem o módulo de IA.
insert into public.org_modules (organization_id, module_key, enabled) values
  ('a6200000-0000-4000-8000-00000000000a', 'ai_agent', true),
  ('b6200000-0000-4000-8000-00000000000b', 'ai_agent', true);

-- 01 admin A · 02 só agents_view A · 03 agents_edit A · 04 sem nada A · 05 admin B · 06 admin C.
insert into auth.users (id, email)
select ('62000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste620.local'
  from unnest(array['01','02','03','04','05','06']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6200000-0000-4000-8000-000000000002', 'a6200000-0000-4000-8000-00000000000a', 'Vê'),
  ('c6200000-0000-4000-8000-000000000003', 'a6200000-0000-4000-8000-00000000000a', 'Edita'),
  ('c6200000-0000-4000-8000-000000000004', 'a6200000-0000-4000-8000-00000000000a', 'Sem');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c6200000-0000-4000-8000-000000000002', 'a6200000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c6200000-0000-4000-8000-000000000003', 'a6200000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c6200000-0000-4000-8000-000000000003', 'a6200000-0000-4000-8000-00000000000a', 'ai_channels.agents_edit', null, null),
  ('c6200000-0000-4000-8000-000000000004', 'a6200000-0000-4000-8000-00000000000a', 'patients.view', 'team', null);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org::uuid, ('62000000-0000-4000-8000-0000000000' || v.u)::uuid, 'administrative', 'active', r.id
  from (values
    ('a6200000-0000-4000-8000-00000000000a', '01', null),
    ('a6200000-0000-4000-8000-00000000000a', '02', 'Vê'),
    ('a6200000-0000-4000-8000-00000000000a', '03', 'Edita'),
    ('a6200000-0000-4000-8000-00000000000a', '04', 'Sem'),
    ('b6200000-0000-4000-8000-00000000000b', '05', null),
    ('c6200000-0000-4000-8000-00000000000c', '06', null)
  ) as v(org, u, role)
  join public.roles r on r.organization_id = v.org::uuid
   and case when v.role is null then r.is_protected else r.name = v.role end;

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '62000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6200000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6200000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.c() returns uuid language sql immutable as $$
  select 'c6200000-0000-4000-8000-00000000000c'::uuid
$$;
-- Uma célula de texto; erro vira texto (cada asserção falha sozinha em vez de abortar o arquivo).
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
-- 'ok' ou 'SQLSTATE mensagem'.
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
-- Caminho do arquivo no formato do Deskcomm: <clínica>/<uuid>.<ext> (n escolhe o uuid).
create function pg_temp.path(p_org uuid, p_n int, p_ext text default 'md') returns text language sql immutable as $$
  select p_org::text || '/' || ('00000000-0000-4000-8000-' || lpad(p_n::text, 12, '0')) || '.' || p_ext
$$;
-- Vetor de 1536 dimensões com 1 na posição i e 0 no resto (cosseno: o mesmo i = 1, i diferente = 0).
create function pg_temp.vec(p_i int) returns text language sql immutable as $$
  select '[' || array_to_string(array(select case when g = p_i then 1 else 0 end
                                       from generate_series(1, 1536) g), ',') || ']'
$$;
-- Um trecho no formato que o worker manda.
create function pg_temp.chunk(p_pos int, p_content text, p_vec_i int) returns jsonb language sql immutable as $$
  select jsonb_build_object('position', p_pos, 'content', p_content, 'content_hash', 'h' || p_pos,
                            'token_count', 10, 'embedding', pg_temp.vec(p_vec_i))
$$;
create function pg_temp.mk(p_org uuid, p_name text, p_kind text, p_n int) returns text language sql as $$
  select pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, %L, %L, %L, %L)',
    p_org, p_name, p_kind, case when p_kind = 'file' then 'tabela.pdf' end,
    case when p_kind = 'file' then 'pdf' else 'md' end, 1000, pg_temp.path(p_org, p_n,
    case when p_kind = 'file' then 'pdf' else 'md' end)))
$$;
-- Cria e devolve o id (como o usuário atual).
create function pg_temp.mkid(p_org uuid, p_name text, p_kind text, p_n int) returns uuid language plpgsql as $$
declare
  v uuid;
begin
  select public.create_knowledge_source(p_org, p_name, p_kind, case when p_kind = 'file' then 'tabela.pdf' end,
    case when p_kind = 'file' then 'pdf' else 'md' end, 1000,
    pg_temp.path(p_org, p_n, case when p_kind = 'file' then 'pdf' else 'md' end)) into v;
  return v;
end;
$$;
-- Id da fonte pelo nome (como dono, para achar a linha mesmo quando o usuário da vez não a lê).
create function pg_temp.sid(p_org uuid, p_name text) returns uuid language plpgsql security definer as $$
declare
  v uuid;
begin
  execute 'select id from public.knowledge_sources where organization_id = $1 and name = $2'
    into v using p_org, p_name;
  return v;
exception when others then
  return null;
end;
$$;
-- Quantos jobs kb_index em fila a fonte tem.
create function pg_temp.jobs(p_id uuid) returns text language plpgsql security definer as $$
declare
  v text;
begin
  execute 'select count(*)::text from app.jobs where kind = ''kb_index'' and status = ''queued''
            and dedup_key = $1' into v using 'kb:' || p_id;
  return v;
exception when others then
  return 'ERRO ' || sqlstate;
end;
$$;
-- Uma coluna da fonte (como dono).
create function pg_temp.col(p_id uuid, p_col text) returns text language plpgsql security definer as $$
declare
  v text;
begin
  execute format('select %I::text from public.knowledge_sources where id = $1', p_col) into v using p_id;
  return v;
exception when others then
  return 'ERRO ' || sqlstate;
end;
$$;
-- Quantas linhas do registro de atividades a fonte tem.
create function pg_temp.audits(p_id uuid) returns text language plpgsql security definer as $$
declare
  v text;
begin
  execute 'select count(*)::text from app.audit_log where entity_id = $1' into v using p_id::text;
  return v;
exception when others then
  return 'ERRO ' || sqlstate;
end;
$$;
-- Conta linhas de uma tabela de app (como dono).
create function pg_temp.cnt(p_sql text) returns text language plpgsql security definer as $$
declare
  v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate;
end;
$$;
create function pg_temp.lk(p_have text, p_pat text, p_msg text) returns text language sql as $$ select ok(p_have like p_pat, p_msg) $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Esquema, travas e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_class
    where oid in (to_regclass('public.knowledge_sources'), to_regclass('app.knowledge_versions'),
                  to_regclass('app.knowledge_chunks'), to_regclass('app.knowledge_searches'))
      and relrowsecurity $$), '4', 'as 4 tabelas existem com RLS ligada');
select is(pg_temp.val($$ select string_agg(t, ',') from unnest(array['app.knowledge_versions',
      'app.knowledge_chunks', 'app.knowledge_searches']) t
    cross join unnest(array['anon', 'authenticated', 'service_role']) r
   where has_table_privilege(r, to_regclass(t), 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  null, 'nenhum papel do app tem privilégio nas tabelas de app do acervo');
select is(pg_temp.val($$ select string_agg(r, ',') from unnest(array['authenticated', 'service_role']) r
   where not has_table_privilege(r, 'public.knowledge_sources', 'SELECT')
      or has_table_privilege(r, 'public.knowledge_sources', 'INSERT, UPDATE, DELETE, TRUNCATE')
      or has_table_privilege('anon', 'public.knowledge_sources', 'SELECT, INSERT, UPDATE, DELETE') $$),
  null, 'knowledge_sources: authenticated e service_role só SELECT; anon nada');
select is(pg_temp.val($$ select count(*)::text from pg_trigger t
    where t.tgrelid = to_regclass('public.knowledge_sources')
      and t.tgname in ('zz_guard_immutable_keys', 'audit_row_change') $$), '2',
  'knowledge_sources tem a trava de chaves e o registro de atividades');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.create_knowledge_source(uuid,text,text,text,text,bigint,text)',
      'public.update_knowledge_text(uuid,uuid,text,bigint,timestamptz)',
      'public.rename_knowledge_source(uuid,uuid,text)',
      'public.archive_knowledge_source(uuid,uuid)',
      'public.restore_knowledge_source(uuid,uuid)',
      'public.reindex_knowledge_source(uuid,uuid)',
      'public.knowledge_list(uuid,boolean)',
      'public.knowledge_counts(uuid)',
      'public.knowledge_source_chunks(uuid,uuid)',
      'public.knowledge_test_match(uuid,extensions.vector,integer,text)']) f
   where not coalesce((select p.prosecdef
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
           and not has_function_privilege('service_role', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções de tela: security definer, execute só para authenticated');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.knowledge_match(uuid,uuid[],extensions.vector,integer,real,text)',
      'public.knowledge_begin_version(uuid,uuid,text)',
      'public.knowledge_insert_chunks(uuid,uuid,jsonb)',
      'public.knowledge_finish_version(uuid,uuid,integer,text,text)',
      'public.knowledge_mark_source(uuid,uuid,text,text,interval)',
      'public.knowledge_pin_embedding_family(uuid,text)',
      'public.knowledge_record_search(uuid,uuid,bigint,uuid[],integer,numeric,numeric)']) f
   where not coalesce((select p.prosecdef
           and has_function_privilege('service_role', p.oid, 'EXECUTE')
           and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções do worker: security definer, execute só para service_role');
-- O acervo não guarda o texto da pergunta (decisão da 0086 do Deskcomm).
select is(pg_temp.val($$ select string_agg(attname, ',') from pg_attribute
   where attrelid = to_regclass('app.knowledge_searches') and attnum > 0 and not attisdropped
     and attname in ('query', 'question', 'text', 'content', 'prompt', 'message') $$), null,
  'knowledge_searches não tem coluna para o texto da pergunta');
-- Bucket privado do Storage (só existe onde o Storage já subiu).
select ok(case when to_regclass('storage.buckets') is null then true
  else (select coalesce(bool_and(not b.public and b.file_size_limit = 20971520
                                 and b.allowed_mime_types @> array['application/pdf', 'text/markdown', 'text/plain', 'text/csv']), false)
          from storage.buckets b where b.id = 'knowledge') end,
  'bucket knowledge: privado, 20 MB, só pdf, md, txt e csv');
select ok(case when to_regclass('storage.objects') is null then true
  else not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                    and coalesce(qual, '') || coalesce(with_check, '') like '%knowledge%') end,
  'nenhuma política do Storage libera o bucket knowledge a authenticated');

-- ---------------------------------------------------------------------------
-- Criar (A) e as recusas
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.mk(pg_temp.a(), 'Estacionamento', 'text', 1), '42501 forbidden', 'só agents_view não cria');
select pg_temp.act_as('04');
select is(pg_temp.mk(pg_temp.a(), 'Estacionamento', 'text', 1), '42501 forbidden', 'sem permissão não cria');
select pg_temp.act_as('05');
select is(pg_temp.mk(pg_temp.a(), 'Invasor', 'text', 1), '42501 forbidden', 'admin de B não cria em A');
select pg_temp.act_as('06');
select is(pg_temp.mk(pg_temp.c(), 'Sem módulo', 'text', 1), '22023 module_off', 'sem o módulo de IA não cria');
select pg_temp.act_as('03');
select is(pg_temp.mk(pg_temp.a(), 'Estacionamento', 'text', 1), 'ok', 'agents_edit cria texto colado');
select is(pg_temp.mk(pg_temp.a(), 'Tabela de preços', 'file', 2), 'ok', 'agents_edit cria arquivo');
select is(pg_temp.val($$ select concat_ws('|', kind, file_ext, coalesce(file_name, '-'), file_size, status, chunks_count,
      coalesce(active_version_id::text, '-'), coalesce(archived_at::text, '-'), created_by = auth.uid())
    from public.knowledge_sources where id = pg_temp.sid(pg_temp.a(), 'Estacionamento') $$),
  'text|md|-|1000|pending|0|-|-|t', 'o texto colado nasce pendente, .md, sem nome de arquivo');
select is(pg_temp.val($$ select concat_ws('|', kind, file_ext, file_name, status)
    from public.knowledge_sources where id = pg_temp.sid(pg_temp.a(), 'Tabela de preços') $$),
  'file|pdf|tabela.pdf|pending', 'o arquivo guarda nome e extensão');
select is(pg_temp.jobs(pg_temp.sid(pg_temp.a(), 'Estacionamento')), '1', 'criar enfileira um kb_index por fonte');
select is(pg_temp.cnt($$ select count(*)::text from app.jobs j
    where j.kind = 'kb_index' and j.lane_key = 'kb:' || (j.payload ->> 'source_id')
      and j.organization_id = 'a6200000-0000-4000-8000-00000000000a' and j.status = 'queued' $$), '2',
  'o job leva o id da fonte no payload e a raia kb:<fonte>');
-- Duas vezes: o gesto repetido (duplo clique) gera duas fontes e um job por fonte.
select is(pg_temp.mk(pg_temp.a(), 'Estacionamento', 'text', 3), 'ok', 'o mesmo material duas vezes cria a segunda fonte');
select is(pg_temp.cnt($$ select count(*)::text from public.knowledge_sources
    where organization_id = 'a6200000-0000-4000-8000-00000000000a' and name = 'Estacionamento' $$), '2',
  'duas fontes com o mesmo nome');
select is(pg_temp.cnt($$ select count(*)::text from app.jobs where kind = 'kb_index' and status = 'queued'
    and organization_id = 'a6200000-0000-4000-8000-00000000000a' $$), '3', 'um job por fonte, nenhum em dobro');
select is(left(pg_temp.mk(pg_temp.a(), 'Outro nome', 'text', 3), 5), '23505',
  'o mesmo arquivo não vira duas fontes');
-- Recusas de dado.
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Casa de B', 'text', 'md', pg_temp.path(pg_temp.b(), 10))), 'P0001 invalid_path',
  'caminho de arquivo de outra clínica: invalid_path');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Vazio', 'text', 'md', '')), 'P0001 invalid_path', 'caminho vazio: invalid_path');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, null)',
    pg_temp.a(), 'Nulo', 'text', 'md')), 'P0001 invalid_path', 'caminho nulo: invalid_path');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'So prefixo', 'text', 'md', pg_temp.a()::text || '/')), 'P0001 invalid_path',
  'só o prefixo da clínica: invalid_path');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Sobe pasta', 'text', 'md', pg_temp.a()::text || '/../' || pg_temp.b()::text || '/x.md')),
  'P0001 invalid_path', 'caminho com .. : invalid_path');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Subpasta', 'text', 'md', pg_temp.a()::text || '/pasta/' || '00000000-0000-4000-8000-000000000099.md')),
  'P0001 invalid_path', 'caminho com subpasta: invalid_path');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Extensao trocada', 'text', 'md', pg_temp.path(pg_temp.a(), 98, 'pdf'))), 'P0001 invalid_path',
  'extensão do caminho diferente da declarada: invalid_path');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, %L, %L, 10, %L)',
    pg_temp.a(), 'Executavel', 'file', 'x.exe', 'exe', pg_temp.path(pg_temp.a(), 97, 'exe'))), 'P0001 invalid_file',
  'extensão fora da lista: invalid_file');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Texto pdf', 'text', 'pdf', pg_temp.path(pg_temp.a(), 96, 'pdf'))), 'P0001 invalid_file',
  'texto colado só vira .md: invalid_file');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Arquivo sem nome', 'file', 'pdf', pg_temp.path(pg_temp.a(), 95, 'pdf'))), 'P0001 invalid_file',
  'arquivo sem nome de arquivo: invalid_file');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 0, %L)',
    pg_temp.a(), 'Zero bytes', 'text', 'md', pg_temp.path(pg_temp.a(), 94))), 'P0001 invalid_file',
  'arquivo de 0 bytes: invalid_file');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 20971521, %L)',
    pg_temp.a(), 'Grande', 'text', 'md', pg_temp.path(pg_temp.a(), 93))), 'P0001 invalid_file',
  'mais de 20 MB: invalid_file');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Tipo errado', 'faq', 'md', pg_temp.path(pg_temp.a(), 92))), 'P0001 invalid_kind',
  'tipo fora da lista: invalid_kind');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'x', 'text', 'md', pg_temp.path(pg_temp.a(), 91))), 'P0001 invalid_name', 'nome de 1 caractere: invalid_name');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), repeat('x', 121), 'text', 'md', pg_temp.path(pg_temp.a(), 90))), 'P0001 invalid_name',
  'nome de 121 caracteres: invalid_name');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), '    ', 'text', 'md', pg_temp.path(pg_temp.a(), 89))), 'P0001 invalid_name',
  'nome só de espaços: invalid_name');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), repeat('x', 120), 'text', 'md', pg_temp.path(pg_temp.a(), 88))), 'ok', 'nome de 120 caracteres passa');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), 'Emoji 😀 ✓', 'text', 'md', pg_temp.path(pg_temp.a(), 87))), 'ok', 'nome com emoji passa');
select is(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Emoji 😀 ✓'), 'name'), 'Emoji 😀 ✓', 'o emoji volta igual');
select is(pg_temp.code(format('select public.create_knowledge_source(%L, %L, %L, null, %L, 10, %L)',
    pg_temp.a(), '  Com espaços  ', 'text', 'md', pg_temp.path(pg_temp.a(), 86))), 'ok', 'nome com espaços nas pontas passa');
select is(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Com espaços'), 'name'), 'Com espaços', 'o nome é guardado sem as pontas');
select pg_temp.act_as('05');
select is(pg_temp.mk(pg_temp.b(), 'Estacionamento', 'text', 1), 'ok', 'B cria o seu material (o nome de A não atrapalha)');
reset role;

-- ---------------------------------------------------------------------------
-- Ler: a RLS da tabela, a lista e os contadores
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.val($$ select count(*)::text from public.knowledge_sources $$), '6', 'quem vê agentes vê o acervo de A (e só o de A)');
select pg_temp.act_as('04');
select is(pg_temp.val($$ select count(*)::text from public.knowledge_sources $$), '0', 'sem permissão não vê nada');
select pg_temp.act_as('05');
select is(pg_temp.val($$ select count(*)::text from public.knowledge_sources where organization_id = pg_temp.a() $$), '0',
  'B não vê o acervo de A');
select is(pg_temp.val($$ select count(*)::text from public.knowledge_sources $$), '1', 'B vê só o seu');
select pg_temp.act_as('06');
select is(pg_temp.val($$ select count(*)::text from public.knowledge_sources $$), '0', 'sem o módulo não vê nada');
select pg_temp.act_as('02');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_list(%L, false) $$, pg_temp.a())), '6',
  'knowledge_list: a lista de A para quem só vê');
select is(pg_temp.val(format($$ select count(*)::text from (select * from public.knowledge_list(%L, false)) t
    where to_jsonb(t) ? 'blob_path' or to_jsonb(t) ? 'content_hash' $$, pg_temp.a())), '0',
  'a lista não devolve o caminho do arquivo nem o hash');
select is(pg_temp.code(format('select * from public.knowledge_list(%L, false)', pg_temp.b())), '42501 forbidden',
  'knowledge_list de outra clínica: recusa');
select pg_temp.act_as('04');
select is(pg_temp.code(format('select * from public.knowledge_list(%L, false)', pg_temp.a())), '42501 forbidden',
  'knowledge_list sem permissão: recusa');
select pg_temp.act_as('06');
select is(pg_temp.code(format('select * from public.knowledge_list(%L, false)', pg_temp.c())), '22023 module_off',
  'knowledge_list sem módulo: module_off');
select is(pg_temp.code(format('select * from public.knowledge_counts(%L)', pg_temp.c())), '22023 module_off',
  'knowledge_counts sem módulo: module_off');
select pg_temp.act_as('04');
select is(pg_temp.code(format('select * from public.knowledge_counts(%L)', pg_temp.a())), '42501 forbidden',
  'knowledge_counts sem permissão: recusa');
select pg_temp.act_as('02');
select is(pg_temp.val(format($$ select concat_ws('|', ready, pending, failed) from public.knowledge_counts(%L) $$, pg_temp.a())),
  '0|6|0', 'knowledge_counts: tudo a ler');
reset role;

-- ---------------------------------------------------------------------------
-- Renomear, editar o texto, arquivar, restaurar e reindexar
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.code(format('select public.rename_knowledge_source(%L, %L, %L)', pg_temp.a(),
    pg_temp.sid(pg_temp.a(), 'Tabela de preços'), 'Preços 2027')), 'ok', 'renomear');
select is(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'name'), 'Preços 2027', 'o nome novo foi gravado');
select is(pg_temp.code(format('select public.rename_knowledge_source(%L, %L, %L)', pg_temp.a(),
    pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'x')), 'P0001 invalid_name', 'renomear para 1 caractere: invalid_name');
select is(pg_temp.code(format('select public.rename_knowledge_source(%L, %L, %L)', pg_temp.a(),
    pg_temp.sid(pg_temp.b(), 'Estacionamento'), 'Roubado')), 'P0001 not_found', 'renomear fonte de B: not_found');
select pg_temp.act_as('02');
select is(pg_temp.code(format('select public.rename_knowledge_source(%L, %L, %L)', pg_temp.a(),
    pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'Outro nome')), '42501 forbidden', 'só ver não renomeia');
select pg_temp.act_as('05');
select is(pg_temp.code(format('select public.rename_knowledge_source(%L, %L, %L)', pg_temp.a(),
    pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'Invasor')), '42501 forbidden', 'admin de B não renomeia em A');
select pg_temp.act_as('06');
select is(pg_temp.code(format('select public.rename_knowledge_source(%L, %L, %L)', pg_temp.c(),
    pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'Sem módulo')), '22023 module_off', 'renomear sem módulo: module_off');
reset role;

-- Editar o texto: o arquivo novo é gravado ANTES; a função confere p_seen e troca o caminho.
create temp table seen as
  select s.id, s.updated_at as t0, s.blob_path as old_path
    from public.knowledge_sources s
   where s.organization_id = pg_temp.a() and s.blob_path = pg_temp.path(pg_temp.a(), 1);
grant select on seen to authenticated;
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.val(format($$ select public.update_knowledge_text(%L, %L, %L, 2000, (select t0 from seen)) $$,
    pg_temp.a(), (select id from seen), pg_temp.path(pg_temp.a(), 20))), pg_temp.path(pg_temp.a(), 1),
  'editar o texto devolve o caminho antigo, para a rota apagar');
select is(pg_temp.col((select id from seen), 'blob_path'), pg_temp.path(pg_temp.a(), 20), 'o caminho novo foi gravado');
select is(pg_temp.col((select id from seen), 'file_size'), '2000', 'o tamanho novo foi gravado');
select is(pg_temp.col((select id from seen), 'status'), 'pending', 'editar manda reler');
select is(pg_temp.jobs((select id from seen)), '1', 'editar não duplica o job que já estava na fila');
select is(pg_temp.code(format($$ select public.update_knowledge_text(%L, %L, %L, 2000, (select t0 from seen)) $$,
    pg_temp.a(), (select id from seen), pg_temp.path(pg_temp.a(), 21))), 'P0001 version_changed',
  'tela velha (p_seen antigo): version_changed');
select is(pg_temp.col((select id from seen), 'blob_path'), pg_temp.path(pg_temp.a(), 20),
  'a edição recusada não troca o caminho');
select is(pg_temp.code(format('select public.update_knowledge_text(%L, %L, %L, 2000, null)',
    pg_temp.a(), (select id from seen), pg_temp.path(pg_temp.a(), 21))), 'P0001 version_changed',
  'sem p_seen: version_changed (a tela sempre manda o que leu)');
select is(pg_temp.code(format($$ select public.update_knowledge_text(%L, %L, %L, 2000, %L) $$, pg_temp.a(),
    (select id from seen), pg_temp.path(pg_temp.b(), 22), pg_temp.col((select id from seen), 'updated_at')::timestamptz)),
  'P0001 invalid_path', 'editar com arquivo de B: invalid_path');
select is(pg_temp.code(format($$ select public.update_knowledge_text(%L, %L, %L, 2000, %L) $$, pg_temp.a(),
    pg_temp.sid(pg_temp.a(), 'Preços 2027'), pg_temp.path(pg_temp.a(), 23, 'pdf'),
    pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'updated_at')::timestamptz)), 'P0001 not_text',
  'só o texto colado se edita: not_text');
select is(pg_temp.code(format($$ select public.update_knowledge_text(%L, %L, %L, 2000, now()) $$, pg_temp.a(),
    pg_temp.sid(pg_temp.b(), 'Estacionamento'), pg_temp.path(pg_temp.a(), 24))), 'P0001 not_found',
  'editar o texto de B pela clínica A: not_found');
select pg_temp.act_as('02');
select is(pg_temp.code(format($$ select public.update_knowledge_text(%L, %L, %L, 2000, now()) $$, pg_temp.a(),
    (select id from seen), pg_temp.path(pg_temp.a(), 25))), '42501 forbidden', 'só ver não edita o texto');
select pg_temp.act_as('05');
select is(pg_temp.code(format($$ select public.update_knowledge_text(%L, %L, %L, 2000, now()) $$, pg_temp.a(),
    (select id from seen), pg_temp.path(pg_temp.a(), 26))), '42501 forbidden', 'admin de B não edita o texto de A');
select pg_temp.act_as('06');
select is(pg_temp.code(format($$ select public.update_knowledge_text(%L, %L, %L, 2000, now()) $$, pg_temp.c(),
    (select id from seen), pg_temp.path(pg_temp.c(), 27))), '22023 module_off', 'editar o texto sem módulo: module_off');
reset role;

-- Arquivar e restaurar.
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.val(format('select public.archive_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Preços 2027'))),
  'true', 'arquivar devolve true na primeira vez');
select is(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'status'), 'archived', 'a fonte arquivada fica com status archived');
select ok(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'archived_at') is not null, 'e com a data do arquivo');
reset role;
create temp table arq as
  select pg_temp.audits(pg_temp.sid(pg_temp.a(), 'Preços 2027')) as audits_antes,
         pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'archived_at') as quando;
grant select on arq to authenticated;
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.val(format('select public.archive_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Preços 2027'))),
  'false', 'arquivar de novo não faz nada (devolve false)');
select is(pg_temp.audits(pg_temp.sid(pg_temp.a(), 'Preços 2027')), (select audits_antes from arq),
  'arquivar de novo não grava 2.º evento no registro');
select is(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'archived_at'), (select quando from arq),
  'e não muda a data do arquivo');
select is(pg_temp.code(format('select public.reindex_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Preços 2027'))),
  'P0001 source_archived', 'reindexar fonte arquivada: source_archived');
select is(pg_temp.code(format($$ select public.update_knowledge_text(%L, %L, %L, 10, now()) $$, pg_temp.a(),
    pg_temp.sid(pg_temp.a(), 'Preços 2027'), pg_temp.path(pg_temp.a(), 30))), 'P0001 source_archived',
  'editar fonte arquivada: source_archived (a ordem das recusas: arquivada antes de not_text)');
select is(pg_temp.val(format('select count(*)::text from public.knowledge_list(%L, true)', pg_temp.a())), '1',
  'knowledge_list(arquivados): só a arquivada');
select is(pg_temp.val(format('select count(*)::text from public.knowledge_list(%L, false)', pg_temp.a())), '5',
  'knowledge_list(ativos): o resto');
select is(pg_temp.val(format('select public.restore_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  'false', 'restaurar o que não está arquivado não faz nada');
select pg_temp.act_as('02');
select is(pg_temp.code(format('select public.archive_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  '42501 forbidden', 'só ver não arquiva');
select pg_temp.act_as('05');
select is(pg_temp.code(format('select public.archive_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  '42501 forbidden', 'admin de B não arquiva em A');
select is(pg_temp.code(format('select public.archive_knowledge_source(%L, %L)', pg_temp.b(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  'P0001 not_found', 'admin de B arquivando fonte de A pela clínica B: not_found');
select is(pg_temp.code(format('select public.restore_knowledge_source(%L, %L)', pg_temp.b(), pg_temp.sid(pg_temp.a(), 'Preços 2027'))),
  'P0001 not_found', 'restaurar fonte de A pela clínica B: not_found');
select is(pg_temp.code(format('select public.reindex_knowledge_source(%L, %L)', pg_temp.b(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  'P0001 not_found', 'reindexar fonte de A pela clínica B: not_found');
select pg_temp.act_as('06');
select is(pg_temp.code(format('select public.archive_knowledge_source(%L, %L)', pg_temp.c(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  '22023 module_off', 'arquivar sem módulo: module_off');
select is(pg_temp.code(format('select public.restore_knowledge_source(%L, %L)', pg_temp.c(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  '22023 module_off', 'restaurar sem módulo: module_off');
select is(pg_temp.code(format('select public.reindex_knowledge_source(%L, %L)', pg_temp.c(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  '22023 module_off', 'reindexar sem módulo: module_off');
select pg_temp.act_as('02');
select is(pg_temp.code(format('select public.restore_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Preços 2027'))),
  '42501 forbidden', 'só ver não restaura');
select is(pg_temp.code(format('select public.reindex_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  '42501 forbidden', 'só ver não reindexa');
select pg_temp.act_as('03');
select is(pg_temp.val(format('select public.restore_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Preços 2027'))),
  'true', 'restaurar devolve true');
select is(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'status'), 'pending',
  'restaurada sem índice volta como pendente (nunca "Pronto" sem versão)');
select ok(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'archived_at') is null, 'e sem a data do arquivo');
select is(pg_temp.jobs(pg_temp.sid(pg_temp.a(), 'Preços 2027')), '1', 'restaurar enfileira a releitura');
-- Reindexar duas vezes seguidas: um job só.
select is(pg_temp.code(format('select public.reindex_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  'ok', 'reindexar');
select is(pg_temp.code(format('select public.reindex_knowledge_source(%L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Estacionamento'))),
  'ok', 'reindexar de novo');
select is(pg_temp.jobs(pg_temp.sid(pg_temp.a(), 'Estacionamento')), '1', 'reindexar duas vezes não enfileira dois jobs');
reset role;

-- ---------------------------------------------------------------------------
-- Worker: versões, trechos e a busca (service_role)
-- ---------------------------------------------------------------------------
-- A tem "Preços 2027" (id p) e "Estacionamento" de B (id q) é de B. Usamos 'Com espaços' (A) e o de B.
create temp table ids as
  select pg_temp.sid(pg_temp.a(), 'Com espaços') as fa,
         pg_temp.sid(pg_temp.a(), 'Emoji 😀 ✓') as fa2,
         pg_temp.sid(pg_temp.b(), 'Estacionamento') as fb;
grant select on ids to authenticated, service_role;
set local role service_role;
select is(pg_temp.code(format('select public.knowledge_begin_version(%L, %L, %L)', pg_temp.b(), (select fa from ids), 'text-embedding-3-small')),
  'P0001 not_found', 'o worker não indexa fonte de A com a organização de B');
select is(pg_temp.code(format('select public.knowledge_begin_version(%L, %L, %L)', pg_temp.a(), pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'm')),
  'ok', 'begin_version da fonte (restaurada) funciona');
select is(pg_temp.col(pg_temp.sid(pg_temp.a(), 'Preços 2027'), 'status'), 'indexing', 'a fonte passa a "lendo" (indexing)');
reset role;

-- Versão 1 de fa: dois trechos (vetores 1 e 2), modelo m1.
create temp table v1 as
  select public.knowledge_begin_version(pg_temp.a(), (select fa from ids), 'm1') as id;
grant select on v1 to service_role;
set local role service_role;
select is(pg_temp.val(format($$ select public.knowledge_insert_chunks(%L, %L, %L) $$, pg_temp.a(), (select id from v1),
    jsonb_build_array(pg_temp.chunk(0, 'Estacione na rua de trás.', 1), pg_temp.chunk(1, 'Horário: das 8h às 19h.', 2))::text)),
  '2', 'insert_chunks devolve quantos gravou');
select is(pg_temp.code(format($$ select public.knowledge_insert_chunks(%L, %L, %L) $$, pg_temp.b(), (select id from v1),
    jsonb_build_array(pg_temp.chunk(2, 'x', 3))::text)), 'P0001 not_found', 'insert_chunks com a organização errada: not_found');
select is(pg_temp.code(format($$ select public.knowledge_insert_chunks(%L, %L, %L) $$, pg_temp.a(), (select id from v1),
    jsonb_build_array(jsonb_build_object('position', 5, 'content', 'curto', 'content_hash', 'h', 'token_count', 1,
                                         'embedding', '[1,2,3]'))::text)), '22000 expected 1536 dimensions, not 3',
  'vetor de dimensão errada é recusado antes de gravar');
select is(pg_temp.cnt($$ select count(*)::text from app.knowledge_chunks where position = 5 $$), '0', 'e nada ficou gravado');
select is(pg_temp.code(format($$ select public.knowledge_finish_version(%L, %L, 3, 'hash1', %L) $$, pg_temp.a(), (select id from v1),
    pg_temp.col((select fa from ids), 'blob_path'))), 'P0001 chunk_count_mismatch',
  'finish com contagem diferente do gravado: chunk_count_mismatch (nunca "Pronto" antes de gravar tudo)');
select is(pg_temp.col((select fa from ids), 'status'), 'indexing', 'e a fonte continua lendo');
-- Antes de finalizar, o trecho da versão em construção NÃO aparece na busca.
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(%L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$,
    pg_temp.a(), (select fa from ids), pg_temp.vec(1))), '0', 'versão em construção não entra na busca');
select is(pg_temp.val(format($$ select public.knowledge_finish_version(%L, %L, 2, 'hash1', %L) $$, pg_temp.a(), (select id from v1),
    pg_temp.col((select fa from ids), 'blob_path'))), 'true', 'finish com a contagem certa ativa a versão');
select is(pg_temp.val(format($$ select concat_ws('|', status, chunks_count, content_hash, active_version_id = %L, coalesce(error_code, '-'))
    from public.knowledge_sources where id = %L $$, (select id from v1), (select fa from ids))), 'ready|2|hash1|t|-',
  'a fonte fica pronta com o ponteiro, a contagem e o hash');
reset role;
select is(pg_temp.val(format($$ select concat_ws('|', status, chunks_count, ready_at is not null)
    from app.knowledge_versions where id = %L $$, (select id from v1))), 'ready|2|t', 'a versão fica ready');
reset role;

-- Dois pontos do mesmo vetor em A e em B: a busca de A só devolve A (mesmo passando o id de B).
set local role service_role;
create temp table vb as select public.knowledge_begin_version(pg_temp.b(), (select fb from ids), 'm1') as id;
grant select on vb to service_role;
select is(pg_temp.val(format($$ select public.knowledge_insert_chunks(%L, %L, %L) $$, pg_temp.b(), (select id from vb),
    jsonb_build_array(pg_temp.chunk(0, 'Segredo de B: mesmo vetor.', 1))::text)), '1', 'B grava um trecho com o mesmo vetor 1');
select is(pg_temp.val(format($$ select public.knowledge_finish_version(%L, %L, 1, 'hb', %L) $$, pg_temp.b(), (select id from vb),
    pg_temp.col((select fb from ids), 'blob_path'))), 'true', 'B ativa a sua versão');
select is(pg_temp.val(format($$ select string_agg(content, '|' order by similarity desc) from public.knowledge_match(
    %L, array[%L, %L]::uuid[], %L::extensions.vector, 5, -1, null) $$, pg_temp.a(), (select fa from ids), (select fb from ids), pg_temp.vec(1))),
  'Estacione na rua de trás.|Horário: das 8h às 19h.', 'o mesmo vetor em A e em B: a busca de A devolve só A');
select is(pg_temp.val(format($$ select string_agg(content, '|') from public.knowledge_match(
    %L, array[%L, %L]::uuid[], %L::extensions.vector, 5, -1, null) $$, pg_temp.b(), (select fa from ids), (select fb from ids), pg_temp.vec(1))),
  'Segredo de B: mesmo vetor.', 'e a busca de B devolve só B');
select is(pg_temp.val(format($$ select content || ' ' || round(similarity::numeric, 2) from public.knowledge_match(
    %L, array[%L]::uuid[], %L::extensions.vector, 1, -1, null) $$, pg_temp.a(), (select fa from ids), pg_temp.vec(2))),
  'Horário: das 8h às 19h. 1.00', 'o trecho mais parecido vem primeiro, com a nota');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(
    %L, array[%L]::uuid[], %L::extensions.vector, 5, 0.5, null) $$, pg_temp.a(), (select fa from ids), pg_temp.vec(2))), '1',
  'o piso corta o que não chega nele (o limiar fica no TypeScript)');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(
    %L, array[%L]::uuid[], %L::extensions.vector, 5, -1, 'outro-modelo') $$, pg_temp.a(), (select fa from ids), pg_temp.vec(1))), '0',
  'trecho de outro modelo de embedding não entra');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(
    %L, array[%L]::uuid[], %L::extensions.vector, 5, -1, 'm1') $$, pg_temp.a(), (select fa from ids), pg_temp.vec(1))), '2',
  'e o mesmo modelo entra');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(
    %L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$, pg_temp.a(), (select fa2 from ids), pg_temp.vec(1))), '0',
  'fonte sem versão ativa não devolve nada');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(
    %L, array[]::uuid[], %L::extensions.vector, 5, -1, null) $$, pg_temp.a(), pg_temp.vec(1))), '0', 'sem fontes pedidas, nada');
select is(pg_temp.code(format($$ select * from public.knowledge_match(%L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$,
    pg_temp.a(), (select fa from ids), '[1,2,3]')), '22000 different vector dimensions 1536 and 3',
  'consulta com dimensão errada: erro, não lixo');
reset role;

-- Duas indexações da mesma fonte: só a última versão pronta fica, trechos da antiga somem.
set local role service_role;
create temp table v2 as select public.knowledge_begin_version(pg_temp.a(), (select fa from ids), 'm1') as id;
grant select on v2 to service_role;
select is(pg_temp.val(format($$ select public.knowledge_insert_chunks(%L, %L, %L) $$, pg_temp.a(), (select id from v2),
    jsonb_build_array(pg_temp.chunk(0, 'Texto novo sobre estacionamento.', 1))::text)), '1', 'a versão 2 grava um trecho');
-- Antes de finalizar a 2, a busca ainda enxerga só a 1 (o conteúdo antigo continua valendo).
select ok(pg_temp.val(format($$ select string_agg(content, '|' order by position) from app.knowledge_chunks c where c.source_id = %L $$, (select fa from ids))) like 'ERRO 42501%',
  'o worker não lê app.knowledge_chunks direto (sem privilégio)');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(%L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$,
    pg_temp.a(), (select fa from ids), pg_temp.vec(1))), '2', 'durante a reindexação a busca ainda usa a versão antiga');
select is(pg_temp.val(format($$ select public.knowledge_finish_version(%L, %L, 1, 'hash2', %L) $$, pg_temp.a(), (select id from v2),
    pg_temp.col((select fa from ids), 'blob_path'))), 'true', 'a versão 2 é ativada');
reset role;
select is(pg_temp.cnt(format($$ select string_agg(v.id::text || ':' || v.status, ',') from app.knowledge_versions v where v.source_id = %L $$, (select fa from ids))),
  (select id::text from v2) || ':ready', 'só a versão nova sobra (a antiga e os trechos dela foram apagados)');
select is(pg_temp.cnt(format($$ select count(*)::text from app.knowledge_chunks c where c.source_id = %L $$, (select fa from ids))), '1',
  'e só o trecho da versão nova');
set local role service_role;
select is(pg_temp.val(format($$ select string_agg(content, '|') from public.knowledge_match(%L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$,
    pg_temp.a(), (select fa from ids), pg_temp.vec(1))), 'Texto novo sobre estacionamento.', 'a busca vê só a versão nova');
-- A fonte foi editada enquanto indexava: o caminho do arquivo mudou, a versão velha não é ativada.
reset role;
delete from app.jobs where dedup_key = 'kb:' || (select fa from ids)::text;
set local role service_role;
create temp table v3 as select public.knowledge_begin_version(pg_temp.a(), (select fa from ids), 'm1') as id;
grant select on v3 to service_role;
select is(pg_temp.val(format($$ select public.knowledge_insert_chunks(%L, %L, %L) $$, pg_temp.a(), (select id from v3),
    jsonb_build_array(pg_temp.chunk(0, 'Versão de um arquivo já trocado.', 1))::text)), '1', 'a versão 3 grava um trecho');
select is(pg_temp.val(format($$ select public.knowledge_finish_version(%L, %L, 1, 'hash3', %L) $$, pg_temp.a(), (select id from v3),
    pg_temp.path(pg_temp.a(), 999))), 'false', 'o arquivo atual não é o que foi lido: não ativa (devolve false)');
select is(pg_temp.val(format($$ select active_version_id = %L from public.knowledge_sources where id = %L $$, (select id from v2), (select fa from ids))),
  'true', 'a versão ativa continua a anterior');
select is(pg_temp.jobs((select fa from ids)), '1', 'e a releitura foi enfileirada');
select is(pg_temp.cnt(format($$ select count(*)::text from app.knowledge_versions where id = %L $$, (select id from v3))), '0', 'a versão descartada sumiu');
-- Falha no meio: a versão anterior continua ativa, a fonte mostra o erro.
create temp table v4 as select public.knowledge_begin_version(pg_temp.a(), (select fa from ids), 'm1') as id;
grant select on v4 to service_role;
select is(pg_temp.code(format($$ select public.knowledge_mark_source(%L, %L, 'failed', 'embedding_failed', null) $$, pg_temp.a(), (select fa from ids))),
  'ok', 'marcar a fonte como falha');
select is(pg_temp.val(format($$ select concat_ws('|', status, error_code, active_version_id = %L) from public.knowledge_sources where id = %L $$,
    (select id from v2), (select fa from ids))), 'failed|embedding_failed|t', 'falhou, mas a versão anterior continua ativa');
select is(pg_temp.cnt(format($$ select count(*)::text from app.knowledge_versions where source_id = %L $$, (select fa from ids))), '1',
  'a versão em construção foi descartada, a ativa ficou');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(%L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$,
    pg_temp.a(), (select fa from ids), pg_temp.vec(1))), '1', 'e a fonte com erro continua respondendo com o índice anterior');
select is(pg_temp.code(format($$ select public.knowledge_mark_source(%L, %L, 'ready', null, null) $$, pg_temp.a(), (select fa from ids))),
  'P0001 invalid_status', 'o worker não marca "ready" (só o finish_version ativa)');
select is(pg_temp.code(format($$ select public.knowledge_mark_source(%L, %L, 'no_key', 'no_key', interval '1 hour') $$, pg_temp.b(), (select fa from ids))),
  'P0001 not_found', 'marcar fonte de A com a organização de B: not_found');
-- Sem chave: no_key e volta em 1 hora, contada pelo banco (o job que o worker estava rodando já saiu da fila).
reset role;
delete from app.jobs where dedup_key = 'kb:' || (select fa2 from ids)::text;
set local role service_role;
select is(pg_temp.code(format($$ select public.knowledge_mark_source(%L, %L, 'no_key', 'no_key', interval '1 hour') $$, pg_temp.a(), (select fa2 from ids))),
  'ok', 'sem chave: no_key');
select is(pg_temp.val(format($$ select status from public.knowledge_sources where id = %L $$, (select fa2 from ids))), 'no_key', 'a fonte mostra "sem chave"');
reset role;
select ok((select run_after > now() + interval '59 minutes' and run_after < now() + interval '61 minutes'
             from app.jobs where kind = 'kb_index' and status = 'queued' and dedup_key = 'kb:' || (select fa2 from ids)::text
             order by id desc limit 1) is true, 'o job volta em 1 hora, calculado no banco');
-- Arquivada durante a indexação: o finish não a reabre.
set local role service_role;
select is(pg_temp.code(format($$ select public.knowledge_mark_source(%L, %L, 'pending', null, null) $$, pg_temp.a(), (select fa2 from ids))), 'ok',
  'voltar a pendente');
reset role;
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.val(format('select public.archive_knowledge_source(%L, %L)', pg_temp.a(), (select fa2 from ids))), 'true', 'arquivar a fonte');
select is(pg_temp.code(format('select public.knowledge_match(%L, %L, %L::extensions.vector)', pg_temp.a(), array[(select fa2 from ids)], pg_temp.vec(1))),
  '42501 permission denied for function knowledge_match', 'authenticated não chama a busca do worker');
select is(pg_temp.code(format('select public.knowledge_begin_version(%L, %L, %L)', pg_temp.a(), (select fa2 from ids), 'm')),
  '42501 permission denied for function knowledge_begin_version', 'authenticated não chama as funções do worker');
reset role;
set local role service_role;
select is(pg_temp.code(format($$ select public.knowledge_begin_version(%L, %L, 'm') $$, pg_temp.a(), (select fa2 from ids))),
  'P0001 source_archived', 'o worker não indexa fonte arquivada');
select is(pg_temp.code(format($$ select public.knowledge_mark_source(%L, %L, 'failed', 'x', null) $$, pg_temp.a(), (select fa2 from ids))),
  'ok', 'marcar falha em fonte arquivada não dá erro');
select is(pg_temp.col((select fa2 from ids), 'status'), 'archived', 'e não tira a fonte do arquivo');
reset role;

-- A fonte arquivada some da busca, mesmo com versão ativa; ao restaurar volta (como PATCH_DE_RESTAURO).
set local role service_role;
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(%L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$,
    pg_temp.a(), (select fa from ids), pg_temp.vec(1))), '1', 'antes de arquivar: a fonte responde');
reset role;
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.val(format('select public.archive_knowledge_source(%L, %L)', pg_temp.a(), (select fa from ids))), 'true', 'arquivar a fonte com índice');
reset role;
set local role service_role;
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(%L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$,
    pg_temp.a(), (select fa from ids), pg_temp.vec(1))), '0', 'arquivada, a fonte não responde (versão de agente que a aponta não a lê)');
reset role;
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.val(format('select public.restore_knowledge_source(%L, %L)', pg_temp.a(), (select fa from ids))), 'true', 'restaurar a fonte com índice');
select is(pg_temp.col((select fa from ids), 'status'), 'ready', 'restaurada com versão ativa volta pronta (como no Deskcomm)');
reset role;
set local role service_role;
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_match(%L, array[%L]::uuid[], %L::extensions.vector, 5, -1, null) $$,
    pg_temp.a(), (select fa from ids), pg_temp.vec(1))), '1', 'restaurada, a fonte volta a responder');
reset role;

-- O worker não muda o que a pessoa leu: updated_at só anda com edição de gente.
create temp table antes_worker as select updated_at as u from public.knowledge_sources where id = (select fa from ids);
set local role service_role;
select is(pg_temp.code(format($$ select public.knowledge_mark_source(%L, %L, 'indexing', null, null) $$, pg_temp.a(), (select fa from ids))), 'ok', 'o worker marca a fonte como lendo');
reset role;
select is((select updated_at from public.knowledge_sources where id = (select fa from ids)), (select u from antes_worker),
  'marcar o estado pelo worker não mexe em updated_at (a tela aberta não vira "tela velha" à toa)');

-- ---------------------------------------------------------------------------
-- Trechos de um material e "Testar busca" (tela)
-- ---------------------------------------------------------------------------
-- 205 trechos numa versão nova de fa (mesma lógica do worker).
set local role service_role;
create temp table v5 as select public.knowledge_begin_version(pg_temp.a(), (select fa from ids), 'm1') as id;
grant select on v5 to service_role;
select is(pg_temp.val(format($$ select public.knowledge_insert_chunks(%L, %L, (select jsonb_agg(pg_temp.chunk(g, 'Trecho ' || g, 3)) from generate_series(0, 204) g)) $$,
    pg_temp.a(), (select id from v5))), '205', 'a versão grande grava 205 trechos');
select is(pg_temp.val(format($$ select public.knowledge_finish_version(%L, %L, 205, 'h5', %L) $$, pg_temp.a(), (select id from v5),
    pg_temp.col((select fa from ids), 'blob_path'))), 'true', 'ativa a versão grande');
reset role;
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_source_chunks(%L, %L) $$, pg_temp.a(), (select fa from ids))), '200',
  'trechos do material: no máximo 200');
select is(pg_temp.val(format($$ select concat_ws('|', position, content, token_count) from public.knowledge_source_chunks(%L, %L) order by position limit 1 $$,
    pg_temp.a(), (select fa from ids))), '0|Trecho 0|10', 'na ordem da posição, sem o vetor');
select is(pg_temp.val(format($$ select count(*)::text from (select * from public.knowledge_source_chunks(%L, %L)) t where to_jsonb(t) ? 'embedding' $$,
    pg_temp.a(), (select fa from ids))), '0', 'e sem a coluna do vetor');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_source_chunks(%L, %L) where content like 'Texto novo%%' or content like 'Segredo%%' $$,
    pg_temp.a(), (select fa from ids))), '0', 'só a versão ativa aparece (a antiga foi apagada)');
select is(pg_temp.code(format('select * from public.knowledge_source_chunks(%L, %L)', pg_temp.a(), (select fb from ids))), 'P0001 not_found',
  'trechos de fonte de B pela clínica A: not_found');
select pg_temp.act_as('05');
select is(pg_temp.code(format('select * from public.knowledge_source_chunks(%L, %L)', pg_temp.a(), (select fa from ids))), '42501 forbidden',
  'B não lê os trechos de A');
select is(pg_temp.code(format('select * from public.knowledge_source_chunks(%L, %L)', pg_temp.b(), (select fa from ids))), 'P0001 not_found',
  'B pedindo o id de A pela clínica B: not_found');
select pg_temp.act_as('04');
select is(pg_temp.code(format('select * from public.knowledge_source_chunks(%L, %L)', pg_temp.a(), (select fa from ids))), '42501 forbidden',
  'sem permissão não lê os trechos');
select pg_temp.act_as('06');
select is(pg_temp.code(format('select * from public.knowledge_source_chunks(%L, %L)', pg_temp.c(), (select fa from ids))), '22023 module_off',
  'trechos sem módulo: module_off');
-- Testar busca: todas as fontes prontas da clínica, mesmo vetor em A e B devolve só A.
select pg_temp.act_as('02');
select is(pg_temp.val(format($$ select string_agg(source_name, '|' order by score desc, content) from public.knowledge_test_match(%L, %L::extensions.vector, 1, 'm1') $$,
    pg_temp.a(), pg_temp.vec(3))), 'Com espaços', 'o teste de busca devolve 1 trecho (p_k) com o nome da fonte');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_test_match(%L, %L::extensions.vector, 20, 'm1') $$,
    pg_temp.a(), pg_temp.vec(1))), '20', 'p_k até 20');
select is(pg_temp.code(format($$ select * from public.knowledge_test_match(%L, %L::extensions.vector, 21, 'm1') $$, pg_temp.a(), pg_temp.vec(1))),
  'P0001 invalid_k', 'p_k 21: invalid_k');
select is(pg_temp.code(format($$ select * from public.knowledge_test_match(%L, %L::extensions.vector, 0, 'm1') $$, pg_temp.a(), pg_temp.vec(1))),
  'P0001 invalid_k', 'p_k 0: invalid_k');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_test_match(%L, %L::extensions.vector, 5, 'outro') $$,
    pg_temp.a(), pg_temp.vec(1))), '0', 'outro modelo: nada');
select is(pg_temp.val(format($$ select count(*)::text from public.knowledge_test_match(%L, %L::extensions.vector, 5, 'm1') where content like 'Segredo%%' $$,
    pg_temp.a(), pg_temp.vec(1))), '0', 'o teste de busca de A não vê o trecho de B com o mesmo vetor');
select pg_temp.act_as('05');
select is(pg_temp.val(format($$ select string_agg(content, '|') from public.knowledge_test_match(%L, %L::extensions.vector, 5, 'm1') $$,
    pg_temp.b(), pg_temp.vec(1))), 'Segredo de B: mesmo vetor.', 'e o de B vê só o seu');
select is(pg_temp.code(format($$ select * from public.knowledge_test_match(%L, %L::extensions.vector, 5, 'm1') $$, pg_temp.a(), pg_temp.vec(1))),
  '42501 forbidden', 'B não testa a busca em A');
select pg_temp.act_as('04');
select is(pg_temp.code(format($$ select * from public.knowledge_test_match(%L, %L::extensions.vector, 5, 'm1') $$, pg_temp.a(), pg_temp.vec(1))),
  '42501 forbidden', 'sem permissão não testa a busca');
select pg_temp.act_as('06');
select is(pg_temp.code(format($$ select * from public.knowledge_test_match(%L, %L::extensions.vector, 5, 'm1') $$, pg_temp.c(), pg_temp.vec(1))),
  '22023 module_off', 'testar a busca sem módulo: module_off');
reset role;

-- ---------------------------------------------------------------------------
-- Telemetria e a família do embedding
-- ---------------------------------------------------------------------------
set local role service_role;
select is(pg_temp.code(format($$ select public.knowledge_record_search(%L, null, 12, array[%L]::uuid[], 2, 0.71, 0.4) $$, pg_temp.a(), (select fa from ids))),
  'ok', 'registra a busca sem agente');
select is(pg_temp.code(format($$ select public.knowledge_record_search(%L, null, null, array[]::uuid[], 0, null, 0.4) $$, pg_temp.a())),
  'ok', 'registra busca sem acerto e sem nota');
select is(pg_temp.code(format($$ select public.knowledge_record_search(%L, %L, null, array[]::uuid[], 0, null, 0.4) $$, pg_temp.a(), gen_random_uuid())),
  'P0001 not_found', 'agente que não é da clínica: not_found');
select is(pg_temp.code(format($$ select public.knowledge_record_search(%L, null, null, array[%L]::uuid[], 1, 0.9, 0.4) $$, pg_temp.b(), (select fa from ids))),
  'P0001 not_found', 'fonte de A na busca registrada pela clínica B: not_found');
select is(pg_temp.val($$ select public.knowledge_pin_embedding_family('a6200000-0000-4000-8000-00000000000a', 'openai') $$), 'openai',
  'a primeira indexação fixa a família');
select is(pg_temp.val($$ select public.knowledge_pin_embedding_family('a6200000-0000-4000-8000-00000000000a', 'google') $$), 'openai',
  'chave de outra família não troca a base (devolve a fixada)');
select is(pg_temp.val($$ select public.knowledge_pin_embedding_family('b6200000-0000-4000-8000-00000000000b', 'google') $$), 'google',
  'cada clínica tem a sua');
select pg_temp.lk(pg_temp.code($$ select public.knowledge_pin_embedding_family('b6200000-0000-4000-8000-00000000000b', 'azul') $$), 'P0001 invalid_family%',
  'família fora da lista: recusada');
reset role;
select is(pg_temp.cnt($$ select count(*)::text from app.knowledge_searches where organization_id = 'a6200000-0000-4000-8000-00000000000a' $$), '2',
  'duas buscas registradas em A');
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.code($$ select public.knowledge_pin_embedding_family('a6200000-0000-4000-8000-00000000000a', 'google') $$),
  '42501 permission denied for function knowledge_pin_embedding_family', 'authenticated não fixa a família');
select is(pg_temp.code($$ update public.org_settings set knowledge_embedding_family = 'google' $$), '42501 permission denied for table org_settings',
  'nem por escrita direta');
reset role;

-- ---------------------------------------------------------------------------
-- Travas da tabela
-- ---------------------------------------------------------------------------
select pg_temp.lk(pg_temp.code($$ update public.knowledge_sources set organization_id = 'b6200000-0000-4000-8000-00000000000b' where name = 'Com espaços' $$),
  'P0L02%', 'a fonte não muda de clínica');
select pg_temp.lk(pg_temp.code($$ update public.knowledge_sources set kind = 'file' where name = 'Com espaços' $$), 'P0L02%', 'a fonte não muda de tipo');
select pg_temp.lk(pg_temp.code($$ update public.knowledge_sources set status = 'bogus' where name = 'Com espaços' $$), '23514%', 'estado fora da lista: recusado');
select pg_temp.lk(pg_temp.code($$ update public.knowledge_sources set blob_path = 'qualquer/coisa' where name = 'Com espaços' $$), '23514%',
  'o banco recusa caminho fora do formato mesmo escrito direto');
select pg_temp.lk(pg_temp.code($$ update public.knowledge_sources set blob_path = 'b6200000-0000-4000-8000-00000000000b/00000000-0000-4000-8000-000000000555.md'
  where name = 'Com espaços' $$), '23514%', 'e caminho de outra clínica');
select pg_temp.lk(pg_temp.code($$ update public.knowledge_sources set file_ext = 'exe' where name = 'Com espaços' $$), 'P0L02%', 'a extensão não muda');
select pg_temp.lk(pg_temp.code($$ update public.knowledge_sources set active_version_id = (select id from app.knowledge_versions where organization_id = 'b6200000-0000-4000-8000-00000000000b' limit 1)
  where name = 'Com espaços' $$), '23503%', 'o ponteiro do índice não aceita versão de outra fonte ou clínica');
select ok((select count(*) from app.audit_log where entity = 'public.knowledge_sources'
    and organization_id = 'a6200000-0000-4000-8000-00000000000a') >= 6, 'a criação e as mudanças ficam no registro de atividades');
select ok(not exists (select 1 from app.audit_log where entity = 'public.knowledge_sources'
    and (coalesce(after, '{}') ? 'content' or coalesce(after, '{}') ? 'embedding' or coalesce(before, '{}') ? 'content')),
  'o texto do material nunca entra no registro');

-- ---------------------------------------------------------------------------
-- Versão do agente: as quatro colunas de conhecimento
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code(format('select public.create_ai_agent(%L, %L, %L, %L, %L, %L)', pg_temp.a(), 'Recepção', 'reception', 'Ana',
  'Atenda com educação os pacientes.', '{ferramenta_a}')), 'ok', 'cria o agente de A');
select pg_temp.act_as('05');
select is(pg_temp.code(format('select public.create_ai_agent(%L, %L, %L, %L, %L, %L)', pg_temp.b(), 'Recepção', 'reception', 'Bia',
  'Atenda com educação os pacientes.', '{ferramenta_b}')), 'ok', 'cria o agente de B');
reset role;
create temp table ag as
  select (select id from public.ai_agents where organization_id = pg_temp.a()) as ga,
         (select v.id from public.ai_agent_versions v join public.ai_agents g on g.id = v.agent_id
           where g.organization_id = pg_temp.a() and v.version_number = 1) as va;
grant select on ag to authenticated;
select is(pg_temp.val($$ select concat_ws('|', knowledge_scope, knowledge_source_ids, knowledge_mode, knowledge_threshold)
    from public.ai_agent_versions where id = (select va from ag) $$), 'off|{}|search|0.40', 'o rascunho novo nasce sem conhecimento, modo busca, limiar 0,40');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_scope', 'selected', 'knowledge_source_ids', jsonb_build_array((select fa from ids)), 'knowledge_mode', 'direct',
                       'knowledge_threshold', 0.55)::text)), 'ok', 'guarda as quatro colunas');
select is(pg_temp.val($$ select concat_ws('|', knowledge_scope, knowledge_mode, knowledge_threshold, knowledge_source_ids = array[(select fa from ids)])
    from public.ai_agent_versions where id = (select va from ag) $$), 'selected|direct|0.55|t', 'e elas voltam como foram guardadas');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('display_name', 'Ana Maria')::text)), 'ok', 'guardar outra coisa');
select is(pg_temp.val($$ select concat_ws('|', knowledge_scope, knowledge_mode, knowledge_threshold) from public.ai_agent_versions where id = (select va from ag) $$),
  'selected|direct|0.55', 'chave ausente mantém o conhecimento');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_source_ids', jsonb_build_array((select fa from ids), (select fa from ids), (select fa2 from ids)))::text)),
  'P0001 invalid_source', 'material arquivado na lista: invalid_source');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_source_ids', jsonb_build_array((select fa from ids), (select fb from ids)))::text)),
  'P0001 invalid_source', 'material de outra clínica na lista: invalid_source');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_source_ids', jsonb_build_array(gen_random_uuid()))::text)),
  'P0001 invalid_source', 'id que não existe: invalid_source');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_source_ids', (select jsonb_agg((select fa from ids)) from generate_series(1, 101)))::text)),
  'P0001 invalid_source', 'lista com mais de 100 materiais: invalid_source');
select is(pg_temp.val($$ select knowledge_source_ids = array[(select fa from ids)] from public.ai_agent_versions where id = (select va from ag) $$), 'true',
  'a recusa não gravou nada');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_source_ids', jsonb_build_array((select fa from ids), (select fa from ids)))::text)), 'ok', 'ids repetidos são aceitos');
select is(pg_temp.val($$ select cardinality(knowledge_source_ids)::text from public.ai_agent_versions where id = (select va from ag) $$), '1',
  'e guardados sem repetir');
select is(left(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_scope', 'todos')::text)), 5), '23514', 'alcance fora da lista: recusado');
select is(left(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_threshold', 1.5)::text)), 5), '23514', 'limiar acima de 1: recusado');
select is(left(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_mode', 'tudo')::text)), 5), '23514', 'modo fora da lista: recusado');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_source_ids', jsonb_build_array())::text)), 'ok', 'lista vazia é aceita');
select is(pg_temp.val($$ select cardinality(knowledge_source_ids)::text from public.ai_agent_versions where id = (select va from ag) $$), '0', 'e esvazia a lista');
select is(pg_temp.code(format($$ select * from public.save_ai_agent_draft(%L, %L, %L, %L::jsonb) $$, pg_temp.a(), (select ga from ag), (select va from ag),
    jsonb_build_object('knowledge_source_ids', jsonb_build_array((select fa from ids)))::text)), 'ok', 'volta a escolher o material');
-- Duplicar copia o rascunho com o conhecimento.
select is(pg_temp.code(format('select public.duplicate_ai_agent(%L, %L, %L)', pg_temp.a(), (select ga from ag), 'Cópia')), 'ok', 'duplicar o agente');
select is(pg_temp.val(format($$ select concat_ws('|', v.knowledge_scope, v.knowledge_mode, v.knowledge_threshold, v.knowledge_source_ids = array[%L]::uuid[])
    from public.ai_agent_versions v join public.ai_agents g on g.id = v.agent_id where g.name = 'Cópia' and g.organization_id = %L $$, (select fa from ids), pg_temp.a())),
  'selected|direct|0.55|t', 'a cópia mantém o conhecimento do original');
reset role;
-- Versão que saiu do rascunho é imutável também nas colunas novas.
update public.ai_agent_versions set status = 'published' where id = (select va from ag);
select is(left(pg_temp.code($$ update public.ai_agent_versions set knowledge_scope = 'all' where id = (select va from ag) $$), 30), 'P0001 version_immutable',
  'depois de publicada, o alcance do conhecimento não muda');
select is(left(pg_temp.code($$ update public.ai_agent_versions set knowledge_source_ids = '{}' where id = (select va from ag) $$), 30), 'P0001 version_immutable',
  'nem a lista de materiais');
select is(left(pg_temp.code($$ update public.ai_agent_versions set knowledge_threshold = 0.9 where id = (select va from ag) $$), 30), 'P0001 version_immutable',
  'nem o limiar');
select is(left(pg_temp.code($$ update public.ai_agent_versions set knowledge_mode = 'search' where id = (select va from ag) $$), 30), 'P0001 version_immutable',
  'nem o modo');
-- Apagar paciente ou contato não toca o acervo (o acervo é da clínica).
select is(pg_temp.cnt($$ select count(*)::text from pg_constraint c where c.conrelid in (to_regclass('public.knowledge_sources'),
    to_regclass('app.knowledge_versions'), to_regclass('app.knowledge_chunks'))
    and c.contype = 'f' and c.confrelid in (to_regclass('public.patients'), to_regclass('public.contacts')) $$), '0',
  'nenhuma tabela do acervo aponta para paciente ou contato');

-- A tabela de telemetria também trava a clínica (como as outras do acervo).
select is(pg_temp.cnt($$ select count(*)::text from pg_trigger where tgrelid = to_regclass('app.knowledge_searches') and tgname = 'zz_guard_immutable_keys' $$), '1',
  'knowledge_searches tem a trava de chaves imutáveis');
select pg_temp.lk(pg_temp.code($$ update app.knowledge_searches set organization_id = 'b6200000-0000-4000-8000-00000000000b' $$), 'P0L02%',
  'a telemetria não muda de clínica');

select * from finish();
rollback;
