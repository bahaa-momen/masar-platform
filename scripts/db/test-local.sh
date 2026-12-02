#!/bin/sh
# Runs the database tests on a throw-away local PostgreSQL 16 (no Supabase needed).
# Usage: sh scripts/db/test-local.sh
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
DATA=$(mktemp -d)
PORT=${PGPORT_TEST:-54329}
chown postgres "$DATA" 2>/dev/null || true
run() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/sh -c "$*"; else sh -c "$*"; fi; }
run "$PGBIN/initdb -D $DATA -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null"
run "$PGBIN/pg_ctl -D $DATA -o '-p $PORT -k /tmp -c listen_addresses=' -l $DATA/log -w start >/dev/null"
trap 'run "$PGBIN/pg_ctl -D $DATA -m immediate stop >/dev/null"; rm -rf "$DATA"' EXIT
PSQL="psql -h /tmp -p $PORT -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
$PSQL -f "$ROOT/supabase/tests/local/00_supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do $PSQL -f "$f"; done
OUT="$DATA/out.txt"
if $PSQL -t -A -f "$ROOT/supabase/tests/rls_isolation.test.sql" -f "$ROOT/supabase/tests/academic_3a.test.sql" -f "$ROOT/supabase/tests/academic_3b1.test.sql" -f "$ROOT/supabase/tests/academic_3b2.test.sql" -f "$ROOT/supabase/tests/academic_4a.test.sql" -f "$ROOT/supabase/tests/academic_4b.test.sql" -f "$ROOT/supabase/tests/academic_5a.test.sql" -f "$ROOT/supabase/tests/academic_5b.test.sql" -f "$ROOT/supabase/tests/academic_l1.test.sql" -f "$ROOT/supabase/tests/academic_6a.test.sql" -f "$ROOT/supabase/tests/academic_6b.test.sql" -f "$ROOT/supabase/tests/academic_6c.test.sql" -f "$ROOT/supabase/tests/academic_7a.test.sql" -f "$ROOT/supabase/tests/academic_7b.test.sql" -f "$ROOT/supabase/tests/academic_8a.test.sql" -f "$ROOT/supabase/tests/academic_8b.test.sql" -f "$ROOT/supabase/tests/academic_8c.test.sql" -f "$ROOT/supabase/tests/academic_9a.test.sql" -f "$ROOT/supabase/tests/academic_9b.test.sql" -f "$ROOT/supabase/tests/academic_9c.test.sql" -f "$ROOT/supabase/tests/academic_9d.test.sql" -f "$ROOT/supabase/tests/academic_l2a.test.sql" -f "$ROOT/supabase/tests/academic_l2b.test.sql" -f "$ROOT/supabase/tests/academic_l2c.test.sql" -f "$ROOT/supabase/tests/academic_l2d.test.sql" -f "$ROOT/supabase/tests/verses_10e.test.sql" -f "$ROOT/supabase/tests/contact_10b.test.sql" -f "$ROOT/supabase/tests/support_10c.test.sql" -f "$ROOT/supabase/tests/ops_10d.test.sql" -f "$ROOT/supabase/tests/export_11c.test.sql" -f "$ROOT/supabase/tests/privacy_11d.test.sql" -f "$ROOT/supabase/tests/deletion_admin_11h.test.sql" -f "$ROOT/supabase/tests/push_11e.test.sql" -f "$ROOT/supabase/tests/pricing_a.test.sql" -f "$ROOT/supabase/tests/pricing_b.test.sql" -f "$ROOT/supabase/tests/pricing_c.test.sql" -f "$ROOT/supabase/tests/invite.test.sql" -f "$ROOT/supabase/tests/public_pricing.test.sql" -f "$ROOT/supabase/tests/review_12b.test.sql" -f "$ROOT/supabase/tests/trash_13a.test.sql" -f "$ROOT/supabase/tests/reviews_13b.test.sql" -f "$ROOT/supabase/tests/terms_13c.test.sql" -f "$ROOT/supabase/tests/hardening_13e.test.sql" -f "$ROOT/supabase/tests/whatsapp_13j.test.sql" -f "$ROOT/supabase/tests/payments_13k.test.sql" -f "$ROOT/supabase/tests/free_13l.test.sql" -f "$ROOT/supabase/tests/free2_13m.test.sql" -f "$ROOT/supabase/tests/covers_13m.test.sql" -f "$ROOT/supabase/tests/coins_14a.test.sql" -f "$ROOT/supabase/tests/guides_14c.test.sql" -f "$ROOT/supabase/tests/mock_exams_14d.test.sql" -f "$ROOT/supabase/tests/coins_fix_14a2.test.sql" -f "$ROOT/supabase/tests/student_fix_14a3.test.sql" -f "$ROOT/supabase/tests/metered_14a4.test.sql" -f "$ROOT/supabase/tests/batch3_14h.test.sql" -f "$ROOT/supabase/tests/audio_14g.test.sql" -f "$ROOT/supabase/tests/perf_rls.test.sql" -f "$ROOT/supabase/tests/retention_w7.test.sql" -f "$ROOT/supabase/tests/free_unified.test.sql" -f "$ROOT/supabase/tests/security_12a.test.sql" >"$OUT" 2>&1; then
  grep -v '^$' "$OUT" | tail -1
else
  grep -v "^$" "$OUT" | grep -E "ERROR|FAIL" | tail -5
  exit 1
fi
