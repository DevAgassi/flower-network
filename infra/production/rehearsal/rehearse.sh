#!/usr/bin/env bash
# Rehearses production on this computer: installs the stack from images, pays
# an order, makes backups, loses the database and recovers it, releases a
# broken version. Needs Docker, free ports 80 and 443, about 6 GB of memory.
#
#   infra/production/rehearsal/rehearse.sh          everything, then cleans up
#   KEEP=1 infra/production/rehearsal/rehearse.sh   leaves the stack running
#   infra/production/rehearsal/rehearse.sh down     removes a kept stack
#
# The server is a scratch git repository with the infra/ folder, in a
# temporary directory; nothing in this repository or in the development
# database changes. All passwords are random and die with it.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
export COMPOSE_PROJECT_NAME=flower-rehearsal
REGISTRY=127.0.0.1:15000/flower
APPS=(api web admin)
SERVICES=(caddy web admin api worker postgres redis prometheus grafana)
SERVER=${TMPDIR:-/tmp}/flower-rehearsal
# Git Bash: C:/ paths for ours, and no rewriting of the /paths in containers.
if command -v cygpath >/dev/null; then
  ROOT=$(cygpath --mixed "$ROOT")
  SERVER=$(cygpath --mixed "$SERVER")
fi
export MSYS_NO_PATHCONV=1
PRODUCTION=$SERVER/infra/production
export COMPOSE_PROGRESS=quiet
export COMPOSE_PATH_SEPARATOR=:
export COMPOSE_FILE=compose.yaml:rehearsal/compose.yaml
export CERTIFICATE_MIN_DAYS=0 # the local authority issues them for hours

step() {
  echo
  echo "=== $* (at $SECONDS s)"
}
die() {
  echo "REHEARSAL FAILED: $*" >&2
  exit 1
}
expect() { # expect <what> <wanted> <actual>
  [ "$2" = "$3" ] || die "$1: expected '$2', got '$3'"
  echo "ok: $1"
}
random() {
  openssl rand -hex 24
}
flower() {
  "$PRODUCTION/flower" "$@"
}
sql() {
  flower exec -T -u postgres postgres \
    psql -U postgres -d flower -XqtA -v ON_ERROR_STOP=1 -c "$1"
}
status_of() { # status_of <url> [curl options]
  # Not `--output /dev/null`: curl for Windows has no such file.
  { curl --silent --write-out '\n%{http_code}\n' --max-time 30 "${@:2}" "$1" || true; } | tail -n 1
}
commit() {
  git -C "$SERVER" add .gitignore infra
  git -C "$SERVER" -c user.name=rehearsal -c user.email=rehearsal@localhost \
    commit --quiet --allow-empty -m "$1"
  git -C "$SERVER" rev-parse HEAD
}
publish() { # publish <commit>: the images built from this repository
  local app
  for app in "${APPS[@]}"; do
    docker tag "flower-rehearsal-$app" "$REGISTRY/$app:$1"
    docker push --quiet "$REGISTRY/$app:$1" >/dev/null
  done
}
heartbeats() {
  flower logs --no-log-prefix watchdog | grep -c '"uri":"/ping"' || true
}
paid_order() { # places and pays an order; prints its number
  local number form place
  place=$(sql "select s.location_id || ' ' || s.variant_id from location_stocks s
    join locations l on l.id = s.location_id and l.kind = 'store' and l.status = 'active'
    join product_variants v on v.id = s.variant_id
    join products p on p.id = v.product_id and p.status = 'active'
    where s.physical_qty - s.reserved_qty > 3 order by s.physical_qty desc limit 1")
  # shellcheck disable=SC2086 # two ids
  read -r number form < <(flower exec -T api node --input-type=module - $place \
    <"$PRODUCTION/rehearsal/order.mjs")
  [ "$(status_of https://api.localhost/payments/webhooks/liqpay --data "$form")" = 200 ] ||
    die "the payment message of order $number was refused"
  echo "$number"
}
payment_of() {
  sql "select payment_state from orders where number = '$1'"
}

down() {
  if [ -f "$PRODUCTION/server.conf" ]; then
    # Without this PostgreSQL waits for the backup storage, which is gone too.
    flower kill >/dev/null 2>&1 || true
    flower --profile tools down --volumes --remove-orphans >/dev/null 2>&1 || true
  fi
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -F "$REGISTRY/" |
    xargs --no-run-if-empty docker rmi >/dev/null 2>&1 || true
  rm -rf "$SERVER" "$SERVER-origin"
}

if [ "${1:-}" = down ]; then
  down
  exit
fi
[ ! -e "$SERVER" ] || die "$SERVER exists: run '$0 down' first"
finish() {
  local code=$?
  if [ "$code" != 0 ] && command -v ss >/dev/null; then
    # A runner of GitHub once had port 443 in use; this shows by what.
    echo "Sockets on ports 80 and 443:"
    ss --tcp --all --numeric --processes '( sport = :80 or sport = :443 )' || true
  fi
  if [ -n "${KEEP:-}" ]; then
    echo "The stack is still running: $PRODUCTION"
  else
    down
  fi
  exit "$code"
}
trap finish EXIT

step "Build the images"
for app in "${APPS[@]}"; do
  docker build --quiet --target "$app" --tag "flower-rehearsal-$app" "$ROOT" >/dev/null &
done
for app in "${APPS[@]}"; do wait -n; done

step "Prepare the server"
mkdir -p "$SERVER/infra"
cp -R "$ROOT/infra/." "$SERVER/infra/"
rm -rf "$PRODUCTION"/{server.conf,app.conf,state}
cp "$ROOT/.gitignore" "$SERVER/"
chmod +x "$PRODUCTION"/{flower,*.sh}
git init --quiet --initial-branch main "$SERVER"
git -C "$SERVER" config core.autocrlf false
version=$(commit 'First version')
git clone --quiet --bare "$SERVER" "$SERVER-origin"
git -C "$SERVER" remote add origin "$SERVER-origin"

storage_key=$(random)
storage_secret=$(random)
cat >"$PRODUCTION/server.conf" <<EOF
SHOP_DOMAIN=shop.localhost
ADMIN_DOMAIN=admin.localhost
API_DOMAIN=api.localhost
ACME_EMAIL=owner@example.com
IMAGE_REGISTRY=$REGISTRY
DATABASE_PASSWORD=$(random)
POSTGRES_SHARED_BUFFERS=256MB
POSTGRES_CACHE_SIZE=1GB
BACKUP_S3_ENDPOINT=backup-s3
BACKUP_S3_REGION=us-east-1
BACKUP_S3_BUCKET=flower-backups
BACKUP_S3_ACCESS_KEY=$storage_key
BACKUP_S3_SECRET_KEY=$storage_secret
BACKUP_S3_URI_STYLE=path
BACKUP_PASSPHRASE=$(random)
WATCHDOG_URL=http://127.0.0.1:18080/ping
GRAFANA_ADMIN_PASSWORD=$(random)
PROMETHEUS_PORT=19090
GRAFANA_PORT=13030
EOF
cat >"$PRODUCTION/app.conf" <<EOF
S3_ENDPOINT=http://s3:9000
S3_BUCKET=flower-media
S3_ACCESS_KEY=$storage_key
S3_SECRET_KEY=$storage_secret
S3_PUBLIC_URL=http://localhost:19000/flower-media
SMTP_URL=smtp://mailpit:1025
MAIL_FROM='Flower Rehearsal <shop@example.com>'
CAPTCHA_PROVIDER=none
PAYMENT_PROVIDERS=liqpay
LIQPAY_PUBLIC_KEY=sandbox_rehearsal
LIQPAY_PRIVATE_KEY=$(random)
EOF
flower up --detach --wait s3 backup-s3 mailpit watchdog registry
publish "$version"
IMAGE_TAG=$version flower run --rm --no-deps -T --entrypoint node migrate \
  --input-type=module - <<'EOF'
import { S3Client, CreateBucketCommand, PutBucketPolicyCommand } from '@aws-sdk/client-s3';
const { S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, S3_BUCKET } = process.env;
const s3 = new S3Client({
  endpoint: S3_ENDPOINT,
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: S3_ACCESS_KEY, secretAccessKey: S3_SECRET_KEY },
});
for (const Bucket of [S3_BUCKET, 'flower-backups']) await s3.send(new CreateBucketCommand({ Bucket }));
await s3.send(new PutBucketPolicyCommand({ Bucket: S3_BUCKET, Policy: JSON.stringify({
  Version: '2012-10-17',
  Statement: [{ Effect: 'Allow', Principal: { AWS: ['*'] }, Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${S3_BUCKET}/media/*`] }],
}) }));
EOF

step "First release"
"$PRODUCTION/deploy.sh"
expect "running version" "$version" "$(cat "$PRODUCTION/state/version")"
# curl trusts the local certificate authority from here on, as it trusts the
# public ones on a server.
trust_certificates() {
  flower exec -T caddy cat /data/caddy/pki/authorities/local/root.crt >"$SERVER/ca.crt"
}
trust_certificates
mkdir "$SERVER/curl"
printf 'cacert = "%s"\n' "$SERVER/ca.crt" >"$SERVER/curl/.curlrc"
if grep -q Schannel <<<"$(curl --version)"; then echo ssl-no-revoke >>"$SERVER/curl/.curlrc"; fi
CURL_HOME=$SERVER/curl
export CURL_HOME

step "Fill the shop with demo data"
# The simulation is its own worker and must not talk to real providers.
flower stop worker
flower run --rm --no-deps -T -e NODE_ENV=development \
  -e PAYMENT_PROVIDERS=fake -e FISCAL_PROVIDER=stub api \
  node dist/seed/seed.js --profile tiny >"$SERVER/seed.log" || die "$(tail -5 "$SERVER/seed.log")"
flower start worker

step "What the internet reaches"
expect "shop" 200 "$(status_of https://shop.localhost/en)"
expect "admin" 200 "$(status_of https://admin.localhost/)"
for page in https://shop.localhost/en https://admin.localhost/login; do
  # What a page links to must be there: scripts and styles have a hash in
  # their name, and the two halves of a build can disagree about it.
  assets=$(curl --silent "$page" | grep -oE '/assets/[A-Za-z0-9_.-]+\.(css|js)' | sort -u)
  grep -q '\.css$' <<<"$assets" || die "$page has no stylesheet"
  for asset in $assets; do
    [ "$(status_of "${page%/*}$asset")" = 200 ] || die "$page links to $asset, which is missing"
  done
  echo "ok: $(wc -l <<<"$assets") scripts and styles of $page"
done
expect "http leads to https" 308 "$(status_of http://shop.localhost/)"
for path in /health /metrics /docs /orders /payments/webhooks/../../health /payments/webhooks/%2e%2e/%2e%2e/health; do
  expect "API name, $path" 404 "$(status_of "https://api.localhost$path" --path-as-is)"
done
ports=$(docker ps --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" --format '{{.Ports}}' |
  tr ',' '\n' | grep -- '->' | grep -v '127\.0\.0\.1:' | sed -E 's/.*:([0-9]+)->.*/\1/' | sort -un | xargs)
expect "public ports" "80 443" "$ports"
status_of https://shop.localhost/en -H 'X-Forwarded-For: 203.0.113.66' >/dev/null
forged=$(flower exec -T redis redis-cli --scan --pattern 'rate:*' | grep -c '203.0.113.66' || true)
expect "forged X-Forwarded-For seen by the limits" 0 "$forged"
[ -n "$(flower exec -T redis redis-cli --scan --pattern 'rate:*')" ] || die "no rate limit counters"

step "An order is paid"
first_order=$(paid_order)
expect "order $first_order" paid "$(payment_of "$first_order")"

step "Backup and restore check"
"$PRODUCTION/backup.sh" full
"$PRODUCTION/restore-check.sh"
"$PRODUCTION/watch.sh"
expect "calls of the watchdog" 1 "$(heartbeats)"

step "The backup storage is down"
flower stop backup-s3
stopped=$(sql 'select now()')
paid_order >/dev/null
sql 'select pg_switch_wal()' >/dev/null
# A new failure: there are old ones, from before the first backup.
until [ "$(sql "select last_failed_time > '$stopped' from pg_stat_archiver")" = t ]; do sleep 1; done
if "$PRODUCTION/watch.sh"; then die "watch.sh did not notice"; fi
expect "calls of the watchdog" 1 "$(heartbeats)"
flower start backup-s3
sleep 3
sql 'select pg_switch_wal()' >/dev/null
until [ "$(sql 'select last_archived_time > last_failed_time from pg_stat_archiver')" = t ]; do sleep 1; done
"$PRODUCTION/watch.sh"
expect "calls of the watchdog" 2 "$(heartbeats)"

step "The database is lost"
last_order=$(paid_order)
paid_at=$SECONDS
# The file of the log with this order, not just any file sent after it.
segment=$(sql 'select pg_walfile_name(pg_current_wal_insert_lsn())')
echo "Order $last_order is paid; waiting until $segment has left the server"
until [ "$(sql "select left(last_archived_wal, 24) >= '$segment' from pg_stat_archiver")" = t ]; do
  [ $((SECONDS - paid_at)) -lt 120 ] || die "the log was not sent within two minutes"
  sleep 2
done
echo "The log left the server $((SECONDS - paid_at)) s after the payment"
flower kill postgres
flower rm --force postgres
docker volume rm "${COMPOSE_PROJECT_NAME}_postgres-data" >/dev/null
"$PRODUCTION/restore.sh" --yes
expect "order $first_order" paid "$(payment_of "$first_order")"
expect "order $last_order" paid "$(payment_of "$last_order")"
"$PRODUCTION/restore-check.sh"
expect "shop" 200 "$(status_of https://shop.localhost/en)"

step "The server is gone"
# A new server has the repository and the two settings files, nothing else. The
# stand-ins for S3, the watchdog and the image store are other companies.
flower kill "${SERVICES[@]}"
flower rm --force "${SERVICES[@]}"
for volume in caddy-data caddy-config postgres-data redis-data prometheus-data grafana-data; do
  docker volume rm "${COMPOSE_PROJECT_NAME}_$volume" >/dev/null
done
rm -r "$PRODUCTION/state"
gone=$SECONDS
"$PRODUCTION/restore.sh" --yes
"$PRODUCTION/deploy.sh"
echo "The shop works on an empty server after $((SECONDS - gone)) s"
trust_certificates # a new Caddy has a new authority
expect "order $first_order" paid "$(payment_of "$first_order")"
expect "order $last_order" paid "$(payment_of "$last_order")"
expect "shop" 200 "$(status_of https://shop.localhost/en)"
"$PRODUCTION/restore-check.sh"
"$PRODUCTION/watch.sh"
expect "calls of the watchdog" 3 "$(heartbeats)"

step "The same version again: how settings are changed"
started_at() {
  docker inspect --format '{{.State.StartedAt}}' "$(flower ps --quiet postgres)"
}
postgres_started=$(started_at)
old_password=$(sed -n 's/^DATABASE_PASSWORD=//p' "$PRODUCTION/server.conf")
"$PRODUCTION/deploy.sh" "$version"
expect "start of PostgreSQL" "$postgres_started" "$(started_at)"
sed -i "s/^DATABASE_PASSWORD=.*/DATABASE_PASSWORD=$(random)/" "$PRODUCTION/server.conf"
"$PRODUCTION/deploy.sh" "$version"
expect "shop with a new database password" 200 "$(status_of https://shop.localhost/en)"
if flower exec -T -e PGPASSWORD="$old_password" postgres \
  psql -h postgres -U flower -d flower -c 'select 1' >/dev/null 2>&1; then
  die "the old database password still works"
fi

step "A new version, with visitors in the shop"
git -C "$SERVER" checkout --quiet main # a release leaves the server on a bare commit
version=$(commit 'Second version')
publish "$version"
git -C "$SERVER" push --quiet origin main
touch "$SERVER/visitors"
(
  while [ -e "$SERVER/visitors" ]; do
    status_of https://shop.localhost/en >>"$SERVER/answers" &
    sleep 0.3
  done
  wait
) &
"$PRODUCTION/deploy.sh"
rm "$SERVER/visitors"
wait
expect "running version" "$version" "$(cat "$PRODUCTION/state/version")"
expect "answers during the release" 200 "$(sort -u "$SERVER/answers" | xargs)"
echo "ok: $(wc -l <"$SERVER/answers") visitors served"

step "A version that does not start"
git -C "$SERVER" checkout --quiet main
broken=$(commit 'Broken API')
publish "$broken"
docker build --quiet --tag "$REGISTRY/api:$broken" - >/dev/null <<EOF
FROM $REGISTRY/api:$version
CMD ["node", "-e", "throw new Error('broken on purpose')"]
EOF
docker push --quiet "$REGISTRY/api:$broken" >/dev/null
git -C "$SERVER" push --quiet origin main
if "$PRODUCTION/deploy.sh" >"$SERVER/deploy.log" 2>&1; then die "a broken version was released"; fi
tail -3 "$SERVER/deploy.log"
expect "running version" "$version" "$(cat "$PRODUCTION/state/version")"
expect "shop" 200 "$(status_of https://shop.localhost/en)"

step "A version whose worker fails after the switch"
git -C "$SERVER" checkout --quiet main
half=$(commit 'Broken worker')
publish "$half"
docker build --quiet --tag "$REGISTRY/api:$half" - >/dev/null <<EOF
FROM $REGISTRY/api:$version
USER root
RUN echo "throw new Error('broken on purpose')" >dist/worker.js
USER node
EOF
docker push --quiet "$REGISTRY/api:$half" >/dev/null
git -C "$SERVER" push --quiet origin main
if "$PRODUCTION/deploy.sh" >"$SERVER/deploy.log" 2>&1; then die "a broken version was released"; fi
tail -3 "$SERVER/deploy.log"
expect "running version" "$version" "$(cat "$PRODUCTION/state/version")"
expect "image of the worker" "$REGISTRY/api:$version" \
  "$(docker inspect --format '{{.Config.Image}}' "$(flower ps --quiet worker)")"
expect "shop" 200 "$(status_of https://shop.localhost/en)"

step "No secret in images and logs"
flower --profile tools logs --no-log-prefix >"$SERVER/all.log" 2>&1
for app in "${APPS[@]}"; do
  docker history --no-trunc "$REGISTRY/$app:$version" >>"$SERVER/all.log"
  docker inspect --format '{{json .Config}}' "$REGISTRY/$app:$version" >>"$SERVER/all.log"
done
while IFS='=' read -r name value; do
  case $name in
    *PASSWORD | *SECRET* | *PASSPHRASE | *PRIVATE_KEY | *ACCESS_KEY)
      if grep -qF "$value" "$SERVER/all.log"; then die "$name is in a log or an image"; fi
      ;;
  esac
done < <(cat "$PRODUCTION/server.conf" "$PRODUCTION/app.conf")
echo "ok: none"

step "The rehearsal passed"
