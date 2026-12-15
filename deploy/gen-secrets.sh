#!/usr/bin/env bash
# Cria o .env da produção com segredos aleatórios. NUNCA sobrescreve um .env existente.
#   uso: ./gen-secrets.sh https://app.exemplo.com.br
# Gera: POSTGRES_PASSWORD, JWT_SECRET, ANON_KEY e SERVICE_ROLE_KEY (JWT HS256 de 10 anos),
# AUDIT_CONTEXT_SECRET, AUTH_COOKIE_SECRET, AUTH_LINK_SECRET e APP_ENCRYPTION_KEY (base64, 32 bytes). Os valores NÃO são impressos.
# Realtime: REALTIME_DB_ENC_KEY (16 caracteres) e REALTIME_SECRET_KEY_BASE (64 caracteres).
set -euo pipefail
umask 077
cd "$(dirname "$0")"

[ $# -eq 1 ] || { echo "uso: $0 https://dominio-do-app" >&2; exit 2; }
site="${1%/}"
case "$site" in https://*) ;; *) echo "SITE_URL precisa começar com https://" >&2; exit 2 ;; esac
domain="${site#https://}"
case "$domain" in */* | '' ) echo "Informe só a origem (https://dominio), sem caminho" >&2; exit 2 ;; esac
[ ! -e .env ] || { echo ".env já existe: não sobrescrevo (apague à mão se quiser regerar)" >&2; exit 1; }

rand() { openssl rand -hex "$1"; }
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
jwt() { # $1 = papel, $2 = segredo
  local now exp header payload sig
  now="$(date +%s)"; exp=$((now + 315360000))
  header="$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)"
  payload="$(printf '{"role":"%s","iss":"supabase","iat":%s,"exp":%s}' "$1" "$now" "$exp" | b64url)"
  sig="$(printf '%s.%s' "$header" "$payload" | openssl dgst -sha256 -hmac "$2" -binary | b64url)"
  printf '%s.%s.%s' "$header" "$payload" "$sig"
}

jwt_secret="$(rand 32)"
{
  echo "SITE_URL=$site"
  echo "APP_DOMAIN=$domain"
  echo "POSTGRES_PASSWORD=$(rand 24)"
  echo "JWT_SECRET=$jwt_secret"
  echo "JWT_EXP=3600"
  echo "ANON_KEY=$(jwt anon "$jwt_secret")"
  echo "SERVICE_ROLE_KEY=$(jwt service_role "$jwt_secret")"
  echo "AUDIT_CONTEXT_SECRET=$(rand 32)"
  echo "AUTH_COOKIE_SECRET=$(rand 32)"
  echo "AUTH_LINK_SECRET=$(rand 32)"
  echo "APP_ENCRYPTION_KEY=$(openssl rand -base64 32)"
  echo "REALTIME_DB_ENC_KEY=$(rand 8)"
  echo "REALTIME_SECRET_KEY_BASE=$(rand 32)"
  echo "APP_PORT=3400"
  echo "REST_PORT=3401"
  echo "AUTH_PORT=3402"
  echo "REALTIME_PORT=3403"
  echo "SMTP_HOST="
  echo "SMTP_PORT=587"
  echo "SMTP_USER="
  echo "SMTP_PASS="
  echo "SMTP_ADMIN_EMAIL="
  echo "APP_VERSION=prod"
} > .env
chmod 600 .env
echo ".env criado (permissão 600). Segredos não foram impressos."
