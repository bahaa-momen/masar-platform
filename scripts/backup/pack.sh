#!/bin/sh
# Phase 11F — packs a backup folder into ONE encrypted file (AES-256, gpg symmetric).
#   BACKUP_PASSPHRASE=… sh scripts/backup/pack.sh <backup folder> <output file.tar.gpg>
#   BACKUP_PASSPHRASE=… sh scripts/backup/pack.sh --open <file.tar.gpg> <folder>
# The passphrase is read from the environment, never from the command line (it would show in the
# process list and the logs). Without it the file cannot be opened by anyone — keep it somewhere safe.
set -eu
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then echo "BACKUP_PASSPHRASE must be at least 20 characters"; exit 1; fi
GPG="gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3"
if [ "${1:-}" = "--open" ]; then
  FILE=${2:?file}; DIR=${3:?folder}
  mkdir -p "$DIR"
  $GPG --decrypt "$FILE" 3<<PASS | tar -xf - -C "$DIR"
$BACKUP_PASSPHRASE
PASS
  echo "opened into $DIR"
else
  DIR=${1:?backup folder}; FILE=${2:?output file}
  tar -cf - -C "$DIR" . | $GPG --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 -o "$FILE" 3<<PASS
$BACKUP_PASSPHRASE
PASS
  echo "packed $(du -h "$FILE" | cut -f1) → $FILE"
  sha256sum "$FILE" | cut -d' ' -f1 > "$FILE.sha256"
fi
