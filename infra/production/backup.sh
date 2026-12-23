#!/usr/bin/env bash
# Copies the database to S3: ./backup.sh [diff|full]. The first copy is always
# full. The log of changes goes there by itself, all the time (compose.yaml).
source "$(dirname "$0")/lib.sh"
kind=${1:-diff}
case $kind in full | diff) ;; *) fail "Usage: $0 [diff|full]" ;; esac
lock backup

# Creates the place for this database in the bucket; does nothing when it is there.
pgbackrest --log-level-console=warn stanza-create
pgbackrest --type="$kind" backup
touch state/backup
log "Backup done ($kind)"
