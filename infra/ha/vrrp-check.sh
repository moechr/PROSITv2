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

cd "$REPO_DIR"
dc() { docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha "$@"; }

# `dc ps --services --filter status=running` je Knotenrolle -- HA_LOCAL_SUFFIX
# ist "a" oder "b" (aus /etc/prosit-ha.env, von ha-vrrp-setup.sh gesetzt).
LAUFEND=$(dc ps --services --filter status=running 2>/dev/null | grep -c "^\(postgres\|server\)-${HA_LOCAL_SUFFIX}\$" || true)
if [ "$LAUFEND" -lt 2 ]; then
	echo "[vrrp-check] eigene Dienste (postgres-${HA_LOCAL_SUFFIX}/server-${HA_LOCAL_SUFFIX}) nicht beide aktiv." >&2
	exit 1
fi

if [ -n "${HA_WITNESS_HOST:-}" ]; then
	if ! ping -c 1 -W 2 "$HA_WITNESS_HOST" >/dev/null 2>&1; then
		echo "[vrrp-check] Referenzziel $HA_WITNESS_HOST nicht erreichbar -- dieser Knoten könnte vom Netz getrennt sein." >&2
		exit 1
	fi
else
	echo "[vrrp-check] HA_WITNESS_HOST nicht gesetzt -- Split-Brain-Schutz ist aus. Sollte gesetzt sein, siehe infra/.env.ha.example." >&2
fi

exit 0
