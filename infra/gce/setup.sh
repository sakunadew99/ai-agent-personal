#!/usr/bin/env bash
# Sakuna on a Google Cloud e2-micro VM (Always Free). Run on the VM, from a checkout of this repo:
#
#   SITE=sakuna-you.duckdns.org GHCR_OWNER=<your-github-user> GHCR_TOKEN=<token with read:packages> bash infra/gce/setup.sh
#
# First run: installs swap + Docker, creates /opt/sakuna with a new .env (random secrets) and stops so you can paste
# your keys into it. Second run (same command): pulls the images and starts the database, API, timer and HTTPS.
# Safe to run again any time (it only updates files and restarts what changed).
set -euo pipefail

APP=/opt/sakuna
HERE="$(cd "$(dirname "$0")" && pwd)"
: "${SITE:?Set SITE to your free hostname, e.g. SITE=sakuna-you.duckdns.org (see infra/gce/README.md)}"
: "${GHCR_OWNER:?Set GHCR_OWNER to your GitHub user name}"
GHCR_OWNER="$(echo "$GHCR_OWNER" | tr '[:upper:]' '[:lower:]')"

echo "==> 2 GB swap (1 GB of RAM is tight for Postgres + the API)"
if ! sudo swapon --show | grep -q '/swapfile'; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-sakuna-swap.conf >/dev/null
  sudo sysctl -q -p /etc/sysctl.d/99-sakuna-swap.conf
fi

echo "==> Docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh   # Docker's official install script
  sudo sh /tmp/get-docker.sh
fi
sudo usermod -aG docker "$USER" || true
echo '{ "log-driver": "json-file", "log-opts": { "max-size": "5m", "max-file": "2" } }' | sudo tee /etc/docker/daemon.json >/dev/null
sudo systemctl restart docker

echo "==> Files in $APP"
sudo mkdir -p "$APP/dump"
sudo chown -R "$USER" "$APP"
cp "$HERE/docker-compose.gce.yml" "$HERE/Caddyfile" "$HERE/ticker.sh" "$APP/"
cp "$HERE/../scripts/move-from-supabase.sh" "$APP/move-db.sh"      # same copy script as the Oracle setup
cat > "$APP/compose.env" <<EOF
GHCR_OWNER=$GHCR_OWNER
SITE_ADDRESS=$SITE
EOF

if [ ! -f "$APP/.env" ]; then
  PG_PASS="$(openssl rand -hex 24)"
  umask 077
  cat > "$APP/.env" <<EOF
# Sakuna API settings on this VM. Never commit or share this file.
POSTGRES_USER=sakuna
POSTGRES_DB=sakuna
POSTGRES_PASSWORD=$PG_PASS
DATABASE_URL=postgresql+psycopg://sakuna:$PG_PASS@db:5432/sakuna
REGISTRATION_OPEN=false
JWT_SECRET=$(openssl rand -hex 32)
SERVICE_TOKEN=$(openssl rand -hex 32)
# Your website on Vercel (comma-separated), e.g. https://sakuna-ai.vercel.app
CORS_ORIGINS=
# Copy these from your Render service (Dashboard > Environment). TOKEN_ENCRYPTION_KEY must be the SAME value,
# or Sakuna can't read your saved Google (Gmail/Drive/Calendar) connection.
OPENAI_API_KEY=
TOKEN_ENCRYPTION_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=
HF_TOKEN=
EOF
  echo
  echo "Created $APP/.env with new secrets. Now paste your keys into it:"
  echo "    nano $APP/.env"
  echo "then run this same command again."
  exit 0
fi

cd "$APP"
C="sudo docker compose --env-file compose.env -f docker-compose.gce.yml"
if [ -n "${GHCR_TOKEN:-}" ]; then
  echo "==> GitHub Packages login (to pull your private images)"
  echo "$GHCR_TOKEN" | sudo docker login ghcr.io -u "$GHCR_OWNER" --password-stdin
fi

echo "==> Pull images"
$C pull

echo "==> Database"
$C up -d db
for _ in $(seq 1 30); do $C exec -T db pg_isready -U sakuna -d sakuna >/dev/null 2>&1 && break; sleep 2; done

TABLES="$($C exec -T db psql -U sakuna -d sakuna -tAc "select count(*) from information_schema.tables where table_schema='public'" | tr -d '[:space:]')"
if [ "$TABLES" = "0" ] && [ "${FRESH:-}" != "1" ]; then
  echo
  echo "The database is ready and empty. Next, copy your data from Supabase (this also starts the API):"
  echo "    cd $APP && OLD_DATABASE_URL='<your Supabase connection string>' bash move-db.sh"
  echo "(Or start with an empty account instead: run this command again with FRESH=1.)"
  exit 0
fi

echo "==> API, timer and HTTPS"
$C up -d api ticker caddy
echo
echo "Done. In a minute, check:  curl https://$SITE/health"
echo "Logs:  cd $APP && $C logs -f api"
