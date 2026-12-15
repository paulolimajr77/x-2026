-- Tarefa 2.12a (porte do DeskcommCRM, migrations 0181, 0086, 0097 e 0409): o acervo de conhecimento da
-- clínica (materiais, versões de índice, trechos com vetor, telemetria de busca) e o que cada versão
-- do agente lê dele.
--
--  - O acervo é da clínica; quem lê o quê é a versão do agente (knowledge_scope / knowledge_source_ids).
--  - Cada material tem o SEU ponteiro de índice (active_version_id): reindexar um não derruba outro.
--  - A busca só olha material não arquivado, com versão `ready` ativa, do mesmo modelo de embedding
--    e da clínica pedida (a clínica vem sempre do pedido, nunca do vetor nem do nome do arquivo).
--  - authenticated só LÊ knowledge_sources; quem grava são as funções (permissão e módulo primeiro).
--    As tabelas de app não têm privilégio para ninguém; o worker fala por funções de public com
--    service_role (o PostgREST só expõe public).
--  - O arquivo vive no Storage privado (bucket `knowledge`), no caminho <clínica>/<uuid>.<ext>, o mesmo
--    formato do Deskcomm, conferido aqui no banco. Apagar paciente ou contato não toca o acervo.

create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------------------
-- Bucket privado do Storage (as tabelas do Storage só existem depois que o contêiner subiu:
-- sem ele a migration avisa e segue; o passo a passo de publicação sobe o contêiner antes).
-- Sem política para authenticated: só o app e o worker, com a chave de serviço, falam com ele.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'knowledge: storage.buckets ainda não existe (suba o contêiner storage e crie o bucket "knowledge" pelo insert do README.txt: a migration não roda de novo)';
  else
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('knowledge', 'knowledge', false, 20971520,
            array['application/pdf', 'text/markdown', 'text/x-markdown', 'text/plain', 'text/csv'])
    on conflict (id) do nothing;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------------
create table public.knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 2 and 120),
  -- text = texto colado (guardado como .md, o único editável); file = arquivo enviado.
  kind text not null check (kind in ('text', 'file')),
  file_name text check (char_length(file_name) between 1 and 255),
  file_ext text not null check (file_ext in ('pdf', 'md', 'csv', 'txt')),
  file_size bigint not null check (file_size between 1 and 20971520),
  blob_path text not null,
  status text not null default 'pending'
    check (status in ('pending', 'indexing', 'ready', 'failed', 'no_key', 'archived')),
  error_code text check (char_length(error_code) <= 60),
  chunks_count integer not null default 0 check (chunks_count >= 0),
  content_hash text,
  active_version_id uuid,
  -- Sem FK: sobrevivem à exclusão do usuário.
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  -- Só anda com edição de pessoa (nome, arquivo, arquivar): o worker mudar o estado não faz a tela
  -- aberta virar "tela velha" (ver app.knowledge_source_touch).
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  constraint knowledge_sources_kind_shape check (
    (kind = 'text' and file_ext = 'md' and file_name is null)
    or (kind = 'file' and file_name is not null)),
  -- <clínica>/<uuid>.<ext>, o formato inteiro (prefixo sozinho deixaria passar .., %2e e barra invertida).
  constraint knowledge_sources_blob_path_shape check (
    blob_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$'
    and split_part(blob_path, '/', 1) = organization_id::text
    and right(blob_path, char_length(file_ext) + 1) = '.' || file_ext),
  constraint knowledge_sources_archived_shape check ((archived_at is not null) = (status = 'archived')),
  unique (id, organization_id),
  unique (blob_path)
);

create table app.knowledge_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source_id uuid not null,
  -- Vetor de modelos diferentes não se compara: a busca só usa a versão do mesmo modelo.
  embedding_model text not null check (char_length(embedding_model) between 1 and 100),
  status text not null default 'building' check (status in ('building', 'ready', 'failed')),
  chunks_count integer not null default 0 check (chunks_count >= 0),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  unique (id, organization_id),
  unique (id, organization_id, source_id),
  foreign key (source_id, organization_id)
    references public.knowledge_sources (id, organization_id) on delete cascade
);

-- O ponteiro nunca aponta versão de outra fonte nem de outra clínica.
alter table public.knowledge_sources
  add constraint knowledge_sources_active_version_fkey
  foreign key (active_version_id, organization_id, id)
  references app.knowledge_versions (id, organization_id, source_id);

create table app.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  source_id uuid not null,
  version_id uuid not null,
  position integer not null check (position >= 0),
  content text not null check (char_length(content) between 1 and 20000),
  content_hash text not null,
  token_count integer not null check (token_count >= 0),
  embedding extensions.vector(1536) not null,
  created_at timestamptz not null default now(),
  unique (version_id, position),
  foreign key (version_id, organization_id, source_id)
    references app.knowledge_versions (id, organization_id, source_id) on delete cascade
);
create index knowledge_versions_source_idx on app.knowledge_versions (source_id);
create index knowledge_sources_active_version_idx on public.knowledge_sources (active_version_id)
  where active_version_id is not null;
create index knowledge_chunks_version_idx on app.knowledge_chunks (organization_id, version_id);
create index knowledge_chunks_embedding_idx
  on app.knowledge_chunks using hnsw (embedding extensions.vector_cosine_ops);

-- Telemetria de busca, SEM o texto da pergunta (decisão da 0086 do Deskcomm).
create table app.knowledge_searches (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agent_id uuid,
  job_id bigint,
  source_ids uuid[] not null default '{}',
  hits integer not null default 0 check (hits >= 0),
  top_score numeric,
  threshold numeric not null check (threshold between 0 and 1),
  created_at timestamptz not null default now(),
  foreign key (agent_id, organization_id)
    references public.ai_agents (id, organization_id) on delete set null (agent_id)
);
create index knowledge_searches_org_idx on app.knowledge_searches (organization_id, created_at desc);

comment on table public.knowledge_sources is
  'Material do acervo de conhecimento da clínica (texto colado ou arquivo). Sem escrita direta do app.';
comment on table app.knowledge_versions is 'Uma indexação de um material. A ativa é a apontada por knowledge_sources.';
comment on table app.knowledge_chunks is 'Trechos de uma versão, com o vetor. Só funções leem.';
comment on table app.knowledge_searches is 'Telemetria de busca (sem o texto da pergunta). Leitura pela 2.15.';

alter table public.ai_agent_versions
  add column knowledge_scope text not null default 'off'
    check (knowledge_scope in ('off', 'all', 'selected')),
  add column knowledge_source_ids uuid[] not null default '{}',
  add column knowledge_mode text not null default 'search'
    check (knowledge_mode in ('search', 'direct')),
  add column knowledge_threshold numeric not null default 0.40
    check (knowledge_threshold between 0 and 1);

-- Família do embedding da clínica: fixada na 1.ª indexação e só trocada por troca explícita (ER-95).
alter table public.org_settings
  add column knowledge_embedding_family text check (knowledge_embedding_family in ('openai', 'google'));

-- ---------------------------------------------------------------------------
-- Gatilhos
-- ---------------------------------------------------------------------------
create function app.knowledge_source_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.name, new.file_name, new.file_size, new.blob_path, new.archived_at)
     is distinct from (old.name, old.file_name, old.file_size, old.blob_path, old.archived_at) then
    -- clock_timestamp: duas edições na mesma transação também se distinguem.
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;
revoke all on function app.knowledge_source_touch() from public, anon, authenticated, service_role;

create trigger knowledge_sources_touch
  before update on public.knowledge_sources
  for each row execute function app.knowledge_source_touch();
create trigger zz_guard_immutable_keys
  before update on public.knowledge_sources
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'kind', 'file_ext', 'created_at', 'created_by');
create trigger zz_guard_immutable_keys
  before update on app.knowledge_versions
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'source_id', 'embedding_model', 'created_at');
create trigger zz_guard_immutable_keys
  before update on app.knowledge_searches
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'created_at');
create trigger zz_guard_immutable_keys
  before update on app.knowledge_chunks
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'source_id', 'version_id', 'position', 'created_at');

select app.enable_audit('public.knowledge_sources');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
revoke all on table public.knowledge_sources from public, anon, authenticated, service_role;
grant select on table public.knowledge_sources to authenticated, service_role;
revoke all on table app.knowledge_versions, app.knowledge_chunks, app.knowledge_searches
  from public, anon, authenticated, service_role;

alter table public.knowledge_sources enable row level security;
alter table app.knowledge_versions enable row level security;
alter table app.knowledge_chunks enable row level security;
alter table app.knowledge_searches enable row level security;

create policy knowledge_sources_select on public.knowledge_sources
  for select to authenticated
  using (app.has_permission(organization_id, 'ai_channels.agents_view')
         and app.has_module(organization_id, 'ai_agent'));

-- ---------------------------------------------------------------------------
-- Internas
-- ---------------------------------------------------------------------------
-- O caminho do arquivo: <clínica>/<uuid>.<ext>, da clínica pedida e com a extensão declarada.
create function app.knowledge_blob_ok(p_org uuid, p_path text, p_ext text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$'
    and split_part(p_path, '/', 1) = p_org::text
    and right(p_path, char_length(p_ext) + 1) = '.' || p_ext,
    false)
$$;
revoke all on function app.knowledge_blob_ok(uuid, text, text)
  from public, anon, authenticated, service_role;

-- Pede a (re)leitura do material: um job por fonte (dedup), na raia kb:<fonte>.
create function app.knowledge_enqueue(p_org uuid, p_source uuid, p_run_after timestamptz default now())
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform app.enqueue_job(p_org, 'kb_index', 'kb:' || p_source, jsonb_build_object('source_id', p_source),
                          'kb:' || p_source, p_run_after);
end;
$$;
revoke all on function app.knowledge_enqueue(uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;

-- A fonte da clínica, com a linha travada.
create function app.knowledge_lock(p_org uuid, p_id uuid)
returns public.knowledge_sources
language plpgsql
set search_path = ''
as $$
declare
  v public.knowledge_sources;
begin
  select * into v from public.knowledge_sources s
   where s.id = p_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  return v;
end;
$$;
revoke all on function app.knowledge_lock(uuid, uuid)
  from public, anon, authenticated, service_role;

-- Busca por cosseno nos trechos da versão ativa de cada fonte pedida (nula = todas as da clínica).
-- Sem limiar no banco: quem corta é o TypeScript (passa o piso −1 para ver o melhor reprovado).
create function app.knowledge_match(
  p_org uuid, p_source_ids uuid[], p_embedding extensions.vector, p_k integer, p_floor real,
  p_model text
)
returns table (chunk_id uuid, source_id uuid, source_name text, content text, similarity real)
language plpgsql
stable
-- O índice HNSW devolve só os ~40 vizinhos mais próximos de TODAS as clínicas e o filtro da clínica vem
-- depois: sem a varredura iterativa uma clínica pequena podia receber 0 resultados.
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- O índice HNSW devolve só os vizinhos mais próximos de TODAS as clínicas e o filtro da clínica vem depois:
  -- com muito dado o planner pode escolher o HNSW, e uma clínica pequena receberia poucos resultados.
  -- Sem teste: com pouco dado o planner usa o índice por clínica (ver nota de entrega).
  -- relaxed_order: o top-k pode sair um pouco fora de ordem; o ORDER BY abaixo reordena o que voltou.
  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
  return query
  select c.id, s.id, s.name, c.content,
         (1 - (c.embedding operator(extensions.<=>) p_embedding))::real
    from app.knowledge_chunks c
    join public.knowledge_sources s
      on s.id = c.source_id and s.organization_id = c.organization_id
    join app.knowledge_versions v
      on v.id = c.version_id and v.organization_id = c.organization_id
   where c.organization_id = p_org
     and s.archived_at is null
     and (p_source_ids is null or s.id = any (p_source_ids))
     and c.version_id = s.active_version_id
     and v.status = 'ready'
     and (p_model is null or v.embedding_model = p_model)
     and (1 - (c.embedding operator(extensions.<=>) p_embedding)) >= coalesce(p_floor, -1)
   order by c.embedding operator(extensions.<=>) p_embedding, c.id
   limit greatest(coalesce(p_k, 5), 0);
end;
$$;
revoke all on function app.knowledge_match(uuid, uuid[], extensions.vector, integer, real, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Funções de tela
-- ---------------------------------------------------------------------------
-- O arquivo já foi gravado no Storage (a fonte só nasce depois dele).
create function public.create_knowledge_source(
  p_org uuid, p_name text, p_kind text, p_file_name text, p_file_ext text, p_file_size bigint,
  p_blob_path text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  if p_kind is null or p_kind not in ('text', 'file') then
    raise exception using errcode = 'P0001', message = 'invalid_kind';
  end if;
  if char_length(v_name) not between 2 and 120 then
    raise exception using errcode = 'P0001', message = 'invalid_name';
  end if;
  if p_file_ext is null or p_file_ext not in ('pdf', 'md', 'csv', 'txt')
     or (p_kind = 'text' and p_file_ext <> 'md')
     or p_file_size is null or p_file_size not between 1 and 20971520
     or (p_kind = 'file' and char_length(btrim(coalesce(p_file_name, ''))) not between 1 and 255) then
    raise exception using errcode = 'P0001', message = 'invalid_file';
  end if;
  if not app.knowledge_blob_ok(p_org, p_blob_path, p_file_ext) then
    raise exception using errcode = 'P0001', message = 'invalid_path';
  end if;
  insert into public.knowledge_sources
    (organization_id, name, kind, file_name, file_ext, file_size, blob_path, created_by, updated_by)
  values (p_org, v_name, p_kind, case when p_kind = 'file' then btrim(p_file_name) end, p_file_ext,
          p_file_size, p_blob_path, auth.uid(), auth.uid())
  returning id into v_id;
  perform app.knowledge_enqueue(p_org, v_id);
  return v_id;
end;
$$;

-- Texto colado: o arquivo novo já está no Storage; devolve o caminho antigo para a rota apagar.
-- p_seen é o updated_at que a tela leu (outra pessoa editou nesse meio tempo: version_changed).
create function public.update_knowledge_text(
  p_org uuid, p_id uuid, p_blob_path text, p_file_size bigint, p_seen timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.knowledge_sources;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  v := app.knowledge_lock(p_org, p_id);
  if v.archived_at is not null then
    raise exception using errcode = 'P0001', message = 'source_archived';
  end if;
  if v.kind <> 'text' then
    raise exception using errcode = 'P0001', message = 'not_text';
  end if;
  if p_file_size is null or p_file_size not between 1 and 20971520 then
    raise exception using errcode = 'P0001', message = 'invalid_file';
  end if;
  if not app.knowledge_blob_ok(p_org, p_blob_path, 'md') then
    raise exception using errcode = 'P0001', message = 'invalid_path';
  end if;
  if p_seen is distinct from v.updated_at then
    raise exception using errcode = 'P0001', message = 'version_changed';
  end if;
  update public.knowledge_sources s
     set blob_path = p_blob_path, file_size = p_file_size, status = 'pending', error_code = null,
         updated_by = auth.uid()
   where s.id = p_id;
  perform app.knowledge_enqueue(p_org, p_id);
  return v.blob_path;
end;
$$;

create function public.rename_knowledge_source(p_org uuid, p_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.knowledge_sources;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  v := app.knowledge_lock(p_org, p_id);
  if char_length(v_name) not between 2 and 120 then
    raise exception using errcode = 'P0001', message = 'invalid_name';
  end if;
  if v_name = v.name then
    return;
  end if;
  update public.knowledge_sources s set name = v_name, updated_by = auth.uid() where s.id = p_id;
end;
$$;

-- Arquivar já arquivada não faz nada (false): sem 2.º evento no registro.
create function public.archive_knowledge_source(p_org uuid, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.knowledge_sources;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  v := app.knowledge_lock(p_org, p_id);
  if v.archived_at is not null then
    return false;
  end if;
  update public.knowledge_sources s
     set status = 'archived', archived_at = now(), updated_by = auth.uid()
   where s.id = p_id;
  return true;
end;
$$;

-- Volta como pronta se já tem índice (como o Deskcomm); sem índice, pendente. Sempre pede a releitura:
-- o worker pula quando o conteúdo e o modelo não mudaram.
create function public.restore_knowledge_source(p_org uuid, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.knowledge_sources;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  v := app.knowledge_lock(p_org, p_id);
  if v.archived_at is null then
    return false;
  end if;
  update public.knowledge_sources s
     set archived_at = null,
         status = case when s.active_version_id is not null then 'ready' else 'pending' end,
         updated_by = auth.uid()
   where s.id = p_id;
  perform app.knowledge_enqueue(p_org, p_id);
  return true;
end;
$$;

-- "Tentar de novo". Limpa o erro e enfileira; se já está lendo, o job novo espera a raia.
create function public.reindex_knowledge_source(p_org uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.knowledge_sources;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  v := app.knowledge_lock(p_org, p_id);
  if v.archived_at is not null then
    raise exception using errcode = 'P0001', message = 'source_archived';
  end if;
  update public.knowledge_sources s
     set status = case when s.status = 'indexing' then 'indexing' else 'pending' end,
         error_code = null, updated_by = auth.uid()
   where s.id = p_id;
  perform app.knowledge_enqueue(p_org, p_id);
end;
$$;

-- A lista da tela: sem o caminho do arquivo nem o hash.
create function public.knowledge_list(p_org uuid, p_archived boolean default false)
returns table (
  id uuid, name text, kind text, file_name text, file_ext text, file_size bigint, status text,
  error_code text, chunks_count integer, created_at timestamptz, updated_at timestamptz,
  archived_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  return query
    select s.id, s.name, s.kind, s.file_name, s.file_ext, s.file_size, s.status, s.error_code,
           s.chunks_count, s.created_at, s.updated_at, s.archived_at
      from public.knowledge_sources s
     where s.organization_id = p_org and (s.archived_at is not null) = coalesce(p_archived, false)
     order by s.updated_at desc, s.id;
end;
$$;

-- Prontos, a ler e com erro (só os não arquivados).
create function public.knowledge_counts(p_org uuid)
returns table (ready integer, pending integer, failed integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  return query
    select (count(*) filter (where s.status = 'ready'))::integer,
           (count(*) filter (where s.status in ('pending', 'indexing')))::integer,
           (count(*) filter (where s.status in ('failed', 'no_key')))::integer
      from public.knowledge_sources s
     where s.organization_id = p_org and s.archived_at is null;
end;
$$;

-- Os trechos da versão ativa do material, na ordem, sem o vetor (teto de 200).
create function public.knowledge_source_chunks(p_org uuid, p_id uuid)
returns table ("position" integer, content text, token_count integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  if not exists (select 1 from public.knowledge_sources s
                  where s.id = p_id and s.organization_id = p_org) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  return query
    select c.position, c.content, c.token_count
      from app.knowledge_chunks c
      join public.knowledge_sources s
        on s.id = c.source_id and s.organization_id = c.organization_id
     where s.id = p_id and s.organization_id = p_org and c.version_id = s.active_version_id
     order by c.position
     limit 200;
end;
$$;

-- "Testar busca": o que o agente acharia, em todos os materiais prontos da clínica.
create function public.knowledge_test_match(
  p_org uuid, p_embedding extensions.vector, p_k integer default 5, p_model text default null
)
returns table (source_id uuid, source_name text, content text, score real)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  if p_k is null or p_k not between 1 and 20 then
    raise exception using errcode = 'P0001', message = 'invalid_k';
  end if;
  return query
    select m.source_id, m.source_name, m.content, m.similarity
      from app.knowledge_match(p_org, null, p_embedding, p_k, -1, p_model) m;
end;
$$;

-- ---------------------------------------------------------------------------
-- Funções do worker (só service_role; a clínica é a da linha do job, nunca a do payload)
-- ---------------------------------------------------------------------------
create function public.knowledge_match(
  p_org uuid, p_source_ids uuid[], p_embedding extensions.vector, p_k integer default 5,
  p_floor real default -1, p_model text default null
)
returns table (chunk_id uuid, source_id uuid, source_name text, content text, similarity real)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return query select * from app.knowledge_match(p_org, p_source_ids, p_embedding, p_k, p_floor, p_model);
end;
$$;

-- Abre uma versão em construção. Sobras de uma tentativa que caiu no meio saem; a ativa fica.
create function public.knowledge_begin_version(p_org uuid, p_source uuid, p_model text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.knowledge_sources;
  v_id uuid;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  v := app.knowledge_lock(p_org, p_source);
  if v.archived_at is not null then
    raise exception using errcode = 'P0001', message = 'source_archived';
  end if;
  if p_model is null or btrim(p_model) = '' then
    raise exception using errcode = 'P0001', message = 'invalid_model';
  end if;
  delete from app.knowledge_versions k where k.source_id = p_source and k.status <> 'ready';
  insert into app.knowledge_versions (organization_id, source_id, embedding_model)
  values (p_org, p_source, p_model)
  returning id into v_id;
  update public.knowledge_sources s set status = 'indexing', error_code = null where s.id = p_source;
  return v_id;
end;
$$;

-- Grava um lote de trechos: [{position, content, content_hash, token_count, embedding}]. O vetor
-- tem de ter 1536 dimensões (senão o lote inteiro cai antes de gravar).
create function public.knowledge_insert_chunks(p_org uuid, p_version uuid, p_chunks jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v app.knowledge_versions;
  v_n integer;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select * into v from app.knowledge_versions k
   where k.id = p_version and k.organization_id = p_org and k.status = 'building';
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if jsonb_typeof(p_chunks) is distinct from 'array' then
    raise exception using errcode = 'P0001', message = 'invalid_chunks';
  end if;
  insert into app.knowledge_chunks
    (organization_id, source_id, version_id, position, content, content_hash, token_count, embedding)
  select p_org, v.source_id, p_version, (e ->> 'position')::integer, e ->> 'content',
         e ->> 'content_hash', (e ->> 'token_count')::integer,
         (e ->> 'embedding')::extensions.vector(1536)
    from jsonb_array_elements(p_chunks) e;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Ativa a versão: só depois de gravados TODOS os trechos (p_expected) e só se o arquivo lido ainda é
-- o atual (p_blob_path). Troca o ponteiro e apaga as outras versões da fonte. Devolve false quando o
-- arquivo mudou no meio (a versão lida é descartada e a releitura é enfileirada).
create function public.knowledge_finish_version(
  p_org uuid, p_version uuid, p_expected integer, p_content_hash text, p_blob_path text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v app.knowledge_versions;
  s public.knowledge_sources;
  v_n integer;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select * into v from app.knowledge_versions k
   where k.id = p_version and k.organization_id = p_org and k.status = 'building';
  if not found then
    raise exception using errcode = 'P0001', message = 'version_not_found';
  end if;
  s := app.knowledge_lock(p_org, v.source_id);

  if s.blob_path is distinct from p_blob_path then
    delete from app.knowledge_versions k where k.id = p_version;
    if s.archived_at is null then
      update public.knowledge_sources x
         set status = case when x.status = 'indexing' then 'pending' else x.status end
       where x.id = s.id;
      perform app.knowledge_enqueue(p_org, s.id);
    end if;
    return false;
  end if;

  select count(*) into v_n from app.knowledge_chunks c where c.version_id = p_version;
  if v_n is distinct from p_expected then
    raise exception using errcode = 'P0001', message = 'chunk_count_mismatch';
  end if;

  update app.knowledge_versions k
     set status = 'ready', ready_at = now(), chunks_count = v_n
   where k.id = p_version;
  update public.knowledge_sources x
     set active_version_id = p_version,
         status = case when x.archived_at is not null then 'archived' else 'ready' end,
         chunks_count = v_n, content_hash = p_content_hash, error_code = null
   where x.id = s.id;
  delete from app.knowledge_versions k where k.source_id = s.id and k.id <> p_version;
  return true;
end;
$$;

-- Estado que o worker marca sem versão nova (nunca 'ready': isso é o finish_version). Descarta a
-- versão em construção, deixa a ativa. p_retry_in (ex.: 1 hora, sem chave) é contado pelo banco.
-- Fonte arquivada não muda.
create function public.knowledge_mark_source(
  p_org uuid, p_source uuid, p_status text, p_error_code text default null,
  p_retry_in interval default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.knowledge_sources;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_status is null or p_status not in ('pending', 'indexing', 'failed', 'no_key') then
    raise exception using errcode = 'P0001', message = 'invalid_status';
  end if;
  v := app.knowledge_lock(p_org, p_source);
  if v.archived_at is not null then
    return;
  end if;
  if p_status <> 'indexing' then
    delete from app.knowledge_versions k where k.source_id = p_source and k.status <> 'ready';
  end if;
  update public.knowledge_sources s
     set status = p_status,
         error_code = case when p_status in ('failed', 'no_key')
                           then left(coalesce(p_error_code, p_status), 60) end
   where s.id = p_source;
  if p_retry_in is not null and not exists (
    select 1 from app.jobs j
     where j.organization_id = p_org and j.dedup_key = 'kb:' || p_source and j.status = 'queued'
  ) then
    perform app.knowledge_enqueue(p_org, p_source, now() + p_retry_in);
  end if;
end;
$$;

-- Fixa a família do embedding na 1.ª indexação e devolve a vigente: chave de outra família não troca
-- a base em silêncio (ER-95).
create function public.knowledge_pin_embedding_family(p_org uuid, p_family text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family text;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_family is null or p_family not in ('openai', 'google') then
    raise exception using errcode = 'P0001', message = 'invalid_family';
  end if;
  insert into public.org_settings as o (organization_id, knowledge_embedding_family)
  values (p_org, p_family)
  on conflict (organization_id) do update
    set knowledge_embedding_family = coalesce(o.knowledge_embedding_family, excluded.knowledge_embedding_family)
  returning o.knowledge_embedding_family into v_family;
  return v_family;
end;
$$;

-- Telemetria de uma busca (sem o texto). Agente e materiais têm de ser da clínica.
create function public.knowledge_record_search(
  p_org uuid, p_agent uuid, p_job bigint, p_source_ids uuid[], p_hits integer, p_top_score numeric,
  p_threshold numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_agent is not null and not exists (
    select 1 from public.ai_agents g where g.id = p_agent and g.organization_id = p_org
  ) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_source_ids, '{}')) as wanted(id)
     where not exists (select 1 from public.knowledge_sources k
                        where k.id = wanted.id and k.organization_id = p_org)
  ) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  insert into app.knowledge_searches
    (organization_id, agent_id, job_id, source_ids, hits, top_score, threshold)
  values (p_org, p_agent, p_job, coalesce(p_source_ids, '{}'), coalesce(p_hits, 0), p_top_score,
          p_threshold);
end;
$$;

-- O Supabase concede execute a service_role por padrão: revogado e concedido função a função.
revoke all on function public.create_knowledge_source(uuid, text, text, text, text, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.create_knowledge_source(uuid, text, text, text, text, bigint, text) to authenticated;
revoke all on function public.update_knowledge_text(uuid, uuid, text, bigint, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.update_knowledge_text(uuid, uuid, text, bigint, timestamptz) to authenticated;
revoke all on function public.rename_knowledge_source(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.rename_knowledge_source(uuid, uuid, text) to authenticated;
revoke all on function public.archive_knowledge_source(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.archive_knowledge_source(uuid, uuid) to authenticated;
revoke all on function public.restore_knowledge_source(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.restore_knowledge_source(uuid, uuid) to authenticated;
revoke all on function public.reindex_knowledge_source(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.reindex_knowledge_source(uuid, uuid) to authenticated;
revoke all on function public.knowledge_list(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_list(uuid, boolean) to authenticated;
revoke all on function public.knowledge_counts(uuid) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_counts(uuid) to authenticated;
revoke all on function public.knowledge_source_chunks(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_source_chunks(uuid, uuid) to authenticated;
revoke all on function public.knowledge_test_match(uuid, extensions.vector, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_test_match(uuid, extensions.vector, integer, text) to authenticated;
revoke all on function public.knowledge_match(uuid, uuid[], extensions.vector, integer, real, text) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_match(uuid, uuid[], extensions.vector, integer, real, text) to service_role;
revoke all on function public.knowledge_begin_version(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_begin_version(uuid, uuid, text) to service_role;
revoke all on function public.knowledge_insert_chunks(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_insert_chunks(uuid, uuid, jsonb) to service_role;
revoke all on function public.knowledge_finish_version(uuid, uuid, integer, text, text) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_finish_version(uuid, uuid, integer, text, text) to service_role;
revoke all on function public.knowledge_mark_source(uuid, uuid, text, text, interval) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_mark_source(uuid, uuid, text, text, interval) to service_role;
revoke all on function public.knowledge_pin_embedding_family(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_pin_embedding_family(uuid, text) to service_role;
revoke all on function public.knowledge_record_search(uuid, uuid, bigint, uuid[], integer, numeric, numeric) from public, anon, authenticated, service_role;
grant execute on function public.knowledge_record_search(uuid, uuid, bigint, uuid[], integer, numeric, numeric) to service_role;

-- ---------------------------------------------------------------------------
-- save_ai_agent_draft (2.9) passa a guardar as quatro colunas de conhecimento. É a função inteira,
-- copiada da migration 20261212000800 com três acréscimos: as quatro chaves em v_config, a conferência
-- dos materiais (invalid_source; ids repetidos guardados uma vez) e as colunas no UPDATE.
-- ---------------------------------------------------------------------------
create or replace function public.save_ai_agent_draft(
  p_org uuid, p_agent uuid, p_version uuid default null, p_config jsonb default null,
  p_channels uuid[] default null, p_seen timestamptz default null
)
returns table (version_id uuid, version_number integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_agent public.ai_agents;
  v public.ai_agent_versions;
  v_config jsonb;
  v_id uuid := p_version;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  v_agent := app.ai_agent_lock(p_org, p_agent);

  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into v_config
    from jsonb_each(coalesce(p_config, '{}')) e
   where e.key = any (array[
     'display_name', 'system_prompt', 'credential_id', 'provider', 'model', 'tool_ids',
     'trigger_config', 'max_steps', 'token_budget', 'cost_budget_micros',
     'history_message_window', 'history_token_window', 'handoff_keywords',
     'handoff_tool_enabled', 'handoff_legal_enabled', 'image_vision_enabled', 'split_messages',
     'split_max_chars', 'inbound_debounce_ms', 'reply_min_interval_ms',
     'knowledge_scope', 'knowledge_source_ids', 'knowledge_mode', 'knowledge_threshold']);

  if v_config ->> 'credential_id' is not null and not exists (
    select 1 from public.ai_credentials c
     where c.id = (v_config ->> 'credential_id')::uuid and c.organization_id = p_org
  ) then
    raise exception using errcode = 'P0001', message = 'credential_not_found';
  end if;
  if exists (select 1 from unnest(p_channels) as wanted(id)
              where not exists (select 1 from public.channels ch
                                 where ch.id = wanted.id and ch.organization_id = p_org)) then
    raise exception using errcode = 'P0001', message = 'channel_session_not_found';
  end if;

  -- Materiais: só da clínica e não arquivados; lista nula ou que não é lista também é recusada.
  if v_config ? 'knowledge_source_ids' then
    if jsonb_typeof(v_config -> 'knowledge_source_ids') is distinct from 'array'
       or jsonb_array_length(v_config -> 'knowledge_source_ids') > 100
       or exists (
         select 1 from jsonb_array_elements(v_config -> 'knowledge_source_ids') w(id)
          where jsonb_typeof(w.id) is distinct from 'string'
             or w.id #>> '{}' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             or not exists (select 1 from public.knowledge_sources k
                             where k.id = (w.id #>> '{}')::uuid and k.organization_id = p_org
                               and k.archived_at is null)) then
      raise exception using errcode = 'P0001', message = 'invalid_source';
    end if;
    v_config := v_config || jsonb_build_object('knowledge_source_ids', (
      select coalesce(jsonb_agg(d.id order by d.n), '[]')
        from (select w.id, min(w.n) as n
                from jsonb_array_elements_text(v_config -> 'knowledge_source_ids')
                       with ordinality as w(id, n)
               group by w.id) d));
  end if;

  if v_id is null then
    -- A tela não viu rascunho; se outra pessoa criou um, o dela não pode virar órfão.
    if exists (select 1 from public.ai_agent_versions s
                where s.agent_id = p_agent and s.status = 'draft'
                  and not app.ai_agent_version_stale(p_agent, s.version_number)) then
      raise exception using errcode = 'P0001', message = 'version_changed';
    end if;
    v_id := app.ai_agent_version_clone(
      (select s.id from public.ai_agent_versions s
        where s.agent_id = p_agent
        order by coalesce(s.id = v_agent.published_version_id, false) desc, s.version_number desc
        limit 1),
      p_agent,
      (select max(s.version_number) + 1 from public.ai_agent_versions s where s.agent_id = p_agent));
  end if;

  select * into v from public.ai_agent_versions s
   where s.id = v_id and s.agent_id = p_agent and s.status = 'draft'
     and not app.ai_agent_version_stale(p_agent, s.version_number);
  if not found then
    raise exception using errcode = 'P0001', message = 'version_invalid_state';
  end if;
  if p_version is not null and p_seen is not null and v.updated_at is distinct from p_seen then
    raise exception using errcode = 'P0001', message = 'version_changed';
  end if;
  v := jsonb_populate_record(v, v_config);
  update public.ai_agent_versions s
     set (display_name, system_prompt, credential_id, provider, model, tool_ids, trigger_config,
          max_steps, token_budget, cost_budget_micros, history_message_window,
          history_token_window, handoff_keywords, handoff_tool_enabled, handoff_legal_enabled,
          image_vision_enabled, split_messages, split_max_chars, inbound_debounce_ms,
          reply_min_interval_ms, knowledge_scope, knowledge_source_ids, knowledge_mode,
          knowledge_threshold)
       = (v.display_name, v.system_prompt, v.credential_id, v.provider, v.model, v.tool_ids,
          v.trigger_config, v.max_steps, v.token_budget, v.cost_budget_micros,
          v.history_message_window, v.history_token_window, v.handoff_keywords,
          v.handoff_tool_enabled, v.handoff_legal_enabled, v.image_vision_enabled,
          v.split_messages, v.split_max_chars, v.inbound_debounce_ms, v.reply_min_interval_ms,
          v.knowledge_scope, v.knowledge_source_ids, v.knowledge_mode, v.knowledge_threshold)
   where s.id = v_id;

  if p_channels is not null then
    delete from public.ai_agent_version_channels c where c.agent_version_id = v_id;
    insert into public.ai_agent_version_channels (organization_id, agent_version_id, channel_id)
    select distinct p_org, v_id, wanted.id from unnest(p_channels) as wanted(id);
  end if;

  return query select v.id, v.version_number;
end;
$$;
