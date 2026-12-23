# shellcheck shell=bash
# Shared by the scripts of this folder; sourced, never run.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
mkdir -p state

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

log() {
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"
}

for file in server.conf app.conf; do
  [ -f "$file" ] || fail "$file is missing: copy ${file%.conf}.example.conf and fill it in"
done

# One value of server.conf.
setting() {
  sed -n "s/^$1=//p" server.conf | tail -n 1
}

# The commit whose images run now; empty before the first release.
running_version() {
  cat state/version 2>/dev/null || true
}

IMAGE_TAG="${IMAGE_TAG:-$(running_version)}"
export IMAGE_TAG="${IMAGE_TAG:-none}"
export COMPOSE_FILE="${COMPOSE_FILE:-compose.yaml}"
# A build record has the time in it: with it an unchanged image of PostgreSQL
# gets a new id, and every release restarts the database.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1

compose() {
  docker compose --env-file server.conf "$@"
}

# SQL as the superuser, inside the container: prints bare values.
sql() {
  compose exec -T -u postgres "${2:-postgres}" \
    psql --username postgres --dbname flower --no-psqlrc --quiet --tuples-only --no-align \
    --set ON_ERROR_STOP=1 --command "$1"
}

pgbackrest() {
  compose exec -T -u postgres postgres pgbackrest --stanza=main "$@"
}

# DATABASE_PASSWORD of server.conf is the truth: after a recovery on a new
# server, or a rotation, the role gets it from here. The value goes through
# the environment of the container, not through a command line.
apply_database_password() {
  # shellcheck disable=SC2016 # expanded inside the container
  compose exec -T -u postgres postgres sh -c '
    psql --username postgres --dbname flower --no-psqlrc --quiet \
      --set ON_ERROR_STOP=1 --set password="$POSTGRES_PASSWORD"' \
    <<<"alter role flower password :'password'"
}

# Only one script of a kind at a time; the lock goes away with the process.
lock() {
  # Git Bash, where the rehearsal may run, has no flock.
  command -v flock >/dev/null || return 0
  exec 9>"state/$1.lock"
  flock --nonblock 9 || fail "Another run is in progress ($1)"
}
