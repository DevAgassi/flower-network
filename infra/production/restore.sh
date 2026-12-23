#!/usr/bin/env bash
# Replaces the database with the one from the backup and starts the shop.
#   ./restore.sh                                  everything that reached S3
#   ./restore.sh --time '2027-02-14 09:30:00+00'  the state at a moment
# Works on a new server as well (runbook: docs/modules/platform/runbook.md).
# The old database files are kept inside the volume.
source "$(dirname "$0")/lib.sh"

options=()
moment="the latest change"
confirmed=
while [ $# -gt 0 ]; do
  case $1 in
    --time)
      [[ ${2:-} =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}\ [0-9]{2}:[0-9]{2}:[0-9]{2}[+-][0-9]{2}$ ]] ||
        fail "--time needs a value like '2027-02-14 09:30:00+00' (+00 is UTC)"
      moment=$2
      options=(--type=time "--target=$2" --target-action=promote)
      shift 2
      ;;
    --yes)
      confirmed=yes
      shift
      ;;
    *) fail "Usage: $0 [--time 'YYYY-MM-DD HH:MM:SS+00'] [--yes]" ;;
  esac
done

if [ -z "$confirmed" ]; then
  echo "The shop stops, and its database becomes the backup as of: $moment."
  read -r -p 'Type "restore" to go on: ' answer
  [ "$answer" = restore ] || fail "Nothing was changed"
fi
lock operations
started=$SECONDS

docker image inspect flower-postgres:17 >/dev/null 2>&1 || compose build --quiet postgres
log "Stopping the shop"
compose stop api worker web admin
compose rm --stop --force postgres

log "Restoring the database as of $moment"
compose run --rm --no-deps --entrypoint restore-primary.sh postgres "${options[@]}"
compose up --detach --wait --wait-timeout 7200 postgres redis

log "Replaying the changes"
until [ "$(sql 'select pg_is_in_recovery()' 2>/dev/null)" = f ]; do
  ((SECONDS - started < 7200)) || fail "The recovery did not finish, see: ./flower logs postgres"
  sleep 2
done
apply_database_password

if [ -n "$(running_version)" ]; then
  compose up --detach --wait
  log "The shop works again after $((SECONDS - started)) s"
else
  log "The database is ready after $((SECONDS - started)) s; now run ./deploy.sh"
fi

# The history of the database has a new branch: give it a copy of its own.
./backup.sh full
