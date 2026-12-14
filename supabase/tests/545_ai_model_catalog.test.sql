-- Tarefa 2.7p: catálogo de modelos com preço automático. O catálogo é global (sem dado de clínica);
-- as clínicas A e B entram onde o preço dele chega a uma tela com p_org. Casos de preço portados de
-- pricing-do-catalogo.test.ts do Deskcomm. Tudo dentro de begin/rollback; UUIDs fixos.
begin;
select plan(69);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
create function pg_temp.org(p_l text) returns uuid language sql immutable as $$
  select ('a5450000-0000-4000-8000-00000000000' || p_l)::uuid
$$;
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status)
select pg_temp.org(l), 'Clínica ' || upper(l), 'teste-545-' || l, 'BR', 'BRL', 'pt-BR',
       'America/Sao_Paulo', 30, 'active'
  from unnest(array['a', 'b']) as l;
select app.seed_default_roles(id) from public.organizations where slug like 'teste-545-%';
insert into public.org_modules (organization_id, module_key, enabled)
select pg_temp.org(l), 'ai_agent', true from unnest(array['a', 'b']) as l;

-- 01 admin A · 02 só agents_view A · 03 só usage_view A · 04 admin B · 06 plataforma.
insert into auth.users (id, email)
select ('54500000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste545.local'
  from unnest(array['01', '02', '03', '04', '06']) as n;
insert into public.platform_admins (user_id, reason)
  values ('54500000-0000-4000-8000-000000000006', 'teste 545');
insert into public.roles (id, organization_id, name) values
  ('c5450000-0000-4000-8000-000000000002', pg_temp.org('a'), 'Vê agentes'),
  ('c5450000-0000-4000-8000-000000000003', pg_temp.org('a'), 'Vê consumo');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c5450000-0000-4000-8000-000000000002', pg_temp.org('a'), 'ai_channels.agents_view'),
  ('c5450000-0000-4000-8000-000000000003', pg_temp.org('a'), 'ai_channels.usage_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select pg_temp.org(v.o), ('54500000-0000-4000-8000-0000000000' || v.u)::uuid,
       'administrative', 'active', r.id
  from (values ('a', '01', null), ('a', '02', 'Vê agentes'), ('a', '03', 'Vê consumo'),
               ('b', '04', null)) as v(o, u, role)
  join public.roles r on r.organization_id = pg_temp.org(v.o)
   and case when v.role is null then r.is_protected else r.name = v.role end;

create function pg_temp.act_as(p_user text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '54500000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', p_aal)::text, true)
$$;
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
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
create function pg_temp.row(p_provider text, p_model text, p_input bigint, p_output bigint,
  p_cache bigint default null, p_tools boolean default true) returns jsonb language sql immutable as $$
  select jsonb_build_object('provider', p_provider, 'model_id', p_model,
    'display_name', 'Nome ' || p_model, 'context_window', 1000, 'input_micros_per_mtok', p_input,
    'output_micros_per_mtok', p_output, 'cache_read_micros_per_mtok', p_cache,
    'supports_tools', p_tools, 'supports_vision', false)
$$;
-- 'written|deprecated'.
create function pg_temp.apply(p_source text, p_rows jsonb, p_deprecate text[] default '{}')
returns text language sql as $$
  select pg_temp.val(format(
    'select concat_ws(''|'', r ->> ''written'', r ->> ''deprecated'')
       from public.ai_catalog_apply(%L, %L::jsonb, %L::text[]) r', p_source, p_rows, p_deprecate))
$$;
-- entrada|saída|cache|limiar|longo entrada|longo saída|longo cache|origem; sem preço = null.
create function pg_temp.price_for(p_provider text, p_model text) returns text language sql as $$
  select pg_temp.val(format(
    'select concat_ws(''|'', input_micros_per_mtok, output_micros_per_mtok,
        coalesce(cached_input_micros_per_mtok::text, ''-''), coalesce(long_threshold_tokens::text, ''-''),
        coalesce(long_input_micros_per_mtok::text, ''-''),
        coalesce(long_output_micros_per_mtok::text, ''-''),
        coalesce(long_cached_input_micros_per_mtok::text, ''-''), origin)
       from app.ai_price_for(%L, %L)', p_provider, p_model))
$$;
create function pg_temp.candidates(p_model text) returns text language sql as $$
  select pg_temp.val(format('select array_to_string(app.ai_model_candidates(%L), '' '')', p_model))
$$;
create function pg_temp.stored(p_provider text, p_model text) returns text language sql as $$
  select pg_temp.val(format(
    'select concat_ws(''|'', source, input_micros_per_mtok, (deprecated_at is null)::text)
       from app.ai_model_catalog where provider = %L and model_id = %L', p_provider, p_model))
$$;
create function pg_temp.audits() returns bigint language sql as $$
  select count(*) from app.audit_log where entity like '%ai_model_catalog%'
$$;
-- 'entrada|saída|tools|manual|nome' de um item da lista da tela.
create function pg_temp.listed(p_provider text, p_model text) returns text language sql as $$
  select pg_temp.val(format(
    'select concat_ws(''|'', coalesce(e ->> ''input'', ''-''), coalesce(e ->> ''output'', ''-''),
        e ->> ''tools'', e ->> ''manual'', e ->> ''name'')
       from jsonb_array_elements(public.ai_catalog_list()) e
      where e ->> ''provider'' = %L and e ->> ''model'' = %L', p_provider, p_model))
$$;
create function pg_temp.choose(p_model text) returns text language sql as $$
  select pg_temp.code(format(
    'select public.platform_set_ai_choice(%L, null, ''e5450000-0000-4000-8000-000000000001'', %L, false)',
    pg_temp.org('a'), p_model))
$$;
create function pg_temp.priced(p_model text) returns text language sql as $$
  select pg_temp.val(format('select public.platform_ai_model_priced(''openai'', %L)::text', p_model))
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role, anon;

-- O banco local pode ter catálogo e preços de outra rodada (tudo volta no rollback).
select where pg_temp.code('delete from app.ai_model_catalog') is null;
delete from app.ai_model_prices;

-- ---------------------------------------------------------------------------
-- Esquema e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select relrowsecurity::text from pg_class
    where oid = to_regclass('app.ai_model_catalog') $$), 'true',
  'app.ai_model_catalog existe com RLS ligada');
select is(pg_temp.val($$ select string_agg(r, ',') from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_table_privilege(r, 'app.ai_model_catalog', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  null, 'ninguém do app tem privilégio no catálogo');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.ai_catalog_existing(text)', 'public.ai_catalog_apply(text,jsonb,text[])',
      'public.ai_price_of(text,text)']) f
   where not coalesce((select p.prosecdef
           and has_function_privilege('service_role', p.oid, 'EXECUTE')
           and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções do servidor: security definer e só service_role');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.ai_catalog_status()', 'public.ai_catalog_list()',
      'public.platform_ai_model_priced(text,text)', 'public.platform_list_ai_prices()']) f
   where not coalesce((select p.prosecdef
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções de tela: security definer, com authenticated e sem anon');
select ok(has_function_privilege('service_role',
    to_regprocedure('public.ai_catalog_status()')::oid, 'EXECUTE'),
  'o worker (service_role) lê o estado do catálogo');
select is(left(pg_temp.code($$ insert into app.ai_model_catalog (provider, model_id, display_name,
      supports_tools, supports_vision, source, synced_at)
    values ('openai', 'x', 'x', true, false, 'openrouter', now()) $$), 5), '23514',
  'fonte openrouter só no provedor openrouter');
select is(left(pg_temp.code($$ insert into app.ai_model_catalog (provider, model_id, display_name,
      supports_tools, supports_vision, source, synced_at)
    values ('openai', 'x', 'x', true, false, 'outra', now()) $$), 5), '23514', 'fonte desconhecida');

-- ---------------------------------------------------------------------------
-- Candidatos de id (mesma ordem de candidatosDeId do Deskcomm)
-- ---------------------------------------------------------------------------
select is(pg_temp.candidates(v.model), v.expected, 'candidatos de ' || v.model)
  from (values
    ('modelo', 'modelo'),
    ('openai/gpt-oss-120b-20250805',
     'openai/gpt-oss-120b-20250805 openai/gpt-oss-120b gpt-oss-120b-20250805 gpt-oss-120b'),
    ('openai/gpt-x-2024-08-06', 'openai/gpt-x-2024-08-06 openai/gpt-x gpt-x-2024-08-06 gpt-x'),
    ('anthropic/claude-haiku-5.5',
     'anthropic/claude-haiku-5.5 claude-haiku-5.5 claude-haiku-5-5 anthropic/claude-haiku-5-5'),
    ('anthropic/claude-haiku-4.5-20251001',
     'anthropic/claude-haiku-4.5-20251001 anthropic/claude-haiku-4.5 claude-haiku-4.5-20251001 claude-haiku-4.5 claude-haiku-4-5-20251001 claude-haiku-4-5 anthropic/claude-haiku-4-5-20251001'),
    ('openai/gpt-oss-120b:beta',
     'openai/gpt-oss-120b:beta gpt-oss-120b:beta openai/gpt-oss-120b gpt-oss-120b'),
    ('anthropic/claude-haiku-4.5:free',
     'anthropic/claude-haiku-4.5:free claude-haiku-4.5:free claude-haiku-4-5:free anthropic/claude-haiku-4-5:free')
  ) as v(model, expected);

-- ---------------------------------------------------------------------------
-- Gravar o catálogo
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('06', 'aal2');
select is(left(pg_temp.apply('openrouter', '[]'), 10), 'ERRO 42501',
  'nem a plataforma grava o catálogo pela API');
set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select count(*)::text from public.ai_catalog_status() $$), '0',
  'fonte nunca sincronizada não aparece no estado');
select is(pg_temp.apply('openrouter', jsonb_build_array(
    pg_temp.row('openrouter', 'openai/gpt-oss-120b', 150000, 600000, 15000),
    pg_temp.row('openrouter', 'openai/meio', 100, null),
    pg_temp.row('openrouter', 'gratis/zero', 0, 0),
    pg_temp.row('openrouter', 'sem/ferramenta', 1, 1, null, false))),
  '4|0', 'OpenRouter: quatro gravados');
select is(pg_temp.apply('models.dev', jsonb_build_array(
    pg_temp.row('openai', 'gpt-oss-120b', 100000, 500000),
    pg_temp.row('anthropic', 'claude-haiku-5-5', 100000, 500000, 10000),
    pg_temp.row('openai', 'meio', 7, 7),
    pg_temp.row('anthropic', 'dois-donos', 111, 111),
    pg_temp.row('openai', 'dois-donos', 222, 222),
    pg_temp.row('anthropic', 'um-sem-preco', 5, null),
    pg_temp.row('openai', 'um-sem-preco', 9, 9),
    pg_temp.row('openai', 'velho', 3, 3))),
  '8|0', 'models.dev: oito gravados');
reset role;
select is(pg_temp.audits() > 0, true, 'modelo novo fica no registro de atividades');
create temp table marca as select pg_temp.audits() as n;
select where pg_temp.code($$ update app.ai_model_catalog set synced_at = '2026-01-01T00:00:00Z' $$) is null;
set local role service_role;
select is(pg_temp.apply('openrouter', jsonb_build_array(
    pg_temp.row('openrouter', 'openai/gpt-oss-120b', 150000, 600000, 15000))),
  '1|0', 'gravar de novo atualiza');
reset role;
select is(pg_temp.val($$ select concat_ws('|', count(*), bool_and(synced_at > '2026-01-01T00:00:00Z'))
    from app.ai_model_catalog where model_id = 'openai/gpt-oss-120b' $$), '1|t',
  'sem duplicata e com synced_at renovado');
select is(pg_temp.audits(), (select n from marca), 'rodada sem novidade não enche o registro');

set local role service_role;
select is(pg_temp.apply('openrouter', '[]', array['gratis/zero', 'velho']), '0|1',
  'deprecia só o que é da fonte pedida');
reset role;
select is(pg_temp.stored('openrouter', 'gratis/zero'), 'openrouter|0|false', 'depreciar não apaga');
select is(pg_temp.stored('openai', 'velho'), 'models.dev|3|true', 'a outra fonte fica intacta');
select is(pg_temp.audits() > (select n from marca), true, 'depreciação fica no registro');
set local role service_role;
select is(pg_temp.val($$ select string_agg(concat_ws('|', e ->> 'model_id',
      (e ->> 'deprecated_at' is null)::text), ';' order by e ->> 'model_id')
    from jsonb_array_elements(public.ai_catalog_existing('openrouter')) e
   where e ->> 'model_id' in ('gratis/zero', 'openai/gpt-oss-120b', 'velho') $$),
  'gratis/zero|false;openai/gpt-oss-120b|true', 'existing: só a fonte, com os depreciados');
select is(pg_temp.val($$ select string_agg(concat_ws('|', source, models,
      (synced_at is not null)::text), ';' order by source) from public.ai_catalog_status() $$),
  'models.dev|8|true;openrouter|3|true', 'estado: fonte, data e só os ativos');
select is(pg_temp.apply('openrouter', jsonb_build_array(pg_temp.row('openrouter', 'gratis/zero', 0, 0))),
  '1|0', 'o que volta é gravado');
reset role;
select is(pg_temp.stored('openrouter', 'gratis/zero'), 'openrouter|0|true', '... e ressuscita');
set local role service_role;
select isnt(pg_temp.apply('models.dev', jsonb_build_array(
    pg_temp.row('openrouter', 'openai/gpt-oss-120b', 1, 1))), '1|0',
  'models.dev não escreve em linha da OpenRouter');
reset role;
select is(pg_temp.stored('openrouter', 'openai/gpt-oss-120b'), 'openrouter|150000|true',
  '... e a linha não mudou');
set local role service_role;
select where pg_temp.apply('models.dev', '[]', array['velho']) is null;

-- ---------------------------------------------------------------------------
-- O preço que o medidor usa
-- ---------------------------------------------------------------------------
reset role;
select is(pg_temp.price_for('custom', 'openai/gpt-oss-120b'),
  '150000|600000|15000|-|-|-|-|catalog', 'id exato; cache é o publicado; sem faixa longa');
select is(pg_temp.price_for('custom', 'gpt-oss-120b'), '100000|500000|-|-|-|-|-|catalog',
  'sem prefixo acha a própria linha');
select is(pg_temp.price_for('custom', 'openai/gpt-oss-120b-20250805'),
  '150000|600000|15000|-|-|-|-|catalog', 'sufixo de data');
select is(pg_temp.price_for('custom', 'openai/gpt-oss-120b:beta'),
  '150000|600000|15000|-|-|-|-|catalog', 'variante do roteador');
select is(pg_temp.price_for('openrouter', 'anthropic/claude-haiku-5.5'),
  '100000|500000|10000|-|-|-|-|catalog', 'ponto vira hífen');
select is(pg_temp.price_for('openrouter', 'openai/gpt-oss-120b:free'), null,
  ':free não herda o preço da paga');
select is(pg_temp.price_for('openai', 'dois-donos'), '222|222|-|-|-|-|-|catalog',
  'o provedor da chamada desempata');
select is(pg_temp.price_for('custom', 'dois-donos'), '111|111|-|-|-|-|-|catalog',
  'sem ele, ordem de nome');
select is(pg_temp.price_for('anthropic', 'um-sem-preco'), '9|9|-|-|-|-|-|catalog',
  'entre as linhas do id, só vale a que tem entrada e saída');
select is(pg_temp.price_for('custom', 'openai/meio'), null,
  'o primeiro id com linha decide: sem saída, preço desconhecido (nunca zero)');
select is(pg_temp.price_for('custom', 'gratis/zero'), '0|0|-|-|-|-|-|catalog', '0/0 é grátis');
select is(pg_temp.price_for('openai', 'velho'), null, 'depreciado não dá preço');
select is(pg_temp.price_for('custom', 'nao/existe'), null, 'id desconhecido');

set local role authenticated;
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.code($$ select public.platform_set_ai_price('openai', 'gpt-oss-120b', 1, 2, 3,
    null, null, null, null) $$), 'ok', 'preparação: preço manual');
select where pg_temp.code($$ select public.platform_set_ai_price('deepseek', 'so-manual', 4, 5, null,
    null, null, null, null) $$) is null;
select where pg_temp.code($$ select public.platform_set_ai_price('custom', 'meu-modelo', 6, 7, null,
    null, null, null, null) $$) is null;
reset role;
select is(pg_temp.price_for('openai', 'gpt-oss-120b'), '1|2|3|-|-|-|-|manual',
  'o preço manual vence o catálogo');
select is(pg_temp.price_for('custom', 'gpt-oss-120b'), '100000|500000|-|-|-|-|-|catalog',
  'o manual vale só para o provedor e o modelo exatos');
set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select concat_ws('|', input_micros_per_mtok, origin)
    from public.ai_price_of('custom', 'openai/gpt-oss-120b') $$), '150000|catalog',
  'ai_price_of passa a enxergar o catálogo');

-- ---------------------------------------------------------------------------
-- A lista da tela (A e B veem a mesma coisa: nada aqui é de clínica)
-- ---------------------------------------------------------------------------
set local role anon;
select is(left(pg_temp.val($$ select public.ai_catalog_list()::text $$), 10), 'ERRO 42501',
  'anon não lista');
set local role authenticated;
select pg_temp.act_as('04');
select is(pg_temp.listed('openrouter', 'openai/gpt-oss-120b'),
  '150000|600000|true|false|Nome openai/gpt-oss-120b', 'linha do catálogo');
select is(pg_temp.listed('openrouter', 'sem/ferramenta'), '1|1|false|false|Nome sem/ferramenta',
  'diz quem não tem ferramenta (o seletor filtra)');
select is(pg_temp.listed('openai', 'velho'), null, 'depreciado não aparece');
-- O preço manual é configuração da plataforma: usuário de clínica só vê o catálogo.
select is(pg_temp.listed('openai', 'gpt-oss-120b') like '%|true|false|%', true,
  'clínica vê o preço do catálogo, não o manual');
select is(pg_temp.listed('deepseek', 'so-manual'), null, 'clínica não vê linha só manual');
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.listed('openai', 'gpt-oss-120b'), '1|2|true|true|Nome gpt-oss-120b',
  'preço manual por cima do catálogo, para a plataforma');
select is(pg_temp.listed('deepseek', 'so-manual'), '4|5|true|true|so-manual',
  'linha só manual entra na lista da plataforma');
select is(pg_temp.listed('custom', 'meu-modelo'), null, 'manual de endereço próprio não entra');
select is(pg_temp.val($$ select string_agg(distinct k, ',' order by k)
    from jsonb_array_elements(public.ai_catalog_list()) e cross join jsonb_object_keys(e) k $$),
  'input,manual,model,name,output,provider,tools', 'só os campos do contrato');

-- ---------------------------------------------------------------------------
-- IA incluída aceita preço do catálogo
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01', 'aal2');
select is(left(pg_temp.priced('dois-donos'), 10), 'ERRO 42501',
  'administrador da clínica não consulta platform_ai_model_priced');
select pg_temp.act_as('06', 'aal1');
select is(left(pg_temp.priced('dois-donos'), 10), 'ERRO 42501', 'plataforma sem MFA também não');
select pg_temp.act_as('06', 'aal2');
select is(concat_ws('|', pg_temp.priced('dois-donos'), pg_temp.priced('gpt-oss-120b'),
    pg_temp.priced('velho'), pg_temp.priced('nao-existe')), 'true|true|false|false',
  'tem preço: catálogo e manual; depreciado e desconhecido não');
select where pg_temp.code($$ select public.platform_save_ai_credential(pg_temp.org('a'),
    'e5450000-0000-4000-8000-000000000001', 'Incluída', 'openai', 'v1.aaa.bbb.INC', 'plat', null) $$) is null;
select where pg_temp.code($$ select public.platform_record_ai_test(pg_temp.org('a'),
    'e5450000-0000-4000-8000-000000000001', 'ok', array['dois-donos', 'velho']) $$) is null;
select is(substr(pg_temp.choose('velho'), 7), 'price_required', 'depreciado continua sem preço');
select is(pg_temp.choose('dois-donos'), 'ok', 'aceita modelo só com preço do catálogo');
select is(pg_temp.val($$ select priced::text from public.platform_ai_choices_of(pg_temp.org('a')) $$),
  'true', 'platform_ai_choices_of.priced pelo catálogo');
select pg_temp.act_as('02');
select is(pg_temp.val($$ select priced::text from public.ai_included_overview(pg_temp.org('a')) $$),
  'true', 'quem tem agents_view vê priced pelo catálogo');
select pg_temp.act_as('03');
select is(left(pg_temp.val($$ select priced::text from public.ai_included_overview(pg_temp.org('a')) $$), 10),
  'ERRO 42501', 'sem agents_view não vê');
select pg_temp.act_as('04');
select is(left(pg_temp.val($$ select priced::text from public.ai_included_overview(pg_temp.org('a')) $$), 10),
  'ERRO 42501', 'o administrador de B não vê a escolha de A nem passando o p_org dela');
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.val($$ select string_agg(concat_ws('|', model,
      coalesce(catalog_input_micros_per_mtok::text, '-'),
      coalesce(catalog_output_micros_per_mtok::text, '-')), ';' order by model)
    from public.platform_list_ai_prices() $$),
  'gpt-oss-120b|100000|500000;meu-modelo|-|-;so-manual|-|-',
  'a lista de preços mostra o do catálogo ao lado do manual');

select * from finish();
rollback;
