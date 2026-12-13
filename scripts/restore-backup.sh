#!/usr/bin/env bash
# Restores a backup made by the hub or Docs (the nightly ones, or "Back up now").
#
#   scripts/restore-backup.sh hub  hub-20261213-033000.db       # a file in <hub data>/backups
#   scripts/restore-backup.sh docs docs-20261213-034000         # a directory in <docs data>/backups (docs.db + blobs/)
#   scripts/restore-backup.sh hub  ./hub-copy.db --local --jar hub-internal/target/hub-internal-0.1.0-SNAPSHOT.jar --data ./data
#
# With Docker (the default) it stops the app's container, runs the restore inside the same image with the same data volume,
# and starts the container again. The backup must be inside the data volume's backups/ folder (copy an off-box backup there
# first, e.g. `restic restore latest --target ...`). The restore:
#   1. runs PRAGMA integrity_check on the backup and stops if it is not "ok" (nothing is changed);
#   2. keeps the current database as hub.db.before-restore-<time> (and its -wal/-shm files);
#   3. copies the backup in and checks it again; for Docs it also copies back any blob the live blobs/ folder is missing.
# Run from the repository root. Docs: run it on the Docs LXC.
set -euo pipefail
cd "$(dirname "$0")/.."

usage() { sed -n '2,6p' "$0" >&2; exit 2; }
[ $# -ge 2 ] || usage
APP=$1; BACKUP=$2; shift 2
LOCAL=false; JAR=""; DATA=""
while [ $# -gt 0 ]; do
  case $1 in
    --local) LOCAL=true ;;
    --jar) JAR=$2; shift ;;
    --data) DATA=$2; shift ;;
    *) usage ;;
  esac
  shift
done

case $APP in
  hub)  SERVICE=hub-internal;  COMPOSE=(docker compose -f deploy/docker-compose.yml);      ENVFILE=deploy/.env ;;
  docs) SERVICE=docs-internal; COMPOSE=(docker compose -f deploy/docs/docker-compose.yml); ENVFILE=deploy/docs/.env ;;
  *) usage ;;
esac

if $LOCAL; then
  [ -n "$JAR" ] && [ -n "$DATA" ] || { echo "--local needs --jar and --data" >&2; exit 2; }
  exec java -jar "$JAR" restore-backup "$BACKUP" "$DATA"
fi

case $BACKUP in
  */*) echo "Give the backup's name as it appears in the backups folder (no path), e.g. hub-20261213-033000.db or docs-20261213-034000" >&2; exit 2 ;;
esac
[ -f "$ENVFILE" ] && COMPOSE+=(--env-file "$ENVFILE")

echo "==> stopping $SERVICE"
"${COMPOSE[@]}" stop "$SERVICE"
status=0
echo "==> restoring /data/backups/$BACKUP"
"${COMPOSE[@]}" run --rm --no-deps --entrypoint java "$SERVICE" -jar "/app/$SERVICE.jar" restore-backup "/data/backups/$BACKUP" /data || status=$?
echo "==> starting $SERVICE"
"${COMPOSE[@]}" start "$SERVICE"
exit $status
