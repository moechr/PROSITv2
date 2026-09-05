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
#
# **Läuft AUF Knoten A selbst** (anders als ha-failover.sh, das auf B läuft)
# -- der Datenbestand, der verworfen wird, ist lokal auf dieser Maschine.
# Zwei Betriebsformen wie bei ha-failover.sh, unterschieden über
# HA_PEER_HOST (aus infra/.env.ha):
#
# - UNGESETZT (Einzelrechner-Übung, ha-drill.sh): B liegt im selben
#   Compose-Projekt -- `dc exec postgres-b` erreicht es direkt, wie bisher.
# - GESETZT (echte Zwei-Rechner-Hardware): B läuft auf der anderen Maschine,
#   der Primary-Check läuft per SSH dort. Der eigentliche Rollentausch
#   (Standby-Entrypoint für das LOKALE postgres-a) läuft über das Overlay
#   infra/docker-compose.ha.a-standby.yml.
#
# Real gefundener und behobener Vorfall beim ersten Praxiseinsatz
# (2026-09-05): Ein manueller Kabeltest (A vom Netz getrennt, B übernahm
# korrekt, A wieder angesteckt OHNE dieses Skript) ließ A als eigenständigen,
# unwissenden Primary weiterlaufen -- aktives Split-Brain, obwohl die VIP
# korrekt bei B blieb. Genau der Fall, vor dem dieser Kommentarblock von
# Anfang an gewarnt hat.
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
COMPOSE_FILE="infra/docker-compose.ha.yml"
ENV_FILE="${ENV_FILE:-infra/.env.ha}"

cd "$REPO_DIR"
log() { echo "[ha-rebuild-standby] $(date -Iseconds) -- $*"; }

if [ -f "$ENV_FILE" ]; then
	set -a
	# shellcheck disable=SC1090
	. "$ENV_FILE"
	set +a
fi

if [ -n "$HA_PEER_HOST" ]; then
	dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" -f infra/docker-compose.ha.a-standby.yml "$@"; }
else
	dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }
fi

# Das Verwerfen eines kompletten Datenbestands ist nichts, was aus Versehen
# passieren darf -- auch nicht bei einem falsch abgeschickten Kommando um
# 23 Uhr im Zelt.
if [ "$1" != '--ja-wirklich' ]; then
	log 'Dieses Skript LÖSCHT den lokalen Datenbestand und kopiert ihn neu vom Partnerknoten.'
	log 'Das ist nach einem Failover richtig und beabsichtigt -- der Partner hat alle Daten.'
	log ''
	log 'Zum Ausführen:  sh infra/ha-rebuild-standby.sh --ja-wirklich'
	exit 1
fi

log 'Prüfe, dass der Partnerknoten tatsächlich Primary ist'
if [ -n "$HA_PEER_HOST" ]; then
	IN_RECOVERY=$(ssh -o BatchMode=yes -o ConnectTimeout=5 "$HA_PEER_HOST" \
		"cd '${HA_PEER_REPO_DIR:-/opt/prosit}' && docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha exec -T postgres-b psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();'" \
		| tr -d '\r') || {
		log 'FEHLER: Partnerknoten per SSH nicht erreichbar -- kann nicht bestätigen, dass er wirklich Primary ist. Abbruch.'
		exit 1
	}
else
	IN_RECOVERY=$(dc exec -T postgres-b psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' | tr -d '\r')
fi
if [ "$IN_RECOVERY" != "f" ]; then
	log "FEHLER: Partnerknoten ist nicht Primary (pg_is_in_recovery=$IN_RECOVERY)."
	log 'Ohne einen laufenden Primary gibt es nichts, wovon dieser Knoten kopieren könnte. Abbruch.'
	exit 1
fi

log 'Diesen Knoten stoppen und seinen Datenbestand verwerfen'
dc stop caddy-a server-a postgres-a || true
dc rm -f postgres-a || true
docker volume rm infra_prosit-ha-a-postgres-data 2>/dev/null \
	|| docker volume rm prosit-ha-a-postgres-data 2>/dev/null \
	|| log 'Hinweis: Volume-Name wich ab -- bitte manuell prüfen (docker volume ls | grep ha-a).'

log 'Baue diesen Knoten als Standby wieder auf (pg_basebackup vom Partner)'
dc up -d --no-deps postgres-a
log 'warte, bis die Basiskopie fertig ist und der Standby läuft'
i=0
until [ "$(dc exec -T postgres-a psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' 2>/dev/null | tr -d '\r')" = 't' ]; do
	i=$((i + 1))
	[ "$i" -gt 120 ] && { log 'FEHLER: Standby kam nicht hoch (2 Minuten Zeitlimit). Logs prüfen: dc logs postgres-a'; exit 1; }
	sleep 1
done
log 'Standby läuft -- server-a/caddy-a wieder hochfahren'
dc up -d --no-deps --build server-a caddy-a

log ''
log '======================================================================'
log 'Dieser Knoten ist wieder vollständig -- als Standby des Partners.'
log 'Prüfen: curl -s http://localhost:3001/health   # erwartet "standby":true'
log ''
log 'keepalived hier NICHT automatisch neu gestartet -- bewusst ein eigener,'
log 'letzter Schritt: sudo systemctl start keepalived'
log '(siehe docs/architecture.md, Ebene 10 -- ein Wiedereinstieg ins Cluster'
log 'ist eine bewusste Entscheidung, kein Automatismus.)'
log '======================================================================'
