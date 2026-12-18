#!/bin/sh
# PROSIT -- Zustand dieses Cluster-Knotens auf einen Blick (nur lesen)
#
# Für Tests am Cluster (docs/lasttest/plan-2026-12-cluster-termin.md):
#   sh infra/knoten-zustand.sh            einmal alles
#   sh infra/knoten-zustand.sh beobachten [SEK]
#                                         eine Zeile je SEK (Vorgabe 1): Uhrzeit,
#                                         Patroni-Rolle, VIP hier, Verbindungen zur VIP
#
# Ändert nichts. iptables und conntrack werden über den vip-Container gelesen
# (hat NET_ADMIN und das Netz des Rechners); ohne Wächter-Image fehlen die
# Werkzeuge dort, dann mit sudo -n, sonst "?".
set -u
cd "$(dirname "$0")/.."
[ -s infra/.env.knoten ] || { echo "infra/.env.knoten fehlt" >&2; exit 1; }
wert() { sed -n "s/^$1=//p" infra/.env.knoten | tail -1; }
NAME="$(wert KNOTEN_NAME)"
VIP="$(wert HA_VIP)"
IF="$(wert VIP_SCHNITTSTELLE)"
P=prosit-knoten

im_vip() { docker exec "$P-vip-1" "$@" 2>/dev/null; }
netz() {
	# netz iptables|conntrack ARGS: erst im vip-Container, dann sudo -n
	im_vip "$@" || sudo -n "$@" 2>/dev/null
}
rolle() {
	docker exec "$P-patroni-1" patronictl -c /tmp/patroni.yml list -f json 2>/dev/null |
		tr '{' '\n' | grep "\"Member\": \"$NAME\"" | sed -n 's/.*"Role": "\([^"]*\)".*/\1/p'
}
vip_hier() { ip -o -4 address show dev "$IF" 2>/dev/null | grep -q " $VIP/" && echo ja || echo nein; }
conntrack_zahl() {
	z="$(netz conntrack -L -d "$VIP" 2>/dev/null)" && echo "$z" | grep -c . || echo "?"
}

if [ "${1:-}" = beobachten ]; then
	takt="${2:-1}"
	echo "Zeit      Knoten  Rolle         VIP  Verb.zurVIP"
	while :; do
		printf '%s  %-7s %-13s %-4s %s\n' "$(date +%T)" "$NAME" "$(rolle || echo ?)" "$(vip_hier)" "$(conntrack_zahl)"
		sleep "$takt"
	done
fi

echo "== $NAME, $(date '+%F %T'), VIP $VIP auf $IF"
echo "Stand:      $(git describe --tags --always --dirty 2>/dev/null) ($(git log -1 --format='%h %s' 2>/dev/null))"
echo "Uhr:        $(timedatectl show -p NTPSynchronized --value 2>/dev/null | sed 's/yes/synchronisiert/;s/no/NICHT synchronisiert/')"
echo
echo "-- Container"
docker ps --filter "label=com.docker.compose.project=$P" --format '{{.Names}}  {{.Image}}  {{.Status}}' | sed "s/^$P-//"
echo
echo "-- Patroni"
docker exec "$P-patroni-1" patronictl -c /tmp/patroni.yml list 2>&1 | sed 's/^/  /'
echo
echo "-- VIP"
echo "  liegt hier:          $(vip_hier)"
echo "  vip-Image:           $(docker inspect -f '{{.Config.Image}} {{json .Config.Entrypoint}}' "$P-vip-1" 2>/dev/null)"
echo "  Verbindungen zur VIP: $(conntrack_zahl)"
REGEL="$(netz iptables -S PROSIT-VIP 2>/dev/null | grep -c REJECT)"
SPRUNG="$(netz iptables -S FORWARD 2>/dev/null | grep -c PROSIT-VIP)"
echo "  Wächter-Regel:       ${REGEL:-?} REJECT-Regeln, Sprung in FORWARD: ${SPRUNG:-?}"
echo "  vip-Log (letzte Zeilen):"
docker logs --tail 8 "$P-vip-1" 2>&1 | sed 's/^/    /'
echo
echo "-- Server"
docker exec "$P-server-1" node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/health').then(r=>r.json()).then(j=>console.log('  lage '+j.lage+', standbys '+j.standbys+', synchron '+j.synchron+', gitSha '+j.gitSha+', gestartet '+new Date(j.gestartetAm).toLocaleString('de-DE')))" 2>&1 || echo "  nicht erreichbar"
docker logs "$P-server-1" 2>&1 | grep -E 'PROSIT .* gestartet|angewendet:' | tail -3 | sed 's/^/  /'
