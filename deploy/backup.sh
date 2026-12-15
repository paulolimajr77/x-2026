#!/usr/bin/env bash
# Backup diário do Clinic-AI (roda NA VPS, via cron). Só LÊ: pg_dump do banco e tar dos arquivos do Storage.
#   - grava <DIR>/clinic-ai-AAAAMMDD-HHMMSS.dump (formato custom) + .sha256 + .counts
#   - grava, com o MESMO carimbo, clinic-ai-AAAAMMDD-HHMMSS.storage.tar.gz + .sha256: o conteúdo do volume
#     do Storage (/var/lib/storage do contêiner), onde ficam os arquivos do acervo de conhecimento (2.12)
#   - .counts guarda, NO MOMENTO do backup, organizations, app.audit_log, knowledge_files (fontes do acervo,
#     arquivadas inclusive) e storage_files (arquivos no volume); o restore.sh confere contra ela
#   - apaga SÓ os backups deste script com mais de RETENTION_DAYS dias (padrão 14)
# Ordem: contagens e dump do banco ANTES do tar. A rota de envio grava o arquivo antes da fonte, então um
# arquivo a mais no tar é só órfão; fonte sem arquivo não acontece.
# Storage parado: o dump fica gravado, o script sai com código 1 e diz que os arquivos não foram copiados.
# Variáveis (todas opcionais):
#   DB_CONTAINER      contêiner do Postgres        (padrão: clinic-ai-db)
#   DB_USER           usuário com leitura total    (padrão: supabase_admin)
#   DB_NAME           banco                        (padrão: postgres)
#   STORAGE_CONTAINER contêiner do Storage         (padrão: clinic-ai-storage)
#   BACKUP_DIR        destino na VPS               (padrão: /var/backups/clinic-ai)
#   RETENTION_DAYS    retenção em dias             (padrão: 14)
#   BACKUP_STAMP      carimbo AAAAMMDD-HHMMSS; SÓ para teste (padrão: o relógio da VPS, o mesmo do dump)
# A cópia FORA da VPS não é feita por aqui: o computador do dono puxa os arquivos (ver README.txt).
set -euo pipefail
umask 077

DB_CONTAINER="${DB_CONTAINER:-clinic-ai-db}"
DB_USER="${DB_USER:-supabase_admin}"
DB_NAME="${DB_NAME:-postgres}"
STORAGE_CONTAINER="${STORAGE_CONTAINER:-clinic-ai-storage}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/clinic-ai}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STORAGE_DIR=/var/lib/storage

case "$RETENTION_DAYS" in '' | *[!0-9]*) echo "RETENTION_DAYS inválido" >&2; exit 2 ;; esac
[ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ] || { echo "BACKUP_DIR inexistente ou sem escrita: $BACKUP_DIR" >&2; exit 2; }
docker inspect -f '{{.State.Running}}' "$DB_CONTAINER" 2>/dev/null | grep -q true \
  || { echo "Contêiner do banco não está rodando: $DB_CONTAINER" >&2; exit 2; }

stamp="${BACKUP_STAMP:-$(date +%Y%m%d-%H%M%S)}"
case "$stamp" in '' | *[!0-9-]*) echo "BACKUP_STAMP inválido: $stamp" >&2; exit 2 ;; esac
base="$BACKUP_DIR/clinic-ai-$stamp"
# Dois backups no mesmo segundo: o segundo recusa, nada é sobrescrito.
[ ! -e "$base.dump" ] && [ ! -e "$base.storage.tar.gz" ] \
  || { echo "Já existe backup com o carimbo $stamp em $BACKUP_DIR: outro backup rodando agora? Nada foi sobrescrito." >&2; exit 2; }
tmp="$base.dump.partial"
tmp_storage="$base.storage.tar.gz.partial"
trap 'rm -f "$tmp" "$tmp_storage"' EXIT

psql_scalar() {
  docker exec -i "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -At -c "$1"
}

# Contagens ANTES do dump (o dump é um retrato consistente; a diferença, se houver, é de poucas linhas).
orgs="$(psql_scalar 'select count(*) from public.organizations')"
audit="$(psql_scalar 'select count(*) from app.audit_log')"
# Sem a tabela (banco anterior à 2.12a) o contador não pode impedir o dump: vira 0.
knowledge="$(psql_scalar 'select count(*) from public.knowledge_sources' 2> /dev/null)" || knowledge=0

docker exec -i "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc --no-owner --no-acl > "$tmp"
[ -s "$tmp" ] || { echo "Dump vazio" >&2; exit 1; }

mv "$tmp" "$base.dump"
( cd "$BACKUP_DIR" && sha256sum "clinic-ai-$stamp.dump" > "clinic-ai-$stamp.dump.sha256" )
printf 'organizations=%s\naudit_log=%s\nknowledge_files=%s\n' "$orgs" "$audit" "$knowledge" > "$base.counts"

# Retenção: só arquivos deste script, por nome.
# Aqui só o que NÃO é do Storage: Storage parado vários dias não pode deixar os dumps se acumularem, mas também
# não pode apagar os últimos tars bons sem haver um novo (os do Storage são podados no fim, depois de um novo OK).
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'clinic-ai-*' ! -name '*.storage.tar.gz*' -mtime "+$RETENTION_DAYS" -delete

# --- Arquivos do Storage -------------------------------------------------------------------------
# Daqui para a frente o dump já está gravado: qualquer falha sai com 1 SEM apagá-lo.
storage_fail() {
  echo "ERRO: $1" >&2
  echo "O backup do BANCO ficou gravado ($base.dump), mas os ARQUIVOS do Storage NÃO foram copiados." >&2
  exit 1
}
docker inspect -f '{{.State.Running}}' "$STORAGE_CONTAINER" 2>/dev/null | grep -q true \
  || storage_fail "contêiner do Storage não está rodando: $STORAGE_CONTAINER"

# Contagem ANTES do tar (arquivo que chegar durante a leitura só aumenta o que o tar leva).
files="$(docker exec "$STORAGE_CONTAINER" find "$STORAGE_DIR" -type f | wc -l | tr -d '[:space:]')" \
  || storage_fail "não consegui contar os arquivos do Storage"
case "$files" in '' | *[!0-9]*) storage_fail "contagem de arquivos do Storage inválida: '$files'" ;; esac

# O tar roda DENTRO do contêiner do Storage (a imagem tem o tar do busybox) e só lê: o volume não é montado
# em outro lugar. A compressão é aqui, no host. O tar sai com 1 quando um arquivo muda durante a leitura
# (aviso); por isso o que decide é o arquivo gravado estar íntegro, conferido logo abaixo.
set +e
docker exec "$STORAGE_CONTAINER" tar -C "$STORAGE_DIR" -cf - . | gzip -c > "$tmp_storage"
pipe=("${PIPESTATUS[@]}")
set -e
if { [ "${pipe[0]}" != 0 ] && [ "${pipe[0]}" != 1 ]; } || [ "${pipe[1]}" != 0 ]; then
  storage_fail "o tar dos arquivos do Storage falhou (tar=${pipe[0]}, gzip=${pipe[1]}; disco cheio ou Storage parou)"
fi
gzip -t "$tmp_storage" && tar --force-local -tzf "$tmp_storage" > /dev/null \
  || storage_fail "o tar dos arquivos do Storage saiu incompleto ou corrompido"

# Um tar vazio ou cortado numa fronteira de entrada é um gzip/tar válido: confere também que ele leva os arquivos.
entries="$(tar --force-local -tzf "$tmp_storage" | grep -vc '/$' || true)"
[ "$entries" -ge "$files" ] \
  || storage_fail "o tar leva $entries arquivos, mas o Storage tinha $files (docker exec falhou ou o tar saiu cortado)"

mv "$tmp_storage" "$base.storage.tar.gz"
( cd "$BACKUP_DIR" && sha256sum "clinic-ai-$stamp.storage.tar.gz" > "clinic-ai-$stamp.storage.tar.gz.sha256" )
printf 'organizations=%s\naudit_log=%s\nknowledge_files=%s\nstorage_files=%s\n' "$orgs" "$audit" "$knowledge" "$files" > "$base.counts"

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'clinic-ai-*.storage.tar.gz*' -mtime "+$RETENTION_DAYS" -delete

echo "OK $(basename "$base.dump") organizations=$orgs audit_log=$audit knowledge_files=$knowledge storage_files=$files"
