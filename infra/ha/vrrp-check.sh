#!/bin/sh
# keepalived-Track-Script (Ebene 10, Redundanz -- siehe docs/architecture.md).
#
# Läuft alle 2s (siehe keepalived.conf.tpl, `chk_prosit`). Exit 0 = "dieser
# Knoten ist ein gültiger Kandidat für die VIP", jeder andere Exit-Code
# zählt gegen `fall` -- nach zwei Fehlschlägen in Folge behandelt keepalived
# diesen Knoten als nicht mehr eignungsfähig und gibt die VIP frei (bzw.
# bewirbt sich gar nicht erst darum).
#
# Zwei unabhängige Bedingungen, BEIDE müssen stimmen:
#
# 1. Die eigenen Container laufen wirklich (Postgres + Server dieses
#    Knotens) -- eine VIP auf einer Maschine, deren Dienste selbst tot sind,
#    hilft niemandem.
# 2. Das Referenzziel (HA_WITNESS_HOST, typischerweise der Router) ist von
#    HIER aus erreichbar -- der Baustein gegen den Fall, dass NUR die
#    VRRP-Verbindung zum Partner klemmt, dieser Knoten aber sonst im
#    intakten Netzteil hängt. Ohne dieses Ziel könnte ein Knoten, der selbst
#    vom restlichen Netz abgeschnitten ist, trotzdem "gesund" erscheinen und
#    fälschlich zur VIP greifen -- die Split-Brain-Gefahr, vor der
#    docs/architecture.md (Ebene 10) ausdrücklich warnt. Ein echter dritter
#    Zeugen-Knoten wäre die wasserdichte Variante; diese Prüfung ist die
#    Krücke ohne einen solchen.
set -eu

# shellcheck disable=SC1091
. /etc/prosit-ha.env

# Auch hier zusaetzlich ins Systemjournal -- keepalived verwirft die Ausgabe
# seiner Track-Skripte genauso wie die der Notify-Skripte. Ohne das steht bei
# einem abgegebenen VIP nur "VRRP_Script failed" im Log, ohne den Grund.
log() {
	echo "[vrrp-check] $*" >&2
	logger -t prosit-ha -p daemon.notice -- "[vrrp-check] $*" 2>/dev/null || true
}

cd "$REPO_DIR"
dc() { docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha "$@"; }

# `dc ps --services --filter status=running` je Knotenrolle -- HA_LOCAL_SUFFIX
# ist "a" oder "b" (aus /etc/prosit-ha.env, von ha-vrrp-setup.sh gesetzt).
LAUFEND=$(dc ps --services --filter status=running 2>/dev/null | grep -c "^\(postgres\|server\)-${HA_LOCAL_SUFFIX}\$" || true)
if [ "$LAUFEND" -lt 2 ]; then
	log "eigene Dienste (postgres-${HA_LOCAL_SUFFIX}/server-${HA_LOCAL_SUFFIX}) nicht beide aktiv."
	exit 1
fi

# Dritte Bedingung, nur für den Knoten, der die VIP HÄLT (echter Vorfall,
# 2026-09-05): Wer die VIP hat, dessen Datenbank muss auch schreiben können.
# Real passiert war das Gegenteil -- ein Knoten hielt die VIP, seine Datenbank
# war aber noch Standby. Bestellen ging (das puffert die Outbox ohnehin),
# aber jedes Abhaken und jeder Druckauftrag scheiterte mit "kann nicht
# gedruckt werden", 500 nach 500, bis jemand von Hand eingriff. Der Verbund
# hatte in dem Moment einen gesunden, schreibfähigen zweiten Knoten -- er kam
# nur nicht zum Zug, weil die VIP beim falschen lag.
#
# Mit Schonfrist, und die ist der ganze Trick: Ein Standby, der gerade MASTER
# geworden ist, IST für ein paar Sekunden legitim schreibgeschützt -- er
# befördert sich ja erst (siehe vrrp-notify.sh). Würde hier sofort geprüft,
# bräche genau der Failover ab, der gerade laufen soll. Der Zeitstempel in
# $MASTER_SEIT (von vrrp-notify.sh beim MASTER-Wechsel gesetzt, bei
# BACKUP/FAULT/STOP gelöscht) trennt "befördert sich noch" von "hängt fest".
#
# Bekannte Grenze, bewusst in Kauf genommen: Sind BEIDE Knoten Standby (kein
# Primary im Verbund -- ein an sich schon kaputter Zustand), reichen sie die
# VIP im Takt der Schonfrist hin und her. Das ist laut und sichtbar, und ein
# Zustand ohne jeden Primary braucht ohnehin einen Menschen.
MASTER_SEIT='/run/prosit-ha-master-since'
SCHONFRIST_S=30
if [ -f "$MASTER_SEIT" ]; then
	SEIT=$(cat "$MASTER_SEIT" 2>/dev/null || echo 0)
	ALTER=$(($(date +%s) - SEIT))
	if [ "$ALTER" -ge "$SCHONFRIST_S" ]; then
		IN_RECOVERY=$(dc exec -T "postgres-${HA_LOCAL_SUFFIX}" psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' 2>/dev/null | tr -d '\r' || echo '?')
		if [ "$IN_RECOVERY" = 't' ]; then
			log "Halte die VIP seit ${ALTER}s, meine Datenbank ist aber immer noch schreibgeschützt -- gebe die VIP ab, damit ein schreibfähiger Knoten übernehmen kann."
			exit 1
		fi
	fi
fi

if [ -n "${HA_WITNESS_HOST:-}" ]; then
	if ! ping -c 1 -W 2 "$HA_WITNESS_HOST" >/dev/null 2>&1; then
		log "Referenzziel $HA_WITNESS_HOST nicht erreichbar -- dieser Knoten könnte vom Netz getrennt sein."
		exit 1
	fi
else
	log "HA_WITNESS_HOST nicht gesetzt -- Split-Brain-Schutz ist aus. Sollte gesetzt sein, siehe infra/.env.ha.example."
fi

exit 0
