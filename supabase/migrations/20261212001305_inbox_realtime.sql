-- Tarefa 2.4r1 (Onda 2): Realtime na caixa de entrada (porte do Deskcomm).
-- O `postgres_changes` só entrega o que está na publicação supabase_realtime, e a RLS de cada
-- tabela é a barreira entre clínicas: aqui entram SÓ conversas e mensagens (nada de paciente,
-- dinheiro ou prontuário). Contato novo não exige mudança aqui.

-- Onde o serviço Realtime guarda o inquilino dele. A imagem supabase/postgres não cria este schema,
-- e o script de inicialização do compose oficial só roda em banco novo (o nosso já existe).
-- Precisa existir ANTES de o contêiner `realtime` subir.
create schema if not exists _realtime;

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['conversations', 'messages'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
