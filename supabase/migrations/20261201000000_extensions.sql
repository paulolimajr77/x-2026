-- Extensões de base do banco.
-- pgcrypto: funções de criptografia e hash. pgtap: testes de banco (pnpm test:db).
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pgtap with schema extensions;
