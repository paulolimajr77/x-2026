#!/usr/bin/env bash
# Roteiro de teste do backup e da restauração do Storage (tarefa 2.12s), numa pilha DESCARTÁVEL.
# NÃO roda na VPS e NÃO toca em produção: sobe banco, Auth, REST e Storage com outro nome de projeto do
# compose (padrão t212s) e outros nomes de contêiner (t212s-db, t212s-storage...), roda o backup.sh e o
# restore.sh de verdade e derruba a pilha no fim (só o que ele mesmo subiu, pelo nome do projeto).
#   uso: ./teste-backup-storage.sh            (a partir de qualquer pasta; precisa de docker, bash, tar, gzip)
#   KEEP=1  deixa a pilha no ar no fim (para olhar à mão; derrube com: docker compose -p t212s down -v)
#   PROJECT outro nome de projeto (letras minúsculas e números; nunca "clinic-ai")
# Saída: uma linha "ok"/"FALHOU" por verificação e o resumo; código 0 só se tudo passou.
set -uo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' # Git Bash no Windows não pode reescrever caminhos dos contêineres

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
P="${PROJECT:-t212s}"
case "$P" in clinic-ai | clinicai | '' | *[!a-z0-9]*) echo "PROJECT inválido (só a-z e 0-9, e nunca clinic-ai): $P" >&2; exit 2 ;; esac
DB="$P-db"
ST="$P-storage"
ORG='a6200000-0000-4000-8000-00000000000a'

winpath() { if command -v cygpath > /dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

W="$(winpath "$(mktemp -d)")"
BK="$W/backups"
mkdir -p "$BK"
fails=0
dc() { docker compose -p "$P" --env-file "$W/.env" -f "$W/compose.yml" "$@"; }
sql() { docker exec -i "$DB" psql -U supabase_admin -d postgres -At -v ON_ERROR_STOP=1 -c "$1"; }
ok() { echo "  ok      $1"; }
bad() { echo "  FALHOU  $1"; fails=$((fails + 1)); }
check() { # check "descrição" comando...   (passa se o comando sair com 0)
  local d="$1"; shift
  if "$@" > /dev/null 2>&1; then ok "$d"; else bad "$d"; fi
}
cleanup() {
  if [ "${KEEP:-0}" = 1 ]; then
    echo "KEEP=1: pilha $P deixada no ar; pasta de trabalho: $W; para derrubar: docker compose -p $P down -v"
    return
  fi
  dc down -v --remove-orphans > /dev/null 2>&1
  rm -rf "$W"
}
trap cleanup EXIT

bk() { # roda o backup.sh contra a pilha descartável; deixa a saída em $W/out.txt
  DB_CONTAINER="$DB" STORAGE_CONTAINER="$ST" BACKUP_DIR="$BK" "$HERE/backup.sh" > "$W/out.txt" 2>&1
}
rs() { # restore.sh <dump> [nome]; saída em $W/out.txt
  DB_CONTAINER="$DB" "$HERE/restore.sh" "$@" > "$W/out.txt" 2>&1
}
last_dump() { ls -1 "$BK"/clinic-ai-*.dump 2> /dev/null | tail -1; }
wait_healthy() {
  local c="$1" i
  for i in $(seq 1 90); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$c" 2> /dev/null)" = healthy ] && return 0
    sleep 2
  done
  echo "contêiner $c não ficou healthy" >&2
  return 1
}
upload() { # upload <chave no bucket> <tipo> <conteúdo>
  printf '%s' "$3" | docker exec -i "$ST" node -e '
    const c = []
    process.stdin.on("data", (b) => c.push(b)).on("end", async () => {
      const r = await fetch("http://127.0.0.1:5000/object/knowledge/" + process.argv[1], {
        method: "POST",
        headers: { Authorization: "Bearer " + process.env.SERVICE_KEY, "Content-Type": process.argv[2] },
        body: Buffer.concat(c),
      })
      if (!r.ok) { console.error(r.status, await r.text()); process.exit(1) }
    })' "$1" "$2"
}

echo "== Pilha descartável $P =="
cp "$HERE/gen-secrets.sh" "$W/gen-secrets.sh"
( cd "$W" && ./gen-secrets.sh https://t212s.test > /dev/null ) || { echo "gen-secrets falhou" >&2; exit 2; }
sed -i 's/^REST_PORT=.*/REST_PORT=38401/; s/^AUTH_PORT=.*/AUTH_PORT=38402/; s/^REALTIME_PORT=.*/REALTIME_PORT=38403/' "$W/.env"
sed -e "s#^name: clinic-ai#name: $P#" -e "s#container_name: clinic-ai-#container_name: $P-#" \
  -e "s#\./db/#$(winpath "$HERE")/db/#" "$HERE/compose.yml" > "$W/compose.yml"
cp "$HERE/apply-migrations.sh" "$W/apply-migrations.sh"
# apply-migrations.sh não aceita espaço no caminho: copia as migrations para a pasta de trabalho.
cp -r "$REPO/supabase/migrations" "$W/migrations"

dc up -d db auth rest storage > "$W/up.log" 2>&1 || { echo "docker compose up falhou:" >&2; tail -8 "$W/up.log" >&2; exit 2; }
wait_healthy "$DB" && wait_healthy "$P-auth" && wait_healthy "$ST" || exit 2
( cd "$W" && DB_CONTAINER="$DB" MIGRATIONS_DIR="$W/migrations" ./apply-migrations.sh > "$W/migrations.log" 2>&1 ) \
  || { echo "migrations falharam (ver $W/migrations.log)" >&2; cat "$W/migrations.log" | tail -5 >&2; exit 2; }
[ "$(sql "select id from storage.buckets where id = 'knowledge'")" = knowledge ] || { echo "bucket knowledge não existe" >&2; exit 2; }
echo "pilha no ar, migrations aplicadas, bucket knowledge criado"

echo
echo "== 1. Volume vazio (o estado de hoje em produção): tar válido, 0 arquivos, CONFERE =="
bk; rc=$?
d="$(last_dump)"
[ "$rc" = 0 ] && ok "backup.sh saiu com 0" || bad "backup.sh saiu com $rc"
t="${d%.dump}.storage.tar.gz"
check "tar.gz e .sha256 existem" test -s "$t" -a -s "$t.sha256"
check "o tar.gz é um gzip/tar válido" bash -c "gzip -t '$t' && tar --force-local -tzf '$t' > /dev/null"
check ".counts tem storage_files=0 e knowledge_files=0" bash -c "grep -qx 'storage_files=0' '${d%.dump}.counts' && grep -qx 'knowledge_files=0' '${d%.dump}.counts'"
rs "$d" clinic_restore_t1; rc=$?
[ "$rc" = 0 ] && grep -q 'CONFERE' "$W/out.txt" && ! grep -q 'NÃO CONFERE' "$W/out.txt" && ok "restore.sh CONFERE (código 0)" || { bad "restore.sh devia CONFERER (código $rc)"; sed 's/^/      | /' "$W/out.txt" | tail -12; }
s1="$(basename "$d" .dump)"; s1="${s1#clinic-ai-}"
check "pasta restore-storage-<stamp> criada ao lado do backup" test -d "$BK/restore-storage-$s1"

echo
echo "== Dados de teste: 3 arquivos no Storage (2 fontes, 1 delas arquivada, e 1 arquivo órfão fora do formato) =="
U1='11111111-1111-4111-8111-111111111111'
U2='22222222-2222-4222-8222-222222222222'
sql "insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('$ORG', 'Clinica 2.12s', 'teste-212s', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30, 'active')" > /dev/null
sql "insert into public.knowledge_sources (organization_id, name, kind, file_name, file_ext, file_size, blob_path, status, archived_at) values
  ('$ORG', 'Preparo do exame', 'file', 'preparo.txt', 'txt', 24, '$ORG/$U1.txt', 'ready', null),
  ('$ORG', 'Texto arquivado', 'text', null, 'md', 20, '$ORG/$U2.md', 'archived', now())" > /dev/null \
  && ok "2 fontes gravadas no banco (uma arquivada)" || bad "não consegui gravar as fontes"
upload "$ORG/$U1.txt" text/plain 'jejum de oito horas ok' && ok "arquivo 1 enviado pela API do Storage" || bad "envio do arquivo 1"
upload "$ORG/$U2.md" text/markdown '# texto arquivado' && ok "arquivo 2 enviado pela API do Storage" || bad "envio do arquivo 2"
upload "$ORG/arquivo-estranho.txt" text/plain 'orfao' && ok "arquivo órfão (fora do formato <uuid>.<ext>) enviado" || bad "envio do arquivo órfão"
echo "  layout em disco (para o README e a conferência):"
docker exec "$ST" find /var/lib/storage -type f | sed 's/^/      /'

echo
echo "== 2. Caminho feliz: backup.sh -> restore.sh = CONFERE =="
sleep 1
bk; rc=$?
d="$(last_dump)"; t="${d%.dump}.storage.tar.gz"; c="${d%.dump}.counts"
stamp="$(basename "$d" .dump)"; stamp="${stamp#clinic-ai-}"
[ "$rc" = 0 ] && ok "backup.sh saiu com 0" || { bad "backup.sh saiu com $rc"; sed 's/^/      | /' "$W/out.txt"; }
check ".counts: storage_files=3 e knowledge_files=2 (arquivada entra)" bash -c "grep -qx 'storage_files=3' '$c' && grep -qx 'knowledge_files=2' '$c'"
check "o tar leva os 3 arquivos, o arquivado e o órfão estranho entre eles" bash -c "[ \"\$(tar --force-local -tzf '$t' | grep -v '/\$' | wc -l)\" = 3 ]"
if command -v cygpath > /dev/null 2>&1; then echo "  pulado  permissão 600 (Windows/NTFS não guarda; vale na VPS)"; else
  check "permissão 600 nos arquivos do backup" bash -c "[ \"\$(stat -c %a '$t')\" = 600 ] && [ \"\$(stat -c %a '$t.sha256')\" = 600 ]"; fi
check "nenhum .partial sobrou" bash -c "! ls '$BK'/*.partial"
before="$(docker exec "$ST" find /var/lib/storage -type f | wc -l)"
rs "$d" clinic_restore_t2; rc=$?
[ "$rc" = 0 ] && grep -q 'CONFERE' "$W/out.txt" && ! grep -q 'NÃO CONFERE' "$W/out.txt" && ok "restore.sh CONFERE (código 0)" || { bad "restore.sh devia CONFERIR (código $rc)"; sed 's/^/      | /' "$W/out.txt" | tail -15; }
check "a pasta restore-storage-$stamp tem os 3 arquivos" bash -c "[ \"\$(find '$BK/restore-storage-$stamp' -type f | wc -l)\" = 3 ]"
check "restore.sh não mexeu no volume de produção (mesmos arquivos)" bash -c "[ \"\$(docker exec '$ST' find /var/lib/storage -type f | wc -l)\" = '$before' ]"
check "o conteúdo restaurado é o que foi enviado" bash -c "grep -rq 'jejum de oito horas ok' '$BK/restore-storage-$stamp'"
check "restore.sh imprime o comando para remover a pasta (e não remove)" bash -c "grep -q 'rm -rf' '$W/out.txt' && [ -d '$BK/restore-storage-$stamp' ]"
R2="$BK/restore-storage-$stamp"
cp "$d" "$W/good.dump"; cp "$t" "$W/good.tar.gz"; cp "$t.sha256" "$W/good.tar.gz.sha256"; cp "$c" "$W/good.counts"

echo
echo "== 3. Sabotagem: tar sem um arquivo (sha256 refeito de propósito) -> NÃO CONFERE com o caminho =="
sleep 1
bk; d="$(last_dump)"; t="${d%.dump}.storage.tar.gz"; stamp="$(basename "$d" .dump)"; stamp="${stamp#clinic-ai-}"
mkdir "$W/rebuild"; tar --force-local -xzf "$t" -C "$W/rebuild"
victim="$(find "$W/rebuild" -type f -path "*$U1.txt*" | head -1)"
rm -f "$victim"
tar --force-local -czf "$t" -C "$W/rebuild" . && ( cd "$BK" && sha256sum "$(basename "$t")" > "$(basename "$t").sha256" )
# .counts diz storage_files=3, o tar agora tem 2: o restore precisa apanhar pelos dois lados.
rs "$d" clinic_restore_t3; rc=$?
[ "$rc" = 1 ] && grep -q 'NÃO CONFERE' "$W/out.txt" && ok "restore.sh: NÃO CONFERE, código 1" || { bad "devia dar NÃO CONFERE com código 1 (deu $rc)"; sed 's/^/      | /' "$W/out.txt" | tail -12; }
check "a saída lista o caminho que faltou ($ORG/$U1.txt)" grep -q "$ORG/$U1.txt" "$W/out.txt"
# O mesmo tar sem o arquivo, mas com o .counts de quem não sabia dele (storage_files=0): ainda precisa apanhar pelo blob_path.
sed -i 's/^storage_files=.*/storage_files=0/' "${d%.dump}.counts"
rm -rf "$BK/restore-storage-$stamp"
rs "$d" clinic_restore_t3b; rc=$?
[ "$rc" = 1 ] && grep -q 'NÃO CONFERE' "$W/out.txt" && grep -q "$ORG/$U1.txt" "$W/out.txt" && ok "só pelo blob_path também apanha (contagem não basta)" || bad "devia apanhar pelo blob_path mesmo com a contagem em 0 (deu $rc)"

echo
echo "== 4. Sabotagem: .sha256 do tar alterado -> recusa, sem criar banco nem pasta =="
sleep 1
bk; d="$(last_dump)"; t="${d%.dump}.storage.tar.gz"; stamp="$(basename "$d" .dump)"; stamp="${stamp#clinic-ai-}"
printf '%064d  %s\n' 0 "$(basename "$t")" > "$t.sha256"
rs "$d" clinic_restore_t4; rc=$?
[ "$rc" != 0 ] && grep -qi 'sha256' "$W/out.txt" && ok "restore.sh recusou (código $rc) falando de sha256" || { bad "devia recusar por sha256 (deu $rc)"; sed 's/^/      | /' "$W/out.txt" | tail -8; }
check "nenhuma pasta restore-storage-$stamp foi criada" bash -c "[ ! -e '$BK/restore-storage-$stamp' ]"
check "o banco clinic_restore_t4 não foi criado" bash -c "[ -z \"\$(docker exec -i '$DB' psql -U supabase_admin -d postgres -At -c \"select 1 from pg_database where datname = 'clinic_restore_t4'\")\" ]"
# tar presente sem .sha256 também recusa
rm -f "$t.sha256"
rs "$d" clinic_restore_t4b; rc=$?
[ "$rc" != 0 ] && ok "tar sem .sha256 também recusa (código $rc)" || bad "tar sem .sha256 devia recusar"

echo
echo "== 5. Sabotagem: Storage parado -> código != 0, dump preservado, nada pela metade =="
sleep 1
touch -d '30 days ago' "$BK/clinic-ai-19990101-000000.dump" "$BK/clinic-ai-19990101-000000.storage.tar.gz"
docker stop "$ST" > /dev/null
bk; rc=$?
check "Storage parado: a poda tirou o dump velho mas guardou o tar velho (não há tar novo)" bash -c "[ ! -e '$BK/clinic-ai-19990101-000000.dump' ] && [ -e '$BK/clinic-ai-19990101-000000.storage.tar.gz' ]"
d="$(last_dump)"
[ "$rc" != 0 ] && ok "backup.sh saiu com código $rc" || bad "backup.sh devia falhar com o Storage parado"
check "a mensagem diz que o Storage não está rodando" grep -qi 'storage' "$W/out.txt"
check "o dump (e o .sha256 dele) ficou gravado" bash -c "test -s '$d' && test -s '$d.sha256'"
check "nenhum .partial nem .storage.tar.gz com nome final ficou" bash -c "! ls '$BK'/*.partial && [ ! -e '${d%.dump}.storage.tar.gz' ]"
docker start "$ST" > /dev/null && wait_healthy "$ST" && ok "Storage religado" || bad "Storage não voltou"

echo
echo "== 6. Duas vezes no mesmo segundo: o 2º recusa e nada é sobrescrito =="
sleep 1
bk; d="$(last_dump)"; stamp="$(basename "$d" .dump)"; stamp="${stamp#clinic-ai-}"
check "backup bom seguinte: o tar velho foi podado" bash -c "[ ! -e '$BK/clinic-ai-19990101-000000.storage.tar.gz' ]"
sum1="$(sha256sum "$d" | cut -d' ' -f1)"
DB_CONTAINER="$DB" STORAGE_CONTAINER="$ST" BACKUP_DIR="$BK" BACKUP_STAMP="$stamp" "$HERE/backup.sh" > "$W/out.txt" 2>&1; rc=$?
[ "$rc" != 0 ] && ok "2º backup com o mesmo stamp recusou (código $rc)" || bad "2º backup devia recusar"
check "o dump original continua igual" bash -c "[ \"\$(sha256sum '$d' | cut -d' ' -f1)\" = '$sum1' ]"

echo
echo "== 7. Arquivo gravado enquanto o tar lê aparece como aviso do tar (código 1): não derruba =="
sleep 1
mkdir "$W/shim"
SHIM="$W/shim"; command -v cygpath > /dev/null 2>&1 && SHIM="$(cygpath -u "$W/shim")" # PATH precisa de caminho no estilo do bash
REAL_DOCKER="$(command -v docker)"
cat > "$W/shim/docker" << EOF
#!/usr/bin/env bash
# Finge o aviso "file changed as we read it" do tar do contêiner: roda o tar de verdade e sai com 1.
"$REAL_DOCKER" "\$@"; rc=\$?
case " \$* " in *" tar "*) echo "tar: ./x: file changed as we read it" >&2; exit 1 ;; esac
exit \$rc
EOF
chmod +x "$W/shim/docker"
PATH="$SHIM:$PATH" bk; rc=$?
d="$(last_dump)"
[ "$rc" = 0 ] && ok "backup.sh saiu com 0 mesmo com o aviso do tar" || { bad "o aviso 'arquivo mudou' derrubou o backup (código $rc)"; sed 's/^/      | /' "$W/out.txt" | tail -6; }
check "o tar gravado é válido" bash -c "gzip -t '${d%.dump}.storage.tar.gz' && tar --force-local -tzf '${d%.dump}.storage.tar.gz' > /dev/null"
# Se o tar vier cortado (Storage morreu no meio), o gzip não fecha: aí SIM tem de falhar.
cat > "$W/shim/docker" << EOF
#!/usr/bin/env bash
case " \$* " in *" tar "*) head -c 700 /dev/urandom; exit 1 ;; esac
exec "$REAL_DOCKER" "\$@"
EOF
sleep 1
PATH="$SHIM:$PATH" bk; rc=$?
d="$(last_dump)"
[ "$rc" != 0 ] && ok "tar cortado/inválido derruba o backup (código $rc)" || bad "tar inválido passou como bom"
check "e nada com nome final de tar ficou para esse stamp" bash -c "[ ! -e '${d%.dump}.storage.tar.gz' ] && ! ls '$BK'/*.partial"

# Docker exec que falha (Storage caiu entre a checagem e o tar): sai 1 sem nada no fluxo = tar "vazio" válido.
cat > "$W/shim/docker" << EOF
#!/usr/bin/env bash
case " \$* " in *" tar "*) exit 1 ;; esac
exec "$REAL_DOCKER" "\$@"
EOF
sleep 1
PATH="$SHIM:$PATH" bk; rc=$?
d="$(last_dump)"
[ "$rc" != 0 ] && ok "tar vazio com o Storage cheio derruba o backup (código $rc)" || bad "tar vazio passou como bom"
check "sem tar com nome final nesse carimbo e o dump ficou" bash -c "[ ! -e '${d%.dump}.storage.tar.gz' ] && test -s '$d'"

echo
echo "== 8. Nome de backup esquisito: restore.sh não monta pasta com caractere fora de [A-Za-z0-9_-] =="
cp "$W/good.dump" "$BK/clinic-ai-bad name\$x.dump"
cp "$W/good.tar.gz" "$BK/clinic-ai-bad name\$x.storage.tar.gz"
cp "$W/good.tar.gz.sha256" "$BK/clinic-ai-bad name\$x.storage.tar.gz.sha256"
cp "$W/good.counts" "$BK/clinic-ai-bad name\$x.counts"
rs "$BK/clinic-ai-bad name\$x.dump" clinic_restore_t8; rc=$?
[ "$rc" != 0 ] && ok "recusou (código $rc)" || bad "devia recusar nome com espaço e \$"
check "nenhuma pasta restore-storage-* com o nome esquisito" bash -c "! ls -d '$BK'/restore-storage-*bad* 2> /dev/null"

echo
echo "== 9. Restauração só do banco (sem tar ao lado) continua funcionando como antes; sem .counts NÃO é CONFERE =="
# Tar sumiu mas o .counts diz que havia arquivos: NÃO CONFERE, sem criar banco.
cp "$W/good.dump" "$BK/clinic-ai-20190101-000000.dump"; cp "$W/good.counts" "$BK/clinic-ai-20190101-000000.counts"
rs "$BK/clinic-ai-20190101-000000.dump" clinic_restore_t9a; rc=$?
[ "$rc" = 1 ] && grep -q 'NÃO CONFERE' "$W/out.txt" && ok "tar ausente com storage_files no .counts: NÃO CONFERE (código 1)" || bad "tar ausente devia dar NÃO CONFERE (deu $rc)"
# Storage falhou na noite do backup: .counts sem storage_files mas com knowledge_files=2 e sem tar.
cp "$W/good.dump" "$BK/clinic-ai-20180101-000000.dump"; grep -v '^storage_files=' "$W/good.counts" > "$BK/clinic-ai-20180101-000000.counts"
rs "$BK/clinic-ai-20180101-000000.dump" clinic_restore_t9c; rc=$?
[ "$rc" = 1 ] && grep -q 'NÃO CONFERE' "$W/out.txt" && ok "Storage falhou na noite (dump sem tar, com fontes): NÃO CONFERE (código 1)" || bad "dump sem tar e com fontes devia dar NÃO CONFERE (deu $rc)"
# Backup antigo (sem storage_files no .counts e sem tar): continua valendo.
cp "$W/good.dump" "$BK/clinic-ai-20200101-000000.dump"; grep -v -e '^storage_files=' -e '^knowledge_files=' "$W/good.counts" > "$BK/clinic-ai-20200101-000000.counts"
rs "$BK/clinic-ai-20200101-000000.dump" clinic_restore_t9; rc=$?
[ "$rc" = 0 ] && grep -q 'CONFERE' "$W/out.txt" && ok "CONFERE sem tar ao lado" || { bad "restore sem tar devia CONFERIR (deu $rc)"; sed 's/^/      | /' "$W/out.txt" | tail -8; }

rm -f "$BK/clinic-ai-20200101-000000.counts"
rs "$BK/clinic-ai-20200101-000000.dump" clinic_restore_t9b; rc=$?
[ "$rc" != 0 ] && ! grep -q '^CONFERE' "$W/out.txt" && ok "sem .counts recusa dizer CONFERE (código $rc)" || bad "sem .counts não pode dar CONFERE"

echo
echo "== 10. Voltar o Storage de verdade (o passo a passo do README): volume novo e vazio recebe a pasta conferida =="
IMG="$(docker inspect -f '{{.Config.Image}}' "$ST")"
docker stop "$ST" > /dev/null
# Só na pilha descartável: simula o volume perdido esvaziando-o. Na VPS NINGUÉM esvazia nada: o volume é recriado vazio.
docker run --rm -v "${P}_storage-data:/data" --entrypoint sh "$IMG" -c 'find /data -mindepth 1 -delete' > /dev/null
check "volume esvaziado (simulando a perda)" bash -c "[ \"\$(docker run --rm -v '${P}_storage-data:/data' --entrypoint sh '$IMG' -c 'find /data -type f | wc -l' | tr -d '[:space:]')\" = 0 ]"
docker run --rm -v "${P}_storage-data:/data" -v "$R2:/restore:ro" --entrypoint cp "$IMG" -a /restore/. /data/ \
  && ok "cp -a da pasta restaurada para o volume (comando do README)" || bad "o cp do README falhou"
docker start "$ST" > /dev/null && wait_healthy "$ST" && ok "Storage subiu com o volume reposto" || bad "Storage não subiu"
got="$(docker exec "$ST" node -e '
  fetch("http://127.0.0.1:5000/object/authenticated/knowledge/" + process.argv[1], { headers: { Authorization: "Bearer " + process.env.SERVICE_KEY } })
    .then(async (r) => console.log(r.status + " " + (await r.text())))' "$ORG/$U1.txt")"
[ "$got" = "200 jejum de oito horas ok" ] && ok "a API do Storage devolve o arquivo reposto: $got" || bad "download depois de repor: '$got'"

echo
if [ "$fails" = 0 ]; then echo "RESULTADO: TUDO PASSOU"; else echo "RESULTADO: $fails verificação(ões) FALHARAM"; fi
exit "$([ "$fails" = 0 ] && echo 0 || echo 1)"
