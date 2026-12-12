-- Eliminar marcação Realizada pede motivo (tarefa 1.47, PR B, decisão D5 do dono).
--
--  - public.delete_appointment(p_org, p_appointment_id, p_seen_updated_at, p_reason): apaga a
--    marcação como o usuário (security INVOKER: a RLS de delete, agenda.delete, continua
--    decidindo) e põe o motivo em app.audit_note, que o registro de atividades guarda em
--    metadata.note. Só esta função põe app.audit_note.
--  - Gatilho before delete: marcação 'done' apagada por 'authenticated' sem motivo de 5 letras
--    é recusada (reason_required), mesmo que alguém apague direto na tabela. postgres e
--    service_role (cascata da exclusão de uma clínica, scripts) passam.
--  - app.current_audit_context ganha metadata.note (partindo de 20261208001720).

create or replace function app.current_audit_context(
  out origin text,
  out request_ip inet,
  out user_agent text,
  out requested_by uuid,
  out confirmed_by uuid,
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
  v_note text := left(nullif(btrim(coalesce(current_setting('app.audit_note', true), '')), ''), 200);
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
      if v_note is not null then
        extra := jsonb_build_object('note', v_note);
      end if;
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
    if nullif(current_setting('app.audit_via', true), '') is not null then
      extra := extra || jsonb_build_object('via', left(current_setting('app.audit_via', true), 60));
    end if;
    if v_note is not null then
      extra := extra || jsonb_build_object('note', v_note);
    end if;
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
  if v_note is not null then
    extra := extra || jsonb_build_object('note', v_note);
  end if;
end;
$$;

revoke all on function app.current_audit_context() from public, anon, authenticated, service_role;

create function app.appointments_done_delete_reason()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_role text := coalesce(nullif(current_setting('role', true), 'none'), session_user::text);
begin
  if old.status = 'done' and v_role = 'authenticated'
     and char_length(btrim(coalesce(current_setting('app.audit_note', true), ''))) < 5 then
    raise exception using errcode = '23514', message = 'reason_required';
  end if;
  return old;
end;
$$;

revoke all on function app.appointments_done_delete_reason()
  from public, anon, authenticated, service_role;

-- "aa": roda antes dos outros gatilhos de exclusão (ordem alfabética).
create trigger appointments_aa_done_reason
  before delete on public.appointments
  for each row execute function app.appointments_done_delete_reason();

create function public.delete_appointment(
  p_org uuid, p_appointment_id uuid, p_seen_updated_at timestamptz, p_reason text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  perform set_config('app.audit_note', left(btrim(coalesce(p_reason, '')), 200), true);
  delete from public.appointments a
   where a.id = p_appointment_id
     and a.organization_id = p_org
     and a.updated_at = p_seen_updated_at;
  get diagnostics v_deleted = row_count;
  -- O motivo vale só para esta exclusão.
  perform set_config('app.audit_note', '', true);
  return v_deleted = 1;
end;
$$;

revoke all on function public.delete_appointment(uuid, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function public.delete_appointment(uuid, uuid, timestamptz, text) to authenticated;
