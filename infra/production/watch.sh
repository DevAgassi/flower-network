#!/usr/bin/env bash
# Every 10 minutes (flower.cron): checks that the shop answers and that the
# backups work, and calls WATCHDOG_URL only when all is well. The watchdog
# service writes to the owner when the calls stop, so a dead server, a dead
# cron and a failed backup all raise the same alarm. The reasons are in the
# output: journalctl -t flower-watch.
source "$(dirname "$0")/lib.sh"

SERVICES=(caddy web admin api worker postgres redis prometheus grafana)
MAX_DISK_PERCENT=85
BACKUP_MAX_MINUTES=$((26 * 60))
RESTORE_CHECK_MAX_MINUTES=$((8 * 24 * 60))
CERTIFICATE_MIN_DAYS=${CERTIFICATE_MIN_DAYS:-7}

problems=0
problem() {
  log "PROBLEM: $*"
  problems=$((problems + 1))
}

fresh() {
  [ -n "$(find "state/$1" -mmin "-$2" 2>/dev/null)" ]
}

for service in "${SERVICES[@]}"; do
  container=$(compose ps --all --quiet "$service" | head -n 1)
  status=missing
  if [ -n "$container" ]; then
    status=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container")
  fi
  case $status in healthy | running) ;; *) problem "$service is $status" ;; esac
done

for name in SHOP_DOMAIN ADMIN_DOMAIN API_DOMAIN; do
  domain=$(setting "$name")
  # Any answer of the API name will do: it has no page.
  options=(--fail)
  if [ "$name" = API_DOMAIN ]; then options=(); fi
  curl --silent --show-error --max-time 20 "${options[@]}" "https://$domain/" >/dev/null ||
    problem "https://$domain does not answer"
  openssl s_client -connect "$domain:443" -servername "$domain" </dev/null 2>/dev/null |
    openssl x509 -noout -checkend $((CERTIFICATE_MIN_DAYS * 86400)) >/dev/null 2>&1 ||
    problem "the certificate of $domain ends within $CERTIFICATE_MIN_DAYS days"
done

# Changes that failed to reach S3, or have been waiting for 5 minutes.
waiting=$(sql "
  select (select coalesce(last_failed_time > coalesce(last_archived_time, '-infinity'), false)
            from pg_stat_archiver)
      or exists (select 1 from pg_ls_archive_statusdir()
                  where name like '%.ready' and modification < now() - interval '5 minutes')" 2>/dev/null) ||
  waiting=unknown
if [ "$waiting" != f ]; then
  problem "changes of the database do not reach the backup"
  touch state/archive-interrupted
elif [ -f state/archive-interrupted ]; then
  # Part of the log may be lost for good: recovery needs a copy made after it.
  log "The backup storage is back, making a new copy"
  if ./backup.sh diff; then
    rm state/archive-interrupted
  else
    problem "the copy after the interruption failed"
  fi
fi
fresh backup "$BACKUP_MAX_MINUTES" || problem "no backup for a day"
fresh restore-check "$RESTORE_CHECK_MAX_MINUTES" || problem "no successful restore check for a week"

used=$(df -P . | awk 'NR == 2 { sub("%", "", $5); print $5 }')
[ "$used" -lt "$MAX_DISK_PERCENT" ] || problem "the disk is $used% full"

[ "$problems" = 0 ] || exit 1

url=$(setting WATCHDOG_URL)
[ -n "$url" ] || fail "All is well, but WATCHDOG_URL is empty: nobody will be told when it is not"
curl --silent --show-error --fail --max-time 20 --retry 3 "$url" >/dev/null ||
  fail "The watchdog service does not answer"
