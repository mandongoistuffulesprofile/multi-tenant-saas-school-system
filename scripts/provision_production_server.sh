#!/usr/bin/env bash
# Provision a fresh Ubuntu/Debian VPS for the canonical single-VPS stack.
#
#   sudo bash scripts/provision_production_server.sh app.termly.co.ke termly.co.ke
#
# The second argument is PLATFORM_DOMAIN, the domain school subdomains hang
# off. It defaults to DOMAIN when omitted. Set COMPLEMENT_HOSTS in the
# environment to write the first school hosts into .env.prod, for example:
#   COMPLEMENT_HOSTS="mandongoi.termly.co.ke kitui-central.termly.co.ke" \
#     sudo -E bash scripts/provision_production_server.sh app.termly.co.ke termly.co.ke
#
# This installs Docker + the Compose plugin, opens only SSH/80/443, generates
# infrastructure/docker/.env.prod with fresh secrets, and runs scripts/deploy.sh.
# Point the domain's A/AAAA record at this host first: the deploy script gates
# on https://<domain>/health/ready, so TLS must be able to complete.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKER_DIR="$ROOT/infrastructure/docker"
ENV_FILE="$DOCKER_DIR/.env.prod"

if [[ "${EUID}" -ne 0 ]]; then
  echo "please run as root (sudo bash scripts/provision_production_server.sh <domain> [platform_domain])" >&2
  exit 1
fi

DOMAIN="${1:-}"
if [[ -z "$DOMAIN" ]]; then
  echo "usage: sudo bash scripts/provision_production_server.sh <domain> [platform_domain]" >&2
  exit 1
fi
PLATFORM_DOMAIN="${2:-${PLATFORM_DOMAIN:-$DOMAIN}}"

echo "[1/5] Installing Docker, the Compose plugin and host tools..."
apt-get update -y
apt-get install -y ca-certificates curl git openssl ufw cron logrotate

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sh /tmp/get-docker.sh
  rm -f /tmp/get-docker.sh
fi
if ! docker compose version >/dev/null 2>&1; then
  apt-get install -y docker-compose-plugin
fi
systemctl enable --now docker

echo "[2/5] Configuring the host firewall (UFW)..."
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

if systemctl is-active --quiet nginx; then
  echo "WARNING: nginx is still running; stop and disable it so Caddy can bind 80/443." >&2
fi

echo "[3/5] Preparing $ENV_FILE..."
if [[ ! -f "$ENV_FILE" ]]; then
  umask 077
  DB_PASSWORD=$(openssl rand -hex 24)
  cat >"$ENV_FILE" <<EOF
DOMAIN=$DOMAIN
# Domain school subdomains hang off, for example termly.co.ke. Inlined into
# the SPA when the web image is built.
PLATFORM_DOMAIN=$PLATFORM_DOMAIN
# Extra school hosts Caddy serves with TLS, for example
# "mandongoi.termly.co.ke kitui-central.termly.co.ke". Leave empty to serve
# only DOMAIN. Fill before the first deploy so the certificates can be issued.
COMPLEMENT_HOSTS=${COMPLEMENT_HOSTS:-}
APP_VERSION=$(date -u +%Y%m%d%H%M%S)

POSTGRES_USER=skulapp_app
POSTGRES_PASSWORD=$DB_PASSWORD
POSTGRES_DB=skulapp

DATABASE_URL=postgres://skulapp_app:$DB_PASSWORD@postgres:5432/skulapp?sslmode=disable
DATABASE_URL_UNPOOLED=
ADMIN_DATABASE_URL=
REDIS_URL=redis://redis:6379/0

# Off-host backups. Fill these in for Cloudflare R2 or another S3 provider.
BACKUP_S3=
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_DEFAULT_REGION=auto
AWS_ENDPOINT_URL=

# Rotating the JWT key invalidates every active session.
JWT_SIGNING_KEY=$(openssl rand -hex 32)

# Set this same value in the Daraja portal callback header.
MPESA_WEBHOOK_TOKEN=$(openssl rand -hex 32)
MPESA_ALLOWED_IPS=

# Required by /metrics; Caddy blocks /metrics publicly.
METRICS_TOKEN=$(openssl rand -hex 32)
EOF
  chmod 600 "$ENV_FILE"
  echo "generated $ENV_FILE with fresh secrets (mode 0600)"
else
  echo "keeping existing $ENV_FILE; review its DOMAIN and secrets"
fi

echo "[4/5] Scheduling the nightly backup..."
install -d -m 0755 /var/backups/skulapp
cat >/etc/cron.d/skulapp-backup <<EOF
# Nightly backup of the Compose postgres container at 02:15 server time.
# Logs rotate weekly through /etc/logrotate.d/skulapp-backup.
15 2 * * * root BACKUP_DIR=/var/backups/skulapp $ROOT/scripts/backup_compose.sh >> /var/log/skulapp-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/skulapp-backup
cat >/etc/logrotate.d/skulapp-backup <<EOF
/var/log/skulapp-backup.log {
  weekly
  rotate 8
  compress
  missingok
  notifempty
}
EOF
chmod 644 /etc/logrotate.d/skulapp-backup

# The postgres dump needs the server running; the first run is after deploy.
echo "[5/5] Building and deploying..."
APP_VERSION="${APP_VERSION:-$(date -u +%Y%m%d%H%M%S)}" DOMAIN="$DOMAIN" \
  "$ROOT/scripts/deploy.sh"

echo "done. Next: add each school host to COMPLEMENT_HOSTS in $ENV_FILE and recreate caddy (docs/RUNBOOK.md), point Daraja at https://$DOMAIN/webhooks/mpesa/c2b, run $ROOT/scripts/backup_compose.sh once, and review docs/RUNBOOK.md."
