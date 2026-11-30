#!/usr/bin/env bash
set -euo pipefail
cd /app
mkdir -p /app/dados /sessao
echo "[entrada] painel em 0.0.0.0:${PORT:-3000}"
npx next start -H 0.0.0.0 -p "${PORT:-3000}" &
PAINEL=$!
echo "[entrada] servico whatsapp (4320)"
( cd /sessao && exec /app/servicos/whatsapp/node_modules/.bin/tsx /app/servicos/whatsapp/src/index.ts ) &
WA=$!
echo "[entrada] coletor 20s"
node /app/scripts/coletor-loop.mjs &
COL=$!
encerrar() {
  kill -TERM "$PAINEL" "$WA" "$COL" 2>/dev/null || true
  wait || true
  exit 0
}
trap encerrar TERM INT
wait -n
echo "[entrada] um processo caiu; encerrando o resto"
encerrar
