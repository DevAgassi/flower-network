#!/usr/bin/env bash
# Releases a version: ./deploy.sh [commit], by default the newest `main`.
# Also applies changed settings: release the running commit again.
#
#   1. fetch the images of the commit and its infra/ folder
#   2. migrate the database (the old version still serves)
#   3. try the new API, storefront and admin next to the old ones, without visitors
#   4. let those serve the visitors, replace the old containers meanwhile
# A failure in 1-3 changes nothing for visitors; after 4 the previous version
# is started again. Manual: docs/modules/platform/deployment.md.

WAIT_SECONDS=180
CANARIES=(api web admin)

# Containers read these files as other users, whatever umask the caller has.
checkout() {
  (umask 022 && git checkout --quiet --detach "$1")
}

remove_canaries() {
  local service
  # They may be serving visitors: `stop` lets them finish.
  for service in "${CANARIES[@]}"; do
    docker stop "$(canary_name "$service")" >/dev/null 2>&1 || true
  done
  for service in "${CANARIES[@]}"; do
    docker rm --force "$(canary_name "$service")" >/dev/null 2>&1 || true
  done
}

canary_name() {
  echo "${COMPOSE_PROJECT_NAME:-flower-production}-canary-$1"
}

# Starts one container of each new image outside the reach of visitors
# (`compose run` gives it no service name) and waits until it is healthy.
try_new_version() {
  local service name status deadline
  remove_canaries
  for service in "${CANARIES[@]}"; do
    compose run --detach --no-deps --name "$(canary_name "$service")" "$service" >/dev/null || return 1
  done
  deadline=$((SECONDS + WAIT_SECONDS))
  for service in "${CANARIES[@]}"; do
    name=$(canary_name "$service")
    while :; do
      status=$(docker inspect --format '{{.State.Status}} {{.State.Health.Status}} {{.RestartCount}}' "$name")
      case $status in
        'running healthy 0') break ;;
        'running starting 0') ;;
        *) status=failed ;;
      esac
      if [ "$status" = failed ] || ((SECONDS > deadline)); then
        log "The new $service does not start:"
        docker logs --tail 30 "$name" 2>&1
        return 1
      fi
      sleep 1
    done
  done
}

# Gives the tried containers the names `api`, `web` and `admin` on the network
# of Caddy, next to the old ones: visitors do not notice the replacement.
let_canaries_serve() {
  local service name network=${COMPOSE_PROJECT_NAME:-flower-production}_edge
  for service in "${CANARIES[@]}"; do
    name=$(canary_name "$service")
    # After a restart of the server only the real containers may come back.
    docker update --restart no "$name" >/dev/null &&
      docker network disconnect "$network" "$name" &&
      docker network connect --alias "$service" "$network" "$name" || return 1
  done
}

prepare() {
  compose config --quiet &&
    compose pull --quiet --policy missing --ignore-buildable &&
    compose build --quiet postgres &&
    compose up --detach --wait --wait-timeout "$WAIT_SECONDS" postgres redis &&
    apply_database_password &&
    log "Migrating the database" &&
    compose run --rm migrate &&
    log "Trying the new version" &&
    try_new_version &&
    let_canaries_serve
}

# Answers through Caddy, as a visitor gets them. The certificate is not
# checked here (watch.sh does): on the first start it may not be there yet.
answers() {
  local domain deadline=$((SECONDS + 60))
  for domain in "$(setting SHOP_DOMAIN)/robots.txt" "$(setting ADMIN_DOMAIN)/"; do
    until curl --silent --fail --insecure --max-time 10 \
      --resolve "${domain%%/*}:443:127.0.0.1" "https://$domain" >/dev/null; do
      if ((SECONDS > deadline)); then
        log "https://$domain does not answer"
        return 1
      fi
      sleep 2
    done
  done
}

start() {
  compose up --detach --wait --wait-timeout "$WAIT_SECONDS" --remove-orphans || return 1
  # From here on only the real containers answer. When they did not start, the
  # tried ones go on serving until the previous version is back.
  remove_canaries
  compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile 2>/dev/null &&
    compose kill --signal HUP prometheus &&
    answers
}

# Images of versions other than these two fill the disk.
remove_old_images() {
  local image
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -F "$(setting IMAGE_REGISTRY)/" |
    while read -r image; do
      case ${image##*:} in
        "$1" | "$2") ;;
        *) docker rmi "$image" >/dev/null || true ;;
      esac
    done
}

# A function, read whole before it runs: the checkout replaces this file.
main() {
  source "$(dirname "$0")/lib.sh"
  lock operations

  local previous target before
  previous=$(running_version)
  git fetch --quiet origin || fail "Cannot fetch the repository"
  target=$(git rev-parse --verify --quiet "${1:-origin/main}^{commit}") ||
    fail "Unknown version: $1"
  [ -z "$(git status --porcelain --untracked-files=no)" ] ||
    fail "Files of the repository were changed on this server, see: git status"

  before=$(git rev-parse HEAD)
  trap remove_canaries EXIT
  checkout "$target"
  export IMAGE_TAG=$target
  log "Releasing $target (now running: ${previous:-nothing})"

  if ! prepare; then
    checkout "$before"
    fail "The release stopped before the switch; ${previous:-nothing} is still running"
  fi

  log "Switching"
  if start; then
    if [ "$previous" != "$target" ]; then echo "$previous" >state/previous; fi
    echo "$target" >state/version
    remove_old_images "$target" "$(cat state/previous 2>/dev/null)"
    log "Released $target"
    return 0
  fi

  log "The new version is not healthy:"
  compose ps --all
  compose logs --tail 30 api worker web admin
  [ -n "$previous" ] || fail "The first release failed; there is no version to return to"
  log "Returning to $previous"
  checkout "$previous"
  export IMAGE_TAG=$previous
  start || fail "The previous version does not start either"
  fail "Release $target failed; $previous is running again"
}

main "$@"
exit
