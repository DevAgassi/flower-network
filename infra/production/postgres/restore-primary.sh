#!/bin/sh
# Fills the database volume from the backup; the next start of PostgreSQL
# replays the log of changes. Started by infra/production/restore.sh, which
# stops the shop first. Arguments go to `pgbackrest restore`.
set -eu

data=/var/lib/postgresql/data
if [ "$(id -u)" = 0 ]; then
  chown postgres:postgres "$data"
  exec gosu postgres "$0" "$@"
fi

if [ -f "$data/pgdata/postmaster.pid" ]; then
  echo "Note: the old database was not shut down cleanly"
fi
# The current files, broken or not, are kept: they may hold the last seconds
# before the failure that never reached the backup.
if [ -n "$(ls -A "$data/pgdata" 2>/dev/null)" ]; then
  kept="$data/pgdata-before-$(date -u +%Y%m%dT%H%M%SZ)"
  mv "$data/pgdata" "$kept"
  echo "The previous files are kept in $kept; delete them when the shop works"
fi
install -d -m 700 "$data/pgdata"
exec pgbackrest --stanza=main "$@" restore
