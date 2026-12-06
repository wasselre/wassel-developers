#!/bin/bash
# The WhatsApp gateway (WAHA + its relay) on a company stack's own server in Dammam (compose.stack.yml).
# Run on the server as root, from a folder holding compose.stack.yml, Dockerfile.relay, proxy.mjs,
# server.mjs, tenancy.mjs and images.json (copied from wassel-developers infra/whatsapp):
#
#   sudo bash stack-install.sh <project> <stack> <data host> <relay port> <tenant> [max sessions]
#   e.g. sudo bash stack-install.sh wassel-wd-test wd-test test-data.app.wassel.re 8081 test9f86d081 3
#
# Keys come from Secret Manager (<stack>-waha-api-key, <stack>-waha-tenant-key; wassel-infra company-stack
# function_secrets, the server reads them). They are minted from outside, never here, and never printed:
# the relay gets the API key, WAHA only its SHA-512, the relay's tenant table only the tenant key's SHA-256.
# Running it again keeps WAHA's sessions (Docker volumes) and only restarts what changed.
set -euo pipefail
PROJECT=${1:?project}; STACK=${2:?stack}; HOST=${3:?data host}; PORT=${4:?relay port}; TENANT=${5:?tenant}; MAX=${6:-3}
[[ "$PROJECT" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || { echo "bad project"; exit 2; }
[[ "$STACK" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || { echo "bad stack"; exit 2; }
[[ "$HOST" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "bad host"; exit 2; }
[[ "$PORT" =~ ^[0-9]{4,5}$ ]] && (( PORT >= 1024 && PORT <= 65535 && PORT != 8000 )) || { echo "bad port"; exit 2; }
[[ "$TENANT" =~ ^[a-z][a-z0-9]{1,15}$ ]] || { echo "bad tenant"; exit 2; }
[[ "$MAX" =~ ^[0-9]{1,3}$ ]] && (( MAX >= 1 )) || { echo "bad max sessions"; exit 2; }
for f in compose.stack.yml Dockerfile.relay proxy.mjs server.mjs tenancy.mjs images.json; do
  [ -f "$f" ] || { echo "missing $f"; exit 2; }
done

DIR=/mnt/data/whatsapp
umask 077
mkdir -p "$DIR"
cp compose.stack.yml Dockerfile.relay proxy.mjs server.mjs tenancy.mjs "$DIR"/

secret() {
  local v
  v=$(gcloud secrets versions access latest --secret="$STACK-$1" --project="$PROJECT" 2>/dev/null) || { echo "$STACK-$1 has no value yet: mint it first (nothing changed)" >&2; exit 3; }
  [[ "$v" =~ ^[0-9a-f]{64}$ ]] || { echo "$STACK-$1 is not 64 hex characters (nothing changed)" >&2; exit 3; }
  printf '%s' "$v"
}
api_key=$(secret waha-api-key)
tenant_key=$(secret waha-tenant-key)
[ "$api_key" != "$tenant_key" ] || { echo "the two keys must differ (nothing changed)" >&2; exit 3; }
api_hash=$(printf '%s' "$api_key" | sha512sum | cut -d' ' -f1)
tenant_hash=$(printf '%s' "$tenant_key" | sha256sum | cut -d' ' -f1)
unset tenant_key

image() { python3 -c 'import json,sys; print(json.load(open("images.json"))[sys.argv[1]])' "$1"; }
waha=$(image waha); node=$(image node)
[[ "$waha" == devlikeapro/waha@sha256:* && "$node" == node@sha256:* ]] || { echo "images.json must pin digests" >&2; exit 2; }

{
  echo "APP_WAHA_IMAGE=$waha"
  echo "APP_NODE_IMAGE=$node"
  echo "APP_WHATSAPP_HOST=$HOST"
  echo "APP_RELAY_PORT=$PORT"
  echo "APP_WAHA_API_KEY=$api_key"
  echo "APP_WAHA_API_KEY_HASH=sha512:$api_hash"
  echo "GATEWAY_TENANTS=[{\"tenant\":\"$TENANT\",\"keySha256\":\"$tenant_hash\",\"prefix\":\"app_${TENANT}_\",\"maxSessions\":$MAX,\"ratePerMinute\":60}]"
} > "$DIR/.env.gateway.new"
unset api_key
chmod 600 "$DIR/.env.gateway.new"
mv "$DIR/.env.gateway.new" "$DIR/.env.gateway"
umask 022

cd "$DIR"
docker compose -f compose.stack.yml --env-file .env.gateway --profile manual-whatsapp up -d --build 2>&1 | tail -3
for i in $(seq 1 40); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/healthz" || true)
  [ "$code" = 200 ] && break
  sleep 3
done
echo "relay /healthz on $PORT: ${code:-none} (200 = WAHA answers through the relay)"
docker compose -f compose.stack.yml --env-file .env.gateway --profile manual-whatsapp ps --format '{{.Service}} {{.State}}'
