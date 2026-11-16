#!/bin/sh
# Phase 11F — the restore check: loads an (opened) backup folder into an EMPTY throw-away database
# and proves that every table has exactly the rows the backup says it had.
#   sh scripts/backup/verify.sh <backup folder> <connection string of an empty database (superuser)>
# Steps: build the structure from the repository's migrations → empty the tables the migrations
# seeded → load the data with triggers off → count every table → compare with manifest.tsv.
# Exit code 0 only when every table matches. Never run this against the real database.
set -eu
DIR=${1:?backup folder}
URL=${2:?connection string of the throw-away database}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
for f in manifest.tsv public.dump auth.dump storage.dump info.txt; do test -s "$DIR/$f" || { echo "FAIL: $f is missing or empty in the backup"; exit 1; }; done
P() { psql "$URL" -v ON_ERROR_STOP=1 -X -q "$@"; }
case "$(P -t -A -c "select count(*) from pg_tables where schemaname = 'public'")" in
  0) ;;
  *) echo "FAIL: the target database is not empty — refusing to touch it"; exit 1 ;;
esac

P -f "$ROOT/supabase/tests/local/00_supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do P -f "$f"; done
# what the migrations seeded (permissions, default settings, verses…) is in the backup too
# (triggers off for this step too: the audit log refuses to be emptied, which is right everywhere but here)
PGOPTIONS='-c session_replication_role=replica -c client_min_messages=warning' P -c "do \$\$ declare t text; begin for t in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public' loop execute 'truncate table ' || t || ' cascade'; end loop; end \$\$"
PGOPTIONS='-c session_replication_role=replica' pg_restore --data-only --no-owner --no-privileges --exit-on-error -d "$URL" "$DIR/public.dump"

TAB=$(printf '\t')
BAD=0; N=0; ROWS=0
while IFS="$TAB" read -r table want; do
  case "$table" in public.*) ;; *) continue ;; esac
  got=$(P -t -A -c "select count(*) from $table" 2>/dev/null || echo missing)
  N=$((N + 1))
  if [ "$got" != "$want" ]; then echo "MISMATCH $table: the backup says $want rows, restored $got"; BAD=$((BAD + 1)); else ROWS=$((ROWS + want)); fi
done < "$DIR/manifest.tsv"

# the sign-in accounts and file records cannot be loaded into this stand-in database (its auth and
# storage tables are simplified); their dumps are checked for the number of rows they carry instead
count_in() { pg_restore --data-only -f - "$1" | awk -v t="$2" 'BEGIN {n = 0; on = 0} $0 ~ "^COPY " t " " {on = 1; next} on && /^\\\.$/ {on = 0} on {n++} END {print n}'; }
for pair in "auth.users:auth.dump" "storage.objects:storage.dump" "storage.buckets:storage.dump"; do
  table=${pair%%:*}; file=${pair##*:}
  want=$(awk -F "$TAB" -v t="$table" '$1 == t {print $2}' "$DIR/manifest.tsv")
  got=$(count_in "$DIR/$file" "$table")
  N=$((N + 1))
  if [ "$got" != "$want" ]; then echo "MISMATCH $table: the backup says $want rows, its dump carries $got"; BAD=$((BAD + 1)); fi
done
FILES=$(wc -l < "$DIR/objects.tsv" | tr -d ' ')
if [ -d "$DIR/files" ] || [ -f "$DIR/files.done" ]; then
  MISSING=0
  while IFS="$TAB" read -r bucket name size; do
    f="$DIR/files/$bucket/$name"
    if [ ! -f "$f" ] || [ "$(wc -c < "$f" | tr -d ' ')" != "$size" ]; then MISSING=$((MISSING + 1)); [ "$MISSING" -le 5 ] && echo "MISSING FILE $bucket/$name"; fi
  done < "$DIR/objects.tsv"
  if [ "$MISSING" -gt 0 ]; then echo "MISMATCH files: $MISSING of $FILES are missing or have another size"; BAD=$((BAD + 1)); fi
  FILES_NOTE="$FILES files checked by size"
else
  FILES_NOTE="files not in this backup (database only)"
fi
if [ "$BAD" -gt 0 ]; then echo "RESTORE CHECK FAILED: $BAD problem(s) in $N checks"; exit 1; fi
echo "RESTORE CHECK PASSED: $N tables match ($ROWS rows restored in public); $FILES_NOTE; backup of $(grep '^taken_at=' "$DIR/info.txt" | cut -d= -f2)"
