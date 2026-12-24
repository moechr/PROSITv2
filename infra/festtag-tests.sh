#!/usr/bin/env bash
# Testvormittag am Festtag (19.12.2026, 8–12 Uhr): alle automatisierbaren Läufe am Cluster,
# vom Notebook aus, ohne dass jemand daneben sitzen muss.
#
#   LAST_ADMIN_PIN=... ADMIN="Testleitung" bash infra/festtag-tests.sh
#   TROCKEN=1 bash infra/festtag-tests.sh     # nur Vorprüfung, schreibt nichts
#
# Reihenfolge nach Aussagekraft fürs Fest: L2, L6, L2a, L5, L1. Läufe (jeweils Lastgenerator + echte Handys, Störung zu fester Minute):
#   L1   Grundlast normal, 20 min, keine Störung
#   L2   Spitze, 15 min, Minute 7: Switchover Leader -> Sync-Standby
#   L2a  Spitze, 25 min, Handys mit Funklöchern; Min 6 Server auf dem Leader hart weg
#        (docker kill; Docker startet ihn wegen unless-stopped meist sofort neu), Min 12 vip-Neustart auf dem Leader, Min 18 Switchover
#   L5   normal, 12 min, Min 3: Leader 2 min vom Netz (ip link down, Rückkehr per Zeitgeber
#        auf dem Knoten selbst, zweiter Zeitgeber nach 5 min als Rückfall)
#   L6   normal, 15 min, Min 3: alle drei Knoten gleichzeitig neu starten (Kaltstart ohne Strom)
#
# Grenzen:
#   - Patroni wird nie abgeschossen (Watchdog), kein nacktes "knoten.sh up -d".
#   - Virtuelle Drucker aus (--drucker aus). Echte Drucker klemmt der Lasttest für den Lauf ab
#     und stellt sie danach wieder her (apps/server/load/druckerSchutz.ts) -- bis 2026-12-20
#     blieb die echte Zuordnung stehen, und die Test-Bons kamen an Küche und Theke heraus.
#   - Vor jedem Lauf: Cluster gesund (3 Mitglieder, Lag ~0), sonst Schluss.
#   - Kein fester Schluss: Es läuft, bis alle Läufe durch sind oder Christoph „Ende“ sagt.
#     Dann legt Claude die Datei STOP an (touch "$AUS/STOP"): Der laufende Lauf wird sauber
#     beendet (Generator per SIGINT, Outboxen laufen leer), kein weiterer startet.
#     Optional SCHLUSS=HH:MM: dann startet ein Lauf nur, wenn er davor fertig wird.
#   - Danach: Handys zurücksetzen, Zustand prüfen, Bericht. Aufräumen der Testdaten
#     ("Nächstes Fest vorbereiten" + VdK-Profil) macht Christoph in der Verwaltung.
set -u
cd "$(dirname "$0")/.."
SCHLUSS=${SCHLUSS:-}
ADMIN=${ADMIN:-Testleitung}
URL=https://prosit1.moehome.de
VIP=10.10.10.10
STAMP=$(date +%Y%m%d-%H%M)
AUS=${AUS:-apps/server/load/ergebnisse/festtag-$STAMP}
mkdir -p "$AUS"
BERICHT=$AUS/bericht.md
declare -A IP=([prosit-a]=10.10.10.11 [prosit-b]=10.10.10.12 [prosit-c]=10.10.10.13)
declare -A DIR=([prosit-a]=/opt/prosit [prosit-b]=prosit [prosit-c]=prosit)

log() { echo "[$(date +%T)] $*" | tee -a "$AUS/verlauf.log"; }
knoten() { ssh -o BatchMode=yes -o ConnectTimeout=5 "prosit@${IP[$1]}" "$2"; }
sek_bis_schluss() { [ -z "$SCHLUSS" ] && { echo 999999; return; }; echo $(( $(date -d "$SCHLUSS" +%s) - $(date +%s) )); }
gestoppt() { [ -e "$AUS/STOP" ]; }

lage() {
	local n j
	for n in prosit-a prosit-b prosit-c; do
		j=$(knoten "$n" 'docker exec prosit-knoten-patroni-1 patronictl -c /tmp/patroni.yml list -f json 2>/dev/null') && [ -n "$j" ] && break
	done
	node -e '
		const l = JSON.parse(process.argv[1]);
		const L = l.filter(m => m.Role === "Leader");
		const S = l.find(m => m.Role === "Sync Standby");
		const ok = l.length === 3 && L.length === 1 && L[0].State === "running" && S &&
			l.filter(m => m.Role !== "Leader").every(m => m.State === "streaming" && (m["Replay Lag"] ?? 0) <= 1048576);
		console.log((L[0]?.Member ?? "-") + " " + (S?.Member ?? "-") + " " + (ok ? 1 : 0));
	' "${j:-[]}"
}
warte_gesund() { # $1 = höchstens so viele Sekunden
	local bis=$(( $(date +%s) + ${1:-180} ))
	while [ "$(date +%s)" -lt "$bis" ]; do
		read -r LEADER SYNC GESUND < <(lage)
		[ "$GESUND" = 1 ] && return 0
		sleep 5
	done
	return 1
}
umschalten() {
	read -r LEADER SYNC GESUND < <(lage)
	log "  Störung: Switchover $LEADER -> $SYNC"
	knoten "$LEADER" "cd ${DIR[$LEADER]} && sh infra/knoten.sh exec -T patroni patronictl -c /tmp/patroni.yml switchover --leader $LEADER --candidate $SYNC --force" 2>&1 | grep -E 'Successfully|rror' | tee -a "$AUS/verlauf.log"
}
schnittstelle() { knoten "$1" "cd ${DIR[$1]} && grep -E '^VIP_SCHNITTSTELLE=' infra/.env.knoten | cut -d= -f2"; }

# Beobachter: jede Sekunde Health über VIP und je Knoten, MAC der VIP.
beobachter_start() {
	( h() { curl -sk -m 1 "$URL/api/health" --resolve "prosit1.moehome.de:443:$1" 2>/dev/null | sed -E 's/.*"lage":"([a-z_]+)".*"gestartetAm":([0-9]+).*/\1 \2/'; }
	  while :; do
		mac=$(arp -a $VIP 2>/dev/null | grep -oE '([0-9a-f]{2}-){5}[0-9a-f]{2}' | head -1)
		echo "$(date +%T) vipMAC=$mac VIP=[$(h $VIP)] a=[$(h 10.10.10.11)] b=[$(h 10.10.10.12)] c=[$(h 10.10.10.13)]"
		sleep 1
	  done ) >> "$AUS/$1-beobachter.log" 2>&1 &
	BEOB=$!
}

# Ein Lauf: $1 Name, $2 Minuten, $3 Generator-Profil, $4 Handy-Optionen, $5 Störfunktion (oder -)
lauf() {
	local name=$1 min=$2 profil=$3 handy=$4 stoer=$5
	local braucht=$(( min * 60 + 300 ))
	if gestoppt; then log "$name übersprungen: Ende angesagt"; ENDE=1; return; fi
	if [ "$(sek_bis_schluss)" -lt "$braucht" ]; then log "$name übersprungen: reicht nicht mehr bis $SCHLUSS"; return; fi
	warte_gesund 240 || { log "ABBRUCH vor $name: Cluster nicht gesund ($LEADER/$SYNC)"; ENDE=1; return; }
	log "$name: $profil, $min min, Leader $LEADER, Sync $SYNC"
	beobachter_start "$name"
	( cd apps/server && npm run --silent lasttest -- --api "$URL/api" --ja-testdaten --admin "$ADMIN" \
		--bedienungen 30 --profil "$profil" --dauer "$min" --drucker aus --port 0 --notiz "Festtag $name" ) \
		> "$AUS/$name-generator.log" 2>&1 &
	local gen=$!
	local hand=
	if [ "$HANDYS" -gt 0 ]; then
		( cd apps/web && npm run --silent stress:android -- --url "$URL" --ja-testdaten --admin "$ADMIN" \
			--dauer "$min" $handy --notiz "Festtag $name" ) > "$AUS/$name-handys.log" 2>&1 &
		hand=$!
	fi
	local stp=
	if [ "$stoer" != - ]; then $stoer & stp=$!; fi
	# Wächter für „Ende“: Generator und Handys sauber anhalten, Störung abbrechen.
	( while kill -0 $gen 2>/dev/null; do
		if gestoppt; then kill -INT $gen ${hand:+$hand} 2>/dev/null; [ -n "$stp" ] && kill $stp 2>/dev/null
			sleep 90; kill -TERM $gen ${hand:+$hand} 2>/dev/null; break; fi
		sleep 2
	  done ) &
	wait $gen; log "  Generator fertig (Code $?)"
	[ -n "$hand" ] && { wait "$hand"; log "  Handys fertig (Code $?)"; }
	[ -n "$stp" ] && wait "$stp" 2>/dev/null
	gestoppt && log "  $name nach Ende-Ansage beendet"
	kill "$BEOB" 2>/dev/null
	grep -hE 'verloren|doppelt|Abgleich|p95|p99' "$AUS/$name-generator.log" | tail -12 | sed 's/^/    /' | tee -a "$AUS/verlauf.log"
	warte_gesund 300 || { log "ABBRUCH nach $name: Cluster nicht gesund ($LEADER/$SYNC)"; ENDE=1; }
	sleep 30
}

stoer_L2() { sleep 420; umschalten; }
stoer_L2a() {
	sleep 360; read -r LEADER SYNC GESUND < <(lage)
	log "  Störung: Server auf $LEADER hart weg, 20 s"
	knoten "$LEADER" 'docker kill prosit-knoten-server-1 >/dev/null; sleep 20; docker start prosit-knoten-server-1 >/dev/null; echo wieder gestartet' | tee -a "$AUS/verlauf.log"
	sleep 340; read -r LEADER SYNC GESUND < <(lage)
	log "  Störung: vip-Neustart auf $LEADER"
	knoten "$LEADER" "cd ${DIR[$LEADER]} && sh infra/knoten.sh restart vip 2>&1 | tail -1" | tee -a "$AUS/verlauf.log"
	sleep 340; umschalten
}
stoer_L5() {
	sleep 180; read -r LEADER SYNC GESUND < <(lage)
	local alt=$LEADER if_; if_=$(schnittstelle "$alt")
	[ -n "$if_" ] || { log "  L5: Schnittstelle von $alt unbekannt, keine Störung"; return; }
	log "  Störung: $alt ($if_) 2 min vom Netz"
	# Zeitgeber zuerst, dann trennen. Die Verbindung reißt dabei ab; das ist gewollt.
	knoten "$alt" "sudo -n systemd-run --on-active=120 /usr/sbin/ip link set $if_ up >/dev/null && sudo -n systemd-run --on-active=300 /usr/sbin/ip link set $if_ up >/dev/null && sudo -n sh -c 'sleep 1; ip link set $if_ down' >/dev/null 2>&1 &" ; true
	sleep 150
	log "  L5: $alt sollte wieder am Netz sein: $(knoten "$alt" 'ip -br link | grep -c UP' 2>/dev/null || echo 'noch nicht erreichbar')"
	log "  L5: VIP auf $alt? $(knoten "$alt" "ip -br addr | grep -c $VIP" 2>/dev/null || echo '?') (soll 0 sein)"
}
stoer_L6() {
	sleep 180
	log "  Störung: alle drei Knoten neu starten"
	local n t0; t0=$(date +%s)
	for n in prosit-a prosit-b prosit-c; do knoten "$n" 'sudo -n systemctl reboot' >/dev/null 2>&1 & done; wait
	sleep 30
	until curl -sk -m 2 "$URL/api/health" --resolve "prosit1.moehome.de:443:$VIP" | grep -q '"lage":"ok"'; do
		[ $(( $(date +%s) - t0 )) -gt 900 ] && { log "  L6: nach 15 min noch keine Lage ok"; return; }
		sleep 2
	done
	log "  L6: Lage ok über die VIP nach $(( $(date +%s) - t0 )) s"
	warte_gesund 600 && log "  L6: alle drei synchron nach $(( $(date +%s) - t0 )) s"
}

# ------------------------------------------------------------------ Vorprüfung
log "Festtag-Tests, Ergebnisse in $AUS, Schluss ${SCHLUSS:-auf Ansage (touch $AUS/STOP)}"
FEHLER=0
read -r LEADER SYNC GESUND < <(lage); log "Cluster: Leader $LEADER, Sync $SYNC, gesund $GESUND"; [ "$GESUND" = 1 ] || FEHLER=1
for n in prosit-a prosit-b prosit-c; do
	v=$(knoten "$n" "cd ${DIR[$n]} && git describe --tags --always --dirty; sudo -n true 2>/dev/null && echo sudo-ok || echo sudo-FEHLT" 2>&1 | tr '\n' ' ')
	log "  $n: $v"
	case "$v" in *sudo-FEHLT*) SUDO_FEHLT=1 ;; esac
done
HANDYS=$(adb devices 2>/dev/null | awk 'NR>1 && $2=="device"' | wc -l); log "Handys per adb: $HANDYS"
ADM=$(curl -sk -m 5 "$URL/api/staff" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s).staff.find(x=>x.name===process.argv[1]);console.log(p?(p.role+" pinSet="+p.pinSet):"fehlt")})' "$ADMIN" 2>/dev/null)
log "Verwaltungsperson $ADMIN: ${ADM:-nicht abfragbar}"
case "$ADM" in "admin pinSet=false") ;; "admin pinSet=true") [ -n "${LAST_ADMIN_PIN:-}" ] || { log "$ADMIN hat eine PIN, LAST_ADMIN_PIN fehlt"; FEHLER=1; } ;; *) FEHLER=1 ;; esac
[ "$FEHLER" = 0 ] || { log "Vorprüfung nicht bestanden, kein Lauf"; exit 1; }
if [ "${TROCKEN:-0}" = 1 ]; then
	read -r LEADER SYNC GESUND < <(lage)
	log "Probe pg_dump auf $LEADER: $(knoten "$LEADER" 'docker exec -u postgres prosit-knoten-patroni-1 pg_dump -d prosit --schema-only | wc -c' 2>&1) Byte Schema"
	log "Trockenlauf: fertig"; exit 0
fi

# Sicherung vor allem anderen; ohne Sicherung kein Lauf.
read -r LEADER SYNC GESUND < <(lage)
DATEI="sicherungen/vor-festtagtest-$STAMP.sql.gz"
if knoten "$LEADER" "mkdir -p ~/sicherungen && docker exec -u postgres prosit-knoten-patroni-1 pg_dump -d prosit | gzip > ~/$DATEI && test \$(stat -c %s ~/$DATEI) -gt 10000 && ls -la ~/$DATEI"; then
	log "Sicherung auf $LEADER: ~/$DATEI"
else
	log "Sicherung fehlgeschlagen, kein Lauf"; exit 1
fi

# ------------------------------------------------------------------ Läufe
ENDE=0
[ "$ENDE" = 0 ] && lauf L2  15 spitze "--pause 10" stoer_L2
if [ "$ENDE" = 0 ] && [ -z "${SUDO_FEHLT:-}" ]; then lauf L6 15 normal "--pause 20" stoer_L6; else log "L6 übersprungen (sudo fehlt oder Abbruch)"; fi
[ "$ENDE" = 0 ] && lauf L2a 25 spitze "--pause 10 --wlan-loch 4 --wlan-loch-sek 30" stoer_L2a
if [ "$ENDE" = 0 ] && [ -z "${SUDO_FEHLT:-}" ]; then lauf L5 12 normal "--pause 20" stoer_L5; else log "L5 übersprungen (sudo fehlt oder Abbruch)"; fi
[ "$ENDE" = 0 ] && lauf L1  20 normal "--pause 20" -

# ------------------------------------------------------------------ Schluss
for s in $(adb devices | awk 'NR>1 && $2=="device"{print $1}'); do
	adb -s "$s" shell 'settings put global stay_on_while_plugged_in 0; dumpsys deviceidle unforce; dumpsys battery reset; svc wifi enable' >/dev/null 2>&1
done
read -r LEADER SYNC GESUND < <(lage)
log "Ende: Leader $LEADER, Sync $SYNC, gesund $GESUND"
for n in prosit-a prosit-b prosit-c; do
	log "  $n: $(knoten "$n" 'docker ps --format "{{.Names}} {{.Status}}" | grep -cv " Up "; docker exec prosit-knoten-vip-1 iptables -S FORWARD | grep -c PROSIT-VIP' 2>/dev/null | tr '\n' ' ') (nicht laufende Container, Wächter-Regel)"
done
{ echo "# Festtag-Tests $STAMP"; echo; echo '```'; cat "$AUS/verlauf.log"; echo '```'; } > "$BERICHT"
log "Bericht: $BERICHT"
