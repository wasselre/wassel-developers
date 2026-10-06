#!/bin/bash
set -euo pipefail
# Public startup metadata contains project/secret identifiers, never credentials.
umask 077
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq docker.io docker-compose-v2 curl jq ca-certificates
systemctl enable --now docker
mkdir -p /opt/alkhoyool-whatsapp
project=$(curl -fsS -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/project/project-id)
case "$project" in alkhoyool-*) ;; *) exit 1 ;; esac
# Only this dedicated VM account can read its one bundle. No project-wide editor role.
token=$(curl -fsS -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token | jq -er .access_token)
curl -fsS -H "Authorization: Bearer $token" "https://secretmanager.googleapis.com/v1/projects/$project/secrets/alkhoyool-whatsapp-bundle/versions/latest:access" |
  jq -er .payload.data | base64 -d > /opt/alkhoyool-whatsapp/bundle.tar.gz
unset token
cd /opt/alkhoyool-whatsapp
tar -xzf bundle.tar.gz
chmod 600 .env.gateway
rm bundle.tar.gz
docker compose --env-file .env.gateway --profile manual-whatsapp up -d --build
# Volumes and TLS certificates survive container restarts; disk auto-delete is off.
printf 'Alkhoyool WhatsApp containers started; verify TLS, access and identity before activation.\n'
