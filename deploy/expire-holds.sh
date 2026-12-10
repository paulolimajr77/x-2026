#!/usr/bin/env bash
# Expira as pré-marcações vencidas (1.35). Roda NA VPS, via cron, a cada 5 minutos (a linha do cron só
# entra com o OK do dono). Sem segredo no arquivo: entra no banco pelo contêiner e age como service_role.
# Variáveis (opcionais): DB_CONTAINER (padrão clinic-ai-db), DB_USER (supabase_admin), DB_NAME (postgres).
set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-clinic-ai-db}"
DB_USER="${DB_USER:-supabase_admin}"
DB_NAME="${DB_NAME:-postgres}"

docker inspect -f '{{.State.Running}}' "$DB_CONTAINER" 2>/dev/null | grep -q true \
  || { echo "Contêiner do banco não está rodando: $DB_CONTAINER" >&2; exit 2; }

docker exec -i "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -q -t -A <<'SQL'
begin;
set local role service_role;
select 'expiradas: ' || app.expire_payment_holds();
commit;
SQL
