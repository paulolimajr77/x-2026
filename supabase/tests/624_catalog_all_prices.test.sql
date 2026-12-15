-- Tarefa 2.12c/2.12p (Onda 2): o preço do catálogo vale para todo modelo que a sincronização grava,
-- inclusive embedding (supports_tools = false: não aparece para escolher conversa, mas tem preço).
-- Sem migration: prova que ai_price_of/ai_catalog_apply já tratam o modelo de embedding.
begin;
select plan(4);

set local role service_role;
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

select is(
  (select (r ->> 'written') from public.ai_catalog_apply('models.dev', jsonb_build_array(
    jsonb_build_object('provider', 'openai', 'model_id', 'text-embedding-3-small',
      'display_name', 'Embedding small', 'context_window', 8191,
      'input_micros_per_mtok', 20000, 'output_micros_per_mtok', 0,
      'cache_read_micros_per_mtok', null, 'supports_tools', false, 'supports_vision', false),
    jsonb_build_object('provider', 'google', 'model_id', 'gemini-embedding-001',
      'display_name', 'Gemini embedding', 'context_window', 2048,
      'input_micros_per_mtok', 150000, 'output_micros_per_mtok', 0,
      'cache_read_micros_per_mtok', null, 'supports_tools', false, 'supports_vision', false)),
    '{}'::text[]) r),
  '2', 'a sincronização grava os dois embeddings');

select is(
  (select input_micros_per_mtok::text || '|' || output_micros_per_mtok::text || '|' || origin
     from public.ai_price_of('openai', 'text-embedding-3-small')),
  '20000|0|catalog', 'text-embedding-3-small tem preço (ai_reserve não dá not_priced)');
select is(
  (select input_micros_per_mtok::text || '|' || origin
     from public.ai_price_of('google', 'gemini-embedding-001')),
  '150000|catalog', 'gemini-embedding-001 tem preço');
select is(
  (select count(*)::int from public.ai_price_of('openai', 'modelo-que-nao-existe')),
  0, 'modelo fora do catálogo continua sem preço (sem inventar valor)');

select * from finish();
rollback;
