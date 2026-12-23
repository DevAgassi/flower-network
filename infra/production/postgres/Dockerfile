# PostgreSQL of the production stack with pgBackRest (docs/modules/platform/backups.md).
# Built on the server, not published: a release of the shop must not restart it.
# Keep Alpine: another base sorts text differently, which breaks the indexes
# of a database restored from an existing backup.

# Alpine's package pulls in a whole second PostgreSQL server; only the program is needed.
FROM postgres:17-alpine AS pgbackrest
RUN apk add --no-cache pgbackrest

FROM postgres:17-alpine
RUN apk add --no-cache libbz2 libssh2
COPY --from=pgbackrest /usr/bin/pgbackrest /usr/local/bin/pgbackrest
COPY pgbackrest.conf /etc/pgbackrest/pgbackrest.conf
COPY init-app-role.sh /docker-entrypoint-initdb.d/
COPY restore-primary.sh restore-check.sh /usr/local/bin/
# Fails the build when a library of the program is missing.
RUN chmod 755 /usr/local/bin/restore-*.sh /docker-entrypoint-initdb.d/*.sh \
  && install -d -o postgres -g postgres -m 750 /var/spool/pgbackrest /var/lib/pgbackrest \
  && pgbackrest version
