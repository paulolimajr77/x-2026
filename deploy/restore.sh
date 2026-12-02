#!/usr/bin/env bash
# Restaura um backup do Clinic-AI num banco NOVO (nunca por cima do de produção) e confere
# as contagens de organizations e app.audit_log contra o arquivo .counts do backup.
#   uso: restore.sh <arquivo.dump> [nome-do-banco-novo]
# O banco novo nasce no MESMO servidor Postgres, com nome clinic_restore_AAAAMMDDHHMMSS (ou o
# nome dado). O script RECUSA nomes que pareçam produção e recusa nome que já exista.
# Ele NÃO apaga nada: para remover o banco de teste depois, o comando vem impresso no fim
# e quem roda é uma pessoa.
# Variáveis: DB_CONTAINER (padrão clinicai-supabase-db), DB_USER (padrão supabase_admin).
set -euo pipefail
umask 077

[ $# -ge 1 ] && [ $# -le 2 ] || { echo "uso: $0 <arquivo.dump> [nome-do-banco-novo]" >&2; exit 2; }
dump="$1"
DB_CONTAINER="${DB_CONTAINER:-clinicai-supabase-db}"
DB_USER="${DB_USER:-supabase_admin}"
target="${2:-clinic_restore_$(date +%Y%m%d%H%M%S)}"

[ -f "$dump" ] || { echo "Arquivo não encontrado: $dump" >&2; exit 2; }
# Nome seguro e que não seja produção.
case "$target" in
  clinic_restore_[A-Za-z0-9_]*) ;;
  *) echo "O banco novo precisa se chamar clinic_restore_<algo> (recebido: $target)" >&2; exit 2 ;;
esac
case "$target" in *[!A-Za-z0-9_]*) echo "Nome do banco só aceita letras, números e _" >&2; exit 2 ;; esac

docker inspect -f '{{.State.Running}}' "$DB_CONTAINER" 2>/dev/null | grep -q true \
  || { echo "Contêiner do banco não está rodando: $DB_CONTAINER" >&2; exit 2; }

# Integridade do arquivo, se houver .sha256 ao lado.
if [ -f "$dump.sha256" ]; then
  ( cd "$(dirname "$dump")" && sha256sum -c "$(basename "$dump").sha256" ) \
    || { echo "sha256 não confere: backup corrompido" >&2; exit 1; }
fi

psql_admin() { docker exec -i "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -At -v ON_ERROR_STOP=1 "$@"; }

exists="$(psql_admin -c "select 1 from pg_database where datname = '$target'")"
[ -z "$exists" ] || { echo "O banco $target já existe. Escolha outro nome." >&2; exit 2; }

psql_admin -c "create database \"$target\""
echo "Banco novo criado: $target"

# Erros de objeto que já existe no servidor (papéis, extensões) são esperados; o resultado
# é julgado pelas contagens abaixo.
set +e
docker exec -i "$DB_CONTAINER" pg_restore -U "$DB_USER" -d "$target" --no-owner --no-acl < "$dump" 2> "$dump.restore.log"
restore_status=$?
set -e
echo "pg_restore terminou (código $restore_status). Avisos em $dump.restore.log"

count() { docker exec -i "$DB_CONTAINER" psql -U "$DB_USER" -d "$target" -At -c "$1"; }
orgs="$(count 'select count(*) from public.organizations')"
audit="$(count 'select count(*) from app.audit_log')"
echo "Restaurado: organizations=$orgs audit_log=$audit"

counts="${dump%.dump}.counts"
if [ -f "$counts" ]; then
  want_orgs="$(sed -n 's/^organizations=//p' "$counts")"
  want_audit="$(sed -n 's/^audit_log=//p' "$counts")"
  echo "Esperado:   organizations=$want_orgs audit_log=$want_audit"
  # O dump é um retrato de um instante; o registro só cresce, então o restaurado nunca pode ter MENOS
  # linhas que as contadas antes do dump, e organizations tem de bater exato se ninguém criou clínica no intervalo.
  if [ "$orgs" -ge "$want_orgs" ] && [ "$audit" -ge "$want_audit" ]; then
    echo "CONFERE"
  else
    echo "NÃO CONFERE: faltam linhas no banco restaurado" >&2
    echo "Banco de teste mantido para investigação: $target" >&2
    exit 1
  fi
else
  echo "Sem arquivo .counts ao lado do backup: conferência de contagem não feita" >&2
fi

echo
echo "O banco de teste $target foi MANTIDO. Quando o dono confirmar, para remover:"
echo "  docker exec -i $DB_CONTAINER psql -U $DB_USER -d postgres -c 'drop database \"$target\"'"
