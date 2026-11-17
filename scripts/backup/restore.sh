#!/bin/sh
# Phase 11F — FULL restore of an (opened) backup folder into a NEW, EMPTY Supabase project.
#   sh scripts/backup/restore.sh <backup folder> <connection string of the new project>
# Before: the new project must have the structure (run the repository's migrations on it first, the
# same way db-apply does). After: upload the files with `node scripts/backup/files.mjs upload`.
# It refuses the live project (a restore over live data is a decision for a person, by hand), and it
# refuses a project that already has accounts. Follow docs/restore-guide.md.
set -eu
DIR=${1:?backup folder}
URL=${2:?connection string of the new project}
LIVE_REF=ekoinshudojsqghchgqb
case "$URL" in *"$LIVE_REF"*) echo "REFUSED: this is the live project. A restore never overwrites it from this script."; exit 1 ;; esac
for f in manifest.tsv public.dump auth.dump storage.dump; do test -s "$DIR/$f" || { echo "FAIL: $f is missing or empty in the backup"; exit 1; }; done
P() { psql "$URL" -v ON_ERROR_STOP=1 -X -q "$@"; }
test "$(P -t -A -c "select count(*) from pg_tables where schemaname = 'public'")" -gt 50 || { echo "REFUSED: the target has no structure yet — apply the migrations first"; exit 1; }
test "$(P -t -A -c "select count(*) from auth.users")" = 0 || { echo "REFUSED: the target already has accounts — it is not a new project"; exit 1; }

# Triggers off for the load (the audit log is append-only, storage forbids direct deletes…).
# The setting is sent INSIDE the session: Supabase's connection pooler ignores PGOPTIONS (found on the
# first real restore, 2026-11-17), so every load goes through R, which starts with it.
R() { { printf '%s\n' "set session_replication_role = replica;" "set client_min_messages = warning;"; cat; } | P; }
printf '%s\n' "do \$\$ declare t text; begin for t in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public' loop execute 'truncate table ' || t || ' cascade'; end loop; end \$\$;" | R
printf '%s\n' "delete from storage.objects;" "delete from storage.buckets;" | R
for part in auth public storage; do
  pg_restore --data-only --no-owner --no-privileges -f "$DIR/$part.sql" "$DIR/$part.dump"
  R < "$DIR/$part.sql"
  rm -f "$DIR/$part.sql"
done

TAB=$(printf '\t'); BAD=0; N=0
while IFS="$TAB" read -r table want; do
  got=$(P -t -A -c "select count(*) from $table" 2>/dev/null || echo missing)
  N=$((N + 1))
  if [ "$got" != "$want" ]; then echo "MISMATCH $table: the backup says $want rows, restored $got"; BAD=$((BAD + 1)); fi
done < "$DIR/manifest.tsv"
if [ "$BAD" -gt 0 ]; then echo "RESTORE FAILED: $BAD of $N tables differ"; exit 1; fi
P -t -A -F "$TAB" -c "select bucket_id, name, coalesce(metadata->>'mimetype', '') from storage.objects" > "$DIR/mimes.tsv"
echo "RESTORE DONE: $N tables match the backup of $(grep '^taken_at=' "$DIR/info.txt" | cut -d= -f2). Next: upload the files, then sign in and check."
