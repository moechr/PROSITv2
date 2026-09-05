#!/bin/sh
# keepalived-Notify-Skript (Ebene 10, Redundanz -- siehe docs/architecture.md).
#
# Von keepalived bei jedem VRRP-Zustandswechsel aufgerufen als:
#   vrrp-notify.sh <TYPE> <NAME> <STATE> [PRIORITY]
# STATE ist eines von MASTER|BACKUP|FAULT|STOP.
#
# Trennung der Zuständigkeiten, bewusst so gehalten: keepalived entscheidet
# NUR, wer gerade die virtuelle IP hält (VRRP-Wahl + der Split-Brain-Wächter
# in vrrp-check.sh). Ob deswegen tatsächlich eine Datenbank-Beförderung
# nötig ist, entscheidet dieses Skript anhand des ECHTEN, gerade
# gemessenen Postgres-Zustands -- nicht anhand der bloßen Tatsache, dass
# gerade eine VRRP-Wahl stattgefunden hat. Ein Knoten, der schon Primary
# ist und (wieder) MASTER wird, tut nichts; nur ein Knoten, der MASTER wird,
# obwohl seine eigene Datenbank noch Standby ist, hat wirklich etwas zu tun.
#
# **Rollen-symmetrisch für BEIDE Knoten** (echter Vorfall, 2026-09-05,
# zweiter Praxistest): Prüfte ursprünglich hartcodiert nur "bin ich Knoten
# B", unter der Annahme "A ist immer Primary, B ist immer Standby". Nach dem
# ERSTEN Rollentausch (B war schon Primary geworden) griff diese Annahme
# nicht mehr -- als B bei einem zweiten Ausfall wegfiel, wurde A zwar
# VRRP-MASTER, aber dieser Zweig hier tat nichts (weil `HA_LOCAL_SUFFIX`
# nicht "b" war), obwohl As eigene Datenbank noch Standby war. Jeder
# Schreibzugriff über A (Drucken, Abhaken) scheiterte mit 500. Jetzt prüft
# dieser Zweig den eigenen Postgres-Zustand unabhängig davon, ob dieser
# Knoten "a" oder "b" heißt.
set -eu

STATE="${3:-}"

# shellcheck disable=SC1091
. /etc/prosit-ha.env

log() { echo "[vrrp-notify] $(date -Iseconds) -- $*"; }

log "VRRP-Zustandswechsel: $STATE (Knoten-Rolle: $HA_LOCAL_SUFFIX)"

case "$STATE" in
MASTER)
	cd "$REPO_DIR"
	dc() { docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha "$@"; }
	IN_RECOVERY=$(dc exec -T "postgres-$HA_LOCAL_SUFFIX" psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' 2>/dev/null | tr -d '\r' || echo '?')
	case "$IN_RECOVERY" in
	t)
		log "Knoten $HA_LOCAL_SUFFIX ist VRRP-MASTER geworden, lokale Datenbank ist noch Standby -- löse Failover aus (ha-failover.sh)."
		# ha-failover.sh lädt HA_LOCAL_SUFFIX/HA_PEER_HOST/HA_WITNESS_HOST
		# mittlerweile selbst aus /etc/prosit-ha.env bzw. infra/.env.ha
		# (siehe dortiger Kommentar) -- kein manuelles Durchreichen mehr
		# nötig, damit hier und beim dokumentierten manuellen Aufruf
		# ("sh infra/ha-failover.sh") garantiert dieselben Werte gelten.
		sh "$REPO_DIR/infra/ha-failover.sh"
		;;
	f)
		log "Knoten $HA_LOCAL_SUFFIX ist VRRP-MASTER, lokale Datenbank ist bereits Primary -- nichts zu tun."
		;;
	*)
		log "WARNUNG: Konnte eigenen Recovery-Status nicht bestimmen (Antwort: '$IN_RECOVERY'). Von Hand prüfen, KEIN automatischer Failover ausgelöst."
		;;
	esac
	;;
BACKUP)
	log 'Dieser Knoten hat die VIP abgegeben bzw. hält sie nicht (mehr). Keine automatische Aktion -- die eigenen Dienste laufen unverändert weiter.'
	;;
FAULT)
	log 'Track-Script meldet diesen Knoten als ungeeignet (eigene Dienste down oder Referenzziel unerreichbar) -- VIP wird abgegeben/nicht beansprucht.'
	;;
STOP)
	log 'keepalived wird beendet.'
	;;
*)
	log "Unbekannter Zustand: $STATE"
	;;
esac
