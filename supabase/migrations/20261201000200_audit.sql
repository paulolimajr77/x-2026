-- Registro de atividades (auditoria) somente-acréscimo.
-- Escrita registrada por gatilho no banco; leitura sensível registrada pelo app (public.log_event).
-- Ninguém altera, apaga ou esvazia o registro: nem authenticated, nem service_role, nem postgres.
-- Os únicos escritores são funções security definer do dono (postgres).
--
-- Contexto (quem pediu, origem, ip): duas fontes.
--  1) Servidor do app -> PostgREST: cabeçalhos x-audit-context (base64url de um JSON) e
--     x-audit-signature (hex de HMAC-SHA256 do x-audit-context com um segredo que só o
--     servidor do app e o banco conhecem). Só vale com assinatura correta e dentro da validade.
--  2) Scripts SQL, workers e testes (postgres/service_role sem cabeçalho válido):
--     app.set_audit_context(...), que grava set_config('app.audit_*', ..., true).
-- Usuário comum (authenticated/anon) sem assinatura válida: origem forçada para 'ui' e
-- requested_by/confirmed_by nulos. Ele não forja o contexto, nem por cabeçalho nem por set_config.

-- ---------------------------------------------------------------------------
-- Segredo compartilhado com o servidor do app (mesmo valor de AUDIT_CONTEXT_SECRET).
-- Uma linha só. Ninguém do app lê; só código security definer do dono.
-- Local: o supabase/seed.sql grava um valor FALSO de desenvolvimento.
-- Produção (VPS): o dono grava fora do git, como postgres, por exemplo:
--   insert into app.audit_secret (id, secret) values (true, '<valor de AUDIT_CONTEXT_SECRET>')
--   on conflict (id) do update set secret = excluded.secret, updated_at = now();
-- Sem linha aqui, nenhuma assinatura vale (falha fechada: tudo do app vira 'ui').
-- ---------------------------------------------------------------------------
create table app.audit_secret (
  id boolean primary key default true check (id),
  secret text not null check (length(secret) >= 32),
  updated_at timestamptz not null default now()
);

comment on table app.audit_secret is
  'Segredo HMAC do contexto de auditoria. Uma linha. Valor real só na VPS, fora do git.';

alter table app.audit_secret enable row level security;
revoke all on table app.audit_secret from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Colunas redigidas: valor gravado como '[redigido]' em before/after (o nome da coluna
-- continua em changed_fields). Vale para qualquer tabela auditada.
-- ---------------------------------------------------------------------------
create table app.audit_redacted_columns (
  column_name text primary key check (column_name ~ '^[a-z_][a-z0-9_]*$')
);

comment on table app.audit_redacted_columns is
  'Nomes de coluna cujo valor nunca vai para o registro de atividades.';

alter table app.audit_redacted_columns enable row level security;
revoke all on table app.audit_redacted_columns from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- O registro
-- ---------------------------------------------------------------------------
create table app.audit_log (
  id bigint generated always as identity primary key,
  -- Sem FK de propósito: o registro sobrevive à exclusão da clínica. Nulo = evento da plataforma.
  organization_id uuid,
  occurred_at timestamptz not null default now(),
  actor_user_id uuid,
  origin text not null
    check (origin in ('ui', 'ai_agent', 'assistant', 'api', 'automation', 'system', 'support')),
  action text not null
    check (action in ('insert', 'update', 'delete', 'read', 'login', 'logout', 'login_failed', 'export', 'print')),
  entity text not null,
  entity_id text,
  patient_id uuid,
  before jsonb,
  after jsonb,
  changed_fields text[],
  request_ip inet,
  user_agent text,
  requested_by uuid,
  confirmed_by uuid,
  metadata jsonb not null default '{}'
);

comment on table app.audit_log is
  'Registro de atividades somente-acréscimo. organization_id nulo = evento da plataforma.';

create index audit_log_org_occurred_idx on app.audit_log (organization_id, occurred_at desc);
create index audit_log_org_patient_occurred_idx on app.audit_log (organization_id, patient_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Somente-acréscimo: vale para todos, inclusive o dono. Código próprio P0L03.
-- ---------------------------------------------------------------------------
create or replace function app.audit_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0L03', message = 'audit_log_append_only';
end;
$$;

revoke all on function app.audit_log_append_only() from public, anon, authenticated, service_role;

-- Por linha (pedido do desenho) e por comando (pega também update/delete que não acham linha).
create trigger audit_log_immutable
  before update or delete on app.audit_log
  for each row execute function app.audit_log_append_only();

create trigger audit_log_immutable_statement
  before update or delete on app.audit_log
  for each statement execute function app.audit_log_append_only();

create trigger audit_log_no_truncate
  before truncate on app.audit_log
  for each statement execute function app.audit_log_append_only();

-- ---------------------------------------------------------------------------
-- Privilégios e RLS do registro
-- ---------------------------------------------------------------------------
revoke all on table app.audit_log from public, anon, authenticated, service_role;
grant select on table app.audit_log to authenticated, service_role;

alter table app.audit_log enable row level security;

-- Até a tarefa 0.5 ninguém do app lê o registro. A 0.5 troca esta política por
-- has_permission(organization_id, 'system.audit_view'). Linha com organization_id nulo
-- (plataforma) nunca é visível para usuário de clínica.
create policy audit_log_select_denied_until_permissions
  on app.audit_log
  for select
  to authenticated
  using (false);

-- ---------------------------------------------------------------------------
-- Origens válidas
-- ---------------------------------------------------------------------------
create or replace function app.is_audit_origin(p_origin text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_origin in ('ui', 'ai_agent', 'assistant', 'api', 'automation', 'system', 'support')
$$;

revoke all on function app.is_audit_origin(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Contexto pelo caminho SQL (scripts, workers, testes). Vale só na transação.
-- ---------------------------------------------------------------------------
create or replace function app.set_audit_context(
  p_origin text,
  p_ip inet,
  p_user_agent text,
  p_requested_by uuid default null,
  p_confirmed_by uuid default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not coalesce(app.is_audit_origin(p_origin), false) then
    raise exception using errcode = '22023', message = 'invalid_audit_origin';
  end if;
  perform set_config('app.audit_origin', p_origin, true);
  perform set_config('app.audit_ip', coalesce(host(p_ip), ''), true);
  perform set_config('app.audit_user_agent', coalesce(p_user_agent, ''), true);
  perform set_config('app.audit_requested_by', coalesce(p_requested_by::text, ''), true);
  perform set_config('app.audit_confirmed_by', coalesce(p_confirmed_by::text, ''), true);
end;
$$;

revoke all on function app.set_audit_context(text, inet, text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app.set_audit_context(text, inet, text, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Contexto assinado vindo do servidor do app.
--   sem x-audit-context          -> nulo
--   aceito                       -> {"status":"ok","ctx":{...}}
--   recusado                     -> {"status":"rejected","reason":"<motivo>"}
-- Motivos: missing_signature, no_secret, bad_signature, malformed, expired, invalid_origin.
-- Nunca lança erro: cabeçalho ruim só faz o contexto ser ignorado (e marcado no registro).
-- Só é chamada de dentro de funções security definer (lê app.audit_secret).
-- ---------------------------------------------------------------------------
create or replace function app.audit_verified_context(p_headers jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_ctx text := p_headers ->> 'x-audit-context';
  v_sig text := lower(p_headers ->> 'x-audit-signature');
  v_secret text;
  v_expected text;
  v_decoded jsonb;
  v_exp numeric;
  v_now numeric := extract(epoch from now());
begin
  if v_ctx is null then
    return null;
  end if;
  if v_sig is null then
    return jsonb_build_object('status', 'rejected', 'reason', 'missing_signature');
  end if;
  if length(v_ctx) > 8192 then
    return jsonb_build_object('status', 'rejected', 'reason', 'malformed');
  end if;

  select s.secret into v_secret from app.audit_secret s where s.id;
  if v_secret is null then
    return jsonb_build_object('status', 'rejected', 'reason', 'no_secret');
  end if;

  v_expected := encode(extensions.hmac(v_ctx, v_secret, 'sha256'), 'hex');
  -- Comparação resistente a tempo: compara o HMAC dos dois valores, não os valores.
  if extensions.hmac(v_expected, v_secret, 'sha256') <> extensions.hmac(v_sig, v_secret, 'sha256') then
    return jsonb_build_object('status', 'rejected', 'reason', 'bad_signature');
  end if;

  begin
    v_decoded := convert_from(
      decode(rpad(translate(v_ctx, '-_', '+/'), ((length(v_ctx) + 3) / 4) * 4, '='), 'base64'),
      'utf8'
    )::jsonb;
    if jsonb_typeof(v_decoded) <> 'object' then
      return jsonb_build_object('status', 'rejected', 'reason', 'malformed');
    end if;
    v_exp := (v_decoded ->> 'exp')::numeric;
    -- Campos tipados: se algum não converter, o contexto inteiro é descartado.
    perform (v_decoded ->> 'ip')::inet,
            (v_decoded ->> 'requestedBy')::uuid,
            (v_decoded ->> 'confirmedBy')::uuid;
  exception when others then
    return jsonb_build_object('status', 'rejected', 'reason', 'malformed');
  end;

  if v_exp is null then
    return jsonb_build_object('status', 'rejected', 'reason', 'malformed');
  end if;
  -- Validade: não pode ter passado, nem estar a mais de 5 minutos no futuro.
  if v_exp < v_now or v_exp > v_now + 300 then
    return jsonb_build_object('status', 'rejected', 'reason', 'expired');
  end if;

  if not coalesce(app.is_audit_origin(v_decoded ->> 'origin'), false) then
    return jsonb_build_object('status', 'rejected', 'reason', 'invalid_origin');
  end if;

  return jsonb_build_object('status', 'ok', 'ctx', v_decoded);
end;
$$;

revoke all on function app.audit_verified_context(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Contexto efetivo da escrita atual.
-- ---------------------------------------------------------------------------
create or replace function app.current_audit_context(
  out origin text,
  out request_ip inet,
  out user_agent text,
  out requested_by uuid,
  out confirmed_by uuid,
  -- Vai para audit_log.metadata: marca de contexto recusado e IP não verificado.
  out extra jsonb
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_headers jsonb;
  v_check jsonb;
  v_signed jsonb;
  v_role text;
  v_client_ip inet;
begin
  extra := '{}';
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    if jsonb_typeof(v_headers) <> 'object' then
      v_headers := null;
    end if;
  exception when others then
    v_headers := null;
  end;

  -- 1) Contexto assinado pelo servidor do app.
  if v_headers is not null then
    v_check := app.audit_verified_context(v_headers);
    if v_check ->> 'status' = 'ok' then
      v_signed := v_check -> 'ctx';
      origin := v_signed ->> 'origin';
      request_ip := (v_signed ->> 'ip')::inet;
      user_agent := left(v_signed ->> 'userAgent', 512);
      requested_by := (v_signed ->> 'requestedBy')::uuid;
      confirmed_by := (v_signed ->> 'confirmedBy')::uuid;
      return;
    elsif v_check ->> 'status' = 'rejected' then
      -- Cabeçalho presente mas recusado: não vale, mas fica marcado (para investigar).
      extra := jsonb_build_object('audit_context', 'rejected', 'audit_context_reason', v_check ->> 'reason');
    end if;
  end if;

  -- Papel de quem chamou. Dentro de security definer, current_user é o dono; o GUC role
  -- continua sendo o papel da sessão (o PostgREST usa set local role).
  v_role := coalesce(nullif(current_setting('role', true), 'none'), session_user::text);

  -- 2) Papéis de confiança (scripts, workers, testes): contexto de set_audit_context.
  if v_role in ('postgres', 'service_role', 'supabase_admin') then
    origin := coalesce(nullif(current_setting('app.audit_origin', true), ''), 'system');
    begin
      request_ip := nullif(current_setting('app.audit_ip', true), '')::inet;
      requested_by := nullif(current_setting('app.audit_requested_by', true), '')::uuid;
      confirmed_by := nullif(current_setting('app.audit_confirmed_by', true), '')::uuid;
    exception when others then
      request_ip := null;
      requested_by := null;
      confirmed_by := null;
    end;
    user_agent := left(nullif(current_setting('app.audit_user_agent', true), ''), 512);
    return;
  end if;

  -- 3) Qualquer outro papel (authenticated, anon...): origem ui. O IP de x-forwarded-for
  -- não é verificado (o cliente pode mentir): vai para metadata.client_ip_unverified, nunca
  -- para request_ip. O user agent é só informativo.
  origin := 'ui';
  begin
    v_client_ip := nullif(btrim(split_part(v_headers ->> 'x-forwarded-for', ',', 1)), '')::inet;
  exception when others then
    v_client_ip := null;
  end;
  if v_client_ip is not null then
    extra := extra || jsonb_build_object('client_ip_unverified', host(v_client_ip));
  end if;
  user_agent := left(v_headers ->> 'user-agent', 512);
end;
$$;

revoke all on function app.current_audit_context() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Troca o valor das colunas redigidas por '[redigido]'.
-- ---------------------------------------------------------------------------
create or replace function app.audit_redact(p_row jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_col text;
  v_row jsonb := p_row;
begin
  if v_row is null then
    return null;
  end if;
  for v_col in select r.column_name from app.audit_redacted_columns r loop
    if v_row ? v_col then
      v_row := jsonb_set(v_row, array[v_col], to_jsonb('[redigido]'::text));
    end if;
  end loop;
  return v_row;
end;
$$;

revoke all on function app.audit_redact(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Gatilho de linha. AFTER (vê a linha final, depois das guardas zz_ dos BEFORE).
-- Nome sem zz_: zz_ é só para guardas BEFORE.
-- ---------------------------------------------------------------------------
create or replace function app.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_src jsonb;
  v_changed text[];
  v_org uuid;
  v_patient uuid;
  v_ctx record;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_old := to_jsonb(old);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_new := to_jsonb(new);
  end if;

  if tg_op = 'UPDATE' then
    if v_old = v_new then
      return null; -- update que não muda nada não é registrado
    end if;
    select array_agg(k order by k) into v_changed
      from jsonb_object_keys(v_new) as k
     where (v_new -> k) is distinct from (v_old -> k);
  end if;

  v_src := coalesce(v_new, v_old);

  -- Clínica da linha: em organizations é o próprio id.
  if tg_table_schema = 'public' and tg_table_name = 'organizations' then
    v_org := (v_src ->> 'id')::uuid;
  elsif v_src ? 'organization_id' then
    v_org := (v_src ->> 'organization_id')::uuid;
  end if;

  if tg_table_schema = 'public' and tg_table_name = 'patients' then
    v_patient := (v_src ->> 'id')::uuid;
  elsif v_src ? 'patient_id' then
    v_patient := (v_src ->> 'patient_id')::uuid;
  end if;

  select * into v_ctx from app.current_audit_context();

  insert into app.audit_log (
    organization_id, actor_user_id, origin, action, entity, entity_id, patient_id,
    before, after, changed_fields, request_ip, user_agent, requested_by, confirmed_by, metadata
  ) values (
    v_org, auth.uid(), v_ctx.origin, lower(tg_op), tg_table_schema || '.' || tg_table_name,
    v_src ->> 'id', -- tabela sem coluna id (chave composta) fica com entity_id nulo
    v_patient,
    app.audit_redact(v_old), app.audit_redact(v_new), v_changed,
    v_ctx.request_ip, v_ctx.user_agent, v_ctx.requested_by, v_ctx.confirmed_by, v_ctx.extra
  );

  return null;
end;
$$;

revoke all on function app.audit_row_change() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- TRUNCATE não dispara gatilho de linha: em tabela auditada ele apagaria tudo sem
-- registro. Bloqueado para todos, inclusive o dono. Código próprio P0L04.
-- ---------------------------------------------------------------------------
create or replace function app.audit_truncate_blocked()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0L04', message = 'audit_truncate_blocked';
end;
$$;

revoke all on function app.audit_truncate_blocked() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Liga o registro numa tabela. Toda migration de tabela com dado de clínica chama:
--   select app.enable_audit('public.<tabela>');
-- Idempotente. Recusa tabelas do esquema app (o registro e o segredo não se auditam).
-- Também tira TRUNCATE dos papéis do app e liga o bloqueio de TRUNCATE.
-- ---------------------------------------------------------------------------
create or replace function app.enable_audit(p_table regclass)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_schema text;
begin
  select n.nspname into v_schema
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.oid = p_table;
  if v_schema = 'app' then
    raise exception using errcode = '22023', message = 'audit_not_allowed_on_app_schema';
  end if;
  execute format('drop trigger if exists audit_row_change on %s', p_table);
  execute format(
    'create trigger audit_row_change after insert or update or delete on %s '
    'for each row execute function app.audit_row_change()',
    p_table
  );
  execute format('revoke truncate on %s from public, anon, authenticated, service_role', p_table);
  execute format('drop trigger if exists audit_truncate_blocked on %s', p_table);
  execute format(
    'create trigger audit_truncate_blocked before truncate on %s '
    'for each statement execute function app.audit_truncate_blocked()',
    p_table
  );
end;
$$;

revoke all on function app.enable_audit(regclass) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Evento avulso (leitura sensível, login, exportação, impressão).
-- Interna: só service_role (servidor do app; falha de login sem sessão na tarefa 0.7)
-- com ator explícito. O app com sessão de usuário usa public.log_event.
-- ---------------------------------------------------------------------------
create or replace function app.log_event(
  p_org uuid,
  p_action text,
  p_entity text,
  p_entity_id text,
  p_patient_id uuid,
  p_metadata jsonb,
  p_actor_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ctx record;
begin
  select * into v_ctx from app.current_audit_context();
  insert into app.audit_log (
    organization_id, actor_user_id, origin, action, entity, entity_id, patient_id,
    request_ip, user_agent, requested_by, confirmed_by, metadata
  ) values (
    p_org, coalesce(p_actor_user_id, auth.uid()), v_ctx.origin, p_action, p_entity, p_entity_id,
    p_patient_id, v_ctx.request_ip, v_ctx.user_agent, v_ctx.requested_by, v_ctx.confirmed_by,
    -- As chaves de marca são do banco: as que vierem do chamador são descartadas.
    (coalesce(p_metadata, '{}') - 'audit_context' - 'audit_context_reason' - 'client_ip_unverified')
      || v_ctx.extra
  );
end;
$$;

revoke all on function app.log_event(uuid, text, text, text, uuid, jsonb, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app.log_event(uuid, text, text, text, uuid, jsonb, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Wrapper para o app com sessão de usuário: exige vínculo ativo na clínica e o ator
-- é sempre auth.uid() (o cliente não forja o ator). Só ações de leitura/saída:
-- escrita é registrada pelo gatilho, nunca declarada pelo cliente.
-- ---------------------------------------------------------------------------
create or replace function public.log_event(
  p_org uuid,
  p_action text,
  p_entity text,
  p_entity_id text,
  p_patient_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_action is null or p_action not in ('read', 'export', 'print') then
    raise exception using errcode = '22023', message = 'invalid_action';
  end if;
  if auth.uid() is null or p_org is null or p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'not_member';
  end if;
  if p_entity is null or length(p_entity) = 0 or length(p_entity) > 100
     or length(coalesce(p_entity_id, '')) > 200
     or pg_column_size(coalesce(p_metadata, '{}')) > 8192 then
    raise exception using errcode = '22023', message = 'invalid_event';
  end if;
  perform app.log_event(p_org, p_action, p_entity, p_entity_id, p_patient_id, p_metadata, auth.uid());
end;
$$;

revoke all on function public.log_event(uuid, text, text, text, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.log_event(uuid, text, text, text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Tabelas desta fundação com registro ligado.
-- ---------------------------------------------------------------------------
select app.enable_audit('public.organizations');
select app.enable_audit('public.memberships');
