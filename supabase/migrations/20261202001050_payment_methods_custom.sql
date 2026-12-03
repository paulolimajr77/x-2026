-- Formas de pagamento próprias e nome editável (tarefa 1.4b).
--
--  - org_payment_methods.name: nulo = nome padrão do país. Forma própria (chave
--    custom_<16 hex>) sempre tem nome. Nome não se repete na clínica (sem contar maiúsculas).
--  - accepted passa a ter padrão true: gravar só o nome de uma forma do país não mexe na chave
--    liga/desliga (sem linha = aceita).
--  - Gatilho: quem age por sessão precisa de clinic_settings.payment_methods_edit NA clínica da
--    linha ANTES de o país ser lido.
--  - app.is_org_payment_method: validação usada por vendas e lançamentos (1.19, 1.21).
--  - Nada se apaga: continua sem privilégio e sem política de delete.
--  - Não há regra nova entre linhas além do nome único, garantido pelo próprio índice.

alter table public.org_payment_methods
  add column name text
    constraint org_payment_methods_name_format
    check (name is null or (name = btrim(name) and char_length(name) between 1 and 40));

alter table public.org_payment_methods
  add constraint org_payment_methods_custom_needs_name
  check (method_key !~ '^custom_' or name is not null);

alter table public.org_payment_methods
  alter column accepted set default true;

create unique index org_payment_methods_name_unique
  on public.org_payment_methods (organization_id, lower(name))
  where name is not null;

comment on table public.org_payment_methods is
  'Formas de pagamento da clínica: as do país que ela desligou ou renomeou e as próprias. Forma do país sem linha = aceita.';

create or replace function app.guard_payment_method()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_country text;
begin
  -- Quem age por sessão precisa poder gravar esta linha. A conferência vem ANTES de ler o país:
  -- o gatilho roda antes do WITH CHECK da RLS e, sem ela, o erro revelaria dado da clínica.
  if auth.uid() is not null
     and not app.has_permission(new.organization_id, 'clinic_settings.payment_methods_edit') then
    raise exception using errcode = '42501', message = 'insufficient_privilege';
  end if;

  select o.country into v_country from public.organizations o where o.id = new.organization_id;
  if v_country is null
     or not (new.method_key ~ '^custom_[0-9a-f]{16}$'
             or new.method_key = any (app.country_payment_methods(v_country))) then
    raise exception using errcode = '22023', message = 'invalid_payment_method';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function app.guard_payment_method() from public, anon, authenticated, service_role;

-- Chave do país da clínica, ou forma própria DAQUELA clínica (ligada ou não). Roda com os
-- direitos de quem chama (security invoker): pela RLS, quem não é da clínica recebe falso.
create or replace function app.is_org_payment_method(p_org uuid, p_key text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
      from public.organizations o
     where o.id = p_org
       and (p_key = any (app.country_payment_methods(o.country))
            or (p_key ~ '^custom_[0-9a-f]{16}$'
                and exists (select 1 from public.org_payment_methods m
                             where m.organization_id = o.id and m.method_key = p_key)))
  )
$$;

revoke all on function app.is_org_payment_method(uuid, text) from public, anon, authenticated, service_role;
grant execute on function app.is_org_payment_method(uuid, text) to authenticated, service_role;
