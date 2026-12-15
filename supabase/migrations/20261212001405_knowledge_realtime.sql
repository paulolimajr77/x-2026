-- Tarefa 2.12c (Onda 2): "A ler…" vira "Pronto" na tela sem recarregar (porte do Deskcomm, que assina
-- ai_knowledge_sources pelo Realtime). O `postgres_changes` só entrega o que está na publicação
-- supabase_realtime, e a RLS de public.knowledge_sources (agents_view + módulo ai_agent) é a única
-- porta: quem não pode ler o material não recebe a linha. Entra SÓ esta tabela (nada de trechos,
-- vetores, versões ou telemetria: ficam em `app`, fechado).
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public'
                    and tablename = 'knowledge_sources') then
    alter publication supabase_realtime add table public.knowledge_sources;
  end if;
end $$;
