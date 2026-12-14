-- Tarefa 2.6c: várias chaves por provedor (nome), padrão da clínica, IA incluída por clínica
-- (só a plataforma escreve) e "minhas chaves primeiro". Duas clínicas, A e B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(134);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('a5150000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-515-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active'),
  ('b5150000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-515-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30, 'active');
update public.organizations set ai_monthly_allowance_cents = 1234
 where id = 'a5150000-0000-4000-8000-00000000000a';
select app.seed_default_roles(id) from public.organizations where slug like 'teste-515-%';
-- 2.7: a IA incluída só aceita modelo com preço.
insert into app.ai_model_prices (provider, model, input_micros_per_mtok, output_micros_per_mtok)
select p, m, 1, 1
  from unnest(array['anthropic', 'openai', 'google', 'openrouter', 'deepseek', 'custom']) p
 cross join unnest(array['m', 'modelo-a', 'modelo-b', 'modelo-c', 'modelo-d', 'modelo-i',
                         'modelo-teste', 'text-embedding-teste', 'whisper-teste']) m
    on conflict do nothing;

-- A: ai_agent e ai_records ligados, internal_assistant desligado. B: ai_agent ligado.
insert into public.org_modules (organization_id, module_key, enabled) values
  ('a5150000-0000-4000-8000-00000000000a', 'ai_agent', true),
  ('a5150000-0000-4000-8000-00000000000a', 'ai_records', true),
  ('a5150000-0000-4000-8000-00000000000a', 'internal_assistant', false),
  ('b5150000-0000-4000-8000-00000000000b', 'ai_agent', true);

-- 01 admin A · 02 só agents_view A · 03 agents_edit A · 04 sem nada A · 05 admin B · 06 plataforma.
insert into auth.users (id, email)
select ('51500000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste515.local'
  from unnest(array['01','02','03','04','05','06']) as n;
insert into public.platform_admins (user_id, reason)
  values ('51500000-0000-4000-8000-000000000006', 'teste 515');
insert into public.roles (id, organization_id, name) values
  ('c5150000-0000-4000-8000-000000000002', 'a5150000-0000-4000-8000-00000000000a', 'Vê agentes'),
  ('c5150000-0000-4000-8000-000000000003', 'a5150000-0000-4000-8000-00000000000a', 'Edita agentes'),
  ('c5150000-0000-4000-8000-000000000004', 'a5150000-0000-4000-8000-00000000000a', 'Sem');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c5150000-0000-4000-8000-000000000002', 'a5150000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c5150000-0000-4000-8000-000000000003', 'a5150000-0000-4000-8000-00000000000a', 'ai_channels.agents_view', null, null),
  ('c5150000-0000-4000-8000-000000000003', 'a5150000-0000-4000-8000-00000000000a', 'ai_channels.agents_edit', null, null),
  ('c5150000-0000-4000-8000-000000000004', 'a5150000-0000-4000-8000-00000000000a', 'patients.view', 'team', null);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org::uuid, ('51500000-0000-4000-8000-0000000000' || v.u)::uuid, 'administrative', 'active', r.id
  from (values
    ('a5150000-0000-4000-8000-00000000000a', '01', null),
    ('a5150000-0000-4000-8000-00000000000a', '02', 'Vê agentes'),
    ('a5150000-0000-4000-8000-00000000000a', '03', 'Edita agentes'),
    ('a5150000-0000-4000-8000-00000000000a', '04', 'Sem'),
    ('b5150000-0000-4000-8000-00000000000b', '05', null)
  ) as v(org, u, role)
  join public.roles r on r.organization_id = v.org::uuid
   and case when v.role is null then r.is_protected else r.name = v.role end;

create function pg_temp.act_as(p_user text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '51500000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', p_aal)::text, true)
$$;
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5150000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5150000-0000-4000-8000-00000000000b'::uuid
$$;
-- Uma célula de texto; erro vira texto (cada asserção falha sozinha em vez de abortar o arquivo).
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
-- 'ok' ou 'SQLSTATE mensagem'.
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create function pg_temp.cid(p_org uuid, p_label text) returns uuid
language plpgsql security definer as $$
declare
  v uuid;
begin
  execute 'select id from public.ai_credentials where organization_id = $1 and label = $2'
    into v using p_org, p_label;
  return v;
exception when others then
  return null;
end;
$$;
-- Ids fixos das chaves incluídas: 1 e 2 são de A, 9 é de B.
create function pg_temp.inc(p_n int) returns uuid language sql immutable as $$
  select ('e5150000-0000-4000-8000-00000000000' || p_n)::uuid
$$;
create function pg_temp.save(p_org uuid, p_label text, p_cipher text, p_provider text default 'openai',
  p_id uuid default null) returns text language sql as $$
  select pg_temp.code(format('select public.save_ai_credential(%L, %L, %L, %L, %L, %L, null, true)',
    p_org, p_id, p_label, p_provider, p_cipher, case when p_cipher is null then null else 'abcd' end))
$$;
create function pg_temp.psave(p_org uuid, p_id uuid, p_label text, p_cipher text,
  p_provider text default 'openai', p_url text default null) returns text language sql as $$
  select pg_temp.code(format('select public.platform_save_ai_credential(%L, %L, %L, %L, %L, %L, %L)',
    p_org, p_id, p_label, p_provider, p_cipher, case when p_cipher is null then null else 'plat' end, p_url))
$$;
create function pg_temp.choose(p_org uuid, p_point text, p_cred uuid, p_model text)
returns text language sql as $$
  select pg_temp.code(format('select public.platform_set_ai_choice(%L, %L, %L, %L)',
    p_org, p_point, p_cred, p_model))
$$;
create function pg_temp.dflt(p_org uuid, p_cred uuid, p_model text) returns text language sql as $$
  select pg_temp.code(format('select public.set_ai_default_model(%L, %L, %L)', p_org, p_cred, p_model))
$$;
create function pg_temp.point(p_org uuid, p_point text, p_cred uuid, p_model text)
returns text language sql as $$
  select pg_temp.code(format('select public.set_ai_point_model(%L, %L, %L, %L)',
    p_org, p_point, p_cred, p_model))
$$;
-- Usos de uma chave, em ordem alfabética.
create function pg_temp.uses(p_org uuid, p_cred uuid) returns text language sql as $$
  select pg_temp.val(format(
    'select string_agg(u.use, %L order by u.use) from public.ai_credential_uses(%L) u where u.credential_id = %L',
    ',', p_org, p_cred))
$$;
-- 'mensagem|detalhe' da recusa (detalhe: usos separados por vírgula, em ordem alfabética).
create function pg_temp.refusal(p_sql text) returns text language plpgsql as $$
declare
  d text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics d = pg_exception_detail;
  return sqlerrm || '|' || coalesce(
    (select string_agg(x, ',' order by x) from unnest(string_to_array(d, ',')) x), '');
end;
$$;
-- Candidatos: source|origin|provider|model|base_url|cifrado|enabled|validated, por ';'.
create function pg_temp.cfg(p_org uuid, p_point text) returns text language sql as $$
  select pg_temp.val(format($q$
    select string_agg(concat_ws('|', coalesce(source, '-'), coalesce(origin, '-'),
             coalesce(provider, '-'), coalesce(model, '-'), coalesce(base_url, '-'),
             coalesce(api_key_ciphertext, '-'), enabled, validated), ';' order by source, origin)
      from public.ai_config_for_call(%L, %L) $q$, p_org, p_point))
$$;
create function pg_temp.cfg_status(p_org uuid, p_point text) returns text language sql as $$
  select pg_temp.val(format($q$
    select string_agg(status || '|' || coalesce(api_key_ciphertext, '-'), ';')
      from public.ai_config_for_call(%L, %L) $q$, p_org, p_point))
$$;
grant execute on function pg_temp.act_as(text, text), pg_temp.svc(), pg_temp.a(), pg_temp.b(),
  pg_temp.val(text), pg_temp.code(text), pg_temp.cid(uuid, text), pg_temp.inc(int),
  pg_temp.save(uuid, text, text, text, uuid), pg_temp.psave(uuid, uuid, text, text, text, text),
  pg_temp.choose(uuid, text, uuid, text), pg_temp.dflt(uuid, uuid, text),
  pg_temp.point(uuid, text, uuid, text), pg_temp.uses(uuid, uuid), pg_temp.refusal(text),
  pg_temp.cfg(uuid, text), pg_temp.cfg_status(uuid, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Esquema, travas e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_class
    where oid in (to_regclass('public.ai_org_model_default'), to_regclass('app.org_platform_ai_credentials'),
                  to_regclass('app.org_platform_ai_choices'))
      and relrowsecurity $$), '3', 'as 3 tabelas novas existem com RLS ligada');
select is(pg_temp.val($$ select count(*)::text from pg_trigger t
    where t.tgrelid in (to_regclass('public.ai_org_model_default'), to_regclass('app.org_platform_ai_credentials'),
                        to_regclass('app.org_platform_ai_choices'))
      and t.tgname = 'zz_guard_immutable_keys' $$), '3', 'as 3 tabelas novas têm zz_guard_immutable_keys');
select is(pg_temp.val($$ select count(*)::text from pg_trigger t
    where t.tgrelid = to_regclass('public.ai_org_model_default')
      and t.tgfoid = 'app.audit_row_change()'::regprocedure $$), '1', 'padrão da clínica é auditado');
select is(pg_temp.val($$ select string_agg(r, ',' order by r) from unnest(array['authenticated', 'service_role']) r
   where has_table_privilege(r, 'public.ai_org_model_default', 'SELECT')
     and not has_table_privilege(r, 'public.ai_org_model_default', 'INSERT, UPDATE, DELETE, TRUNCATE')
     and not has_table_privilege('anon', 'public.ai_org_model_default', 'SELECT, INSERT, UPDATE, DELETE') $$),
  'authenticated,service_role', 'padrão da clínica: só SELECT; anon nada');
select is(pg_temp.val($$ select count(*)::text
    from unnest(array['app.org_platform_ai_credentials', 'app.org_platform_ai_choices']) t
    cross join unnest(array['anon', 'authenticated', 'service_role']) r
   where has_table_privilege(r, t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  '0', 'ninguém do app tem privilégio nas tabelas da IA incluída');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.save_ai_credential(uuid,uuid,text,text,text,text,text,boolean)',
      'public.set_ai_credential_enabled(uuid,uuid,boolean)',
      'public.delete_ai_credential(uuid,uuid)',
      'public.ai_credential_uses(uuid)',
      'public.record_ai_credential_test(uuid,uuid,text,text[])',
      'public.set_ai_own_keys_first(uuid,boolean)',
      'public.allow_ai_key_test(uuid)',
      'public.set_ai_default_model(uuid,uuid,text)',
      'public.set_ai_point_model(uuid,text,uuid,text)',
      'public.reset_ai_point_model(uuid,text)',
      'public.ai_point_overview(uuid)',
      'public.ai_selectable_credentials(uuid)',
      'public.ai_included_overview(uuid)',
      'public.platform_save_ai_credential(uuid,uuid,text,text,text,text,text)',
      'public.platform_set_ai_credential_enabled(uuid,uuid,boolean)',
      'public.platform_delete_ai_credential(uuid,uuid)',
      'public.platform_record_ai_test(uuid,uuid,text,text[])',
      'public.platform_set_ai_choice(uuid,text,uuid,text,boolean)',
      'public.platform_ai_credentials_of(uuid)',
      'public.platform_ai_choices_of(uuid)',
      'public.platform_ai_clinics()']) f
   where not coalesce((select p.prosecdef
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções de tela existem, são security definer, com authenticated e sem anon');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.ai_credential_secret(uuid,uuid)',
      'public.platform_ai_credential_secret(uuid,uuid)',
      'public.ai_config_for_call(uuid,text)']) f
   where not coalesce((select has_function_privilege('service_role', p.oid, 'EXECUTE')
           and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções que devolvem texto cifrado: só service_role');
select is(pg_temp.val($$ select string_agg(x, ',') from unnest(array[
      to_regclass('app.platform_ai_credentials')::text,
      to_regclass('app.platform_ai_point_defaults')::text,
      to_regprocedure('public.platform_get_ai_settings()')::text,
      to_regprocedure('public.platform_set_ai_credential(text,text,text,text)')::text,
      to_regprocedure('public.platform_delete_ai_credential(text)')::text,
      to_regprocedure('public.platform_get_ai_point_defaults()')::text,
      to_regprocedure('public.platform_set_ai_point_default(text,text,text)')::text,
      to_regprocedure('public.platform_ai_credential_secret(text)')::text]) x
   where x is not null $$), null, 'as tabelas e funções da chave global não existem mais');
select is(pg_temp.val($$ select string_agg(proname, ',') from (
    select proname from pg_proc where pronamespace = 'public'::regnamespace
      and proname in ('save_ai_credential', 'set_ai_credential_enabled', 'delete_ai_credential',
        'record_ai_credential_test', 'set_ai_point_model', 'ai_point_overview', 'ai_credential_secret',
        'platform_delete_ai_credential', 'platform_ai_credential_secret', 'ai_config_for_call')
    group by proname having count(*) > 1) t $$), null, 'nenhuma versão antiga sobrou por sobrecarga');
select is(pg_temp.val($$ select concat_ws('|', data_type, is_nullable, column_default)
    from information_schema.columns where table_schema = 'public' and table_name = 'organizations'
     and column_name = 'ai_own_keys_first' $$), 'boolean|NO|false', 'ai_own_keys_first: padrão desligado');
select is(pg_temp.val($$ select has_column_privilege('authenticated', 'public.organizations',
    'ai_own_keys_first', 'UPDATE')::text $$), 'false', 'authenticated não tem UPDATE na coluna');

-- ---------------------------------------------------------------------------
-- IA incluída: só a plataforma (com MFA) escreve e lê
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01', 'aal2');
select is(substr(pg_temp.code(c), 1, 5) || '|' || substr(pg_temp.code(c), 7), '42501|platform_admin_required',
    'admin da clínica, na própria clínica, é recusado: ' || label)
  from (values
    ('platform_save_ai_credential', $$ select public.platform_save_ai_credential(pg_temp.a(), pg_temp.inc(1), 'x', 'openai', 'v1.aaa.bbb.X', 'abcd', null) $$),
    ('platform_set_ai_credential_enabled', $$ select public.platform_set_ai_credential_enabled(pg_temp.a(), pg_temp.inc(1), false) $$),
    ('platform_delete_ai_credential', $$ select public.platform_delete_ai_credential(pg_temp.a(), pg_temp.inc(1)) $$),
    ('platform_record_ai_test', $$ select public.platform_record_ai_test(pg_temp.a(), pg_temp.inc(1), 'ok', '{}') $$),
    ('platform_set_ai_choice', $$ select public.platform_set_ai_choice(pg_temp.a(), null, pg_temp.inc(1), 'm') $$),
    ('platform_ai_credentials_of', $$ select * from public.platform_ai_credentials_of(pg_temp.a()) $$),
    ('platform_ai_choices_of', $$ select * from public.platform_ai_choices_of(pg_temp.a()) $$),
    ('platform_ai_clinics', $$ select * from public.platform_ai_clinics() $$)
  ) as v(label, c);
select pg_temp.act_as('06', 'aal1');
select is(substr(pg_temp.psave(pg_temp.a(), pg_temp.inc(1), 'Incluída', 'v1.aaa.bbb.X'), 7),
  'platform_admin_required', 'administrador da plataforma sem MFA não grava');

select pg_temp.act_as('06', 'aal2');
select is(substr(pg_temp.psave(pg_temp.a(), pg_temp.inc(1), 'Incluída', null), 7), 'key_required',
  'chave incluída nova exige a chave');
select is(pg_temp.psave(pg_temp.a(), pg_temp.inc(1), 'Incluída', 'v1.aaa.bbb.CIFRADO-INC1'), 'ok',
  'plataforma grava a IA incluída de A');
select is(pg_temp.psave(pg_temp.a(), pg_temp.inc(2), 'Própria', 'v1.aaa.bbb.CIFRADO-INC2', 'custom',
  'https://plat.exemplo.com/v1'), 'ok', 'plataforma grava provedor próprio em A');
select is(pg_temp.psave(pg_temp.b(), pg_temp.inc(9), 'Incluída', 'v1.aaa.bbb.CIFRADO-INCB'), 'ok',
  'mesmo nome em outra clínica é aceito');
select is(substr(pg_temp.psave(pg_temp.a(), pg_temp.inc(3), 'Incluída', 'v1.aaa.bbb.X'), 7), 'label_taken',
  'nome repetido na clínica: label_taken');
select is(substr(pg_temp.psave(pg_temp.a(), pg_temp.inc(9), 'Invasora', 'v1.aaa.bbb.INVASOR'), 7),
  'credential_not_found', 'id de chave de B pedindo por A: credential_not_found');
select is(substr(pg_temp.psave(pg_temp.a(), pg_temp.inc(2), 'Própria', null, 'custom',
  'https://outra.exemplo.com/v1'), 7), 'key_required', 'mudar o endereço exige a chave de novo');
select ok(left(pg_temp.psave(pg_temp.a(), pg_temp.inc(2), 'Própria', 'v1.aaa.bbb.X', 'custom',
  'https://db.internal'), 5) in ('22023', '23514'), 'a mesma regra de endereço das chaves da clínica');
select is(pg_temp.code(c), 'ok', 'plataforma: ' || label)
  from (values
    ('teste da de A', $$ select public.platform_record_ai_test(pg_temp.a(), pg_temp.inc(1), 'ok', array['modelo-i']) $$),
    ('teste da própria', $$ select public.platform_record_ai_test(pg_temp.a(), pg_temp.inc(2), 'ok', array['modelo-c']) $$),
    ('teste da de B', $$ select public.platform_record_ai_test(pg_temp.b(), pg_temp.inc(9), 'ok', array['modelo-z']) $$),
    ('padrão de A', $$ select public.platform_set_ai_choice(pg_temp.a(), null, pg_temp.inc(1), 'modelo-i') $$),
    ('uso de A', $$ select public.platform_set_ai_choice(pg_temp.a(), 'agent_turn', pg_temp.inc(2), 'modelo-c') $$)
  ) as v(label, c);
select is(substr(pg_temp.code($$ select public.platform_record_ai_test(pg_temp.a(), pg_temp.inc(9), 'invalid_key', '{}') $$), 7),
  'credential_not_found', 'teste da chave de B pedindo por A é recusado');
select is(substr(pg_temp.choose(pg_temp.a(), 'followup_turn', pg_temp.inc(9), 'm'), 7), 'credential_not_found',
  'escolha de A com chave incluída de B é recusada');
select ok(left(pg_temp.choose(pg_temp.a(), 'attendance', pg_temp.inc(1), 'm'), 5) in ('22023', '23514'),
  'uso antigo é recusado');
select is(pg_temp.val($$ select string_agg(concat_ws('|', coalesce(point, '-'), credential_id, model), ';' order by point nulls first)
    from public.platform_ai_choices_of(pg_temp.a()) $$),
  '-|e5150000-0000-4000-8000-000000000001|modelo-i;agent_turn|e5150000-0000-4000-8000-000000000002|modelo-c',
  'escolhas de A');
select is(pg_temp.val($$ select string_agg(concat_ws('|', label, provider, coalesce(base_url, '-'), key_last4,
      enabled, validated_at is not null, array_to_string(models_available, ',')), ';' order by label)
    from public.platform_ai_credentials_of(pg_temp.a()) $$),
  'Incluída|openai|-|plat|t|t|modelo-i;Própria|custom|https://plat.exemplo.com/v1|plat|t|t|modelo-c',
  'a plataforma vê só as chaves daquela clínica, com o final');
select ok(pg_temp.val($$ select pg_get_function_result(to_regprocedure('public.platform_ai_credentials_of(uuid)')) $$)
  ilike '%last4%' and pg_temp.val($$ select pg_get_function_result(to_regprocedure('public.platform_ai_credentials_of(uuid)')) $$)
  not ilike '%cipher%', 'a lista da plataforma não tem coluna de texto cifrado');
select is(pg_temp.val($$ select string_agg(concat_ws('|', name, provider, model, validated,
      coalesce(allowance_usd_cents::text, '-')), ';' order by name)
    from public.platform_ai_clinics() where organization_id in (pg_temp.a(), pg_temp.b()) $$),
  'Clínica A|openai|modelo-i|t|1234;Clínica B|-', 'resumo por clínica: padrão, validado e cota');
select is(pg_temp.psave(pg_temp.a(), pg_temp.inc(4), 'Claude incluída', 'v1.aaa.bbb.CIFRADO-INC4', 'anthropic'), 'ok',
  'plataforma grava uma chave anthropic em A');
select ok(left(pg_temp.choose(pg_temp.a(), 'kb_index', pg_temp.inc(4), 'm'), 5) in ('22023', '23514'),
  'plataforma: kb_index recusa provedor sem embeddings');

-- ---------------------------------------------------------------------------
-- O administrador da clínica não alcança a IA incluída
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01', 'aal2');
select is(left(pg_temp.code(c), 5), '42501', 'authenticated não faz: ' || label)
  from (values
    ('ler app.org_platform_ai_credentials', $$ select * from app.org_platform_ai_credentials $$),
    ('ler o cifrado incluído', $$ select api_key_ciphertext from app.org_platform_ai_credentials $$),
    ('ler app.org_platform_ai_choices', $$ select * from app.org_platform_ai_choices $$),
    ('platform_ai_credential_secret', $$ select * from public.platform_ai_credential_secret(pg_temp.a(), pg_temp.inc(1)) $$),
    ('ai_credential_secret', $$ select * from public.ai_credential_secret(pg_temp.a(), pg_temp.inc(1)) $$)
  ) as v(label, c);
select is(pg_temp.val($$ select concat_ws('|', provider, model, ready, allowance_usd_cents, own_keys_first)
    from public.ai_included_overview(pg_temp.a()) $$),
  'openai|modelo-i|t|1234|f', 'resumo da IA incluída de A');
select is(pg_temp.val($$ select string_agg(k, ',' order by k) from (
    select distinct jsonb_object_keys(to_jsonb(t)) k from public.ai_included_overview(pg_temp.a()) t) x $$),
  'allowance_usd_cents,model,own_keys_first,priced,provider,ready',
  'ai_included_overview não devolve chave, final, nome nem endereço');
select pg_temp.act_as('05');
select is(pg_temp.val($$ select count(*)::text || '|' || coalesce(max(model), '-') from public.ai_included_overview(pg_temp.b()) $$),
  '1|-', 'sem padrão: uma linha, sem provedor nem modelo');

-- ---------------------------------------------------------------------------
-- Várias chaves do mesmo provedor e nomes
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select is(pg_temp.save(pg_temp.a(), 'Principal', 'v1.aaa.bbb.CIFRADO-A1'), 'ok', 'primeira chave openai de A');
select is(pg_temp.save(pg_temp.a(), 'Reserva', 'v1.aaa.bbb.CIFRADO-A2'), 'ok', 'segunda chave do mesmo provedor');
select is(pg_temp.save(pg_temp.a(), 'Claude', 'v1.aaa.bbb.CIFRADO-AAN', 'anthropic'), 'ok', 'chave anthropic de A');
select is(substr(pg_temp.save(pg_temp.a(), 'Principal', 'v1.aaa.bbb.X'), 7), 'label_taken', 'nome repetido ao criar');
select is(substr(pg_temp.save(pg_temp.a(), 'Principal', null, 'openai', pg_temp.cid(pg_temp.a(), 'Reserva')), 7),
  'label_taken', 'nome repetido ao renomear');
select ok(left(pg_temp.save(pg_temp.a(), l, 'v1.aaa.bbb.X'), 5) in ('22023', '23514'), 'nome recusado: ' || d)
  from (values ('', 'vazio'), (' Com espaço ', 'espaço nas pontas'), (repeat('x', 61), '61 caracteres')) v(l, d);
select pg_temp.act_as('05');
select is(pg_temp.save(pg_temp.b(), 'Principal', 'v1.aaa.bbb.CIFRADO-B1'), 'ok', 'B usa o mesmo nome');
select pg_temp.act_as('01');
select is(pg_temp.save(pg_temp.a(), 'Segunda', null, 'anthropic', pg_temp.cid(pg_temp.a(), 'Reserva')), 'ok',
  'renomear sem digitar a chave');
select is(pg_temp.val($$ select string_agg(label || '|' || provider, ';' order by label) from public.ai_credentials $$),
  'Claude|anthropic;Principal|openai;Segunda|openai', 'o provedor não muda e A só vê as suas');
select is(substr(pg_temp.save(pg_temp.a(), 'x', 'v1.aaa.bbb.INVASOR', 'openai', pg_temp.cid(pg_temp.b(), 'Principal')), 7),
  'credential_not_found', 'alterar a chave de B passando a clínica A');
select is(pg_temp.code($$ select public.record_ai_credential_test(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal'),
    'ok', array['modelo-a', 'text-embedding-teste']) $$), 'ok', 'teste ok');
select is(pg_temp.val($$ select concat_ws('|', validated_at is not null, coalesce(validation_error, '-'),
      array_to_string(models_available, ',')) from public.ai_credentials where label = 'Principal' $$),
  't|-|modelo-a,text-embedding-teste', 'teste ok grava a validação e os modelos');
select is(pg_temp.code($$ select public.record_ai_credential_test(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Segunda'),
    'invalid_key', '{}') $$), 'ok', 'teste recusado');
select is(pg_temp.val($$ select validation_error from public.ai_credentials where label = 'Segunda' $$),
  'invalid_key', 'o motivo fica guardado');

-- ---------------------------------------------------------------------------
-- Padrão da clínica e modelo por uso
-- ---------------------------------------------------------------------------
select pg_temp.act_as('02');
select is(left(pg_temp.dflt(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal'), 'm'), 5), '42501',
  'quem tem só agents_view não define o padrão');
select pg_temp.act_as('04');
select is(left(pg_temp.dflt(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal'), 'm'), 5), '42501',
  'sem permissão não define o padrão');
select pg_temp.act_as('05');
select is(pg_temp.dflt(pg_temp.b(), pg_temp.cid(pg_temp.b(), 'Principal'), 'modelo-b'), 'ok', 'padrão de B');
select pg_temp.act_as('03');
select is(left(pg_temp.dflt(pg_temp.b(), pg_temp.cid(pg_temp.b(), 'Principal'), 'm'), 5), '42501',
  'quem edita A não define em B');
select is(substr(pg_temp.dflt(pg_temp.a(), pg_temp.cid(pg_temp.b(), 'Principal'), 'm'), 7), 'credential_not_found',
  'padrão de A com chave de B é recusado');
select is(substr(pg_temp.point(pg_temp.a(), 'agent_turn', pg_temp.cid(pg_temp.b(), 'Principal'), 'm'), 7),
  'credential_not_found', 'uso de A com chave de B é recusado');
select is(pg_temp.dflt(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal'), 'modelo-a'), 'ok',
  'quem tem agents_edit define o padrão');
select is(substr(pg_temp.point(pg_temp.a(), p, pg_temp.cid(pg_temp.a(), 'Claude'), 'm'), 7), 'provider_not_supported',
    'especialista não aceita anthropic: ' || p)
  from unnest(array['kb_index', 'kb_search', 'audio_transcribe', 'records_transcribe']) p;
select is(pg_temp.point(pg_temp.a(), 'agent_turn', pg_temp.cid(pg_temp.a(), 'Principal'), 'modelo-u'), 'ok',
  'modelo do uso agent_turn');
select is(pg_temp.point(pg_temp.a(), 'kb_index', pg_temp.cid(pg_temp.a(), 'Principal'), 'text-embedding-teste'), 'ok',
  'modelo do uso kb_index');
select is(pg_temp.point(pg_temp.a(), 'followup_turn', pg_temp.cid(pg_temp.a(), 'Claude'), 'claude-x'), 'ok',
  'uso comum aceita anthropic');
select is(pg_temp.val($$ select provider from public.ai_point_models where point = 'followup_turn' $$),
  'anthropic', 'a função preenche o provedor do uso pela chave');
select is(pg_temp.val($$ select concat_ws('|', count(*), max(model)) from public.ai_org_model_default $$),
  '1|modelo-a', 'A lê só o próprio padrão');
select pg_temp.act_as('04');
select is(pg_temp.val($$ select count(*)::text from public.ai_org_model_default $$), '0',
  'sem permissão não lê o padrão');
select is(left(pg_temp.code(c), 5), '42501', 'sem permissão: ' || label)
  from (values
    ('ai_included_overview', $$ select * from public.ai_included_overview(pg_temp.a()) $$),
    ('ai_selectable_credentials', $$ select * from public.ai_selectable_credentials(pg_temp.a()) $$),
    ('ai_credential_uses', $$ select * from public.ai_credential_uses(pg_temp.a()) $$)
  ) as v(label, c);
select pg_temp.act_as('01');
select is(left(pg_temp.code(c), 5), '42501', 'admin A com p_org de B é recusado: ' || label)
  from (values
    ('ai_included_overview', $$ select * from public.ai_included_overview(pg_temp.b()) $$),
    ('ai_selectable_credentials', $$ select * from public.ai_selectable_credentials(pg_temp.b()) $$),
    ('ai_credential_uses', $$ select * from public.ai_credential_uses(pg_temp.b()) $$),
    ('set_ai_default_model', $$ select public.set_ai_default_model(pg_temp.b(), null, null) $$),
    ('set_ai_own_keys_first', $$ select public.set_ai_own_keys_first(pg_temp.b(), true) $$)
  ) as v(label, c);
select is(left(pg_temp.code(c), 5), '42501', 'authenticated não grava direto: ' || label)
  from (values
    ('insert no padrão', $$ insert into public.ai_org_model_default (organization_id, credential_id, model)
       values (pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Claude'), 'm') $$),
    ('update no padrão', $$ update public.ai_org_model_default set model = 'm' $$),
    ('delete no padrão', $$ delete from public.ai_org_model_default $$),
    ('update direto do interruptor', $$ update public.organizations set ai_own_keys_first = true where id = pg_temp.a() $$)
  ) as v(label, c);

select pg_temp.act_as('02');
select is(pg_temp.val($$ select string_agg(concat_ws('|', label, provider, enabled, validated), ';' order by label)
    from public.ai_selectable_credentials(pg_temp.a()) $$),
  'Claude|anthropic|t|f;Principal|openai|t|t;Segunda|openai|t|f',
  'quem vê agentes escolhe entre as chaves da clínica (sem as incluídas)');
select is(pg_temp.val($$ select string_agg(k, ',' order by k) from (
    select distinct jsonb_object_keys(to_jsonb(t)) k from public.ai_selectable_credentials(pg_temp.a()) t) x $$),
  'enabled,id,label,models_available,provider,validated', 'sem final de chave nem endereço');
select is(pg_temp.val($$ select string_agg(concat_ws('|', source, origin, provider, model, enabled, validated), ';'
      order by source, origin) from public.ai_point_overview(pg_temp.a()) where point = 'agent_turn' $$),
  'included|default|openai|modelo-i|t|t;included|point|custom|modelo-c|t|t;own|default|openai|modelo-a|t|t;own|point|openai|modelo-u|t|t',
  'overview: todos os candidatos de A, incluídos e próprios');
select ok(pg_temp.val($$ select count(*)::text || ' ' || coalesce(string_agg(to_jsonb(t)::text, ''), '')
    from public.ai_point_overview(pg_temp.a()) t $$) !~ '(CIFRADO|plat\.exemplo|modelo-b|^ERRO)',
  'overview sem cifrado, sem endereço e sem nada de B');

-- Chave estrangeira composta: nem o dono do banco cruza clínicas.
reset role;
select is(left(pg_temp.code(c), 5), '23503', 'chave de outra clínica recusada no banco: ' || label)
  from (values
    ('ai_org_model_default', $$ update public.ai_org_model_default set credential_id = pg_temp.cid(pg_temp.b(), 'Principal')
       where organization_id = pg_temp.a() $$),
    ('ai_point_models', $$ update public.ai_point_models set credential_id = pg_temp.cid(pg_temp.b(), 'Principal')
       where organization_id = pg_temp.a() and point = 'agent_turn' $$),
    ('org_platform_ai_choices', $$ update app.org_platform_ai_choices set credential_id = pg_temp.inc(9)
       where organization_id = pg_temp.a() and point = 'agent_turn' $$)
  ) as v(label, c);

-- ---------------------------------------------------------------------------
-- Candidatos da chamada (service_role)
-- ---------------------------------------------------------------------------
set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select concat_ws('|', api_key_ciphertext, base_url, provider)
    from public.platform_ai_credential_secret(pg_temp.a(), pg_temp.inc(2)) $$),
  'v1.aaa.bbb.CIFRADO-INC2|https://plat.exemplo.com/v1|custom', 'service_role lê o cifrado incluído de A');
select is(pg_temp.val($$ select count(*)::text from public.platform_ai_credential_secret(pg_temp.a(), pg_temp.inc(9)) $$),
  '0', 'o cifrado incluído de B não sai pedindo pela clínica A');
select is(pg_temp.cfg(pg_temp.a(), 'agent_turn'),
  'included|default|openai|modelo-i|-|v1.aaa.bbb.CIFRADO-INC1|t|t;'
  || 'included|point|custom|modelo-c|https://plat.exemplo.com/v1|v1.aaa.bbb.CIFRADO-INC2|t|t;'
  || 'own|default|openai|modelo-a|-|v1.aaa.bbb.CIFRADO-A1|t|t;'
  || 'own|point|openai|modelo-u|-|v1.aaa.bbb.CIFRADO-A1|t|t',
  'quatro candidatos, cada um com o seu cifrado e endereço, nada de B');
select is(pg_temp.val($$ select string_agg(distinct concat_ws('|', status, module_key, allowance_usd_cents, own_keys_first), ';')
    from public.ai_config_for_call(pg_temp.a(), 'agent_turn') $$), 'ok|ai_agent|1234|f', 'status, módulo, cota e ordem');
select is(pg_temp.cfg_status(pg_temp.a(), 'assistant'), 'module_off|-', 'módulo desligado: sem cifrado');
reset role;
update public.organizations set status = 'suspended' where id = pg_temp.a();
set local role service_role;
select is(pg_temp.cfg_status(pg_temp.a(), 'agent_turn'), 'org_inactive|-',
  'clínica suspensa: nem a IA incluída sai');
reset role;
update public.organizations set status = 'active' where id = pg_temp.a();

-- ---------------------------------------------------------------------------
-- Chave em uso
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.uses(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal')), 'agent_turn,default,kb_index',
  'usos da chave');
select is(pg_temp.val($$ select count(*)::text from public.ai_credential_uses(pg_temp.a()) $$), '4',
  'só usos das chaves de A (sem as incluídas nem as de B)');
select is(pg_temp.refusal($$ select public.delete_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal')) $$),
  'credential_in_use|agent_turn,default,kb_index', 'excluir chave em uso diz onde');
select is(substr(pg_temp.code($$ select public.set_ai_credential_enabled(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal'), false) $$), 7),
  'credential_in_use', 'desativar chave em uso é recusado');
select is(pg_temp.code($$ select public.reset_ai_point_model(pg_temp.a(), 'agent_turn') $$), 'ok', 'volta agent_turn');
select is(pg_temp.code($$ select public.reset_ai_point_model(pg_temp.a(), 'kb_index') $$), 'ok', 'volta kb_index');
select is(pg_temp.refusal($$ select public.delete_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal')) $$),
  'credential_in_use|default', 'só o padrão já segura a chave');
select is(pg_temp.refusal($$ select public.delete_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Claude')) $$),
  'credential_in_use|followup_turn', 'só um uso já segura a chave');
select is(pg_temp.dflt(pg_temp.a(), null, null), 'ok', 'chave nula remove o padrão');
select is(pg_temp.val($$ select count(*)::text from public.ai_org_model_default $$), '0', 'o padrão saiu');
select is(pg_temp.code($$ select public.delete_ai_credential(pg_temp.a(), pg_temp.cid(pg_temp.a(), 'Principal')) $$), 'ok',
  'sem uso, exclui');
select pg_temp.act_as('06', 'aal2');
select is(substr(pg_temp.code($$ select public.platform_delete_ai_credential(pg_temp.a(), pg_temp.inc(1)) $$), 7),
  'credential_in_use', 'plataforma: excluir chave incluída em uso é recusado');
select is(substr(pg_temp.code($$ select public.platform_delete_ai_credential(pg_temp.a(), pg_temp.inc(9)) $$), 7),
  'credential_not_found', 'plataforma: chave de B pedindo por A');
select is(pg_temp.choose(pg_temp.a(), null, null, null), 'ok', 'plataforma remove o padrão');
select is(pg_temp.code($$ select public.platform_set_ai_credential_enabled(pg_temp.a(), pg_temp.inc(1), false) $$), 'ok',
  'sem uso, plataforma desativa');
select is(pg_temp.code($$ select public.platform_delete_ai_credential(pg_temp.a(), pg_temp.inc(1)) $$), 'ok',
  'e exclui');
select is(pg_temp.val($$ select string_agg(label, ',') from public.platform_ai_credentials_of(pg_temp.b()) $$),
  'Incluída', 'a de B continua');

-- ---------------------------------------------------------------------------
-- Minhas chaves primeiro
-- ---------------------------------------------------------------------------
select pg_temp.act_as('03');
select is(left(pg_temp.code($$ select public.set_ai_own_keys_first(pg_temp.a(), true) $$), 5), '42501',
  'só o Administrador(a) muda a ordem');
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_ai_own_keys_first(pg_temp.a(), true) $$), 'ok', 'admin liga');
select is(pg_temp.val($$ select concat_ws('|',
    (select own_keys_first from public.ai_included_overview(pg_temp.a())),
    (select bool_and(own_keys_first) from public.ai_point_overview(pg_temp.a()))) $$), 't|t',
  'as telas veem a ordem nova');
reset role;
select is(pg_temp.val($$ select string_agg(ai_own_keys_first::text, ',' order by slug)
    from public.organizations where slug like 'teste-515-%' $$), 'true,false', 'B não muda');

-- ---------------------------------------------------------------------------
-- Registro de atividades
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select (count(*) > 0)::text from app.audit_log l
    where organization_id = pg_temp.a() and l::text like '%ai_own_keys_first%' $$),
  'true', 'a mudança da ordem fica registrada');
select is(pg_temp.val($$ select (count(*) > 0)::text from app.audit_log
    where organization_id = pg_temp.a() and entity = 'public.ai_org_model_default' $$),
  'true', 'o padrão da clínica fica registrado');
select is(pg_temp.val($$ select (count(*) > 0)::text from app.audit_log
    where organization_id = pg_temp.a() and entity like 'app.org_platform_ai%' $$),
  'true', 'as mudanças da plataforma ficam registradas na clínica');
-- A clínica pode ler o próprio registro: nome e endereço da chave incluída não vão para lá.
select is(pg_temp.val($$ select count(*)::text from app.audit_log l
    where entity = 'app.org_platform_ai_credentials'
      and (l::text like '%Incluída%' or l::text like '%plat.exemplo.com%') $$),
  '0', 'o registro da clínica não guarda nome nem endereço da chave incluída');
select is(pg_temp.val($$ select count(*)::text from app.audit_log l where l::text like '%CIFRADO%' $$),
  '0', 'nenhum texto cifrado vai ao registro');

select * from finish();
rollback;
