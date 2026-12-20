#!/usr/bin/env bash
# Zufällige Umschalt-Serie am echten Cluster, vom Notebook aus.
#
# Voraussetzung: Das Handy-Messwerkzeug läuft und liest Befehle aus einer Datei:
#   : > "$BEFEHLE"; tail -f "$BEFEHLE" | npx tsx apps/web/stress/vip-handytest.ts | tee "$PROTOKOLL"
#
# Jeder Lauf würfelt:
#   - Zustand des Handys: wach, aus (Bildschirm aus) oder doze (aus + Tiefschlaf)
#   - Wartezeit vor dem Umschalten (Handy schläft schon) und Schlafdauer danach
#   - Pause bis zum nächsten Lauf
# Umgeschaltet wird immer vom Leader auf den Sync-Standby (anders lehnt Patroni im
# synchronen Modus ab). Abbruch, sobald der Cluster nach einem Lauf nicht wieder
# gesund ist (drei Mitglieder, Lag 0, ein Leader).
#
# Bestanden: Handy ist nach dem Wecken (wach: nach dem Umschalten) innerhalb von
# GRENZE_S Sekunden beim neuen Leader, und der alte Leader leitet keine Verbindung zur
# VIP mehr in einen Container um (conntrack).
#
#   BEFEHLE=... PROTOKOLL=... LAEUFE=10 bash infra/vip-zufallsserie.sh
set -u
LAEUFE=${LAEUFE:-10}
GRENZE_S=${GRENZE_S:-45}
BEFEHLE=${BEFEHLE:?Befehlsdatei des Handy-Werkzeugs}
PROTOKOLL=${PROTOKOLL:?Protokoll des Handy-Werkzeugs}
ERGEBNIS=${ERGEBNIS:-vip-zufallsserie-$(date +%Y%m%d-%H%M).txt}
VIP=10.10.10.10
declare -A IP=([prosit-a]=10.10.10.11 [prosit-b]=10.10.10.12 [prosit-c]=10.10.10.13)
declare -A DIR=([prosit-a]=/opt/prosit [prosit-b]=prosit [prosit-c]=prosit)

c() { echo "$*" >> "$BEFEHLE"; }
log() { echo "[$(date +%T)] $*" | tee -a "$ERGEBNIS"; }
knoten() { ssh -o BatchMode=yes -o ConnectTimeout=5 "prosit@${IP[$1]}" "$2"; }

# Gibt "LEADER SYNC GESUND" aus (GESUND = 1, wenn 3 Mitglieder laufen und Lag 0).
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

warte_gesund() {
	local i
	for i in $(seq 1 30); do
		read -r LEADER SYNC GESUND < <(lage)
		[ "$GESUND" = 1 ] && return 0
		sleep 4
	done
	return 1
}

# Wartet, bis das Werkzeug zur Marke ein Ergebnis schreibt; gibt Sekunden oder "-" aus.
ergebnis_zur_marke() {
	local marke=$1 frist=$2 i z
	for i in $(seq 1 "$frist"); do
		z=$(grep -F "nach Marke \"$marke\" beim Leader" "$PROTOKOLL" | tail -1)
		[ -n "$z" ] && { echo "$z" | sed -E 's/.*beim Leader ([a-z-]+) nach ([0-9.]+) s.*/\1 \2/'; return; }
		sleep 1
	done
	echo "- -"
}

SERIE=S$(date +%H%M)  # macht Marken eindeutig, auch über mehrere Serien im selben Protokoll
log "Serie $SERIE: $LAEUFE Läufe, Grenze $GRENZE_S s, Ergebnis in $ERGEBNIS"
bestanden=0
for lauf in $(seq 1 "$LAEUFE"); do
	warte_gesund || { log "ABBRUCH: Cluster nicht gesund ($LEADER/$SYNC)"; break; }
	alt=$LEADER; neu=$SYNC
	arten=(wach aus doze); art=${arten[RANDOM % 3]}
	vor=$((10 + RANDOM % 41)); schlaf=$((15 + RANDOM % 106)); pause=$((20 + RANDOM % 41))
	[ "$art" = wach ] && { vor=0; schlaf=0; }
	log "Lauf $lauf: $art, $alt -> $neu, vor ${vor}s, Schlaf ${schlaf}s"

	if [ "$art" != wach ]; then c "$art"; sleep "$vor"; fi
	marke="$SERIE-Z$lauf $art umschalten $alt -> $neu"; m_um=$marke
	c "m $marke"; sleep 1
	knoten "$alt" "cd ${DIR[$alt]} && sh infra/knoten.sh exec -T patroni patronictl -c /tmp/patroni.yml switchover --leader $alt --candidate $neu --force" 2>&1 \
		| grep -qE 'Successfully switched' || { log "  Switchover nicht bestätigt"; }
	if [ "$art" != wach ]; then
		sleep "$schlaf"
		marke="$SERIE-Z$lauf wecken"
		c "m $marke"; c an
	fi
	read -r bei sek < <(ergebnis_zur_marke "$marke" "$GRENZE_S")
	# Hat das Handy den neuen Leader schon im Schlaf gefunden (Chrome fragt bei
	# dunklem Bildschirm weiter), gibt es zur Weck-Marke nichts mehr zu messen.
	# Dann zählt die Zeit ab dem Umschalten, sofern es nach dem Wecken keine Lücke gab.
	if [ "$bei" = - ] && [ "$marke" != "$m_um" ]; then
		read -r bei2 sek2 < <(ergebnis_zur_marke "$m_um" 1)
		luecke=$(sed -n "/MARKE: $marke\$/,/MARKE: /p" "$PROTOKOLL" | grep -c 'keine Antwort')
		[ "$bei2" != - ] && [ "$luecke" = 0 ] && { bei=$bei2; sek="$sek2 (schon im Schlaf, ab Umschalten)"; }
	fi
	# Nur Verbindungen, die der alte Leader in einen Container umleitet (Antwort kommt
	# nicht von der VIP selbst). Eigene Verbindungen des Knotens zur VIP gehen regulär
	# zum neuen Leader und zählen nicht.
	rest=$(knoten "$alt" "docker exec prosit-knoten-vip-1 conntrack -L -d $VIP 2>/dev/null | grep -v ' src=$VIP ' | grep -c ." || true)
	warte_gesund >/dev/null
	if [ "$bei" = "$neu" ] && [ "${rest:-0}" = 0 ]; then
		bestanden=$((bestanden + 1)); urteil=bestanden
	else
		urteil="NICHT bestanden"
	fi
	log "  -> $urteil: beim Leader ${bei} nach ${sek} s, conntrack auf $alt: ${rest}; jetzt Leader $LEADER"
	[ "$lauf" -lt "$LAEUFE" ] && sleep "$pause"
done
c s
log "Serie fertig: $bestanden von $lauf bestanden"
