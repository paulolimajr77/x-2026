#!/usr/bin/env bash
# Aplica as migrations de supabase/migrations/ no banco de produção, em ordem, UMA vez cada
# (registro em ops.applied_migrations). NUNCA roda seed e NUNCA faz reset.
# Também grava o segredo de auditoria (app.audit_secret) = AUDIT_CONTEXT_SECRET do .env.
#   uso: ./apply-migrations.sh            (a partir da pasta deploy/, com o .env ao lado)
set -euo pipefail
umask 077
cd "$(dirname "$0")"

DB_CONTAINER="${DB_CONTAINER:-clinic-ai-db}"
MIGRATIONS_DIR="${MIGRATIONS_DIR:-../supabase/migrations}"
[ -f .env ] || { echo ".env não encontrado" >&2; exit 2; }
[ -d "$MIGRATIONS_DIR" ] || { echo "Pasta de migrations não encontrada: $MIGRATIONS_DIR" >&2; exit 2; }
audit_secret="$(sed -n 's/^AUDIT_CONTEXT_SECRET=//p' .env)"
[ "${#audit_secret}" -ge 32 ] || { echo "AUDIT_CONTEXT_SECRET ausente ou curto no .env" >&2; exit 2; }
case "$audit_secret" in *[!A-Za-z0-9._-]*) echo "AUDIT_CONTEXT_SECRET com caractere inválido" >&2; exit 2 ;; esac

psql_db() { docker exec -i "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }

psql_db -q <<'SQL'
create schema if not exists ops;
create table if not exists ops.applied_migrations (name text primary key, applied_at timestamptz not null default now());
SQL

applied=0
for f in $(ls "$MIGRATIONS_DIR"/*.sql | sort); do
  name="$(basename "$f")"
  done_already="$(psql_db -At -c "select 1 from ops.applied_migrations where name = '$name'")"
  if [ -n "$done_already" ]; then continue; fi
  echo "aplicando $name"
  # Cada arquivo roda numa transação; só registra se rodou inteiro.
  { echo "begin;"; cat "$f"; echo; echo "insert into ops.applied_migrations (name) values ('$name');"; echo "commit;"; } | psql_db -q
  applied=$((applied + 1))
done

# Segredo do registro de atividades (idempotente).
printf "insert into app.audit_secret (id, secret) values (true, '%s') on conflict (id) do update set secret = excluded.secret;\n" "$audit_secret" \
  | psql_db -q

echo "migrations aplicadas agora: $applied"
