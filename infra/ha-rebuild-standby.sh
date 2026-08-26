#!/bin/sh
# Baut Knoten A nach einem Failover als neuen Standby von Knoten B wieder auf
# (Ebene 10, Redundanz -- siehe docs/architecture.md).
#
# **Warum das nötig ist und nicht einfach ein Neustart reicht:** Ab dem
# Moment, in dem B befördert wurde, haben beide Knoten eine eigene Zeitlinie.
# As alte Primary A weiß nichts von der Beförderung und hält seinen letzten
# Stand für den gültigen. Startete man ihn einfach wieder, hätte man zwei
# Datenbestände, die sich für richtig halten -- und keinen automatischen Weg,
# sie zusammenzuführen. Deshalb wird A **verworfen** und frisch von B
# kopiert. Das ist kein Datenverlust: B hat alles, was A je bestätigt hat
# (dafür sorgt Schritt 2 des Failovers).
#
# Danach ist das Paar wieder vollständig -- nur mit vertauschten Rollen:
# B ist Primary, A ist Standby. Ein Zurücktauschen ist nicht nötig und
# passiert bewusst nicht während des Betriebs.
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
COMPOSE_FILE="infra/docker-compose.ha.yml"
ENV_FILE="${ENV_FILE:-infra/.env.ha}"

cd "$REPO_DIR"
dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }
log() { echo "[ha-rebuild-standby] $(date -Iseconds) -- $*"; }

# Das Verwerfen eines kompletten Datenbestands ist nichts, was aus Versehen
# passieren darf -- auch nicht bei einem falsch abgeschickten Kommando um
# 23 Uhr im Zelt.
if [ "$1" != '--ja-wirklich' ]; then
	log 'Dieses Skript LÖSCHT den Datenbestand von Knoten A und kopiert ihn neu von B.'
	log 'Das ist nach einem Failover richtig und beabsichtigt -- B hat alle Daten.'
	log ''
	log 'Zum Ausführen:  sh infra/ha-rebuild-standby.sh --ja-wirklich'
	exit 1
fi

log 'Prüfe, dass Knoten B tatsächlich Primary ist'
IN_RECOVERY=$(dc exec -T postgres-b psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' | tr -d '\r')
if [ "$IN_RECOVERY" != "f" ]; then
	log "FEHLER: postgres-b ist nicht Primary (pg_is_in_recovery=$IN_RECOVERY)."
	log 'Ohne einen laufenden Primary gibt es nichts, wovon A kopieren könnte. Abbruch.'
	exit 1
fi

log 'Knoten A stoppen und seinen Datenbestand verwerfen'
dc stop caddy-a server-a postgres-a || true
dc rm -f postgres-a || true
docker volume rm "$(dc config --format json >/dev/null 2>&1; echo prosit_prosit-ha-a-postgres-data)" 2>/dev/null \
	|| docker volume rm prosit-ha-a-postgres-data 2>/dev/null \
	|| log 'Hinweis: Volume-Name wich ab -- bitte manuell prüfen (docker volume ls | grep ha-a).'

log ''
log '======================================================================'
log 'Datenbestand von A ist verworfen.'
log ''
log 'Nächster Schritt: A als Standby von B neu aufbauen. Dafür müssen in'
log 'infra/.env.ha bzw. der Compose-Datei die Rollen getauscht werden --'
log 'A bekommt den Standby-Entrypoint (HA_PRIMARY_HOST=postgres-b) und'
log 'server-a das PROSIT_STANDBY=true, so wie B es vorher hatte.'
log ''
log 'Danach:  docker compose -f infra/docker-compose.ha.yml \\'
log '             --env-file infra/.env.ha up -d postgres-a server-a'
log '======================================================================'
