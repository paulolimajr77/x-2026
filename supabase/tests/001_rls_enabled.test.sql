-- Garantias globais de esquema (fato de SCHEMA, não de estado):
-- toda tabela do esquema public tem RLS ligado, nenhuma view escapa da RLS,
-- e anon/authenticated não têm privilégio além do concedido de propósito.
begin;
select plan(23);

-- Tabelas de registro: volume alto e texto de paciente; somente-acréscimo para authenticated
-- (só funções do servidor gravam); não levam app.enable_audit (o texto nunca vai para o registro
-- de atividades). Lista única: o teste 15 ignora só estas.
create function pg_temp.registro_tables() returns text[] language sql immutable as $$
  select array['messages', 'channel_events', 'ai_usage']
$$;

-- 1. Nenhuma tabela de public sem RLS.
select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and not c.relrowsecurity $$,
  'toda tabela de public tem RLS ligado'
);

-- 2. View em public só com security_invoker (senão roda com o dono e fura a RLS).
select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind = 'v'
        and not exists (
          select 1 from unnest(coalesce(c.reloptions, '{}'::text[])) o
           where lower(o) in ('security_invoker=true', 'security_invoker=on', 'security_invoker=1')
        ) $$,
  'toda view de public tem security_invoker'
);

-- 3. Materialized view e foreign table não têm RLS: proibidas em public.
select is_empty(
  $$ select c.relname::text || ':' || c.relkind::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('m', 'f') $$,
  'public não tem materialized view nem foreign table'
);

-- conversation_events e channel_responsibles (2.4b): isolamento, permissão, travas, eventos e pausas no 611.
-- 4. As tabelas desta tarefa existem (os testes acima não passam "por vazio"). Os agentes de IA
--    (ai_agents, ai_agent_versions, ai_agent_version_channels) entraram na 2.9 (isolamento e permissão: 560_ai_agents, com o rascunho vigente único).
select tables_are(
  'public',
  array['organizations', 'memberships', 'org_modules', 'permission_catalog', 'roles', 'role_permissions', 'platform_admins', 'clinic_profiles', 'rooms', 'business_hours', 'org_settings', 'clinic_holidays', 'services', 'service_package_tiers', 'service_plan_terms', 'service_packs', 'service_professionals', 'service_pack_prices', 'org_payment_methods', 'clinic_appearance', 'user_profiles', 'patients', 'lead_channels', 'insurances', 'appointments', 'finance_categories', 'finance_entries', 'sales', 'agenda_blocks', 'import_jobs', 'patient_contact_logs', 'appointment_status_reasons', 'sale_adjustments', 'patient_intake_links', 'professional_schedules', 'professional_hours', 'patient_consents', 'channels', 'contacts', 'conversations', 'messages', 'channel_events', 'ai_agent_version_channels', 'ai_agent_versions', 'ai_agents', 'ai_credentials', 'ai_point_models', 'channel_pauses', 'ai_org_model_default', 'ai_usage', 'contact_patient_links', 'conversation_events', 'channel_responsibles', 'knowledge_sources', 'org_guardrail_layers'],
  'public tem exatamente as tabelas esperadas'
);

-- 5. anon: nenhum privilégio em tabela, view, matview ou foreign table de public.
select is_empty(
  $$ select c.relname::text || ':' || p.priv
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where n.nspname = 'public'
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and has_table_privilege('anon', c.oid, p.priv) $$,
  'anon não tem privilégio em relação de public'
);

-- 6. authenticated: nada além de SELECT em relação de public. Exceção deliberada:
-- INSERT/UPDATE/DELETE em roles e role_permissions (gestão de perfis pelo app; a RLS exige
-- o Administrador(a) da clínica e os gatilhos guardam dependência/restrita/protegido)
-- UPDATE em clinic_profiles (dados da clínica; a RLS exige clinic_settings.profile_edit),
-- UPDATE em clinic_appearance (aparência; a RLS exige clinic_settings.profile_edit),
-- UPDATE em business_hours (horário; hours_edit), INSERT/DELETE em clinic_holidays
-- (feriados; holidays_create / holidays_delete conforme o tipo),
-- INSERT/UPDATE/DELETE nas tabelas de serviços e INSERT/UPDATE em service_packs (pack se
-- desliga, não se apaga; a RLS exige clinic_settings.services_edit) e INSERT/UPDATE/DELETE em
-- service_professionals e service_pack_prices (quem faz o serviço e o preço; services_edit) e
-- INSERT/UPDATE em org_payment_methods (formas de pagamento; payment_methods_edit) e
-- INSERT/UPDATE em rooms (salas; rooms_edit; sala se arquiva, não se apaga) e
-- INSERT/UPDATE em user_profiles (dados da pessoa; a RLS só deixa o próprio) e
-- INSERT/UPDATE em patients, lead_channels e insurances (a RLS exige as permissões de paciente
-- ou profile_edit; nada se apaga) e
-- INSERT/UPDATE/DELETE em appointments (agenda; a RLS exige as permissões e o alcance) e
-- INSERT/UPDATE em finance_categories (finance.edit; categoria se arquiva) e
-- INSERT/UPDATE/DELETE em finance_entries (a RLS exige as permissões do financeiro ou da ficha) e
-- INSERT/UPDATE em sales (a RLS exige sales.create / sales.edit / sales.cancel; venda não se apaga) e
-- INSERT em import_jobs (registro das importações; a RLS exige system.import) e em
-- patient_contact_logs (contatos com o paciente; a RLS exige patients.edit) e
-- INSERT/UPDATE em appointment_status_reasons (motivos; clinic_settings.hours_edit; arquiva-se).
-- sale_adjustments fica só com SELECT: quem grava é public.change_sale_professional (1.10d).
-- patient_intake_links também: quem grava é public.create_intake_link e o envio pelo link (1.12);
-- o isolamento entre clínicas dela e o que o envio grava na faturação estão no teste 290.
-- ai_credentials e ai_point_models (2.6) ficam só com SELECT: quem grava são as funções de IA;
-- o isolamento entre clínicas delas está nos testes 510 e 515 (ai_org_model_default, 2.6c).
-- app.org_platform_ai_* (IA incluída, 2.6c): sem grant; o registro delas, sem nome nem endereço, no 515.
-- ai_usage (2.7) fica só com SELECT (usage_view): quem grava é ai_settle; o isolamento está no 540.
-- app.ai_model_prices, ai_reservations, ai_budget_alerts e ai_fallback_notices (2.7): sem grant.
-- app.ai_model_catalog (2.7p): catálogo global, sem dado de clínica e sem grant; RLS e privilégios no 545.
-- ai_budget_status (2.7) devolve à clínica só o aviso de queda da chave dela (teste 540).
-- app.sale_adjust_tokens (senha da troca, 1.10d) entra no teste de RLS do esquema app, sem grant.
-- app.jobs (fila, 2.8): tabela de app, sem grant; privilégios, isolamento e a regra de nunca reenviar no teste 550.
select is_empty(
  $$ select c.relname::text || ':' || p.priv
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where n.nspname = 'public'
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and has_table_privilege('authenticated', c.oid, p.priv)
        and not (c.relname in ('roles', 'role_permissions') and p.priv in ('INSERT', 'UPDATE', 'DELETE'))
        and not (c.relname = 'clinic_profiles' and p.priv = 'UPDATE')
        and not (c.relname = 'clinic_appearance' and p.priv = 'UPDATE')
        and not (c.relname = 'business_hours' and p.priv = 'UPDATE')
        and not (c.relname = 'clinic_holidays' and p.priv in ('INSERT', 'DELETE'))
        and not (c.relname in ('services', 'service_package_tiers', 'service_plan_terms')
                 and p.priv in ('INSERT', 'UPDATE', 'DELETE'))
        and not (c.relname = 'service_packs' and p.priv in ('INSERT', 'UPDATE'))
        and not (c.relname in ('service_professionals', 'service_pack_prices')
                 and p.priv in ('INSERT', 'UPDATE', 'DELETE'))
        and not (c.relname = 'appointment_status_reasons' and p.priv in ('INSERT', 'UPDATE'))
        and not (c.relname = 'rooms' and p.priv in ('INSERT', 'UPDATE'))
        and not (c.relname = 'org_payment_methods' and p.priv in ('INSERT', 'UPDATE'))
        and not (c.relname = 'user_profiles' and p.priv in ('INSERT', 'UPDATE'))
        and not (c.relname in ('patients', 'lead_channels', 'insurances')
                 and p.priv in ('INSERT', 'UPDATE'))
        and not (c.relname in ('appointments', 'agenda_blocks') and p.priv in ('INSERT', 'UPDATE', 'DELETE'))
        and not (c.relname = 'finance_categories' and p.priv in ('INSERT', 'UPDATE'))
        and not (c.relname = 'finance_entries' and p.priv in ('INSERT', 'UPDATE', 'DELETE'))
        and not (c.relname = 'sales' and p.priv in ('INSERT', 'UPDATE'))
        and not (c.relname in ('import_jobs', 'patient_contact_logs') and p.priv = 'INSERT') $$,
  'authenticated só tem SELECT em relação de public (fora a gestão de perfis, os dados da clínica, a aparência, o horário, os feriados, os serviços e os packs, as salas, as formas de pagamento, o perfil da própria pessoa e os pacientes com as suas listas, a agenda e o financeiro)'
);
select ok(
  has_table_privilege('authenticated', 'public.roles', 'INSERT, UPDATE, DELETE')
  and has_table_privilege('authenticated', 'public.role_permissions', 'INSERT, UPDATE, DELETE')
  and has_table_privilege('authenticated', 'public.roles', 'SELECT')
  and has_table_privilege('authenticated', 'public.role_permissions', 'SELECT'),
  'authenticated escreve em roles e role_permissions (a RLS decide quem)'
);
-- Toda política de escrita de roles e role_permissions exige o Administrador(a) da clínica.
select is_empty(
  $$ select tablename::text || ':' || policyname::text
       from pg_policies
      where schemaname = 'public'
        and tablename in ('roles', 'role_permissions')
        and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
        and coalesce(qual, '') || coalesce(with_check, '') not like '%app.is_clinic_admin%' $$,
  'toda política de escrita de roles e role_permissions exige o Administrador(a) da clínica'
);

-- 7. Sequências de public: anon nada; authenticated nada além de SELECT.
select is_empty(
  $$ select c.relname::text || ':' || r.rol || ':' || p.priv
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       cross join (values ('anon', 'SELECT'), ('anon', 'USAGE'), ('anon', 'UPDATE'),
                          ('authenticated', 'USAGE'), ('authenticated', 'UPDATE')) as r(rol, priv)
       cross join lateral (select r.priv) as p(priv)
      where n.nspname = 'public'
        and c.relkind = 'S'
        and has_sequence_privilege(r.rol, c.oid, p.priv) $$,
  'anon e authenticated sem privilégio indevido em sequência de public'
);

-- 8. anon não executa nenhuma função de public.
select is_empty(
  $$ select p.oid::regprocedure::text
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and has_function_privilege('anon', p.oid, 'EXECUTE') $$,
  'anon não executa função de public'
);

-- 9. Tabela nova em public não herda privilégio para anon/authenticated (default privileges).
create table public.zz_default_priv_probe (id int);
select ok(
  not has_table_privilege('anon', 'public.zz_default_priv_probe', 'SELECT')
  and not has_table_privilege('authenticated', 'public.zz_default_priv_probe', 'SELECT')
  and not has_table_privilege('authenticated', 'public.zz_default_priv_probe', 'INSERT'),
  'tabela nova em public nasce sem privilégio para anon e authenticated'
);

-- 10. Esquema app: anon não usa; authenticated usa.
select ok(
  not has_schema_privilege('anon', 'app', 'USAGE'),
  'anon não tem USAGE no esquema app'
);
select ok(
  has_schema_privilege('authenticated', 'app', 'USAGE'),
  'authenticated tem USAGE no esquema app'
);

-- 11. app.user_org_ids: anon não executa; authenticated executa.
select ok(
  not has_function_privilege('anon', 'app.user_org_ids()', 'EXECUTE'),
  'anon não executa app.user_org_ids()'
);
select ok(
  has_function_privilege('authenticated', 'app.user_org_ids()', 'EXECUTE'),
  'authenticated executa app.user_org_ids()'
);

-- 12. Toda tabela com organization_id em public tem a trava de chaves imutáveis.
select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and (c.relname = 'organizations'
             or exists (select 1 from pg_attribute a
                         where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped))
        and not exists (
          select 1 from pg_trigger t
           where t.tgrelid = c.oid
             and not t.tgisinternal
             and t.tgfoid = 'app.guard_immutable_keys()'::regprocedure
             -- fora organizations, organization_id precisa estar entre as colunas travadas
             and (c.relname = 'organizations'
                  or 'organization_id' = any (string_to_array(encode(t.tgargs, 'escape'), '\000')))
        ) $$,
  'toda tabela de clínica tem app.guard_immutable_keys travando organization_id'
);

-- 13. Toda tabela do esquema app também tem RLS ligado (defesa extra: app não é exposto).
select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app'
        and c.relkind in ('r', 'p')
        and not c.relrowsecurity $$,
  'toda tabela de app tem RLS ligado'
);

-- 14. Nenhum papel do app escreve direto em tabela do esquema app
-- (só funções security definer do dono escrevem lá).
select is_empty(
  $$ select c.relname::text || ':' || r.rol || ':' || p.priv
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       cross join unnest(array['anon', 'authenticated', 'service_role']) as r(rol)
       cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where n.nspname = 'app'
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and has_table_privilege(r.rol, c.oid, p.priv) $$,
  'anon, authenticated e service_role não escrevem em tabela de app'
);

-- 15. Toda tabela de clínica em public tem o gatilho de registro de atividades.
select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and (c.relname = 'organizations'
             or exists (select 1 from pg_attribute a
                         where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped))
        and c.relname <> all (pg_temp.registro_tables())
        and not exists (
          select 1 from pg_trigger t
           where t.tgrelid = c.oid
             and not t.tgisinternal
             and t.tgfoid = 'app.audit_row_change()'::regprocedure
        ) $$,
  'toda tabela de clínica tem o gatilho app.audit_row_change (fora as tabelas de registro)'
);

-- 16. Tabela auditada: nenhum papel do app tem TRUNCATE (truncate não passa pelo gatilho de linha).
select is_empty(
  $$ select c.relname::text || ':' || r.rol
       from pg_class c
       cross join unnest(array['anon', 'authenticated', 'service_role']) as r(rol)
      where exists (select 1 from pg_trigger t
                     where t.tgrelid = c.oid and t.tgfoid = 'app.audit_row_change()'::regprocedure)
        and has_table_privilege(r.rol, c.oid, 'TRUNCATE') $$,
  'nenhum papel do app tem TRUNCATE em tabela auditada'
);

-- 17. Tabela auditada tem o bloqueio de TRUNCATE (vale até para o dono).
select is_empty(
  $$ select c.relname::text
       from pg_class c
      where exists (select 1 from pg_trigger t
                     where t.tgrelid = c.oid and t.tgfoid = 'app.audit_row_change()'::regprocedure)
        and not exists (select 1 from pg_trigger t
                         where t.tgrelid = c.oid
                           and t.tgfoid = 'app.audit_truncate_blocked()'::regprocedure
                           and (t.tgtype & 32) <> 0) $$,  -- TRUNCATE
  'toda tabela auditada tem o gatilho de bloqueio de TRUNCATE'
);

-- 18. Tabelas de registro: authenticated não tem INSERT/UPDATE/DELETE (privilégio de tabela).
select is_empty(
  $$ select c.relname::text || ':' || p.priv
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       cross join unnest(array['INSERT','UPDATE','DELETE']) as p(priv)
      where n.nspname = 'public'
        and c.relname = any (pg_temp.registro_tables())
        and has_table_privilege('authenticated', c.oid, p.priv) $$,
  'as tabelas de registro não têm INSERT/UPDATE/DELETE para authenticated'
);

-- 19. app.channel_secrets existe e nenhum papel do app tem privilégio nela.
select ok(
  case when to_regclass('app.channel_secrets') is null then false
    else not has_table_privilege('anon', 'app.channel_secrets', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
         and not has_table_privilege('authenticated', 'app.channel_secrets', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
  end,
  'app.channel_secrets existe e anon/authenticated não têm privilégio nela'
);

select * from finish();
rollback;
