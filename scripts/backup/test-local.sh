#!/bin/sh
# Phase 11F — tests the backup scripts end to end on a throw-away local PostgreSQL (no Supabase, no secrets):
# a database with real structure and sample content → backup → encrypted pack → open → restore check,
# and then the ways it must FAIL: a wrong passphrase, a short passphrase, a lost row, a non-empty target.
# Usage: sh scripts/backup/test-local.sh
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
export PATH="$PGBIN:$PATH"
DATA=$(mktemp -d); WORK=$(mktemp -d)
PORT=${PGPORT_TEST:-54331}
chown postgres "$DATA" 2>/dev/null || true
run() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/sh -c "$*"; else sh -c "$*"; fi; }
run "$PGBIN/initdb -D $DATA -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null"
run "$PGBIN/pg_ctl -D $DATA -o '-p $PORT -k /tmp -c listen_addresses=' -l $DATA/log -w start >/dev/null"
trap 'run "$PGBIN/pg_ctl -D $DATA -m immediate stop >/dev/null"; rm -rf "$DATA" "$WORK"' EXIT
U="postgresql://postgres@/SRC?host=/tmp&port=$PORT"
url() { echo "$U" | sed "s/SRC/$1/"; }
PSQL="psql -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q -X"
PASS=0
ok() { PASS=$((PASS + 1)); echo "PASS  $1"; }
must_fail() { name=$1; shift; if "$@" >"$WORK/out.txt" 2>&1; then echo "FAIL  $name (it succeeded)"; cat "$WORK/out.txt"; exit 1; else ok "$name"; fi; }

# the "real" database: structure from the migrations, plus content
$PSQL -d postgres -c "create database src"
$PSQL -d src -f "$ROOT/supabase/tests/local/00_supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do $PSQL -d src -f "$f"; done
$PSQL -d src <<'SQL'
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('11111111-1111-4111-8111-111111111111', 'backup-a@test.local', '{"display_name":"طالبة النسخ"}', '{}'),
  ('22222222-2222-4222-8222-222222222222', 'backup-b@test.local', '{"display_name":"Second"}', '{}');
insert into public.specializations (owner, name) values ('11111111-1111-4111-8111-111111111111', 'هندسة كهربائية'), ('22222222-2222-4222-8222-222222222222', 'Physics');
insert into public.quick_notes (owner, body) select '11111111-1111-4111-8111-111111111111', E'ملاحظة\tبتبويب وسطر\nجديد ' || g from generate_series(1, 300) g;
insert into storage.objects (bucket_id, name, owner, metadata) values ('library', '11111111-1111-4111-8111-111111111111/a.pdf', '11111111-1111-4111-8111-111111111111', '{"size": 5, "mimetype": "application/pdf"}');
SQL
mkdir -p "$WORK/b1"
(cd "$ROOT" && sh scripts/backup/backup.sh "$(url src)" "$WORK/b1" >/dev/null)
test "$(grep -c . "$WORK/b1/manifest.tsv")" -ge 60 && ok "backup: the manifest lists every table ($(grep -c . "$WORK/b1/manifest.tsv"))"
grep -q "^public.quick_notes	300$" "$WORK/b1/manifest.tsv" && grep -q "^auth.users	2$" "$WORK/b1/manifest.tsv" && ok "backup: the manifest carries the row counts"
grep -q "^library	11111111-1111-4111-8111-111111111111/a.pdf	5$" "$WORK/b1/objects.tsv" && ok "backup: the list of stored files"
test "$($PSQL -d src -t -A -c "select count(*) from public.quick_notes")" = 300 && ok "backup: reading changed nothing in the source"

# pack → open
export BACKUP_PASSPHRASE='correct horse battery staple 2026'
sh "$ROOT/scripts/backup/pack.sh" "$WORK/b1" "$WORK/b1.tar.gpg" >/dev/null
test -s "$WORK/b1.tar.gpg" && test "$(cat "$WORK/b1.tar.gpg.sha256")" = "$(sha256sum "$WORK/b1.tar.gpg" | cut -d' ' -f1)" && ok "pack: one encrypted file with its checksum"
if grep -a -q "backup-a@test.local\|هندسة" "$WORK/b1.tar.gpg"; then echo "FAIL  the packed file is readable"; exit 1; else ok "pack: nothing readable inside the encrypted file"; fi
sh "$ROOT/scripts/backup/pack.sh" --open "$WORK/b1.tar.gpg" "$WORK/o1" >/dev/null
cmp -s "$WORK/b1/public.dump" "$WORK/o1/public.dump" && cmp -s "$WORK/b1/manifest.tsv" "$WORK/o1/manifest.tsv" && ok "open: the same bytes come back"
BACKUP_PASSPHRASE='a wrong passphrase that is long' must_fail "open: a wrong passphrase opens nothing" sh "$ROOT/scripts/backup/pack.sh" --open "$WORK/b1.tar.gpg" "$WORK/o-wrong"
BACKUP_PASSPHRASE='short' must_fail "pack: a short passphrase is refused" sh "$ROOT/scripts/backup/pack.sh" "$WORK/b1" "$WORK/short.tar.gpg"
must_fail "pack: no passphrase, no backup" env -u BACKUP_PASSPHRASE sh "$ROOT/scripts/backup/pack.sh" "$WORK/b1" "$WORK/none.tar.gpg"

# restore check: passes on the real thing
$PSQL -d postgres -c "create database check1"
sh "$ROOT/scripts/backup/verify.sh" "$WORK/o1" "$(url check1)" > "$WORK/verify.txt" 2>&1 || { cat "$WORK/verify.txt"; exit 1; }
grep -q "^RESTORE CHECK PASSED" "$WORK/verify.txt" && ok "restore check: $(tail -1 "$WORK/verify.txt" | cut -c1-90)"
test "$($PSQL -d check1 -t -A -c "select body from public.quick_notes where body like '%جديد 7'" | head -1 | wc -c)" -gt 10 && ok "restore check: Arabic text with tabs and line breaks came back"
SEEDED=$($PSQL -d src -t -A -c "select count(*) from public.ticket_categories")
test "$SEEDED" -gt 0 && test "$($PSQL -d check1 -t -A -c "select count(*) from public.ticket_categories")" = "$SEEDED" && ok "restore check: seeded tables are not doubled ($SEEDED ticket categories)"

# … and fails when it should
must_fail "restore check: refuses a database that is not empty" sh "$ROOT/scripts/backup/verify.sh" "$WORK/o1" "$(url check1)"
cp -r "$WORK/o1" "$WORK/o2"
sed -i 's/^public.quick_notes\t300$/public.quick_notes\t301/' "$WORK/o2/manifest.tsv"
$PSQL -d postgres -c "create database check2"
must_fail "restore check: a lost row is caught" sh "$ROOT/scripts/backup/verify.sh" "$WORK/o2" "$(url check2)"
grep -q "MISMATCH public.quick_notes" "$WORK/out.txt" && ok "restore check: and it names the table"
cp -r "$WORK/o1" "$WORK/o3"; : > "$WORK/o3/auth.dump"
$PSQL -d postgres -c "create database check3"
must_fail "restore check: an empty accounts dump is caught" sh "$ROOT/scripts/backup/verify.sh" "$WORK/o3" "$(url check3)"
cp -r "$WORK/o1" "$WORK/o4"; mkdir -p "$WORK/o4/files/library/11111111-1111-4111-8111-111111111111"; printf 'abc' > "$WORK/o4/files/library/11111111-1111-4111-8111-111111111111/a.pdf"
$PSQL -d postgres -c "create database check4"
must_fail "restore check: a file with another size is caught" sh "$ROOT/scripts/backup/verify.sh" "$WORK/o4" "$(url check4)"
printf 'abcde' > "$WORK/o4/files/library/11111111-1111-4111-8111-111111111111/a.pdf"
$PSQL -d postgres -c "create database check5"
sh "$ROOT/scripts/backup/verify.sh" "$WORK/o4" "$(url check5)" > "$WORK/verify.txt" 2>&1 && grep -q "1 files checked by size" "$WORK/verify.txt" && ok "restore check: files are checked by size when they are in the backup"
# full restore into a "new project" (structure only, no accounts)
$PSQL -d postgres -c "create database new1"
$PSQL -d new1 -f "$ROOT/supabase/tests/local/00_supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do $PSQL -d new1 -f "$f"; done
sh "$ROOT/scripts/backup/restore.sh" "$WORK/o1" "$(url new1)" > "$WORK/restore.txt" 2>&1 || { cat "$WORK/restore.txt"; exit 1; }
grep -q "^RESTORE DONE" "$WORK/restore.txt" && ok "full restore: $(tail -1 "$WORK/restore.txt" | cut -c1-60)"
test "$($PSQL -d new1 -t -A -c "select count(*) from auth.users")" = 2 && test "$($PSQL -d new1 -t -A -c "select display_name from public.profiles where email = 'backup-a@test.local'")" = "طالبة النسخ" && ok "full restore: the accounts and their cards came back"
test "$($PSQL -d new1 -t -A -c "select count(*) from storage.objects")" = 1 && test "$($PSQL -d new1 -t -A -c "select count(*) from storage.buckets")" = "$($PSQL -d src -t -A -c "select count(*) from storage.buckets")" && ok "full restore: the file records came back, buckets not doubled"
test "$(wc -l < "$WORK/o1/mimes.tsv")" = 1 && test "$(cut -f3 "$WORK/o1/mimes.tsv")" = application/pdf && ok "full restore: each file's type is listed for the upload (mimes.tsv)"
must_fail "full restore: refuses a project that already has accounts" sh "$ROOT/scripts/backup/restore.sh" "$WORK/o1" "$(url new1)"
must_fail "full restore: refuses the live project" sh "$ROOT/scripts/backup/restore.sh" "$WORK/o1" "postgresql://postgres.ekoinshudojsqghchgqb:x@127.0.0.1:1/postgres"
$PSQL -d postgres -c "create database empty1"
must_fail "full restore: refuses a target without the structure" sh "$ROOT/scripts/backup/restore.sh" "$WORK/o1" "$(url empty1)"
echo "$PASS backup tests passed"
