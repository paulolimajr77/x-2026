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
- Variáveis opcionais: DB_CONTAINER, DB_USER, DB_NAME, BACKUP_DIR, RETENTION_DAYS (ver o cabeçalho).

CÓPIA FORA DA VPS
- O computador do dono PUXA os arquivos com scp ou rsync para uma pasta local de backup e confere
  o sha256 depois. A VPS não tem acesso ao computador. O comando exato fica na documentação local.

RESTAURAR E CONFERIR (restore.sh, sempre num banco NOVO)
     ./restore.sh <arquivo.dump>
  Cria clinic_restore_<data>, restaura e compara organizations e app.audit_log com o .counts do
  backup (imprime CONFERE ou NÃO CONFERE). NÃO apaga nada; o comando para remover o banco de teste
  fica impresso e só roda com a confirmação do dono.

PROXY (nginx-clinicai.conf)
- Modelo: troque __DOMINIO__ pelo domínio do app. Guarde cópia do arquivo atual antes de qualquer troca;
  depois: nginx -t e reload.
- Ele sobrescreve X-Real-IP com o IP real. No app: TRUSTED_CLIENT_IP_HEADER=x-real-ip.
- PENDENTE para o compose: o app deve falar com o Auth por URL INTERNA (rede do Docker), para o limite
  de tentativas ver o IP de cada usuário; GoTrue com GOTRUE_RATE_LIMIT_HEADER=x-forwarded-for,
  GOTRUE_DISABLE_SIGNUP=true e SITE_URL=<origem do app>; AUDIT_CONTEXT_SECRET (app) igual a
  app.audit_secret (banco); AUTH_COOKIE_SECRET; SUPABASE_SERVICE_ROLE_KEY. Segredos só no servidor.
