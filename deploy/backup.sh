#!/usr/bin/env bash
# Backup diário do banco do Clinic-AI (roda NA VPS, via cron). Só LÊ o banco: pg_dump.
#   - grava <DIR>/clinic-ai-AAAAMMDD-HHMMSS.dump (formato custom) + .sha256 + .counts
#   - .counts guarda a contagem de linhas de organizations e app.audit_log NO MOMENTO do dump
#     (o restore.sh confere contra ela)
#   - apaga SÓ os backups deste script com mais de RETENTION_DAYS dias (padrão 14)
# Variáveis (todas opcionais):
#   DB_CONTAINER   contêiner do Postgres        (padrão: clinicai-supabase-db)
#   DB_USER        usuário com leitura total    (padrão: supabase_admin)
#   DB_NAME        banco                        (padrão: postgres)
#   BACKUP_DIR     destino na VPS               (padrão: /var/backups/clinic-ai)
#   RETENTION_DAYS retenção em dias             (padrão: 14)
# A cópia FORA da VPS não é feita por aqui: o computador do dono puxa os arquivos (ver README.txt).
set -euo pipefail
umask 077

DB_CONTAINER="${DB_CONTAINER:-clinicai-supabase-db}"
DB_USER="${DB_USER:-supabase_admin}"
DB_NAME="${DB_NAME:-postgres}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/clinic-ai}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

case "$RETENTION_DAYS" in '' | *[!0-9]*) echo "RETENTION_DAYS inválido" >&2; exit 2 ;; esac
[ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ] || { echo "BACKUP_DIR inexistente ou sem escrita: $BACKUP_DIR" >&2; exit 2; }
docker inspect -f '{{.State.Running}}' "$DB_CONTAINER" 2>/dev/null | grep -q true \
  || { echo "Contêiner do banco não está rodando: $DB_CONTAINER" >&2; exit 2; }

stamp="$(date +%Y%m%d-%H%M%S)"
base="$BACKUP_DIR/clinic-ai-$stamp"
tmp="$base.dump.partial"
trap 'rm -f "$tmp"' EXIT

psql_scalar() {
  docker exec -i "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -At -c "$1"
}

# Contagens ANTES do dump (o dump é um retrato consistente; a diferença, se houver, é de poucas linhas).
orgs="$(psql_scalar 'select count(*) from public.organizations')"
audit="$(psql_scalar 'select count(*) from app.audit_log')"

docker exec -i "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc --no-owner --no-acl > "$tmp"
[ -s "$tmp" ] || { echo "Dump vazio" >&2; exit 1; }

mv "$tmp" "$base.dump"
( cd "$BACKUP_DIR" && sha256sum "clinic-ai-$stamp.dump" > "clinic-ai-$stamp.dump.sha256" )
printf 'organizations=%s\naudit_log=%s\n' "$orgs" "$audit" > "$base.counts"

# Retenção: só arquivos deste script, por nome.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'clinic-ai-*' -mtime "+$RETENTION_DAYS" -delete

echo "OK $(basename "$base.dump") organizations=$orgs audit_log=$audit"
