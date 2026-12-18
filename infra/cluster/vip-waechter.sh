#!/bin/sh
# PROSIT -- Wächter um vip-manager (Befund B1, docs/lasttest/plan-2026-12-cluster.md)
#
# vip-manager setzt und entfernt die VIP, hat aber keine Hooks für Auf/Ab.
# Dieses Skript startet ihn, beobachtet die Adresse auf der Schnittstelle und
# sorgt dafür, dass Geräte nach einem Wechsel schnell beim neuen Leader
# landen. Android verwirft im WLAN ARP-Pakete, die nicht an seine eigene
# Adresse gehen (Android Packet Filter). Die Anmeldung per arping, die
# vip-manager beim Übernehmen schickt, kommt dort nicht an.
#
#  1. Verschwindet die VIP, löscht es alle conntrack-Einträge mit Ziel VIP.
#     Ohne das liefen bestehende TCP-Verbindungen über den alten Docker-DNAT
#     weiter in den Caddy des alten Knotens. Ein Handy bekam weiter Antworten,
#     hielt seinen ARP-Eintrag (VIP -> alte MAC) für gültig und landete
#     dauerhaft beim schreibgeschützten Server (Galaxy A5, 2026-12-11).
#  2. Eine Regel in der FORWARD-Kette lehnt Pakete, die vom LAN an die VIP
#     kommen und weitergeleitet würden, mit TCP-Reset bzw. ICMP ab. Beim
#     Leader trifft sie nie: Dort ist die VIP lokal, Pakete gehen nach INPUT
#     oder werden per DNAT auf die Container-Adresse umgeschrieben. Sie greift
#     nur auf einem Knoten ohne VIP, der trotzdem Pakete dafür bekommt (Gerät
#     mit veralteter ARP-Zuordnung). Statt stillem Verwerfen (Policy DROP,
#     minutenlange TCP-Wiederholungen) bekommt das Gerät sofort einen Fehler.
#     1 und 2 allein reichen nicht schnell: Ein Reset bestätigt den ARP-Eintrag
#     zwar nicht, er gilt aber noch bis zu 45 s, danach fragt das Gerät erst
#     den alten Knoten direkt.
#  3. Bekommt der Knoten die VIP, schickt er an jede Adresse seines Netzes
#     eine ARP-Anfrage mit der VIP als Absender (Rundruf). Sie ist an die
#     Adresse des Geräts gerichtet und kommt deshalb durch dessen Filter;
#     Linux/Android übernimmt dabei die neue MAC für die VIP. Drei Runden
#     (sofort, nach 2 s, nach 5 s) für Geräte im Stromsparmodus. Gesendet
#     wird mit arp-scan aus EINEM Prozess: 254 parallele arping lesen jeder
#     alle ARP-Pakete der anderen mit, eine Runde dauerte so 12 s und hielt
#     den Knoten auf (VIP-Übung, 2026-12-11). Abschalten:
#     VIP_WAECHTER_RUNDRUF=0.
#
# Aufruf wie vip-manager selbst, alle Argumente gehen unverändert weiter.
# Gelesen werden nur --ip, --netmask und --interface.
set -u

VIP=""
IF=""
MASKE=24
vorher=""
for a in "$@"; do
	case "$vorher" in
	--ip) VIP="$a" ;;
	--interface) IF="$a" ;;
	--netmask) MASKE="$a" ;;
	esac
	case "$a" in
	--ip=*) VIP="${a#--ip=}" ;;
	--interface=*) IF="${a#--interface=}" ;;
	--netmask=*) MASKE="${a#--netmask=}" ;;
	esac
	vorher="$a"
done
[ -n "$VIP" ] && [ -n "$IF" ] || { echo "vip-waechter: --ip und --interface nötig" >&2; exit 2; }

KETTE=PROSIT-VIP
# Wie lange nach dem Start eine fehlende VIP nicht als Abgabe gilt. Startet
# der Container auf dem Leader neu, setzt vip-manager die Adresse erst nach
# Verbindung zu etcd und einem Intervall wieder; bis dahin bleiben die
# Verbindungen der Geräte unangetastet.
ANLAUF_S="${VIP_WAECHTER_ANLAUF_S:-5}"
RUNDRUF="${VIP_WAECHTER_RUNDRUF:-1}"

sagen() { echo "$(date '+%Y-%m-%d %H:%M:%S') vip-waechter: $*"; }

# Dieselbe iptables-Variante wie Docker auf dem Rechner, sonst landen die
# Regeln in einer Tabelle, die der Kernel für diese Pakete nicht befragt.
IPT=iptables
for v in iptables-nft iptables-legacy; do
	if "$v" -t filter -S 2>/dev/null | grep -q DOCKER; then IPT="$v"; break; fi
done

regel_einrichten() {
	$IPT -w -N "$KETTE" 2>/dev/null || true
	if $IPT -w -F "$KETTE" &&
		$IPT -w -A "$KETTE" -d "$VIP/32" -p tcp -j REJECT --reject-with tcp-reset &&
		$IPT -w -A "$KETTE" -d "$VIP/32" -j REJECT --reject-with icmp-host-unreachable &&
		sprung_sicherstellen; then
		sagen "Regel aktiv ($IPT): Pakete von $IF an $VIP, die weitergeleitet würden, werden abgelehnt"
	else
		sagen "WARNUNG: Regel konnte nicht gesetzt werden ($IPT), Geräte mit alter ARP-Zuordnung warten auf Zeitablauf"
	fi
}

# Docker setzt beim Neustart seine Sprünge an den Anfang von FORWARD; unser
# Sprung bleibt dabei erhalten, wird hier aber zur Sicherheit nachgezogen.
sprung_sicherstellen() {
	$IPT -w -C FORWARD -i "$IF" -d "$VIP/32" -j "$KETTE" 2>/dev/null ||
		$IPT -w -I FORWARD 1 -i "$IF" -d "$VIP/32" -j "$KETTE"
}

# kill -0 trifft auch einen Zombie; der zählt hier als beendet.
laeuft() { kill -0 "$PID" 2>/dev/null && ! grep -q '^State:.*Z' "/proc/$PID/status" 2>/dev/null; }

vip_da() { ip -o -4 address show dev "$IF" 2>/dev/null | grep -q " $VIP/"; }

verbindungen_beenden() {
	n="$(conntrack -D -d "$VIP" 2>&1 >/dev/null | sed -n 's/.* \([0-9][0-9]*\) flow entries have been deleted.*/\1/p')"
	sagen "VIP $VIP nicht mehr hier: ${n:-0} Verbindungen zur VIP beendet"
}

rundruf() {
	if [ "$RUNDRUF" != 1 ]; then return; fi
	if [ "$MASKE" -lt 22 ] || [ "$MASKE" -gt 30 ]; then
		sagen "Rundruf ausgelassen: Netz /$MASKE ist zu groß oder zu klein"
		return
	fi
	for warte in 0 2 3; do
		sleep "$warte"
		vip_da || { sagen "Rundruf abgebrochen: VIP ist wieder weg"; return; }
		# --retry=1: je Runde eine Anfrage je Adresse; -B: ca. 0,1 s je Runde
		# bei /24. Die Ausgabe sind die Geräte, die geantwortet haben.
		n="$(arp-scan -q -x -g --retry=1 -B 2000000 -I "$IF" --arpspa="$VIP" "$VIP/$MASKE" 2>/dev/null | wc -l)"
	done
	sagen "Rundruf an $VIP/$MASKE gesendet (3 Runden), zuletzt ${n:-0} Geräte erreicht"
}

regel_einrichten

vip-manager "$@" &
PID=$!
# Beim Stoppen des Containers entfernt vip-manager die VIP selbst, bevor er
# endet. Das ist keine Abgabe: Die Leader-Sperre bleibt hier, die Verbindungen
# der Geräte laufen über conntrack weiter in den lokalen Caddy und sollen
# stehen bleiben (VIP-Übung Z1, 2026-12-11: sonst 93 Verbindungen gekappt).
ende=""
trap 'ende=1; kill -TERM "$PID" 2>/dev/null' TERM INT HUP

start=$(date +%s)
zustand=""
runde=0
while laeuft; do
	if vip_da; then
		if [ "$zustand" != da ]; then
			sagen "VIP $VIP liegt hier"
			rundruf &
		fi
		zustand=da
	elif [ -n "$ende" ]; then
		:
	elif [ "$zustand" = da ] || { [ -z "$zustand" ] && [ $(( $(date +%s) - start )) -ge "$ANLAUF_S" ]; }; then
		verbindungen_beenden
		zustand=weg
	fi
	runde=$(( runde + 1 ))
	[ $(( runde % 60 )) -eq 0 ] && sprung_sicherstellen
	sleep 0.5 &
	wait $! 2>/dev/null || true
done

wait "$PID"
rc=$?
# Die Verbindungen bleiben beim Beenden bewusst stehen: Startet der Container
# auf dem Leader nur neu, kommt die VIP gleich wieder hierher, und die Geräte
# arbeiten ohne Neuaufbau weiter. Wechselt der Leader in der Zwischenzeit,
# räumt der neue Start nach ANLAUF_S auf.
sagen "vip-manager beendet (Code $rc)"
exit "$rc"
