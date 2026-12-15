#!/bin/sh
# PROSIT -- Ausfall-Drill für den Drei-Knoten-Cluster (docs/konzept-cluster.md,
# Schritt 3). Läuft gegen die Übung auf einem Rechner:
#
#   docker compose -f infra/docker-compose.cluster-uebung.yml -p prosit-uebung up -d --build
#   sh infra/cluster-drill.sh
#
# Belegt jeden Schritt einzeln, wie ha-drill.sh beim alten Paar:
#   0. Ausgangslage: ein Leader, zwei Replikate, eines davon synchron
#   1. Primary hart beenden (docker kill): Wahl, kein Verlust bestätigter
#      Schreibvorgänge, Server des neuen Leaders schreibt, der alte kommt
#      als Replikat zurück
#   2. Netz des Primary kappen: er stuft sich selbst zurück, die Mehrheit
#      wählt neu, nach dem Wiederanstecken holt er per pg_rewind auf
#   3. Gemeinsamer Neustart aller Knoten: der Cluster findet von selbst
#      wieder einen Leader, nichts fehlt
# Abbruch mit Exit 1 beim ersten Fehler.
set -eu
cd "$(dirname "$0")/.."
P=prosit-uebung
DC="docker compose -f infra/docker-compose.cluster-uebung.yml -p $P"
KNOTEN="pg1 pg2 pg3"
NETZ="${P}_default"
WAHL_MAX_S=60

sagen() { printf '\n==> %s\n' "$*"; }
ok() { printf '    OK: %s\n' "$*"; }
fehler() { printf '    FEHLER: %s\n' "$*" >&2; $DC exec -T "$(irgendeiner)" patronictl -c /tmp/patroni.yml list >&2 2>/dev/null || true; exit 1; }
cid() { $DC ps -q "$1"; }
laeuft() { [ "$(docker inspect -f '{{.State.Running}}' "$(cid "$1")" 2>/dev/null)" = true ]; }

# Ein Knoten, der läuft und im Netz hängt, für Fragen an den Cluster.
irgendeiner() {
	for k in $KNOTEN; do
		[ "$k" = "${OHNE:-}" ] && continue
		laeuft "$k" && { echo "$k"; return; }
	done
}

# Mitgliederliste aus Patronis REST-Schnittstelle: "name rolle zustand" je Zeile.
mitglieder() {
	docker exec "$(cid "$(irgendeiner)")" curl -s -m 3 http://localhost:8008/cluster 2>/dev/null |
		python3 -c 'import json,sys
for m in json.load(sys.stdin)["members"]: print(m["name"], m["role"], m["state"])' 2>/dev/null || true
}
leader() { mitglieder | awk '$2=="leader" && $3=="running" {print $1}'; }

sql() { docker exec "$(cid "$1")" psql -h /var/run/postgresql -U prosit -d prosit -Atc "$2"; }

# Wartet, bis ein Leader feststeht, der nicht $1 ist. Gibt die Sekunden aus.
neuer_leader() {
	start=$(date +%s)
	while :; do
		l="$(leader)"
		[ -n "$l" ] && [ "$l" != "$1" ] && { echo "$l $(( $(date +%s) - start ))"; return; }
		[ $(( $(date +%s) - start )) -ge $WAHL_MAX_S ] && return 1
		sleep 1
	done
}

# Wartet, bis alle drei laufen: ein Leader, zwei Replikate im Streaming.
alle_da() {
	start=$(date +%s)
	while :; do
		m="$(mitglieder)"
		if [ "$(echo "$m" | awk '$2=="leader" && $3=="running"' | wc -l)" -eq 1 ] &&
			[ "$(echo "$m" | awk '($2=="replica" || $2=="sync_standby") && $3=="streaming"' | wc -l)" -eq 2 ]; then
			return 0
		fi
		[ $(( $(date +%s) - start )) -ge 180 ] && return 1
		sleep 2
	done
}

health() { curl -s -m 3 "http://127.0.0.1:310${1#pg}/health"; }

# Schreibt N einzeln bestätigte Zeilen auf dem Leader. Jede ist erst nach dem
# Commit da, und mit synchronous_mode erst, wenn ein Replikat sie hat.
schreiben() { sql "$1" "insert into drill (zeit) select now() from generate_series(1, $2)" >/dev/null; for _ in 1 2 3 4 5 6 7 8 9 10; do sql "$1" "insert into drill (zeit) values (now())" >/dev/null; done; }
anzahl() { sql "$1" "select count(*) from drill"; }

# ------------------------------------------------------------- 0 Ausgangslage
sagen "0. Ausgangslage"
alle_da || fehler "Cluster nicht vollständig: $(mitglieder | tr '\n' ';')"
L="$(leader)"
ok "Leader $L, Mitglieder: $(mitglieder | tr '\n' ';')"
mitglieder | grep -q sync_standby || fehler "kein synchrones Replikat"
ok "synchrones Replikat vorhanden"
for k in $KNOTEN; do
	until health "$k" | grep -q '"ok":true'; do sleep 2; done
done
health "$L" | grep -q '"lage":"ok"' || fehler "Server von $L meldet nicht lage ok: $(health "$L")"
health "$L" | grep -q '"synchron":1' || fehler "Server von $L sieht kein synchrones Replikat: $(health "$L")"
for k in $KNOTEN; do
	[ "$k" = "$L" ] && continue
	health "$k" | grep -q '"lage":"schreibgeschuetzt"' || fehler "Server von $k meldet nicht schreibgeschützt: $(health "$k")"
done
ok "Server auf allen drei antworten: $L lage ok mit synchronem Replikat, die anderen schreibgeschützt"
sql "$L" "create table if not exists drill (nr serial primary key, zeit timestamptz not null)" >/dev/null
schreiben "$L" 100
SOLL="$(anzahl "$L")"
ok "$SOLL Zeilen geschrieben"

# ---------------------------------------------------- 1 Primary hart beenden
sagen "1. Primary $L hart beenden (docker kill)"
schreiben "$L" 100
SOLL="$(anzahl "$L")"
docker kill "$(cid "$L")" >/dev/null
R="$(neuer_leader "$L")" || fehler "kein neuer Leader nach $WAHL_MAX_S s"
set -- $R
NEU="$1"
ok "neuer Leader $NEU nach $2 s"
IST="$(anzahl "$NEU")"
[ "$IST" = "$SOLL" ] || fehler "auf $NEU $IST Zeilen, bestätigt waren $SOLL"
ok "alle $SOLL bestätigten Zeilen auf $NEU"
start=$(date +%s)
until health "$NEU" | grep -q '"lage":"ok"'; do
	[ $(( $(date +%s) - start )) -ge 30 ] && fehler "Server von $NEU meldet nach 30 s nicht lage ok: $(health "$NEU")"
	sleep 1
done
ok "Server von $NEU schreibt mit Reserve (lage ok), ohne Neustart"
schreiben "$NEU" 50
SOLL="$(anzahl "$NEU")"
$DC start "$L" >/dev/null
alle_da || fehler "$L kommt nicht als Replikat zurück"
ok "$L ist wieder Replikat: $(mitglieder | grep "^$L ")"
until [ "$(anzahl "$L" 2>/dev/null)" = "$SOLL" ]; do sleep 1; done
ok "$L hat alle $SOLL Zeilen"

# --------------------------------------------------- 2 Netz des Primary kappen
L="$NEU"
sagen "2. Netz des Primary $L kappen"
schreiben "$L" 100
SOLL="$(anzahl "$L")"
docker network disconnect "$NETZ" "$(cid "$L")"
OHNE="$L"
R="$(neuer_leader "$L")" || fehler "kein neuer Leader nach $WAHL_MAX_S s"
set -- $R
NEU="$1"
ok "Mehrheit wählt $NEU nach $2 s"
start=$(date +%s)
until [ "$(sql "$L" 'select pg_is_in_recovery()' 2>/dev/null)" = t ]; do
	[ $(( $(date +%s) - start )) -ge 60 ] && fehler "abgeschnittener $L schreibt nach 60 s noch"
	sleep 1
done
ok "abgeschnittener $L hat sich selbst zurückgestuft (schreibgeschützt)"
IST="$(anzahl "$NEU")"
[ "$IST" = "$SOLL" ] || fehler "auf $NEU $IST Zeilen, bestätigt waren $SOLL"
ok "alle $SOLL bestätigten Zeilen auf $NEU"
schreiben "$NEU" 50
SOLL="$(anzahl "$NEU")"
docker network connect --alias "$L" "$NETZ" "$(cid "$L")"
OHNE=""
alle_da || fehler "$L kommt nach dem Wiederanstecken nicht zurück"
until [ "$(anzahl "$L" 2>/dev/null)" = "$SOLL" ]; do sleep 1; done
ok "$L wieder Replikat mit allen $SOLL Zeilen: $(mitglieder | grep "^$L ")"

# ----------------------------------------------------- 3 gemeinsamer Neustart
sagen "3. Alle Knoten gleichzeitig beenden und wieder starten"
$DC kill >/dev/null 2>&1
$DC up -d >/dev/null 2>&1
alle_da || fehler "Cluster nach dem Neustart nicht vollständig"
L="$(leader)"
ok "Leader $L, Mitglieder: $(mitglieder | tr '\n' ';')"
IST="$(anzahl "$L")"
[ "$IST" = "$SOLL" ] || fehler "nach dem Neustart $IST Zeilen, vorher $SOLL"
ok "alle $SOLL Zeilen da"

sagen "Drill bestanden."
