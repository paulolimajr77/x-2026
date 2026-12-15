#!/usr/bin/env bash
# Restaura um backup do Clinic-AI num banco NOVO (nunca por cima do de produção) e confere
# as contagens de organizations e app.audit_log contra o arquivo .counts do backup.
#   uso: restore.sh <arquivo.dump> [nome-do-banco-novo]
# O banco novo nasce no MESMO servidor Postgres, com nome clinic_restore_AAAAMMDDHHMMSS (ou o
# nome dado). O script RECUSA nomes que pareçam produção e recusa nome que já exista.
# Se houver clinic-ai-<carimbo>.storage.tar.gz ao lado do dump (arquivos do Storage, 2.12s), confere o
# sha256 e extrai numa pasta NOVA restore-storage-<carimbo> ao lado do backup (NUNCA no volume de
# produção), confere a quantidade de arquivos contra o storage_files do .counts e que todo blob_path do
# banco restaurado existe nela (faltou algum: NÃO CONFERE, código 1, com a lista).
# Ele NÃO apaga nada: para remover o banco e a pasta de teste depois, os comandos vêm impressos no fim
# e quem roda é uma pessoa.
# Variáveis: DB_CONTAINER (padrão clinic-ai-db), DB_USER (padrão supabase_admin).
set -euo pipefail
umask 077

[ $# -ge 1 ] && [ $# -le 2 ] || { echo "uso: $0 <arquivo.dump> [nome-do-banco-novo]" >&2; exit 2; }
dump="$1"
DB_CONTAINER="${DB_CONTAINER:-clinic-ai-db}"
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

# Arquivos do Storage (opcional): tudo é conferido ANTES de criar o banco novo.
name="$(basename "$dump" .dump)"
stamp="${name#clinic-ai-}"
storage_tar="${dump%.dump}.storage.tar.gz"
out=''
# O .counts diz que havia arquivos do Storage (storage_files) ou fontes do acervo (knowledge_files > 0), mas o tar não
# veio junto (copiado errado, ou o Storage falhou na noite do backup): não dá para dizer CONFERE.
if [ ! -e "$storage_tar" ] && sed -n -e 's/^storage_files=.*/x/p' -e 's/^knowledge_files=\([1-9].*\)$/x/p' "${dump%.dump}.counts" 2> /dev/null | grep -q .; then
  echo "NÃO CONFERE: o .counts fala em arquivos do Storage ou fontes do acervo, mas falta $storage_tar (copie-o junto com o dump; se o Storage falhou nessa noite, o backup dos arquivos não existe)" >&2
  exit 1
fi
if [ -e "$storage_tar" ]; then
  case "$stamp" in
    '' | "$name" | *[!A-Za-z0-9_-]*)
      echo "Nome fora do padrão clinic-ai-<carimbo>.dump (carimbo só com letras, números, _ e -): $name" >&2; exit 2 ;;
  esac
  [ -f "$storage_tar.sha256" ] || { echo "Falta $storage_tar.sha256: não confio no tar dos arquivos sem ele" >&2; exit 1; }
  ( cd "$(dirname "$storage_tar")" && sha256sum -c "$(basename "$storage_tar").sha256" ) \
    || { echo "sha256 do tar dos arquivos não confere: backup do Storage corrompido" >&2; exit 1; }
  gzip -t "$storage_tar" && tar --force-local -tzf "$storage_tar" > /dev/null \
    || { echo "O tar dos arquivos do Storage está incompleto ou corrompido" >&2; exit 1; }
  out="$(dirname "$dump")/restore-storage-$stamp"
  [ ! -e "$out.partial" ] || { echo "Sobrou $out.partial de uma extração cortada: remova-a à mão (quem remove é uma pessoa)." >&2; exit 2; }
  [ ! -e "$out" ] || { echo "A pasta $out já existe. Escolha outro backup ou remova-a (quem remove é uma pessoa)." >&2; exit 2; }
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
counted=0
if [ -f "$counts" ]; then
  want_orgs="$(sed -n 's/^organizations=//p' "$counts")"
  want_audit="$(sed -n 's/^audit_log=//p' "$counts")"
  counted=1
  echo "Esperado:   organizations=$want_orgs audit_log=$want_audit"
  # O dump é um retrato de um instante; o registro só cresce, então o restaurado nunca pode ter MENOS
  # linhas que as contadas antes do dump, e organizations tem de bater exato se ninguém criou clínica no intervalo.
  if [ "$orgs" -ge "$want_orgs" ] && [ "$audit" -ge "$want_audit" ]; then
    echo "Banco: CONFERE"
  else
    echo "NÃO CONFERE: faltam linhas no banco restaurado" >&2
    echo "Banco de teste mantido para investigação: $target" >&2
    exit 1
  fi
else
  echo "Sem arquivo .counts ao lado do backup: conferência de contagem não feita" >&2
fi

if [ -n "$out" ]; then
  # Só LÊ o tar e ESCREVE na pasta nova ao lado do backup; o volume do Storage de produção não é tocado.
  # Extrai numa pasta .partial e só então dá o nome final (extração cortada não deixa pasta com cara de boa).
  mkdir "$out.partial"
  tar --force-local --no-same-owner -xzf "$storage_tar" -C "$out.partial" \
    || { echo "Falha ao extrair o tar do Storage (disco cheio?); sobrou $out.partial, remova-o à mão" >&2; exit 1; }
  mv "$out.partial" "$out"
  got="$(find "$out" -type f | wc -l | tr -d '[:space:]')"
  want_files="$(sed -n 's/^storage_files=//p' "$counts" 2> /dev/null || true)"
  echo "Arquivos do Storage restaurados em $out: $got (esperado pelo menos: ${want_files:-?})"
  storage_ok=1
  if [ -z "$want_files" ]; then
    echo "NÃO CONFERE: o .counts não tem storage_files (backup incompleto): contagem de arquivos impossível" >&2
    storage_ok=0
  elif [ "$got" -lt "$want_files" ]; then
    echo "NÃO CONFERE: o tar tem menos arquivos ($got) que o contado no backup ($want_files)" >&2
    storage_ok=0
  fi
  if [ "$(count "select to_regclass('public.knowledge_sources') is not null")" = t ]; then
    paths="$(count 'select blob_path from public.knowledge_sources order by blob_path')"
    # chave do arquivo no Storage = <caminho>/<versão>, dentro de .../knowledge/ (bucket do acervo)
    have="$(find "$out" -type f -path '*/knowledge/*' | sed -e 's#^.*/knowledge/##' -e 's#/[^/]*$##' | sort -u)"
    missing="$(printf '%s\n' "$paths" | sort -u | grep -Fvx -f <(printf '%s\n' "$have") | grep -v '^$' || true)"
    total="$(printf '%s\n' "$paths" | grep -c . || true)"
    if [ -n "$missing" ]; then
      echo "NÃO CONFERE: $(printf '%s\n' "$missing" | grep -c .) de $total fontes do banco não têm arquivo no Storage restaurado:" >&2
      printf '%s\n' "$missing" | sed 's/^/  /' >&2
      storage_ok=0
    else
      echo "Storage: todas as $total fontes do banco têm o arquivo na pasta restaurada"
    fi
  fi
  if [ "$storage_ok" != 1 ]; then
    echo "Banco de teste e pasta mantidos para investigação: $target e $out" >&2
    exit 1
  fi
  echo "Storage: CONFERE"
fi

if [ "$counted" != 1 ]; then
  echo "NÃO CONFERIDO: sem .counts não há com o que comparar; o banco foi restaurado mas NADA foi conferido" >&2
  echo "Banco de teste mantido: $target" >&2
  exit 1
fi
echo "CONFERE"
echo
echo "O banco de teste $target foi MANTIDO. Quando o dono confirmar, para remover:"
echo "  docker exec -i $DB_CONTAINER psql -U $DB_USER -d postgres -c 'drop database \"$target\"'"
[ -z "$out" ] || echo "A pasta com os arquivos do Storage também foi MANTIDA. Para remover (só com ordem do dono):
  rm -rf $(printf '%q' "$out")"
