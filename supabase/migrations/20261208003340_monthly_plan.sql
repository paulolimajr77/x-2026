-- Tarefa 1.42-a: o plano mensal é fechado no banco, como o pacote (só ao criar a venda).
--
-- Origem da função recriada (copiada da versão vigente, ramo do pacote intacto):
--  - app.sales_check_pack: 20261208002350_service_price_only.sql:56 (nome e gatilho mantidos)
-- A numeração: o plano reservava 003100; a última da main é 003330, então esta é a 003340.
--
-- Regra do plano (security invoker: as durações lidas são as que a RLS de quem vende deixa ver):
--  - o serviço vende plano e a duração (plan_months) é uma das cadastradas (plan_term_mismatch);
--    a mensalidade de 1 mês dá o valor cheio, por isso ela também precisa existir;
--  - valor cheio = mensalidade de 1 mês x meses; total = mensalidade da duração x meses;
--    desconto = cheio - total; valor da sessão = total / sessões, para baixo (plan_price_mismatch);
--  - início do período obrigatório e fim = início + meses - 1 dia (plan_period_mismatch);
--  - sessões entre vezes por semana x semanas completas e x semanas arredondadas para cima
--    (plan_quantity_mismatch). O app conta os dias da semana escolhidos que caem no período, que
--    sempre fica dentro dessa faixa.
-- Só no insert: o "Ajustar venda" (update) continua como era.

create or replace function app.sales_check_pack()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_pack public.service_packs;
  v_per_week integer;
  v_monthly bigint;
  v_term bigint;
  v_days integer;
  v_full bigint;
  v_total bigint;
begin
  if new.kind = 'plan' then
    if new.service_pack_id is not null then
      raise exception using errcode = '23514', message = 'pack_mismatch';
    end if;
    select s.plan_sessions_per_week into v_per_week
      from public.services s
     where s.id = new.service_id and s.organization_id = new.organization_id and s.sells_plan;
    select t.monthly_price_cents into v_term
      from public.service_plan_terms t
     where t.service_id = new.service_id and t.organization_id = new.organization_id
       and t.months = new.plan_months;
    select t.monthly_price_cents into v_monthly
      from public.service_plan_terms t
     where t.service_id = new.service_id and t.organization_id = new.organization_id
       and t.months = 1;
    if v_per_week is null or v_term is null or v_monthly is null or new.plan_months is null then
      raise exception using errcode = '23514', message = 'plan_term_mismatch';
    end if;
    v_full := v_monthly * new.plan_months;
    v_total := v_term * new.plan_months;
    if new.full_price_cents <> v_full or new.total_cents <> v_total
       or new.discount_cents <> v_full - v_total
       or new.unit_price_cents is distinct from new.total_cents / new.quantity then
      raise exception using errcode = '23514', message = 'plan_price_mismatch';
    end if;
    if new.period_start is null
       or new.period_end is distinct from
          ((new.period_start + pg_catalog.make_interval(months => new.plan_months))::date - 1) then
      raise exception using errcode = '23514', message = 'plan_period_mismatch';
    end if;
    v_days := new.period_end - new.period_start + 1;
    if new.quantity < v_per_week * (v_days / 7)
       or new.quantity > v_per_week * ((v_days + 6) / 7) then
      raise exception using errcode = '23514', message = 'plan_quantity_mismatch';
    end if;
    return new;
  end if;

  if new.kind <> 'package' then
    if new.service_pack_id is not null then
      raise exception using errcode = '23514', message = 'pack_mismatch';
    end if;
    return new;
  end if;
  if new.service_pack_id is null then
    raise exception using errcode = '23514', message = 'pack_required';
  end if;
  select p.* into v_pack
    from public.service_packs p
   where p.id = new.service_pack_id and p.organization_id = new.organization_id
     and p.service_id = new.service_id and p.active;
  if not found or v_pack.sessions <> new.quantity then
    raise exception using errcode = '23514', message = 'pack_mismatch';
  end if;
  if new.total_cents <> v_pack.total_cents or new.discount_cents <> 0
     or new.unit_price_cents is distinct from new.total_cents / new.quantity then
    raise exception using errcode = '23514', message = 'pack_price_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function app.sales_check_pack() from public, anon, authenticated, service_role;
