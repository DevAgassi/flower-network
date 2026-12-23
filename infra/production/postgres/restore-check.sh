#!/bin/sh
# A throwaway PostgreSQL started from the latest backup, for restore-check.sh.
# It never archives: its log of changes must not mix with that of the shop.
set -eu

data=/var/lib/postgresql/data
if [ "$(id -u)" = 0 ]; then
  chown postgres:postgres "$data"
  exec gosu postgres "$0" "$@"
fi

install -d -m 700 "$data/pgdata"
pgbackrest --stanza=main --archive-mode=off restore
# hot_standby=off: no connection is accepted until the whole log is replayed.
exec postgres -D "$data/pgdata" -c listen_addresses='*' -c archive_mode=off \
  -c hot_standby=off -c shared_buffers=256MB -c log_error_verbosity=terse
