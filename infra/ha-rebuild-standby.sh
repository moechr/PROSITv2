#!/bin/sh
# Baut DIESEN Knoten nach einem Failover als neuen Standby des Partners
# wieder auf (Ebene 10, Redundanz -- siehe docs/architecture.md).
#
# **Warum das nötig ist und nicht einfach ein Neustart reicht:** Ab dem
# Moment, in dem der Partner befördert wurde, haben beide Knoten eine eigene
# Zeitlinie. Dieser Knoten weiß nichts von der Beförderung und hält seinen
# letzten Stand für den gültigen. Startete man ihn einfach wieder, hätte man
# zwei Datenbestände, die sich für richtig halten -- und keinen
# automatischen Weg, sie zusammenzuführen. Deshalb wird der lokale
# Datenbestand **verworfen** und frisch vom Partner kopiert. Das ist kein
# Datenverlust: der Partner hat alles, was dieser Knoten je bestätigt hat
# (dafür sorgt Schritt 2 des Failovers).
#
# **Läuft AUF dem Knoten, der wiederaufgebaut wird** (anders als
# ha-failover.sh, das auf dem befördernden Knoten läuft) -- der zu
# verwerfende Datenbestand ist lokal auf dieser Maschine.
#
# **Rollen-symmetrisch, in BEIDE Richtungen nutzbar** (2026-09-05, hands-on
# bestätigt: "A sollte bei stabilem Zustand dann auch wieder Master werden,
# ist tendenziell die performantere Hardware"): Dasselbe Skript baut A als
# Standby von B auf (nach einem Failover A->B) UND B als Standby von A
# (danach, als bewusster Rückweg -- ha-failover.sh auf A ausgeführt macht A
# wieder zum Primary, dieses Skript auf B baut B als dessen Standby neu
# auf). Kein Zurückschnappen automatisch (keepalived bleibt bei
# `nopreempt`) -- der Rückweg ist und bleibt ein bewusster, von Hand
# ausgelöster Vorgang, nur eben jetzt genauso einfach wie der Hinweg.
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
COMPOSE_FILE="infra/docker-compose.ha.yml"
ENV_FILE="${ENV_FILE:-infra/.env.ha}"

cd "$REPO_DIR"
dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }
log() { echo "[ha-rebuild-standby] $(date -Iseconds) -- $*"; }

if [ -f "$ENV_FILE" ]; then
	set -a
	# shellcheck disable=SC1090
	. "$ENV_FILE"
	set +a
fi
if [ -f /etc/prosit-ha.env ]; then
	set -a
	# shellcheck disable=SC1090
	. /etc/prosit-ha.env
	set +a
fi
: "${HA_LOCAL_SUFFIX:?HA_LOCAL_SUFFIX ist unbekannt (/etc/prosit-ha.env fehlt) -- ohne diese Angabe weiß dieses Skript nicht, WELCHER Knoten hier neu aufgebaut werden soll. Für die Einzelrechner-Übung HA_LOCAL_SUFFIX=a von Hand exportieren.}"

case "$HA_LOCAL_SUFFIX" in
a) PEER_SUFFIX=b ;;
b) PEER_SUFFIX=a ;;
*)
	log "FEHLER: HA_LOCAL_SUFFIX='$HA_LOCAL_SUFFIX' ungültig (erwartet 'a' oder 'b')."
	exit 1
	;;
esac
ME="$HA_LOCAL_SUFFIX"
PEER="$PEER_SUFFIX"

# Das Verwerfen eines kompletten Datenbestands ist nichts, was aus Versehen
# passieren darf -- auch nicht bei einem falsch abgeschickten Kommando um
# 23 Uhr im Zelt.
if [ "$1" != '--ja-wirklich' ]; then
	log "Dieses Skript LÖSCHT den lokalen Datenbestand (Knoten $ME) und kopiert ihn neu von Knoten $PEER."
	log 'Das ist nach einem Failover richtig und beabsichtigt -- der Partner hat alle Daten.'
	log ''
	log 'Zum Ausführen:  sh infra/ha-rebuild-standby.sh --ja-wirklich'
	exit 1
fi

log "Prüfe, dass Knoten $PEER tatsächlich Primary ist"
if [ -n "$HA_PEER_HOST" ]; then
	IN_RECOVERY=$(ssh -o BatchMode=yes -o ConnectTimeout=5 "$HA_PEER_HOST" \
		"cd '${HA_PEER_REPO_DIR:-/opt/prosit}' && docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha exec -T postgres-$PEER psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();'" \
		| tr -d '\r') || {
		log "FEHLER: Knoten $PEER per SSH nicht erreichbar -- kann nicht bestätigen, dass er wirklich Primary ist. Abbruch."
		exit 1
	}
else
	IN_RECOVERY=$(dc exec -T "postgres-$PEER" psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' | tr -d '\r')
fi
if [ "$IN_RECOVERY" != "f" ]; then
	log "FEHLER: Knoten $PEER ist nicht Primary (pg_is_in_recovery=$IN_RECOVERY)."
	log 'Ohne einen laufenden Primary gibt es nichts, wovon dieser Knoten kopieren könnte. Abbruch.'
	exit 1
fi

log "Diesen Knoten ($ME) stoppen und seinen Datenbestand verwerfen"
dc stop "caddy-$ME" "server-$ME" "postgres-$ME" || true
dc rm -f "postgres-$ME" || true
docker volume rm "infra_prosit-ha-${ME}-postgres-data" 2>/dev/null \
	|| docker volume rm "prosit-ha-${ME}-postgres-data" 2>/dev/null \
	|| log "Hinweis: Volume-Name wich ab -- bitte manuell prüfen (docker volume ls | grep ha-${ME})."

log "Rolle umschreiben: dieser Knoten wird Standby von $PEER"
# Dieselbe Persistenz-Logik wie in ha-failover.sh (Schritt 5 dort) --
# HA_<ME>_ROLE=standby und HA_<ME>_STANDBY=true dauerhaft in infra/.env.ha,
# nicht nur als einmaliger Override, sonst vergisst ein künftiger Neustart
# dieser Maschine die Rolle wieder.
ME_UPPER=$(echo "$ME" | tr '[:lower:]' '[:upper:]')
PEER_UPPER=$(echo "$PEER" | tr '[:lower:]' '[:upper:]')
setze_env_wert() { # setze_env_wert <SCHLÜSSEL> <WERT>
	if grep -q "^$1=" "$ENV_FILE" 2>/dev/null; then
		sed -i "s/^$1=.*/$1=$2/" "$ENV_FILE"
	else
		printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"
	fi
}
setze_env_wert "HA_${ME_UPPER}_ROLE" 'standby'
setze_env_wert "HA_${ME_UPPER}_STANDBY" 'true'
# Zeigt auf die reale Adresse von PEER -- der Compose-interne Servicename
# existiert auf dieser Maschine nicht (jeder Knoten läuft als eigenes
# Compose-Projekt). Nutzt HA_<PEER>_LOCAL_IP (aus dem VRRP-Abschnitt von
# infra/.env.ha, ohnehin schon gepflegt) statt eines weiteren, separat zu
# pflegenden Werts.
eval "PEER_LOCAL_IP=\${HA_${PEER_UPPER}_LOCAL_IP:-}"
if [ -z "$PEER_LOCAL_IP" ]; then
	log "FEHLER: HA_${PEER_UPPER}_LOCAL_IP ist in infra/.env.ha nicht gesetzt -- ohne die reale Adresse von Knoten $PEER kann dieser Knoten nicht wissen, woher er kopieren soll."
	exit 1
fi
setze_env_wert "HA_${ME_UPPER}_PRIMARY_HOST" "$PEER_LOCAL_IP"
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

log "Baue diesen Knoten als Standby wieder auf (pg_basebackup von $PEER_LOCAL_IP)"
dc up -d --no-deps "postgres-$ME"
log 'warte, bis die Basiskopie fertig ist und der Standby läuft'
i=0
until [ "$(dc exec -T "postgres-$ME" psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' 2>/dev/null | tr -d '\r')" = 't' ]; do
	i=$((i + 1))
	[ "$i" -gt 120 ] && { log "FEHLER: Standby kam nicht hoch (2 Minuten Zeitlimit). Logs prüfen: dc logs postgres-$ME"; exit 1; }
	sleep 1
done
log "Standby läuft -- server-$ME/caddy-$ME wieder hochfahren"
dc up -d --no-deps --build "server-$ME" "caddy-$ME"

log ''
log '======================================================================'
log "Knoten $ME ist wieder vollständig -- als Standby von $PEER."
log 'Prüfen: curl -s http://localhost:3001/health   # erwartet "standby":true'
log ''
log 'keepalived hier NICHT automatisch neu gestartet -- bewusst ein eigener,'
log 'letzter Schritt: sudo systemctl start keepalived'
log '(siehe docs/architecture.md, Ebene 10 -- ein Wiedereinstieg ins Cluster'
log 'ist eine bewusste Entscheidung, kein Automatismus.)'
log '======================================================================'
