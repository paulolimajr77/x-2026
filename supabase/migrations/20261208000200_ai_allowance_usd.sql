-- Tarefa 2.6a: cota mensal de IA por clínica, em dólar (centavos de US$).
-- - Uma coluna na clínica (organizations.ai_monthly_allowance_cents).
-- - Uma função de escrita (platform_set_ai_allowance) e uma de leitura (platform_get_ai_allowance).
-- - A coluna antiga org_modules.ai_allowance_cents deixa de ser usada (pode ter valor em produção);
--   ganha comentário apontando para a coluna nova.
-- - platform_set_module continua gravando o que recebe (a tela manda o valor antigo de volta,
--   para não apagar o que já estava).

-- ---------------------------------------------------------------------------
-- Coluna na clínica: cota única, em centavos de dólar (US$), em qualquer país.
-- Zera a cada mês (fuso da clínica), não acumula; nulo = zero.
-- ---------------------------------------------------------------------------
alter table public.organizations
  add column if not exists ai_monthly_allowance_cents bigint
    check (ai_monthly_allowance_cents >= 0);

comment on column public.organizations.ai_monthly_allowance_cents is
  'Cota mensal de IA da clínica na chave da plataforma, em centavos de dólar (US$), em qualquer país; zera a cada mês (fuso da clínica), não acumula; nulo = zero.';

-- ---------------------------------------------------------------------------
-- Atualiza o comentário da coluna antiga (franquia por módulo, na moeda da clínica)
-- para apontar para a nova coluna.
-- ---------------------------------------------------------------------------
comment on column public.org_modules.ai_allowance_cents is
  'Franquia antiga do módulo, em centavos da moeda da clínica. DESCONTINUADA: a cota vale em organizations.ai_monthly_allowance_cents (centavos de US$, por clínica).';

-- ---------------------------------------------------------------------------
-- Função de escrita: só administrador da plataforma com MFA.
-- ---------------------------------------------------------------------------
create or replace function public.platform_set_ai_allowance(
  p_org uuid,
  p_cents bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();

  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;
  if p_cents is not null and p_cents < 0 then
    raise exception using errcode = '22023', message = 'invalid_allowance';
  end if;

  update public.organizations
     set ai_monthly_allowance_cents = p_cents
   where id = p_org;
end;
$$;

revoke all on function public.platform_set_ai_allowance(uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_ai_allowance(uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Função de leitura: só administrador da plataforma com MFA.
-- ---------------------------------------------------------------------------
create or replace function public.platform_get_ai_allowance(
  p_org uuid
)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();

  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  return (select o.ai_monthly_allowance_cents from public.organizations o where o.id = p_org);
end;
$$;

revoke all on function public.platform_get_ai_allowance(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_get_ai_allowance(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- platform_set_module não muda: só ganha a explicação do parâmetro antigo.
-- ---------------------------------------------------------------------------
comment on function public.platform_set_module(uuid, text, boolean, bigint) is
  'Liga ou desliga um módulo da clínica. p_allowance_cents é a franquia antiga por módulo, DESCONTINUADA (a cota vale em organizations.ai_monthly_allowance_cents); a função grava o que recebe, por isso a tela devolve o valor que já estava (nulo em módulo novo) para não o apagar.';
