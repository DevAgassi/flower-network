#!/usr/bin/env bash
# Proves that the backup can be used: restores the latest copy with every
# change up to now into a throwaway database and checks the data in it
# (db:verify). The running shop is not touched. Needs free disk space of the
# size of the database.
source "$(dirname "$0")/lib.sh"
lock restore-check

remove() {
  compose rm --stop --force --volumes restore-check-db >/dev/null 2>&1 || true
}
trap remove EXIT
remove
started=$SECONDS

position=$(sql 'select pg_current_wal_lsn()')
# Sends the current part of the log to S3 and waits until it is there.
pgbackrest --log-level-console=warn check

compose up --detach --no-deps --wait --wait-timeout 7200 restore-check-db || {
  compose logs --tail 40 restore-check-db
  fail "The backup cannot be restored"
}
[ "$(sql "select pg_last_wal_replay_lsn() >= '$position'" restore-check-db)" = t ] ||
  fail "The restored database misses the latest changes"
compose run --rm --no-deps restore-check-verify

touch state/restore-check
log "Restore check passed in $((SECONDS - started)) s"
