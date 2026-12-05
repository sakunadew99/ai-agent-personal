#!/usr/bin/env bash
# Copy your data from Supabase into the database on your own VM. Run ONCE, on the VM, BEFORE the API first starts
# (before the first deploy.sh on Oracle; setup.sh stops at the right moment on Google Cloud).
#
#   Oracle VM:   cd /opt/sakuna && OLD_DATABASE_URL='<supabase url>' bash scripts/move-from-supabase.sh
#   Google VM:   cd /opt/sakuna && OLD_DATABASE_URL='<supabase url>' bash move-db.sh
#
# <supabase url>: Supabase > Connect > Session pooler (port 5432) URI with your password, or the direct connection.
# Not the 6543 (transaction pooler) one. Supabase is only READ: your data stays there as a backup.
# Works for Supabase on Postgres 15, 16 or 17 (dumped with a Postgres 17 client, restored into Postgres 17).
set -euo pipefail

: "${OLD_DATABASE_URL:?Set OLD_DATABASE_URL to your Supabase connection string (see the comment at the top)}"
OLD="${OLD_DATABASE_URL/postgresql+psycopg:/postgresql:}"

# Which setup is this? (the script lives in /opt/sakuna or /opt/sakuna/scripts)
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT=""
for d in "$HERE" "$HERE/.."; do
  if [ -f "$d/docker-compose.prod.yml" ] || [ -f "$d/docker-compose.gce.yml" ]; then ROOT="$(cd "$d" && pwd)"; break; fi
done
[ -n "$ROOT" ] || { echo "Run this from /opt/sakuna (no docker-compose.prod.yml or docker-compose.gce.yml found)." >&2; exit 1; }
cd "$ROOT"
DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="sudo docker"
if [ -f docker-compose.prod.yml ]; then
  KIND=oracle; C="$DOCKER compose -f docker-compose.prod.yml"
  # shellcheck disable=SC1091
  set -a; [ -f .env ] && . ./.env; set +a
  export TAG="${TAG:-main}"     # image tag for compose before the first deploy.sh (only the db service starts here)
else
  KIND=gce; C="$DOCKER compose --env-file compose.env -f docker-compose.gce.yml"
fi
DB_USER="${POSTGRES_USER:-sakuna}"; DB_NAME="${POSTGRES_DB:-sakuna}"
PG="$DOCKER run --rm -v $ROOT/dump:/dump postgres:17"
mkdir -p dump
q() { $C exec -T db psql -U "$DB_USER" -d "$DB_NAME" -tAc "$1" | tr -d '[:space:]'; }

echo "==> Database only (the API stays off while copying)"
for s in api worker ticker mcp web; do $C stop "$s" >/dev/null 2>&1 || true; done
$C up -d db
for _ in $(seq 1 30); do $C exec -T db pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1 && break; sleep 2; done

if [ "$(q "select count(*) from information_schema.tables where table_schema='public'")" != "0" ]; then
  echo "The VM database already has tables, so nothing was copied (your VM data is untouched)."
  echo "To copy again into an empty database: $C down && $DOCKER volume ls | grep pgdata   (then remove that volume)"
  exit 1
fi

echo "==> Supabase: version and where pgvector lives"
$PG psql "$OLD" -tAc "show server_version" | sed 's/^/    Postgres /'
VSCHEMA="$($PG psql "$OLD" -tAc "select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'vector'" | tr -d '[:space:]')"
VSCHEMA="${VSCHEMA:-public}"
echo "    pgvector schema: $VSCHEMA"
$C exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" <<SQL
CREATE SCHEMA IF NOT EXISTS "$VSCHEMA";
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA "$VSCHEMA";
ALTER DATABASE "$DB_NAME" SET search_path = public, "$VSCHEMA";
SQL

echo "==> Dump from Supabase (your tables in 'public')"
$PG pg_dump "$OLD" --format=custom --no-owner --no-privileges --schema=public --file=/dump/supabase.dump
ls -lh dump/supabase.dump

echo "==> Restore into the VM database"
$C cp dump/supabase.dump db:/tmp/supabase.dump
$C exec -T db pg_restore --no-owner --no-privileges --exit-on-error -U "$DB_USER" -d "$DB_NAME" /tmp/supabase.dump
$C exec -T db rm -f /tmp/supabase.dump

echo "==> Check (rows: Supabase -> VM)"
for t in users tasks expenses income habits journal_entries notes; do
  printf '    %-16s %8s -> %s\n' "$t" "$($PG psql "$OLD" -tAc "select count(*) from public.$t" 2>/dev/null | tr -d '[:space:]')" "$(q "select count(*) from public.$t" 2>/dev/null)"
done

if [ "$KIND" = gce ]; then
  echo "==> Start the API (it applies newer migrations by itself), timer and HTTPS"
  $C up -d api ticker caddy
  echo "Done. Check: curl https://\$SITE_ADDRESS/health"
else
  echo
  echo "Copied. Now do the first deploy (it runs the newer migrations and starts everything):"
  echo "    ./deploy.sh <commit-sha>"
fi
echo "The dump file in $ROOT/dump/ contains your data: delete it (rm dump/supabase.dump) once everything works."
