#!/bin/sh
# Runs once, when the database volume is empty. The application gets a role
# that owns its database but is not a superuser: a hole in the application must
# not become a shell on the database server. The superuser loses its password
# and is reachable only from inside this container.
set -eu

psql --set ON_ERROR_STOP=1 --set password="$POSTGRES_PASSWORD" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
create role flower login password :'password';
alter database flower owner to flower;
alter role postgres password null;
SQL
