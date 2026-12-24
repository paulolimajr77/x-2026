DEPLOY DO CLINIC-AI NA VPS (modelos e scripts)  -  tarefa 0.12
================================================================
Este texto é genérico de propósito (o repositório é público). Endereço, usuário, chaves e o
inventário da VPS ficam só na documentação local do dono.

REGRAS
- Servidor compartilhado: mexer só no que é deste produto. Nada é apagado sem o dono confirmar,
  item por item. Nunca rodar seed nem "db reset" em produção.
- O proxy da frente é o nginx do host com certbot (não Caddy): ver nginx-clinicai.conf.

BACKUP (backup.sh, diário, na VPS)
1) Uma vez, como root/sudo, criar a pasta do backup e dar posse ao usuário que roda o cron:
     sudo install -d -m 700 -o <usuario> -g <usuario> /var/backups/clinic-ai
2) Copiar backup.sh e restore.sh para a VPS e dar chmod +x.
3) Testar à mão e conferir o arquivo gerado.
4) Agendar acrescentando UMA linha ao crontab do usuário (não substituir o crontab):
     30 3 * * * <pasta>/backup.sh >> /var/backups/clinic-ai/backup.log 2>&1
- Retenção: 14 dias (só arquivos clinic-ai-* dentro da pasta do backup).
- O backup tem dado de clínica e hashes de senha: permissão 600, pasta 700, nunca vai para o git.
- Variáveis opcionais: DB_CONTAINER, DB_USER, DB_NAME, STORAGE_CONTAINER, BACKUP_DIR, RETENTION_DAYS (ver o cabeçalho).
- Cada backup tem, com o mesmo carimbo: clinic-ai-<carimbo>.dump (banco), .storage.tar.gz (os arquivos do
  Storage: /var/lib/storage do contêiner clinic-ai-storage, lido DENTRO dele, só leitura), um .sha256 de cada e o
  .counts (organizations, audit_log, knowledge_files = fontes do acervo, arquivadas inclusive, e storage_files).
  O banco é copiado ANTES dos arquivos: um arquivo a mais no tar é só órfão; fonte sem arquivo não acontece.
- Storage parado ou tar falhando (disco cheio): o dump já gravado FICA, nada pela metade fica com nome final
  (o .partial some) e o script sai com código 1 e uma mensagem dizendo que os ARQUIVOS não foram copiados.
  Dois backups no mesmo segundo: o segundo recusa (código 2) e não sobrescreve nada.
- Um arquivo gravado enquanto o tar lê só vira aviso do tar; o que decide é o tar gravado estar íntegro.
- Limite conhecido: o tar do contêiner (busybox) não leva os atributos estendidos do arquivo, onde o Storage
  guardava o tipo do conteúdo (Content-Type). Depois de restaurar, o arquivo volta com o mesmo conteúdo e o
  tipo application/octet-stream; o tipo certo continua no banco (storage.objects) e o app lê pela extensão.
- Roteiro de teste (pilha descartável, nome de projeto t212s, nada de produção): ./teste-backup-storage.sh

CÓPIA FORA DA VPS
- O computador do dono PUXA os arquivos com scp ou rsync para uma pasta local de backup e confere
  o sha256 depois. A VPS não tem acesso ao computador. O comando exato fica na documentação local.

RESTAURAR E CONFERIR (restore.sh, sempre num banco NOVO)
     ./restore.sh <arquivo.dump>
  Cria clinic_restore_<data>, restaura e compara organizations e app.audit_log com o .counts do
  backup (imprime CONFERE ou NÃO CONFERE). NÃO apaga nada; o comando para remover o banco de teste
  fica impresso e só roda com a confirmação do dono.
  Se houver clinic-ai-<carimbo>.storage.tar.gz ao lado do dump, o restore.sh também: confere o sha256 do tar
  (sem .sha256 ou diferente: recusa ANTES de criar o banco), extrai numa pasta NOVA
  restore-storage-<carimbo> ao lado do backup (nunca no volume de produção), confere a quantidade de arquivos
  contra storage_files e que todo blob_path de public.knowledge_sources do banco restaurado existe nela.
  Faltou algum: NÃO CONFERE, código 1, com a lista dos caminhos. Fora esse caso, imprime CONFERE; o comando
  para remover a pasta também só vem impresso.

VOLTAR O STORAGE DE VERDADE (só com ordem do dono; quem roda é uma pessoa)
  Só se o volume storage-data se perdeu ou ficou ruim. O backup do banco e o do volume são do mesmo carimbo.
  1) ./restore.sh <backup>.dump   e esperar "CONFERE" (isso monta a pasta restore-storage-<carimbo>).
  2) docker compose --env-file .env -f compose.yml stop storage
  3) Volume perdido: recriá-lo VAZIO pelo compose (docker compose ... up --no-start storage). Volume com
     conteúdo: NÃO apagar; o passo 4 só acrescenta/sobrescreve arquivos com o mesmo nome.
  4) docker run --rm -v clinic-ai_storage-data:/data -v "$PWD/restore-storage-<carimbo>":/restore:ro \
       --entrypoint cp supabase/storage-api:v1.110.0 -a /restore/. /data/
     (o nome do volume é <projeto do compose>_storage-data; ver docker volume ls)
  5) docker compose --env-file .env -f compose.yml up -d storage; esperar healthy e conferir um arquivo.
  O banco de produção NÃO é tocado por estes passos. Voltar o banco é outra decisão (não coberta aqui).

SUBIR DO ZERO (compose.yml)
Pilha: banco (supabase/postgres), Auth (GoTrue), REST (PostgREST), Realtime, o app e o worker. Sem
Studio, Storage, funções de borda nem pooler (entram quando alguma tarefa precisar). Tudo publica só
em 127.0.0.1 (app 3400, REST 3401, Auth 3402, Realtime 3403); o nginx do host atende a internet.
1) Clonar o repositório na VPS (é público) e entrar em deploy/.
2) ./gen-secrets.sh https://<dominio-do-app>   (cria o .env com segredos aleatórios, sem imprimi-los;
   recusa sobrescrever .env existente). Guarde uma cópia do .env em lugar seguro: sem ele não há como
   religar o sistema com os mesmos segredos.
3) docker compose --env-file .env -f compose.yml up -d --build
4) ./apply-migrations.sh    (aplica as migrations em ordem, uma vez cada, e grava o segredo de
   auditoria no banco). NUNCA rodar seed nem "db reset" na VPS.
5) nginx: instalar o nginx-clinicai.conf (guardando cópia do atual), nginx -t e reload; certificado
   pelo certbot.
6) Conferir: https://<dominio>/api/health responde {"ok":true}, e o login funciona.
7) Conceder o primeiro administrador da plataforma por SQL (com motivo) e, NA MESMA HORA, entrar e
   cadastrar o segundo fator (TOTP) em /admin/mfa: quem chegar primeiro cadastra o fator.
- Novas versões: git pull, docker compose ... up -d --build, ./apply-migrations.sh (só aplica o que falta).
- OPENAI_API_KEY (opcional, no .env): chave de IA reserva da plataforma. Só vale para o provedor
  OpenAI quando a tela /admin/ia não tem chave salva. As chaves salvas na tela são cifradas com
  APP_ENCRYPTION_KEY: trocar essa variável deixa as chaves gravadas inutilizáveis.
- AI_TRANSPORT: deixar VAZIO na VPS. "fake" é só dos testes (não sai pela internet) e em produção
  é recusado sem AI_ALLOW_FAKE_IN_PRODUCTION=1. O compose.yml não repassa essa variável.
- E-mail de convite: o Auth só envia com SMTP configurado (SMTP_* no .env). Sem SMTP o convite não sai.
  O modelo do e-mail de convite (link com token_hash para /auth/confirm) ainda precisa ser configurado
  no Auth (template de convite) antes de convidar clientes.

PROXY (nginx-clinicai.conf)
- Modelo: troque __DOMINIO__ pelo domínio do app. Guarde cópia do arquivo atual antes de qualquer troca;
  depois: nginx -t e reload.
- De fora, o nginx sobrescreve o IP do cliente. O app (no contêiner) chama o próprio domínio pelo gateway
  do Docker e manda o IP do usuário em X-Forwarded-For; só nessa origem (172.16/12) o nginx confia nele, e
  assim o limite de tentativas do Auth vale por usuário e não pelo servidor.
- No app: TRUSTED_CLIENT_IP_HEADER=x-real-ip. No Auth: GOTRUE_RATE_LIMIT_HEADER=x-forwarded-for,
  cadastro aberto desligado, senha com 10+ caracteres, MFA TOTP ligado (já no compose.yml).

REALTIME (clinic-ai-realtime, tarefa 2.4r1)
- Serviço "realtime" do compose.yml (supabase/realtime): avisa a caixa de entrada de que uma conversa
  ou mensagem mudou. O navegador fala com ele em wss://<dominio>/realtime/v1/ (nginx) com o token da
  própria pessoa; a RLS do banco decide o que cada um recebe.
- Variáveis novas no .env (nunca troque depois de o Realtime ter subido):
    REALTIME_DB_ENC_KEY        16 caracteres:  openssl rand -hex 8
    REALTIME_SECRET_KEY_BASE   64 caracteres:  openssl rand -hex 32
  Sem elas o docker compose recusa QUALQUER comando deste compose.yml (de propósito): acrescente-as
  antes da primeira publicação que já tenha este arquivo, mesmo que seja de outra tarefa.
- Publicar pela primeira vez (depois de guardar cópia do .env):
    0) a porta 127.0.0.1:3403 tem de estar livre (servidor compartilhado): ss -ltn | grep :3403
       (nada = livre; ocupada, escolha outra em REALTIME_PORT e no nginx) e conferir a memória com
       free -h (o contêiner usa perto de 250 MB, teto de 512 MB);
    1) acrescentar as duas variáveis ao .env;
    2) ./apply-migrations.sh        (cria o schema _realtime; sem ele o contêiner fica reiniciando);
    3) docker compose --env-file .env -f compose.yml up -d realtime
    4) aplicar o bloco /realtime/v1/ do nginx-clinicai.conf (cópia do atual antes), nginx -t e reload.
- Conferir:
    docker inspect -f '{{.State.Health.Status}}' clinic-ai-realtime          (healthy)
    curl -s -o /dev/null -w '%{http_code}\n' https://<dominio>/realtime/v1/websocket    (401: chegou ao Realtime, sem chave)
- Voltar atrás: docker compose ... stop realtime (a tela continua certa, só atualiza mais devagar).

STORAGE (clinic-ai-storage, tarefa 2.12a)
- Serviço "storage" do compose.yml (supabase/storage-api): guarda os arquivos e os textos do acervo de
  conhecimento, no bucket PRIVADO "knowledge". SEM porta publicada e SEM rota no nginx: só o app e o
  worker falam com ele, pela rede interna (http://storage:5000), com a chave de serviço. O nginx responde 404 em
  /storage/ (bloco novo do nginx-clinicai.conf: aplicar com cópia do atual, nginx -t e reload). Os arquivos ficam no volume storage-data.
- Sem variável nova no .env: ele usa POSTGRES_PASSWORD, JWT_SECRET, ANON_KEY e SERVICE_ROLE_KEY.
- O contêiner entra no banco como supabase_storage_admin, papel que a imagem do banco já cria mas SEM
  senha. Banco de produção que já existe: definir a senha uma vez (a mesma POSTGRES_PASSWORD do .env):
    docker exec -i clinic-ai-db psql -U supabase_admin -d postgres \
      -c "alter role supabase_storage_admin with password '<POSTGRES_PASSWORD>'"
  (Banco novo: db/roles.sql já faz isso na primeira subida.)
- Publicar pela primeira vez (depois do dump e da cópia do .env), NESTA ordem:
    0) memória: free -h (o contêiner usa perto de 80 MB, teto de 256 MB);
    1) docker compose --env-file .env -f compose.yml pull storage
    2) definir a senha do papel (acima);
    3) docker compose --env-file .env -f compose.yml up -d storage
       (na primeira subida ele cria as tabelas do schema storage; esperar ficar healthy);
    4) ./apply-migrations.sh   (a migration 20261212001400 cria o bucket knowledge: sem o Storage ela
       só avisa, fica registrada como aplicada e NÃO roda de novo; nesse caso crie o bucket à mão:
         docker exec -i clinic-ai-db psql -U supabase_admin -d postgres -c "insert into storage.buckets
           (id, name, public, file_size_limit, allowed_mime_types) values ('knowledge', 'knowledge',
           false, 20971520, array['application/pdf','text/markdown','text/x-markdown','text/plain',
           'text/csv']) on conflict (id) do nothing");
    5) o app e o worker novos só depois (a 2.12b ensina os dois a falar com o Storage).
- Conferir:
    docker inspect -f '{{.State.Health.Status}}' clinic-ai-storage            (healthy)
    docker exec clinic-ai-db psql -U postgres -tAc "select id, public from storage.buckets"   (knowledge|f)
    curl -s -o /dev/null -w '%{http_code}\n' https://<dominio>/storage/v1/bucket    (404: sem rota pública)
- Mídia do WhatsApp (tarefa 2.1r): a migration 20261212001530 cria o bucket PRIVADO "conversation-media" (50 MB) e o
  Storage passa a aceitar 50 MB por arquivo (FILE_SIZE_LIMIT): recriar o contêiner (docker compose ... up -d storage)
  antes do app e do worker novos. Sem o Storage no ar a migration só avisa: criar o bucket à mão:
    docker exec -i clinic-ai-db psql -U supabase_admin -d postgres -c "insert into storage.buckets
      (id, name, public, file_size_limit) values ('conversation-media', 'conversation-media', false,
      52428800) on conflict (id) do nothing"
- Voltar atrás: docker compose ... stop storage (o acervo continua no banco, só sem baixar arquivos).
  Os arquivos NÃO estão no dump do banco: o backup.sh copia o volume storage-data num .storage.tar.gz ao lado
  do dump (tarefa 2.12s; como voltar: "VOLTAR O STORAGE DE VERDADE" acima). Sem esse backup, perdido o
  volume o acervo continuaria lendo o que já foi indexado, mas "Tentar de novo" falharia até o material ser
  enviado outra vez.

WHATSAPP POR QR CODE (WAHA, opcional)
- Serviço "waha" do compose.yml, no perfil "waha": sem porta publicada, só a rede interna. O nginx
  responde 404 em /api/webhooks/waha/ (o WAHA chama o app direto, sem passar pela internet).
- Variáveis:
  WHATSAPP_API_KEY          (no .env) chave da API do WAHA. Gere com: openssl rand -hex 32
  WAHA_WEBHOOK_BASE_URL     endereço do app visto pelo WAHA (já no compose.yml: http://clinic-ai-app:3000)
  CHANNEL_TRANSPORT         deixar VAZIO na VPS. "fake" é só dos testes (não envia nada).
  CHANNEL_OUTBOX_FILE       só com "fake": arquivo onde os envios são anotados.
  CHANNEL_ALLOW_FAKE_IN_PRODUCTION   só o E2E do CI usa (=1). Nunca na VPS.
- Ligar:
  1) Pôr WHATSAPP_API_KEY no .env (APP_ENCRYPTION_KEY também precisa estar preenchida).
  2) docker compose --env-file .env -f compose.yml --profile waha up -d --build
  3) Aplicar o modelo novo do nginx (nginx -t e reload) ANTES de conectar o primeiro número.
  4) ./apply-migrations.sh
  5) Em /admin/waha, cadastrar o servidor: endereço http://clinic-ai-waha:3000, a mesma
     WHATSAPP_API_KEY e o número de vagas (sessões).
- O volume waha-sessions guarda o login dos números: apagá-lo obriga a ler o QR code de novo.

WORKER DA FILA (clinic-ai-worker, tarefa 2.8)
- Serviço "worker" do compose.yml (Dockerfile.worker): tira os trabalhos de app.jobs. Hoje envia as
  mensagens que estão na fila (com a proteção de envio do canal) e registra se a IA podia responder.
  Sem ele no ar, as mensagens ficam "na fila" e saem quando ele voltar.
- Variáveis (todas já no compose.yml, a partir do .env; nenhum segredo novo):
  NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, APP_ENCRYPTION_KEY (a mesma do app: decifra a
  chave do servidor WAHA).
  WORKER_DATABASE_URL (opcional, fora do compose.yml): conexão direta para o aviso imediato (LISTEN).
  Sem ela o worker olha a fila a cada 2 s. NÃO use a senha do POSTGRES_PASSWORD (é a do
  superusuário): se um dia for preciso, crie um login só para isso, sem permissão nenhuma.
  Opcionais: WORKER_CONCURRENCY (padrão 4), WORKER_KINDS (ex.: send_message),
  WORKER_HEALTH_PORT (padrão 8081).
  AGENT_TURN_ENABLED (padrão false): true liga o agente de IA no worker (responde as conversas).
  QUEUE_LEASE_MAX_MS (padrão 1800000): teto da renovação da trava de um job preso.
  QUEUE_IDLE_MAX_INTERVAL_MS (sem padrão): com a fila vazia, a busca desacelera até este valor;
  sem ela o worker olha a fila a cada 2 s. Valor inválido: avisa no log e fica no padrão.
  O worker não sobe sem as migrations da versão (log "schema_missing"): rode antes o apply-migrations.
- Publicar (depois do ./apply-migrations.sh):
     GIT_SHA=$(git rev-parse --short HEAD) docker compose --env-file .env -f compose.yml build worker
     docker compose --env-file .env -f compose.yml up -d worker
- Conferir:
     docker inspect -f '{{.State.Health.Status}}' clinic-ai-worker          (healthy)
     docker exec clinic-ai-worker node -e "fetch('http://127.0.0.1:8081/healthz').then(r=>r.text()).then(console.log)"
     docker logs --tail 20 clinic-ai-worker          ("listen_disabled" e "started"; sem "claim_failed")
- Voltar atrás: docker compose ... stop worker  (a fila espera; nada se perde).
