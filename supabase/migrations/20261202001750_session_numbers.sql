-- Número da sessão do pacote (tarefa 1.14b): "Pacote 2 de 5" na agenda e no painel.
--
--  - A conta é da VENDA: entre os atendimentos da mesma venda (sale_id) com charge_kind =
--    'package' e status <> 'cancelled', ordenados por starts_at, created_at, id, começando em 1.
--    O total é sales.quantity. Desmarcado não conta nem recebe número; Falta conta. Remarcar
--    reordena, e a conta usa TODOS os atendimentos da venda, não só os do período na tela.
--  - Quem lê: vínculo ativo na clínica e agenda.view. O alcance de agenda.view decide QUAIS
--    atendimentos voltam: "só os meus" recebe só os do próprio profissional — o NÚMERO continua
--    contando as sessões dos colegas da mesma venda.
--  - Além da agenda, precisa de sales.view OU patients.packages_view OU agenda.create (a mesma
--    exigência de sale_balances); sem nenhuma, volta vazio, sem erro.
--  - Id de outra clínica ou de atendimento que não é de pacote: sem linha. Mais de 1000 ids:
--    too_many_ids.
--
-- security definer porque quem vê a agenda nem sempre lê vendas: antes de qualquer leitura
-- confere clínica, vínculo e permissões, e sempre filtra organization_id.
create or replace function public.session_numbers(p_org uuid, p_appointment_ids uuid[])
returns table (appointment_id uuid, session_number integer, session_total integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if p_appointment_ids is not null and cardinality(p_appointment_ids) > 1000 then
    raise exception using errcode = '22023', message = 'too_many_ids';
  end if;

  if not (app.has_permission(p_org, 'sales.view')
          or app.has_permission(p_org, 'patients.packages_view')
          or app.has_permission(p_org, 'agenda.create')) then
    return;
  end if;

  v_scope := app.permission_scope(p_org, 'agenda.view');

  return query
    with mine as (
      select a.id, a.sale_id
        from public.appointments a
       where a.organization_id = p_org
         and a.id = any (p_appointment_ids)
         and a.charge_kind = 'package'
         and a.sale_id is not null
         and (v_scope = 'team' or a.professional_user_id = auth.uid())
    ),
    ranked as (
      select a.id,
             row_number() over (
               partition by a.sale_id
               order by a.starts_at, a.created_at, a.id) as n,
             s.quantity
        from public.appointments a
        join public.sales s
          on s.id = a.sale_id and s.organization_id = p_org
       where a.organization_id = p_org
         and a.charge_kind = 'package'
         and a.status <> 'cancelled'
         and a.sale_id in (select m.sale_id from mine m)
    )
    select r.id, r.n::integer, r.quantity
      from ranked r
     where r.id in (select m.id from mine m)
     order by r.n, r.id;
end;
$$;

comment on function public.session_numbers(uuid, uuid[]) is
  'Número e total das sessões de um pacote por atendimento; conta todas as sessões da venda.';

revoke all on function public.session_numbers(uuid, uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.session_numbers(uuid, uuid[]) to authenticated;
