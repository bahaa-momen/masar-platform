#!/bin/sh
# G-1 paired run: account screens show times relative to "now" (read-only time left, expiry weekday),
# so a baseline taken hours earlier drifts even for untouched code. This takes a fresh baseline from the
# untouched pre-1D build (restored from the backup) and compares the current build right after it.
# Usage: sh tests/g1-paired.sh /path/to/extracted/pre-1D/phase1
set -e
PRE="$1"
cp tests/g1-snapshots.mjs "$PRE/tests/"
(cd "$PRE" && mkdir -p reports && node tests/g1-snapshots.mjs --baseline)
cp "$PRE/reports/g1-baseline.json" reports/g1-baseline.json
node tests/g1-snapshots.mjs
