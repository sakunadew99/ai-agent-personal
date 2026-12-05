#!/usr/bin/env bash
# Copy your data from Supabase into the database on this VM (run ONCE, on the VM, before the API first starts).
#
#   cd /opt/sakuna
#   OLD_DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres' bash move-db.sh
#
# Use the Session pooler (port 5432) or direct connection string from Supabase > Connect, not the 6543 one.
# Supabase is only READ: your old data stays there as a backup until you delete it yourself.
set -euo pipefail

cd "$(dirname "$0")"
: "${OLD_DATABASE_URL:?Set OLD_DATABASE_URL to your Supabase connection string (see the comment at the top)}"
OLD="${OLD_DATABASE_URL/postgresql+psycopg:/postgresql:}"
C="sudo docker compose --env-file compose.env -f docker-compose.gce.yml"
PG="sudo docker run --rm -v $PWD/dump:/dump postgres:17"

echo "==> Stop the API while copying (the database keeps running)"
$C stop api ticker >/dev/null 2>&1 || true
$C up -d db
for _ in $(seq 1 30); do $C exec -T db pg_isready -U sakuna -d sakuna >/dev/null 2>&1 && break; sleep 2; done

if [ "$($C exec -T db psql -U sakuna -d sakuna -tAc "select count(*) from information_schema.tables where table_schema='public'")" != "0" ]; then
  echo "The VM database already has tables. To copy again, wipe it first:"
  echo "    $C down && sudo docker volume rm sakuna_pgdata   (deletes the VM copy only)"
  exit 1
fi

echo "==> Where pgvector lives on Supabase (so the copy's column types match)"
VSCHEMA="$($PG psql "$OLD" -tAc "select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'vector'" | tr -d '[:space:]')"
VSCHEMA="${VSCHEMA:-public}"
echo "    vector is in schema: $VSCHEMA"
$C exec -T db psql -v ON_ERROR_STOP=1 -U sakuna -d sakuna <<SQL
CREATE SCHEMA IF NOT EXISTS "$VSCHEMA";
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA "$VSCHEMA";
ALTER DATABASE sakuna SET search_path = public, "$VSCHEMA";
SQL

echo "==> Dump from Supabase (your tables in 'public' only)"
$PG pg_dump "$OLD" --format=custom --no-owner --no-privileges --schema=public --file=/dump/supabase.dump
ls -lh dump/supabase.dump

echo "==> Restore into the VM database"
$C exec -T db pg_restore --no-owner --no-privileges --exit-on-error -U sakuna -d sakuna /dump/supabase.dump

echo "==> Check"
for t in users tasks expenses income habits journal_entries; do
  printf '    %-16s old %-8s new %s\n' "$t" \
    "$($PG psql "$OLD" -tAc "select count(*) from public.$t" 2>/dev/null | tr -d '[:space:]')" \
    "$($C exec -T db psql -U sakuna -d sakuna -tAc "select count(*) from public.$t" 2>/dev/null | tr -d '[:space:]')"
done

echo "==> Start the API (it applies any newer migrations by itself), timer and HTTPS"
$C up -d api ticker caddy
echo "Done. The dump file stays in $PWD/dump/ (delete it when you're happy: it contains your data)."
