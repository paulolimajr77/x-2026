-- Financeiro › autoria do lançamento (tarefa 1.21b).
--
--  - finance_entries ganha created_origin, paid_by e paid_origin (created_by já existe).
--  - Quem escreve esses campos é o gatilho, a partir de quem está logado e do contexto de
--    auditoria; o que a sessão do app mandar é ignorado.
--  - public.member_names: nome de quem é ou foi membro da clínica, inclusive inativo.

-- A lista é a mesma do registro de atividades; o check roda com os direitos de quem grava.
grant execute on function app.is_audit_origin(text) to authenticated, service_role;

alter table public.finance_entries
  add column created_origin text
    constraint finance_entries_created_origin
    check (created_origin is null or app.is_audit_origin(created_origin)),
  add column paid_by uuid,
  add column paid_origin text
    constraint finance_entries_paid_origin
    check (paid_origin is null or app.is_audit_origin(paid_origin));

-- Origem e quem confirmou, do contexto da escrita atual. security definer porque o gatilho roda
-- como quem grava; devolve só o contexto da própria chamada.
create or replace function app.write_actor(out origin text, out confirmed_by uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  select c.origin, c.confirmed_by into origin, confirmed_by from app.current_audit_context() c;
end;
$$;

revoke all on function app.write_actor() from public, anon, authenticated, service_role;
grant execute on function app.write_actor() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Retroativo, antes de o gatilho novo existir: o que o registro de atividades souber. Sem o
-- gatilho de antes da escrita, para não mexer em updated_at.
-- ---------------------------------------------------------------------------
alter table public.finance_entries disable trigger finance_entries_before_write;

update public.finance_entries e
   set created_origin = coalesce(
         (select l.origin from app.audit_log l
           where l.organization_id = e.organization_id and l.entity = 'public.finance_entries'
             and l.entity_id = e.id::text and l.action = 'insert'
           order by l.id limit 1),
         'ui');

update public.finance_entries e
   set (paid_by, paid_origin) = (
         select coalesce(l.actor_user_id, l.confirmed_by), l.origin from app.audit_log l
          where l.organization_id = e.organization_id and l.entity = 'public.finance_entries'
            and l.entity_id = e.id::text and l.after ->> 'status' = 'paid'
            and (l.action = 'insert' or (l.action = 'update' and 'status' = any (l.changed_fields)))
          order by l.id desc limit 1)
 where e.status = 'paid';

alter table public.finance_entries enable trigger finance_entries_before_write;

-- ---------------------------------------------------------------------------
-- O gatilho de sempre (1.21), agora com a autoria.
-- ---------------------------------------------------------------------------
create or replace function app.finance_entries_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_category_chosen boolean := tg_op = 'INSERT';
  v_session boolean := current_user in ('anon', 'authenticated');
  v_actor record;
begin
  if tg_op = 'UPDATE' then
    v_category_chosen := new.category_id is distinct from old.category_id;
  end if;
  -- Categoria arquivada não se escolhe mais; quem já está nela fica. Só a sessão do app: o que o
  -- próprio banco cria (atendimento, venda) não falha porque a clínica arquivou a padrão.
  if v_category_chosen and v_session
     and exists (select 1 from public.finance_categories c
                  where c.id = new.category_id and c.organization_id = new.organization_id
                    and c.archived_at is not null) then
    raise exception using errcode = '23514', message = 'category_archived';
  end if;

  select * into v_actor from app.write_actor();

  if tg_op = 'INSERT' then
    if v_session and new.appointment_id is not null then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
    if auth.uid() is not null then
      new.created_by := auth.uid();
      new.created_at := now();
      new.updated_at := now();
    elsif v_actor.origin = 'assistant' then
      new.created_by := v_actor.confirmed_by;
    end if;
    new.created_origin := v_actor.origin;
    -- Lançamento que já nasce pago (venda à vista): quem lançou é quem recebeu.
    if new.status = 'paid' then
      new.paid_by := coalesce(auth.uid(), v_actor.confirmed_by);
      new.paid_origin := v_actor.origin;
    else
      new.paid_by := null;
      new.paid_origin := null;
    end if;
  else
    -- Todo update avança updated_at, até dois na mesma transação: quem edita manda o valor que
    -- viu e não grava por cima de outra mudança (inclusive de um pagamento).
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
    if v_session then
      new.created_origin := old.created_origin;
      new.paid_by := old.paid_by;
      new.paid_origin := old.paid_origin;
    end if;
    if new.status = 'paid' and old.status <> 'paid' then
      new.paid_by := coalesce(auth.uid(), v_actor.confirmed_by);
      new.paid_origin := v_actor.origin;
    elsif new.status <> 'paid' and old.status = 'paid' then
      new.paid_by := null;
      new.paid_origin := null;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function app.finance_entries_before_write() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Nomes de quem aparece na autoria. O org_directory (1.8) lista todos; aqui só os pedidos, com a
-- situação, e quem não é membro ativo da clínica recebe vazio.
-- ---------------------------------------------------------------------------
create or replace function public.member_names(p_org uuid, p_user_ids uuid[])
returns table (user_id uuid, name text, active boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id,
         case when m.status = 'invited' then split_part(u.email::text, '@', 1)
              else coalesce(
                nullif(btrim(p.preferred_name), ''),
                nullif(btrim(p.full_name), ''),
                nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                split_part(u.email::text, '@', 1))
         end,
         m.status = 'active'
    from public.memberships m
    join auth.users u on u.id = m.user_id
    left join public.user_profiles p on p.user_id = m.user_id
   where m.organization_id = p_org
     and p_org in (select app.user_org_ids())
     and m.user_id = any (p_user_ids)
$$;

revoke all on function public.member_names(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.member_names(uuid, uuid[]) to authenticated;
