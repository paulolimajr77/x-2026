-- Senhas dos papéis internos do Supabase (rodam uma vez, na primeira subida do banco).
-- A senha é a POSTGRES_PASSWORD do .env (lida do ambiente do contêiner).
\set pgpass `echo "$POSTGRES_PASSWORD"`

ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
-- Storage (2.12a): a imagem do banco cria o papel, mas sem senha.
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';
