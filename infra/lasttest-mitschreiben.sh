#!/bin/sh
# Lasttest: auf einem Knoten mitschreiben, was der Generator von außen nicht sieht
# (docs/konzept-cluster.md, Abschnitt 9, "Mitschreiben").
#
#   sh infra/lasttest-mitschreiben.sh [Notiz]
#   INTERVALL=2 sh infra/lasttest-mitschreiben.sh [Notiz]   (feiner, für Failover)
#
# Wer nicht in der Gruppe docker ist, startet es mit sudo.
#
# Läuft im Vordergrund, bis Strg+C. Schreibt nach /tmp/lasttest-<host>-<zeit>/:
#
#   docker.csv     CPU und Speicher je Container           (alle INTERVALL s)
#   vmstat.txt     Last, Speicher, Platte, I/O-Wartezeit   (alle INTERVALL s)
#   db.csv         je Postgres-Container: Rolle, Verbindungen, wartende Sperren,
#                  Deadlocks, Commits seit Start           (alle INTERVALL s)
#   repl.csv       am Primary je Replikat: Zustand, sync/async, Rückstand in
#                  Sekunden und Bytes                      (alle INTERVALL s)
#   etcd.csv       Schreibvorgänge von etcd auf die Platte (fsync), kumuliert,
#                  falls etcd auf 127.0.0.1:2379 antwortet  (alle INTERVALL s)
#   rolle.log      jeder Rollenwechsel einer Datenbank, mit Uhrzeit
#   zusammenfassung.txt  Spitzenwerte am Ende
#
# Die Datenbank-Container findet es selbst (Name enthält "postgres" oder
# "patroni"), damit dasselbe Skript für den alten Stack (postgres-a/-b) und
# den Cluster (patroni) taugt. Die Rolle fragt es jedes Mal neu ab: Wechselt sie mitten im
# Lauf (Failover), steht das in rolle.log.
#
# Nach dem Lauf vom Laptop holen, z. B.:
#   scp -r prosit@10.10.10.11:/tmp/lasttest-prosit-a-* docs/lasttest/roh/
set -u

INTERVALL="${INTERVALL:-5}"
PGUSER_="${PGUSER_:-prosit}"
PGDB_="${PGDB_:-prosit}"
NOTIZ="${1:-}"

if ! docker info >/dev/null 2>&1; then
	echo "Docker nicht erreichbar. Mit sudo starten oder in die Gruppe docker aufnehmen." >&2
	exit 1
fi

ZIEL="/tmp/lasttest-$(hostname)-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$ZIEL"
{
	echo "Host:     $(hostname)"
	echo "Beginn:   $(date -Iseconds)"
	echo "Notiz:    $NOTIZ"
	echo "CPU:      $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | sed 's/^ //') ($(nproc) Threads)"
	echo "Speicher: $(free -h | awk '/^Mem:/ {print $2}')"
	echo "Platte:   $(lsblk -dno NAME,SIZE,MODEL | grep -v '^loop' | tr '\n' ';')"
	echo "Uhr:      $(timedatectl show -p NTPSynchronized --value 2>/dev/null) (NTP synchronisiert)"
	echo "Stand:    $(git -c safe.directory='*' -C "$(dirname "$0")/.." log --oneline -1 2>/dev/null)"
	echo "Container:"
	docker ps --format '  {{.Names}}  {{.Image}}  {{.Status}}'
} >"$ZIEL/kopf.txt"
cat "$ZIEL/kopf.txt"

psql_() { docker exec "$1" psql -U "$PGUSER_" -d "$PGDB_" -AtF, -c "$2" 2>/dev/null; }

echo "zeit,container,cpu_prozent,speicher" >"$ZIEL/docker.csv"
echo "zeit,container,rolle,verbindungen,aktiv,wartende_sperren,deadlocks,commits" >"$ZIEL/db.csv"
echo "zeit,container,replikat,zustand,sync,rueckstand_s,rueckstand_bytes" >"$ZIEL/repl.csv"
echo "zeit,fsync_anzahl,fsync_summe_s,fsync_bis_8ms,fsync_bis_32ms,leaderwechsel" >"$ZIEL/etcd.csv"
ETCD_METRIKEN="${ETCD_METRIKEN:-http://127.0.0.1:2379/metrics}"
: >"$ZIEL/rolle.log"

vmstat -t "$INTERVALL" >"$ZIEL/vmstat.txt" &
VMSTAT_PID=$!

ende() {
	kill "$VMSTAT_PID" 2>/dev/null
	{
		echo "Ende:     $(date -Iseconds)"
		echo
		echo "Höchste CPU je Container (%):"
		awk -F, 'NR>1 {gsub("%","",$3); if ($3+0 > m[$2]) m[$2]=$3+0} END {for (c in m) printf "  %-28s %6.1f\n", c, m[c]}' "$ZIEL/docker.csv" | sort
		echo
		echo "Höchster Replikations-Rückstand je Replikat (s / Bytes):"
		awk -F, 'NR>1 {k=$2" -> "$3; if ($6+0 > s[k]) s[k]=$6+0; if ($7+0 > b[k]) b[k]=$7+0; z[k]=1} END {for (k in z) printf "  %-40s %8.3f s  %12d B\n", k, s[k], b[k]}' "$ZIEL/repl.csv"
		echo
		echo "Replikat nicht synchron (Proben):"
		awk -F, 'NR>1 && $5!="sync" && $5!="quorum" {n[$2" -> "$3]++} END {for (k in n) printf "  %-40s %d\n", k, n[k]; if (length(n)==0) print "  keine"}' "$ZIEL/repl.csv"
		echo
		echo "Höchste Zahl wartender Sperren je Datenbank:"
		awk -F, 'NR>1 {if ($6+0 > m[$2]) m[$2]=$6+0} END {for (c in m) printf "  %-28s %d\n", c, m[c]}' "$ZIEL/db.csv"
		echo
		echo "Deadlocks während des Laufs je Datenbank:"
		awk -F, 'NR>1 && $7!="" {if (!($2 in a)) a[$2]=$7; e[$2]=$7} END {for (c in a) printf "  %-28s %d\n", c, e[c]-a[c]}' "$ZIEL/db.csv"
		echo
		echo "etcd, Schreiben auf die Platte (fsync) während des Laufs:"
		awk -F, 'NR==2 {n0=$2; s0=$3; a0=$4; b0=$5; l0=$6} NR>1 {n=$2; s=$3; a=$4; b=$5; l=$6}
			END {d=n-n0; if (NR<3 || d<=0) {print "  keine Daten"; exit}
				printf "  %d fsyncs, im Mittel %.1f ms, über 8 ms: %d, über 32 ms: %d, Leaderwechsel: %d\n", d, (s-s0)/d*1000, d-(a-a0), d-(b-b0), l-l0}' "$ZIEL/etcd.csv"
		echo
		echo "Rollenwechsel:"
		if [ -s "$ZIEL/rolle.log" ]; then sed 's/^/  /' "$ZIEL/rolle.log"; else echo "  keine"; fi
		echo
		echo "Load average am Ende: $(cut -d' ' -f1-3 /proc/loadavg)"
	} >"$ZIEL/zusammenfassung.txt"
	echo
	cat "$ZIEL/zusammenfassung.txt"
	echo
	echo "Alles in $ZIEL"
	exit 0
}
trap ende INT TERM

ROLLEN_DATEI="$ZIEL/.rollen"
: >"$ROLLEN_DATEI"

echo "Schreibe alle $INTERVALL s mit. Strg+C beendet."
while :; do
	JETZT="$(date +%H:%M:%S)"

	docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' 2>/dev/null |
		sed "s/^/$JETZT,/" >>"$ZIEL/docker.csv"

	if M="$(curl -s --max-time 2 "$ETCD_METRIKEN" 2>/dev/null)" && [ -n "$M" ]; then
		echo "$M" | awk -v t="$JETZT" '
			/^etcd_disk_wal_fsync_duration_seconds_count / {n=$2}
			/^etcd_disk_wal_fsync_duration_seconds_sum / {s=$2}
			/^etcd_disk_wal_fsync_duration_seconds_bucket\{le="0.008"\}/ {b8=$2}
			/^etcd_disk_wal_fsync_duration_seconds_bucket\{le="0.032"\}/ {b32=$2}
			/^etcd_server_leader_changes_seen_total / {l=$2}
			END {if (n != "") printf "%s,%s,%s,%s,%s,%s\n", t, n, s, b8, b32, l}' >>"$ZIEL/etcd.csv"
	fi

	for C in $(docker ps --format '{{.Names}}' | grep -E 'postgres|patroni'); do
		ZEILE="$(psql_ "$C" "select case when pg_is_in_recovery() then 'replikat' else 'primary' end,
			(select count(*) from pg_stat_activity where datname = current_database()),
			(select count(*) from pg_stat_activity where datname = current_database() and state = 'active'),
			(select count(*) from pg_locks where not granted),
			(select deadlocks from pg_stat_database where datname = current_database()),
			(select xact_commit from pg_stat_database where datname = current_database())")"
		if [ -z "$ZEILE" ]; then
			ROLLE="nicht erreichbar"
			echo "$JETZT,$C,nicht erreichbar,,,,," >>"$ZIEL/db.csv"
		else
			ROLLE="${ZEILE%%,*}"
			echo "$JETZT,$C,$ZEILE" >>"$ZIEL/db.csv"
		fi

		VORHER="$(grep "^$C " "$ROLLEN_DATEI" | cut -d' ' -f2-)"
		if [ "$VORHER" != "$ROLLE" ]; then
			[ -n "$VORHER" ] && echo "$JETZT $C: $VORHER -> $ROLLE" | tee -a "$ZIEL/rolle.log"
			grep -v "^$C " "$ROLLEN_DATEI" >"$ROLLEN_DATEI.neu"; echo "$C $ROLLE" >>"$ROLLEN_DATEI.neu"
			mv "$ROLLEN_DATEI.neu" "$ROLLEN_DATEI"
		fi

		if [ "$ROLLE" = primary ]; then
			psql_ "$C" "select coalesce(application_name, client_addr::text), state, sync_state,
				coalesce(round(extract(epoch from replay_lag)::numeric, 3), 0),
				coalesce(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn), 0)
				from pg_stat_replication" | sed "s/^/$JETZT,$C,/" >>"$ZIEL/repl.csv"
		fi
	done

	sleep "$INTERVALL" &
	wait $!
done
