-- Tarefa 1.32-E: falha de login sem encher o registro de atividades (achado 26-D da auditoria
-- de 07/12). Antes, cada senha errada podia virar uma linha login_failed (o log_auth_event só
-- colapsava repetições do mesmo e-mail em 5 minutos): quem tenta muitos e-mails enchia o
-- registro somente-acréscimo.
--
-- Agora o servidor pergunta antes a public.auth_failure_note(sha256 do e-mail):
--  - 1ª falha do e-mail numa janela de 15 minutos: vira linha (true);
--  - as outras da janela só somam no contador (false);
--  - teto global: com 200 janelas abertas na última hora, e-mail que não é de conta não vira
--    linha; no lugar, UMA linha login_failed_flood por hora, sem e-mail nem hash. A 1ª falha da
--    janela contra conta que EXISTE continua virando linha: um ataque com e-mails inventados não
--    esconde o ataque a uma conta de verdade (achado da revisão de segurança, 07/12). Essas linhas
--    são limitadas pelo número de contas (uma por conta a cada 15 min).
-- A tela não muda com nada disto (mesma resposta): consultar a conta aqui não revela que ela
-- existe. O e-mail nunca é gravado: só o sha256.
-- app.auth_failure_buckets não tem organization_id: é de antes do login (não há clínica) e
-- nenhum membro lê; só service_role, pela função. Contadores com mais de 30 dias saem na própria
-- função (mesma limpeza de app.email_requests).

create table app.auth_failure_buckets (
  id bigint generated always as identity primary key,
  email_sha256 text not null check (email_sha256 ~ '^[0-9a-f]{64}$'),
  window_start timestamptz not null default now(),
  attempts integer not null default 1 check (attempts >= 1)
);
create index auth_failure_buckets_email_idx on app.auth_failure_buckets (email_sha256, window_start desc);
create index auth_failure_buckets_window_idx on app.auth_failure_buckets (window_start);
revoke all on table app.auth_failure_buckets from public, anon, authenticated, service_role;
alter table app.auth_failure_buckets enable row level security;

comment on table app.auth_failure_buckets is
  'Contador de falhas de login por e-mail (só sha256), janela de 15 min. Sem organization_id: '
  'é de antes do login. Só public.auth_failure_note (service_role) lê e grava.';

-- Ação nova no registro: excesso de falhas de login na plataforma.
alter table app.audit_log drop constraint audit_log_action_check;
alter table app.audit_log add constraint audit_log_action_check
  check (action in ('insert', 'update', 'delete', 'read', 'login', 'logout', 'login_failed',
                    'export', 'print', 'password_reset_requested', 'password_changed',
                    'invite_accepted', 'session_ended', 'login_failed_flood'));

create or replace function public.auth_failure_note(p_email_sha256 text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bucket bigint;
  v_open integer;
begin
  if p_email_sha256 is null or p_email_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;

  -- Tentativas simultâneas do mesmo e-mail se enfileiram (a janela não abre duas vezes).
  perform pg_advisory_xact_lock(hashtextextended('auth_failure:' || p_email_sha256, 0));

  delete from app.auth_failure_buckets where window_start < now() - interval '30 days';

  select b.id into v_bucket
    from app.auth_failure_buckets b
   where b.email_sha256 = p_email_sha256
     and b.window_start > now() - interval '15 minutes'
   order by b.window_start desc
   limit 1;

  if v_bucket is not null then
    update app.auth_failure_buckets set attempts = attempts + 1 where id = v_bucket;
    return false;
  end if;

  -- Janela nova deste e-mail. Conta as janelas abertas na última hora (todos os e-mails).
  select count(*)::int into v_open
    from app.auth_failure_buckets b
   where b.window_start > now() - interval '1 hour';

  insert into app.auth_failure_buckets (email_sha256) values (p_email_sha256);

  if v_open < 200 then
    return true;
  end if;

  -- Acima do teto, conta que existe continua registrada (só aqui a tabela de contas é lida).
  if exists (
    select 1 from auth.users u
     where u.deleted_at is null
       and u.email is not null
       and encode(extensions.digest(lower(btrim(u.email)), 'sha256'), 'hex') = p_email_sha256
  ) then
    return true;
  end if;

  -- Acima do teto: uma linha de excesso por hora, sem e-mail nem hash.
  perform pg_advisory_xact_lock(hashtextextended('auth_failure:flood', 0));
  if not exists (
    select 1 from app.audit_log l
     where l.action = 'login_failed_flood'
       and l.organization_id is null
       and l.occurred_at > now() - interval '1 hour'
  ) then
    insert into app.audit_log (
      organization_id, actor_user_id, origin, action, entity, entity_id,
      request_ip, user_agent, metadata
    ) values (
      null, null, 'ui', 'login_failed_flood', 'auth.session', null,
      null, null, jsonb_build_object('threshold_per_hour', 200)
    );
  end if;
  return false;
end;
$$;

revoke all on function public.auth_failure_note(text) from public, anon, authenticated, service_role;
grant execute on function public.auth_failure_note(text) to service_role;
