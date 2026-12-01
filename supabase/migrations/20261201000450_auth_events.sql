-- Tarefa 0.7: eventos de sessão (login, logout, login_failed), contexto de auditoria preso ao
-- usuário que o servidor do app atendeu, e convenção de entity em log_event.
-- Não edita migrations antigas: as funções alteradas usam create or replace.

-- ---------------------------------------------------------------------------
-- Contexto assinado preso ao usuário.
-- O payload assinado pelo servidor do app passa a levar `sub` (id do usuário atendido).
-- Para papel que não é de confiança (authenticated, anon...), o contexto só vale se
-- sub = auth.uid(). Assim uma assinatura emitida para o usuário X, se vazar, não serve
-- para o usuário Y forjar origem, requested_by ou confirmed_by. Motivo: wrong_user.
-- Papéis de confiança (postgres, service_role, supabase_admin: workers e scripts) não têm
-- auth.uid(); para eles `sub` é opcional.
-- A checagem de usuário vem por último: os motivos anteriores (bad_signature, expired,
-- malformed, invalid_origin) continuam com a mesma precedência.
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
  v_sub uuid;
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
    v_sub := (v_decoded ->> 'sub')::uuid;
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

  -- Contexto preso ao usuário: fora dos papéis de confiança, sub tem de ser o usuário da
  -- sessão. Sem sub, ou sem usuário na sessão, também é recusado.
  if not app.is_trusted_db_role() then
    if v_sub is null or auth.uid() is null or v_sub <> auth.uid() then
      return jsonb_build_object('status', 'rejected', 'reason', 'wrong_user');
    end if;
  end if;

  return jsonb_build_object('status', 'ok', 'ctx', v_decoded);
end;
$$;

revoke all on function app.audit_verified_context(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Convenção de entity em log_event: '<esquema>.<tabela>' (igual ao gatilho de linha).
-- Sem ponto, ganha o prefixo 'public.' ('patients' -> 'public.patients').
-- ---------------------------------------------------------------------------
create or replace function app.normalize_audit_entity(p_entity text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when p_entity is null then null
           when strpos(p_entity, '.') > 0 then p_entity
           else 'public.' || p_entity
         end
$$;

revoke all on function app.normalize_audit_entity(text) from public, anon, authenticated, service_role;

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
    p_org, coalesce(p_actor_user_id, auth.uid()), v_ctx.origin, p_action,
    app.normalize_audit_entity(p_entity), p_entity_id,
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
-- Eventos de sessão. Só o servidor do app (service_role) chama, depois de tentar o login
-- no Supabase Auth: o navegador nunca chama (nem authenticated, nem anon).
--   p_action   login | logout | login_failed
--   p_email    e-mail digitado (opcional). NUNCA gravado em claro: vai só o sha256 do
--              e-mail em minúsculas (metadata.email_sha256), para investigar tentativas.
--   p_metadata só estas chaves são aproveitadas (o resto é descartado):
--              ip (vira metadata.client_ip_unverified, se for IP válido),
--              user_agent (coluna user_agent, até 200), provider (password | google).
--   p_user_id  usuário da sessão (login/logout com sessão conhecida). Sem ele, o usuário
--              é procurado pelo e-mail.
-- Linhas: uma por clínica em que o usuário tem vínculo ATIVO (organization_id dela, ator =
-- o usuário). Usuário sem clínica ativa: uma linha da plataforma (organization_id nulo)
-- com o ator. Usuário desconhecido: uma linha da plataforma sem ator.
-- login_failed nunca tem ator (quem errou a senha não provou ser o usuário): o usuário
-- alvo vai em metadata.target_user_id. Repetição colapsa: se já existe login_failed da
-- mesma clínica com o mesmo email_sha256 nos últimos 5 minutos, não grava outra linha
-- (impede encher o registro com tentativas em série).
-- Origem sempre 'ui' (é o usuário tentando entrar pela tela). Entity 'auth.session'.
-- ---------------------------------------------------------------------------
create or replace function public.log_auth_event(
  p_action text,
  p_email text,
  p_metadata jsonb,
  p_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_email_hash text;
  v_ip inet;
  v_ua text;
  v_meta jsonb := '{}';
  v_orgs uuid[];
  v_org uuid;
begin
  if p_action is null or p_action not in ('login', 'logout', 'login_failed') then
    raise exception using errcode = '22023', message = 'invalid_action';
  end if;
  if length(coalesce(p_email, '')) > 320
     or pg_column_size(coalesce(p_metadata, '{}')) > 8192
     or (p_metadata is not null and jsonb_typeof(p_metadata) <> 'object') then
    raise exception using errcode = '22023', message = 'invalid_event';
  end if;

  -- Usuário: o id da sessão (se existir de fato) ou o dono do e-mail.
  if p_user_id is not null then
    select u.id into v_user from auth.users u where u.id = p_user_id and u.deleted_at is null;
  elsif nullif(btrim(p_email), '') is not null then
    select u.id into v_user
      from auth.users u
     where lower(u.email) = lower(btrim(p_email))
       and u.deleted_at is null
     order by u.created_at
     limit 1;
  end if;

  if nullif(btrim(p_email), '') is not null then
    v_email_hash := encode(extensions.digest(lower(btrim(p_email)), 'sha256'), 'hex');
    v_meta := v_meta || jsonb_build_object('email_sha256', v_email_hash);
  end if;

  begin
    v_ip := nullif(btrim(p_metadata ->> 'ip'), '')::inet;
  exception when others then
    v_ip := null;
  end;
  if v_ip is not null then
    v_meta := v_meta || jsonb_build_object('client_ip_unverified', host(v_ip));
  end if;
  v_ua := left(nullif(p_metadata ->> 'user_agent', ''), 200);
  if (p_metadata ->> 'provider') in ('password', 'google') then
    v_meta := v_meta || jsonb_build_object('provider', p_metadata ->> 'provider');
  end if;

  if v_user is not null then
    select array_agg(m.organization_id order by m.created_at, m.organization_id)
      into v_orgs
      from public.memberships m
     where m.user_id = v_user
       and m.status = 'active';
  end if;

  if v_orgs is null or cardinality(v_orgs) = 0 then
    v_orgs := array[null::uuid];
  end if;

  if p_action = 'login_failed' and v_user is not null then
    v_meta := v_meta || jsonb_build_object('target_user_id', v_user);
  end if;

  -- Tentativas simultâneas do mesmo e-mail se enfileiram: o colapso vale também entre elas.
  if p_action = 'login_failed' and v_email_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_email_hash, 0));
  end if;

  foreach v_org in array v_orgs loop
    if p_action = 'login_failed' and v_email_hash is not null and exists (
      select 1 from app.audit_log l
       where l.action = 'login_failed'
         and (case when v_org is null then l.organization_id is null else l.organization_id = v_org end)
         and l.metadata ->> 'email_sha256' = v_email_hash
         and l.occurred_at > now() - interval '5 minutes'
    ) then
      continue;
    end if;
    insert into app.audit_log (
      organization_id, actor_user_id, origin, action, entity, entity_id,
      request_ip, user_agent, metadata
    ) values (
      v_org, case when p_action = 'login_failed' then null else v_user end,
      'ui', p_action, 'auth.session', null,
      null, v_ua, v_meta
    );
  end loop;
end;
$$;

revoke all on function public.log_auth_event(text, text, jsonb, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.log_auth_event(text, text, jsonb, uuid) to service_role;

-- Apoia o colapso de login_failed (busca por hash do e-mail e janela de tempo).
create index if not exists audit_log_login_failed_email_idx
  on app.audit_log ((metadata ->> 'email_sha256'), occurred_at desc)
  where action = 'login_failed';
