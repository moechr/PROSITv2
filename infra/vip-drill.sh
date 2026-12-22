#!/bin/sh
# PROSIT -- VIP-Drill (Befund B1, docs/lasttest/plan-2026-12-cluster.md)
#
# Prüft, ob ein Gerät mit offener Verbindung nach einem Wechsel der VIP beim
# neuen Leader landet, statt am alten Knoten hängen zu bleiben. Läuft gegen
# infra/docker-compose.vip-uebung.yml (zwei Knoten als eigene Docker, ein
# Gerät mit Android-ARP-Filter):
#
#   VIP_IMAGE=prosit-vip-manager:5.1.0 sh infra/vip-drill.sh
#
# Je Lauf: Gerät frisch starten, warten bis es stabil beim Leader ist, dann
# den Leader-Schlüssel auf den anderen Knoten setzen und messen
#   - nach wie vielen Sekunden die offene Verbindung (dauer) und eine neue
#     Verbindung (neu) vom neuen Leader beantwortet werden, gezählt ab dem
#     Setzen des Schlüssels (enthält das Abfrage-Intervall von vip-manager,
#     1 s) und ab dem Moment, in dem der neue Knoten die VIP setzt ("ab VIP"),
#   - wie viele conntrack-Einträge zur VIP der alte Knoten 5 s danach hat.
# Die Richtung wechselt von Lauf zu Lauf (a->b, b->a, ...).
#
# Mit ZUSATZ=1 danach zwei weitere Prüfungen:
#   Z1 vip-Container auf dem Leader neu starten: Die offene Verbindung des
#      Geräts muss ohne Fehler weiterlaufen, danach ist alles wieder beim
#      Leader.
#   Z2 den anderen Knoten neu starten (wie ein Reboot: neuer Netz-Namensraum,
#      leere iptables und conntrack): Docker startet web und vip von selbst,
#      die Regel ist wieder da, und ein Wechsel auf diesen Knoten besteht wie
#      ein normaler Lauf.
#
# Mit Z3=1 (auch einzeln, z. B. LAEUFE=0 Z3=1):
#   Z3 alter Leader kommt zurück (L5 im Kleinen): Den Leader vom Netz trennen
#      (Schnittstelle aus, Adressen bleiben wie beim gezogenen Kabel), den
#      Schlüssel auf den anderen Knoten setzen, nach ISOLIERT_S wieder
#      anstecken. Gleich nach dem Anstecken vergisst das Gerät FLUSH_S lang
#      immer wieder seinen ARP-Eintrag für die VIP und fragt neu, so wie ein
#      Gerät, das genau dann nachfragt (schlimmster Fall). Gemessen wird, ob
#      der alte Knoten die VIP während der Trennung behält, ob das Gerät nach
#      dem Anstecken noch Antworten vom alten Knoten bekommt und wie lange
#      es dauert, bis es wieder nur den neuen Leader erreicht.
#
# Stellgrößen (Umgebung):
#   VIP_IMAGE              zu prüfendes Image (Pflicht)
#   LAEUFE                 Anzahl Wechsel, Vorgabe 4
#   GRENZE_S               bestanden, wenn beide Verbindungen so schnell
#                          umziehen, Vorgabe 10
#   WARTE_S                so lange wird je Lauf höchstens gewartet, Vorgabe 90
#   APF                    1 = Gerät filtert ARP wie Android (Vorgabe), 0 = nicht
#   VIP_WAECHTER_RUNDRUF   an den vip-Container durchgereicht (1/0)
#   ZUSATZ                 1 = Z1 und Z2 anhängen
#   Z3                     1 = Z3 anhängen
#   ISOLIERT_S             Z3: so lange bleibt der alte Leader getrennt, Vorgabe 30
#   FLUSH_S                Z3: so lange fragt das Gerät nach dem Anstecken neu, Vorgabe 2
#   NACH_S                 Z3: so lange wird nach dem Anstecken beobachtet, Vorgabe 75
#   Z4                     1 = Z4 anhängen: Leader KURZ_S (3) s vom Netz, Schlüssel
#                          bleibt bei ihm. Wie lange fehlt die VIP danach, und
#                          überleben die offenen Verbindungen? BIS_S (180) wartet
#                          höchstens auf die VIP.
#   BEHALTEN               1 = Übung am Ende nicht abbauen
# Exit 0, wenn jeder Lauf und jede Zusatzprüfung bestanden hat, sonst 1.
set -eu
# Git Bash unter Windows schreibt sonst Argumente wie /service/... zu
# Windows-Pfaden um, bevor sie bei docker ankommen.
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
DC="docker compose -f infra/docker-compose.vip-uebung.yml"
VIP=10.99.0.10
SCHLUESSEL=/service/prosit/leader
WEB_IMAGE=traefik/whoami:v1.10
VIP_IMAGE="${VIP_IMAGE:?VIP_IMAGE setzen, z. B. prosit-vip-manager:5.1.0}"
LAEUFE="${LAEUFE:-4}"
GRENZE_S="${GRENZE_S:-10}"
WARTE_S="${WARTE_S:-90}"
export APF="${APF:-1}"
RUNDRUF="${VIP_WAECHTER_RUNDRUF:-1}"
# Enthält das Image den Wächter? Nur dann wird die Regel erwartet.
WAECHTER=0
docker image inspect -f '{{json .Config.Entrypoint}}' "$VIP_IMAGE" | grep -q vip-waechter && WAECHTER=1
PROTOKOLL="$(mktemp -d)"

sagen() { printf '\n==> %s\n' "$*"; }
ok() { printf '    %s\n' "$*"; }
fehler() { printf '    FEHLER: %s\n' "$*" >&2; exit 1; }
k() { n="$1"; shift; $DC exec -T "knoten-$n" "$@"; }
jetzt_ms() { $DC exec -T client python3 -c 'import time; print(int(time.time()*1000))'; }
# Setzt den Leader-Schlüssel vom Gerät aus über die HTTP-Schnittstelle von
# etcd und gibt den Zeitpunkt (ms) direkt davor aus. Ein Zeitstempel per
# eigenem docker exec lag unter Docker Desktop bis zu 7 s vor dem Setzen.
wechsel_ausloesen() {
	$DC exec -T client python3 -c '
import base64, json, sys, time, urllib.request
b = lambda x: base64.b64encode(x.encode()).decode()
daten = json.dumps({"key": b(sys.argv[1]), "value": b(sys.argv[2])}).encode()
anfrage = urllib.request.Request("http://10.99.0.5:2379/v3/kv/put", data=daten, headers={"Content-Type": "application/json"})
t = int(time.time() * 1000)
urllib.request.urlopen(anfrage, timeout=5).read()
print(t)' "$SCHLUESSEL" "knoten-$1"
}
leader_setzen() { $DC exec -T etcd etcdctl put "$SCHLUESSEL" "knoten-$1" >/dev/null; }
vip_auf() { k "$1" ip -o -4 address show dev eth0 | grep -q " $VIP/"; }
geraet_log() { $DC logs --no-log-prefix client 2>/dev/null; }
# Erste Zeile ab $2 (ms), in der $3 (dauer|neu) von knoten-$4 beantwortet wurde.
erste_antwort() { echo "$1" | awk -v t0="$2" -v art="$3" -v kn="knoten-$4" '$1>=t0 && $2==art && $3=="ok" && $4==kn {print $1; exit}'; }

ms_aus_zeit() { date -d "$1" +%s%3N; }
# Zeitpunkt (ms), zu dem vip-manager auf knoten-$1 zuletzt ab $2 die VIP gesetzt hat.
vip_gesetzt_ms() {
	z="$(k "$1" docker logs vip 2>&1 | grep 'Configuring address' | awk '{print $1}' | while read -r t; do
		m="$(ms_aus_zeit "$t")"; [ "$m" -ge "$2" ] && echo "$m"; done | tail -1)"
	echo "${z:-}"
}
sek() { if [ -n "$1" ] && [ -n "$2" ]; then awk -v a="$1" -v b="$2" 'BEGIN { printf "%.1f", (a - b) / 1000 }'; else echo ">$WARTE_S"; fi; }
zaehle() { echo "$1" | awk "$2" | wc -l | tr -d ' '; }

geraet_frisch() {
	$DC --profile geraet rm -sf client >/dev/null 2>&1
	$DC --profile geraet up -d client >/dev/null 2>&1
	i=0
	until [ "$(geraet_log | awk -v kn="knoten-$1" '$2=="dauer" && $3=="ok" && $4==kn' | wc -l)" -ge 6 ] &&
		[ "$(geraet_log | awk -v kn="knoten-$1" '$2=="neu" && $3=="ok" && $4==kn' | wc -l)" -ge 6 ]; do
		i=$((i + 1)); [ $i -ge 60 ] && fehler "Gerät erreicht knoten-$1 nicht: $(geraet_log | tail -5)"
		sleep 1
	done
	ok "Gerät stabil bei knoten-$1, ARP: $($DC exec -T client ip neigh show $VIP)"
}

knoten_starten() {
	k "$1" docker run -d --name web --restart unless-stopped --hostname "knoten-$1" -p 443:80 "$WEB_IMAGE" >/dev/null
	k "$1" docker run -d --name vip --restart unless-stopped --network host \
		--cap-add NET_ADMIN --cap-add NET_RAW -e "VIP_WAECHTER_RUNDRUF=$RUNDRUF" "$VIP_IMAGE" \
		--ip=$VIP --netmask=24 --interface=eth0 --trigger-key=$SCHLUESSEL \
		--trigger-value="knoten-$1" --dcs-type=etcd --dcs-endpoints=http://10.99.0.5:2379 \
		--interval=1000 >/dev/null
}

docker_bereit() {
	i=0
	until k "$1" docker info >/dev/null 2>&1; do
		i=$((i + 1)); [ $i -ge 60 ] && fehler "Docker in knoten-$1 startet nicht"
		sleep 1
	done
}

BESTANDEN=0
PRUEFUNGEN=0
ERGEBNISSE=""
ergebnis() {
	PRUEFUNGEN=$((PRUEFUNGEN + 1))
	[ "$2" = bestanden ] && BESTANDEN=$((BESTANDEN + 1))
	ok "=> $2"
	ERGEBNISSE="$ERGEBNISSE
    $1: $2"
}

# Ein Wechsel knoten-$2 -> knoten-$3, Protokolle unter dem Namen $1.
wechsel_messen() {
	name="$1"; ALT="$2"; NEU="$3"
	geraet_frisch "$ALT"
	T0="$(wechsel_ausloesen "$NEU")"
	CT=""; DAUER=""; NEUV=""
	start=$(date +%s)
	while :; do
		s=$(( $(date +%s) - start ))
		if [ -z "$CT" ] && [ $s -ge 5 ]; then
			CT="$(k "$ALT" conntrack -L -d $VIP 2>/dev/null | wc -l | tr -d ' ')"
		fi
		LOG="$(geraet_log)"
		[ -n "$DAUER" ] || DAUER="$(erste_antwort "$LOG" "$T0" dauer "$NEU")"
		[ -n "$NEUV" ] || NEUV="$(erste_antwort "$LOG" "$T0" neu "$NEU")"
		[ -n "$DAUER" ] && [ -n "$NEUV" ] && [ -n "$CT" ] && break
		[ $s -ge "$WARTE_S" ] && break
		sleep 1
	done
	[ -n "$CT" ] || CT="$(k "$ALT" conntrack -L -d $VIP 2>/dev/null | wc -l | tr -d ' ')"
	TV="$(vip_gesetzt_ms "$NEU" "$T0")"
	geraet_log >"$PROTOKOLL/$name-geraet.log"
	k "$ALT" docker logs vip >"$PROTOKOLL/$name-vip-alt.log" 2>&1 || true
	k "$NEU" docker logs vip >"$PROTOKOLL/$name-vip-neu.log" 2>&1 || true
	$DC exec -T client cat /arp.log >"$PROTOKOLL/$name-arp.log" 2>&1 || true
	$DC exec -T client nft list ruleset >"$PROTOKOLL/$name-apf.txt" 2>&1 || true
	D="$(sek "$DAUER" "$T0")"; N="$(sek "$NEUV" "$T0")"
	DV="$(sek "$DAUER" "$TV")"; NV="$(sek "$NEUV" "$TV")"
	FEHLER="$(zaehle "$LOG" "\$1>=$T0 && \$3==\"fehler\"")"
	ALTE="$(zaehle "$LOG" "\$1>=$T0 && \$3==\"ok\" && \$4==\"knoten-$ALT\"")"
	ok "offene Verbindung beim neuen Leader nach: $D s (ab VIP $DV s)"
	ok "neue Verbindung beim neuen Leader nach:   $N s (ab VIP $NV s)"
	ok "Antworten vom alten Knoten nach dem Wechsel: $ALTE, Fehler: $FEHLER"
	ok "conntrack-Einträge zur VIP auf knoten-$ALT 5 s nach dem Wechsel: $CT"
	ok "ARP nachher: $($DC exec -T client ip neigh show $VIP)"
	urteil=bestanden
	if [ -z "$DAUER" ] || [ -z "$NEUV" ] ||
		[ "$(awk -v d="$D" -v n="$N" -v g="$GRENZE_S" 'BEGIN { print (d <= g && n <= g) }')" != 1 ] ||
		[ "$CT" != 0 ]; then
		urteil="NICHT bestanden"
	fi
	ergebnis "$name $ALT->$NEU: dauer $D s (ab VIP $DV), neu $N s (ab VIP $NV), conntrack alt $CT, alte Antworten $ALTE, Fehler $FEHLER" "$urteil"
}

aufraeumen() { [ "${BEHALTEN:-0}" = 1 ] || $DC --profile geraet down -v --remove-orphans >/dev/null 2>&1 || true; }
trap aufraeumen EXIT

# ------------------------------------------------------------------ Aufbau
sagen "Aufbau: $VIP_IMAGE, APF=$APF, VIP_WAECHTER_RUNDRUF=$RUNDRUF"
$DC --profile geraet down -v --remove-orphans >/dev/null 2>&1 || true
$DC --profile geraet build -q client
$DC up -d etcd knoten-a knoten-b >/dev/null 2>&1
for n in a b; do
	docker_bereit "$n"
	k "$n" apk add -q --no-cache conntrack-tools >/dev/null
	docker save "$VIP_IMAGE" "$WEB_IMAGE" | k "$n" docker load -q >/dev/null
done
leader_setzen a
for n in a b; do knoten_starten "$n"; done
i=0
until vip_auf a; do i=$((i + 1)); [ $i -ge 30 ] && fehler "VIP kommt nicht auf knoten-a"; sleep 1; done
ok "VIP $VIP auf knoten-a, iptables in knoten-a: $(k a iptables -V)"
for n in a b; do
	p="$(k "$n" iptables -S FORWARD | sed -n 1p)"
	[ "$p" = "-P FORWARD DROP" ] || fehler "knoten-$n: FORWARD-Policy ist nicht DROP wie auf den Knoten: $p"
done
ok "FORWARD-Policy auf beiden Knoten DROP"

# ------------------------------------------------------------------ Läufe
ALT=a
NEU=b
lauf=1
while [ $lauf -le "$LAEUFE" ]; do
	sagen "Lauf $lauf: Wechsel knoten-$ALT -> knoten-$NEU"
	wechsel_messen "lauf$lauf" "$ALT" "$NEU"
	# Steht das Gerät noch am alten Knoten, bleibt der Leader trotzdem beim
	# neuen; der nächste Lauf startet das Gerät ohnehin frisch.
	t="$ALT"; ALT="$NEU"; NEU="$t"
	lauf=$((lauf + 1))
done
L="$ALT"
A="$NEU"

# ---------------------------------------------------------- Zusatzprüfungen
if [ "${ZUSATZ:-0}" = 1 ]; then
	sagen "Z1: vip-Container auf dem Leader knoten-$L neu starten"
	geraet_frisch "$L"
	T0="$(jetzt_ms)"
	k "$L" docker restart vip >/dev/null
	sleep 15
	LOG="$(geraet_log)"
	geraet_log >"$PROTOKOLL/z1-geraet.log"
	k "$L" docker logs vip >"$PROTOKOLL/z1-vip-leader.log" 2>&1 || true
	DF="$(zaehle "$LOG" "\$1>=$T0 && \$2==\"dauer\" && \$3==\"fehler\"")"
	NF="$(zaehle "$LOG" "\$1>=$T0 && \$2==\"neu\" && \$3==\"fehler\"")"
	FREMD="$(zaehle "$LOG" "\$1>=$T0 && \$3==\"ok\" && \$4!=\"knoten-$L\"")"
	SPAET="$(echo "$LOG" | tail -6 | awk -v kn="knoten-$L" '$3=="ok" && $4==kn' | wc -l | tr -d ' ')"
	# Fehler neuer Verbindungen in der Lücke sind erwartet (bis vip-manager die
	# VIP wieder setzt); die offene Verbindung muss durchlaufen.
	ok "Fehler der offenen Verbindung: $DF, Fehler neuer Verbindungen: $NF, Antworten von anderen: $FREMD"
	ok "VIP wieder auf knoten-$L: $(vip_auf "$L" && echo ja || echo nein), letzte 6 Antworten vom Leader: $SPAET"
	urteil=bestanden
	{ [ "$DF" = 0 ] && [ "$FREMD" = 0 ] && [ "$SPAET" = 6 ] && vip_auf "$L"; } || urteil="NICHT bestanden"
	ergebnis "Z1 vip-Neustart auf Leader $L: Fehler offen $DF, neu $NF" "$urteil"

	sagen "Z2: knoten-$A neu starten (wie ein Reboot), danach Wechsel dorthin"
	$DC restart "knoten-$A" >/dev/null 2>&1
	docker_bereit "$A"
	i=0
	until [ "$(k "$A" docker inspect -f '{{.State.Running}}' vip 2>/dev/null)" = true ] &&
		[ "$(k "$A" docker inspect -f '{{.State.Running}}' web 2>/dev/null)" = true ] &&
		{ [ "$WAECHTER" = 0 ] || { k "$A" iptables -S PROSIT-VIP >/dev/null 2>&1 &&
			k "$A" iptables -S FORWARD | grep -q PROSIT-VIP; }; }; do
		i=$((i + 1)); [ $i -ge 60 ] && fehler "nach dem Neustart von knoten-$A fehlen vip, web oder die Regel"
		sleep 1
	done
	if [ "$WAECHTER" = 1 ]; then
		ok "nach dem Neustart: vip und web laufen, Regel wieder da: $(k "$A" iptables -S PROSIT-VIP | grep -c REJECT) REJECT-Regeln, Sprung in FORWARD vorhanden"
	else
		ok "nach dem Neustart: vip und web laufen (Image ohne vip-waechter, keine Regel erwartet)"
	fi
	k "$A" iptables -S FORWARD >"$PROTOKOLL/z2-forward.txt" 2>&1 || true
	wechsel_messen "z2" "$L" "$A"
	# Ab hier ist A der Leader.
	t="$L"; L="$A"; A="$t"
fi

# Trennt knoten-$1 vom Netz wie ein gezogenes Kabel (Adressen bleiben) und
# steckt ihn wieder an; die Standardroute fällt beim Trennen weg.
trennen() {
	ROUTE_ALT="$(k "$1" ip route | grep '^default' | head -1)"
	k "$1" ip link set eth0 down
}
anstecken() {
	k "$1" ip link set eth0 up
	[ -z "$ROUTE_ALT" ] || k "$1" ip route replace $ROUTE_ALT || true
}
# Zeitpunkt (ms), zu dem vip-manager auf knoten-$1 ab $2 zuerst die VIP entfernt hat.
vip_entfernt_ms() {
	k "$1" docker logs vip 2>&1 | grep 'Removing address' | awk '{print $1}' | while read -r t; do
		m="$(ms_aus_zeit "$t")"; [ "$m" -ge "$2" ] && echo "$m"; done | head -1
}
# Erste Zeile ab $2 mit "etcd wieder erreichbar" bzw. Fehler von etcd auf knoten-$1.
etcd_zurueck_ms() {
	k "$1" docker logs vip 2>&1 | grep 'Successfully read the value from etcd again' | awk '{print $1}' | while read -r t; do
		m="$(ms_aus_zeit "$t")"; [ "$m" -ge "$2" ] && echo "$m"; done | head -1
}
protokolle() {
	geraet_log >"$PROTOKOLL/$1-geraet.log"
	for n in a b; do k "$n" docker logs vip >"$PROTOKOLL/$1-vip-$n.log" 2>&1 || true; done
	$DC exec -T client cat /arp.log >"$PROTOKOLL/$1-arp.log" 2>&1 || true
}

if [ "${Z3:-0}" = 1 ]; then
	ISOLIERT_S="${ISOLIERT_S:-30}"
	FLUSH_S="${FLUSH_S:-2}"
	NACH_S="${NACH_S:-75}"
	sagen "Z3: Leader knoten-$L vom Netz, Wechsel nach knoten-$A, nach $ISOLIERT_S s wieder ans Netz"
	geraet_frisch "$L"
	T0="$(jetzt_ms)"
	trennen "$L"
	ok "knoten-$L getrennt (eth0 aus, Adressen bleiben)"
	# Patroni gäbe die Sperre erst nach ttl ab; für vip-manager zählt nur der Schlüssel.
	sleep 3
	TW="$(wechsel_ausloesen "$A")"
	s=0
	HAELT=0
	while [ $s -lt "$ISOLIERT_S" ]; do
		vip_auf "$L" && HAELT=$((HAELT + 1))
		sleep 1
		s=$((s + 1))
	done
	LOG="$(geraet_log)"
	DAUER="$(erste_antwort "$LOG" "$TW" dauer "$A")"
	NEUV="$(erste_antwort "$LOG" "$TW" neu "$A")"
	ENTF="$(vip_entfernt_ms "$L" "$T0")"
	if [ -n "$ENTF" ]; then HAELT_TEXT="nein, abgegeben $(sek "$ENTF" "$T0") s nach dem Trennen"; else HAELT_TEXT="ja ($HAELT von $ISOLIERT_S Proben)"; fi
	ok "Gerät beim neuen Leader nach: offen $(sek "$DAUER" "$TW") s, neu $(sek "$NEUV" "$TW") s"
	ok "alter Knoten hält die VIP während der Trennung: $HAELT_TEXT"

	# Das Gerät vergisst seinen ARP-Eintrag ab kurz vor dem Anstecken immer wieder.
	$DC exec -T -d client sh -c "e=\$(( \$(date +%s) + $FLUSH_S + 1 )); while [ \$(date +%s) -le \$e ]; do ip neigh del $VIP dev eth0 2>/dev/null; sleep 0.2; done"
	T1="$(jetzt_ms)"
	anstecken "$L"
	WIEDER=0
	s=0
	while [ $s -lt 10 ]; do
		vip_auf "$L" && WIEDER=$((WIEDER + 1))
		s=$((s + 1))
	done
	sleep "$NACH_S"
	LOG="$(geraet_log)"
	protokolle z3
	ALTE="$(zaehle "$LOG" "\$1>=$T1 && \$3==\"ok\" && \$4==\"knoten-$L\"")"
	FEHL="$(zaehle "$LOG" "\$1>=$T1 && \$3==\"fehler\"")"
	# Letzte Störung nach dem Anstecken: Fehler oder Antwort vom alten Knoten.
	LETZT="$(echo "$LOG" | awk -v t1="$T1" -v kn="knoten-$L" '$1>=t1 && ($3=="fehler" || $4==kn) {z=$1} END {print z}')"
	SPAET="$(echo "$LOG" | tail -6 | awk -v kn="knoten-$A" '$3=="ok" && $4==kn' | wc -l | tr -d ' ')"
	if [ -n "$LETZT" ]; then STOER="$(sek "$LETZT" "$T1")"; else STOER=0; fi
	ZURUECK="$(etcd_zurueck_ms "$L" "$T1")"
	ok "VIP auf dem alten Knoten nach dem Anstecken: $WIEDER von 10 Proben"
	ok "vip-manager auf knoten-$L liest etcd wieder nach: $(sek "$ZURUECK" "$T1") s"
	ok "nach dem Anstecken: Antworten vom alten Knoten $ALTE, Fehler $FEHL, letzte Störung nach $STOER s"
	ok "ARP nachher: $($DC exec -T client ip neigh show $VIP)"
	urteil=bestanden
	{ [ -n "$DAUER" ] && [ -n "$NEUV" ] && [ "$SPAET" = 6 ] && [ "$WIEDER" = 0 ] &&
		[ "$(awk -v s="$STOER" -v g="$GRENZE_S" 'BEGIN { print (s <= g) }')" = 1 ]; } || urteil="NICHT bestanden"
	ergebnis "Z3 $L getrennt, $A Leader, $L zurück: VIP gehalten $HAELT_TEXT; danach VIP am alten $WIEDER/10, alte Antworten $ALTE, Fehler $FEHL, letzte Störung $STOER s" "$urteil"
	# Für Z4 ist jetzt A der Leader.
	t="$L"; L="$A"; A="$t"
fi

if [ "${Z4:-0}" = 1 ]; then
	KURZ_S="${KURZ_S:-3}"
	BIS_S="${BIS_S:-180}"
	sagen "Z4: Leader knoten-$L $KURZ_S s vom Netz, Schlüssel bleibt bei ihm"
	geraet_frisch "$L"
	T0="$(jetzt_ms)"
	trennen "$L"
	sleep "$KURZ_S"
	T1="$(jetzt_ms)"
	anstecken "$L"
	TB=""
	start=$(date +%s)
	while [ $(( $(date +%s) - start )) -lt "$BIS_S" ]; do
		vip_auf "$L" && { TB="$(jetzt_ms)"; break; }
		sleep 2
	done
	sleep 10
	LOG="$(geraet_log)"
	protokolle z4
	ENTF="$(vip_entfernt_ms "$L" "$T0")"
	TV="$(vip_gesetzt_ms "$L" "$T1")"
	DF="$(zaehle "$LOG" "\$1>=$T0 && \$2==\"dauer\" && \$3==\"fehler\"")"
	NF="$(zaehle "$LOG" "\$1>=$T0 && \$2==\"neu\" && \$3==\"fehler\"")"
	LETZT="$(echo "$LOG" | awk -v t0="$T0" '$1>=t0 && $3=="fehler" {z=$1} END {print z}')"
	SPAET="$(echo "$LOG" | tail -6 | awk -v kn="knoten-$L" '$3=="ok" && $4==kn' | wc -l | tr -d ' ')"
	if [ -n "$ENTF" ]; then ENTT="ja, $(sek "$ENTF" "$T0") s nach dem Trennen"; else ENTT=nein; fi
	if [ -n "$TV" ]; then VT="$(sek "$TV" "$T1") s nach dem Anstecken"; elif [ -n "$TB" ]; then VT="war nie weg"; else VT="nicht innerhalb $BIS_S s"; fi
	if [ -n "$LETZT" ]; then STOER="$(sek "$LETZT" "$T1")"; else STOER=0; fi
	ok "VIP während des Aussetzers entfernt: $ENTT"
	ok "VIP wieder gesetzt: $VT"
	ok "Fehler der offenen Verbindung: $DF, neuer Verbindungen: $NF, letzte Störung $STOER s nach dem Anstecken"
	urteil=bestanden
	{ [ "$SPAET" = 6 ] && [ "$(awk -v s="$STOER" -v g="$GRENZE_S" 'BEGIN { print (s <= g) }')" = 1 ]; } || urteil="NICHT bestanden"
	ergebnis "Z4 Leader $L $KURZ_S s weg: VIP entfernt $ENTT, wieder $VT, Fehler offen $DF, neu $NF, letzte Störung $STOER s" "$urteil"
fi

sagen "Ergebnis ($VIP_IMAGE, APF=$APF, VIP_WAECHTER_RUNDRUF=$RUNDRUF, Grenze $GRENZE_S s)$ERGEBNISSE"
ok "Protokolle: $PROTOKOLL"
[ "$BESTANDEN" -eq "$PRUEFUNGEN" ] || { ok "$BESTANDEN von $PRUEFUNGEN bestanden"; exit 1; }
ok "alle $PRUEFUNGEN bestanden"
