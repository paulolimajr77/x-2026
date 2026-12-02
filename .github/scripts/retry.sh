#!/usr/bin/env bash
# Repete um comando que depende de rede (registro de imagens, Docker) no CI.
# Uso: retry.sh <tentativas> <tempo-limite> <comando...>
# RETRY_CLEANUP: comando opcional rodado entre as tentativas.
# RETRY_WAIT: segundos de espera entre as tentativas (padrão: 30).
set -u

attempts=$1
limit=$2
shift 2

for ((i = 1; i <= attempts; i++)); do
  # -k: se o comando ignorar o aviso de parada, é encerrado à força.
  timeout -k 30s "$limit" "$@" && exit 0
  status=$?
  echo "::warning::tentativa $i de $attempts falhou (código $status): $*"
  if ((i < attempts)); then
    if [ -n "${RETRY_CLEANUP:-}" ]; then
      timeout -k 10s 2m bash -c "$RETRY_CLEANUP" || true
    fi
    sleep "${RETRY_WAIT:-30}"
  fi
done

exit "$status"
