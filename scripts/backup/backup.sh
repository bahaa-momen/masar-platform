#!/bin/sh
# Phase 11F — takes a backup of the database into a folder (not yet packed or encrypted).
#   sh scripts/backup/backup.sh <connection string> <output folder>
# Writes:
#   manifest.tsv      every table of the public schema, auth.users and storage.objects with its row count
#                     at the moment of the backup (the restore check compares against it)
#   objects.tsv       bucket, name and size of every stored file (the files step downloads them)
#   public.dump       the DATA of the public schema (pg_dump custom format)
#   auth.dump         the sign-in accounts (auth.users and, where they exist, identities and two-step factors)
#   storage.dump      the file records (storage.buckets, storage.objects) — not the files themselves
#   schema.sql        the structure, for reference (the migrations in the repository are the source of truth)
#   info.txt          when, which server version, which commit
# Reads only. Never writes to the database.
set -eu
URL=${1:?connection string}
OUT=${2:?output folder}
mkdir -p "$OUT"
Q() { psql "$URL" -v ON_ERROR_STOP=1 -X -q -t -A -F "$(printf '\t')" -c "$1"; }

# One consistent moment for the counts would need one transaction across tools; the counts are taken
# right before the dump, and the check allows no difference — run the backup when the site is quiet.
Q "select format('%I.%I', n.nspname, c.relname), (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname = 'users') or (n.nspname = 'storage' and c.relname in ('objects', 'buckets')))
    order by 1" > "$OUT/manifest.tsv"
Q "select bucket_id, name, coalesce((metadata ->> 'size')::bigint, 0) from storage.objects order by 1, 2" > "$OUT/objects.tsv"

pg_dump "$URL" --data-only --no-owner --no-privileges --schema=public -Fc -f "$OUT/public.dump"

AUTH_TABLES=$(Q "select string_agg('--table=auth.' || relname, ' ') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'auth' and c.relkind = 'r' and relname in ('users', 'identities', 'mfa_factors')")
# shellcheck disable=SC2086
pg_dump "$URL" --data-only --no-owner --no-privileges $AUTH_TABLES -Fc -f "$OUT/auth.dump"
pg_dump "$URL" --data-only --no-owner --no-privileges --table=storage.buckets --table=storage.objects -Fc -f "$OUT/storage.dump"
pg_dump "$URL" --schema-only --no-owner --no-privileges --schema=public --schema=private -f "$OUT/schema.sql"

{
  echo "taken_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "server_version=$(Q 'show server_version')"
  echo "commit=$(git rev-parse HEAD 2>/dev/null || echo unknown)"
  echo "migrations=$(ls supabase/migrations/*.sql 2>/dev/null | wc -l | tr -d ' ')"
  echo "tables=$(wc -l < "$OUT/manifest.tsv" | tr -d ' ')"
  echo "rows=$(awk -F '\t' '{s += $2} END {print s + 0}' "$OUT/manifest.tsv")"
  echo "files=$(wc -l < "$OUT/objects.tsv" | tr -d ' ')"
  echo "files_bytes=$(awk -F '\t' '{s += $3} END {print s + 0}' "$OUT/objects.tsv")"
} > "$OUT/info.txt"
cat "$OUT/info.txt"
