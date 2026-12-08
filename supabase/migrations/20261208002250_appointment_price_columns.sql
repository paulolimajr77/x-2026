-- Tarefa 1.32c: o preço do atendimento não sai mais da tabela pela API.
-- Antes, quem via o atendimento pela RLS lia price_cents, price_note, price_changed_by e
-- price_changed_at, mesmo sem permissão de ver valores (a tela escondia, a API entregava).
-- Agora a sessão lê da tabela só as colunas sem valor (igual a public.sales em
-- 20261208001760_security_fixes.sql) e o preço vem de public.appointment_prices, só para quem
-- tem "ver valores" (finance.view ou patients.finance_view) e só do que a agenda lhe mostra.
-- Escrita (insert, update, delete) e as políticas não mudam.
--
-- Conferido antes do revoke: as funções que rodam como quem chama e tocam em
-- public.appointments (create_appointment, set_appointment_status, move_appointment_to_sale,
-- archive_patient_cancelling, register_sale, agenda_day_counts) leem só colunas sem valor
-- (no WHERE, no SELECT e sem RETURNING); nenhuma view ou política lê o preço. Nada a recriar.
-- Coluna nova em public.appointments precisa entrar no grant abaixo.

-- ---------------------------------------------------------------------------
-- Preço do atendimento pela função
-- ---------------------------------------------------------------------------
create or replace function public.appointment_prices(p_org uuid, p_ids uuid[])
returns table (id uuid, price_cents bigint, price_note text, price_changed_by uuid,
               price_changed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or p_ids is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'finance.view')
             or app.has_permission(p_org, 'patients.finance_view')) then
    return;
  end if;
  -- Mesma condição da política appointments_select_viewer (inclusive "só os meus").
  return query
    select a.id, a.price_cents::bigint, a.price_note, a.price_changed_by, a.price_changed_at
      from public.appointments a
     where a.organization_id = p_org
       and a.id = any (p_ids)
       and (app.permission_scope(p_org, 'agenda.view') = 'team'
            or (app.permission_scope(p_org, 'agenda.view') = 'own'
                and a.professional_user_id = auth.uid()));
end;
$$;

revoke all on function public.appointment_prices(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.appointment_prices(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- A sessão lê da tabela só as colunas sem valor
-- ---------------------------------------------------------------------------
revoke select on table public.appointments from anon, authenticated;
grant select (
  id, organization_id, patient_id, service_id, room_id, professional_user_id, starts_at,
  duration_min, ends_at, status, status_reason, status_changed_at, status_changed_by,
  charge_kind, sale_id, sales_owner_user_id, notes, created_by, created_at, updated_at,
  client_request_id, status_changed_origin, status_reason_id
) on public.appointments to authenticated;
