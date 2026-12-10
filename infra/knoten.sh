#!/bin/sh
# PROSIT -- docker compose für diesen Cluster-Knoten, mit allen Dateien und
# der Knotenkonfiguration. Beispiele:
#   sh infra/knoten.sh ps
#   sh infra/knoten.sh up -d --build
#   sh infra/knoten.sh exec patroni patronictl -c /tmp/patroni.yml list
set -eu
cd "$(dirname "$0")/.."
[ -s infra/.env.knoten ] || { echo "infra/.env.knoten fehlt -- erst: sudo sh infra/knoten-setup.sh" >&2; exit 1; }
DATEIEN="-f infra/docker-compose.knoten.yml"
[ -e /dev/watchdog ] && DATEIEN="$DATEIEN -f infra/docker-compose.knoten-watchdog.yml"
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || true)"
export GIT_SHA
# shellcheck disable=SC2086
exec docker compose $DATEIEN --env-file infra/.env.knoten -p prosit-knoten "$@"
