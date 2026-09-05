#!/bin/sh
# Entrypoint des Standby-Postgres (Ebene 10, Redundanz).
#
# Ein Standby entsteht nicht durch `initdb`, sondern als **Basiskopie des
# Primaries**: `pg_basebackup` zieht den kompletten Datenstand plus die
# nötigen WAL-Dateien herüber. Erst danach kann er dem Primary laufend
# folgen. Genau das macht dieses Skript beim ersten Start; bei jedem
# weiteren Start ist PGDATA bereits gefüllt und es geht direkt in den
# normalen Postgres-Start über.
#
# Bewusst ein Entrypoint-Wrapper und kein Init-Skript unter
# /docker-entrypoint-initdb.d/: Die laufen erst NACH einem `initdb`, also nach
# dem Anlegen eines eigenen, leeren Clusters -- den müsste man sofort wieder
# wegwerfen. Der Standby darf gar nicht erst initdb'en.
set -e

: "${PGDATA:=/var/lib/postgresql/data}"
: "${HA_PRIMARY_HOST:=postgres-a}"
: "${HA_REPL_SLOT:=prosit_standby}"

log() { echo "[standby-entrypoint] $(date -Iseconds) -- $*"; }

# `-s` prüft auf "existiert und ist nicht leer". Ein frisch angelegtes
# Docker-Volume enthält nichts, ein bereits aufgebauter Standby sein
# PG_VERSION -- das ist der Unterschied, an dem "erstmalig?" hängt.
if [ ! -s "$PGDATA/PG_VERSION" ]; then
	log "PGDATA ist leer -- baue Standby als Basiskopie von $HA_PRIMARY_HOST auf."

	# Der Primary muss stehen, bevor pg_basebackup etwas holen kann. Compose'
	# `depends_on: service_healthy` deckt den Normalfall ab; diese Schleife ist
	# der Gürtel dazu (Primary startet nach einem Absturz neu, Netz kommt
	# verzögert hoch).
	until pg_isready -h "$HA_PRIMARY_HOST" -U "$HA_REPL_USER" -q; do
		log "warte auf $HA_PRIMARY_HOST ..."
		sleep 2
	done

	# Einen VERWAISTEN Slot desselben Namens vorher abräumen (echter Vorfall,
	# 2026-09-05): Beim zweiten Wiederaufbau dieses Standbys existiert der Slot
	# auf dem Primary noch von der vorigen Beziehung. `--create-slot` scheitert
	# dann mit "replication slot already exists", der Container löscht sein
	# halbfertiges PGDATA wieder, startet neu -- und versucht es endlos. Von
	# außen sieht das exakt aus wie "die Basiskopie dauert eben lange"; real
	# lief es so eine Viertelstunde, bevor jemand in die Logs sah.
	#
	# NUR wenn der Slot gerade NICHT benutzt wird (`active = false`). Ein
	# aktiver Slot gehört einem laufenden Standby -- den wegzuräumen würde
	# genau den Schaden anrichten, gegen den der Slot existiert. In dem Fall
	# bleibt es beim harten Fehlschlag von pg_basebackup, und das ist richtig so.
	VERWAIST=$(PGPASSWORD="$HA_REPL_PASSWORD" psql -h "$HA_PRIMARY_HOST" -U "$HA_REPL_USER" -d postgres -tAc \
		"select count(*) from pg_replication_slots where slot_name = '$HA_REPL_SLOT' and not active;" 2>/dev/null || echo 0)
	if [ "$VERWAIST" = '1' ]; then
		log "Verwaister Slot '$HA_REPL_SLOT' auf $HA_PRIMARY_HOST gefunden (nicht in Benutzung) -- wird abgeräumt, sonst scheitert --create-slot."
		PGPASSWORD="$HA_REPL_PASSWORD" psql -h "$HA_PRIMARY_HOST" -U "$HA_REPL_USER" -d postgres -qc \
			"select pg_drop_replication_slot('$HA_REPL_SLOT');" || log "WARNUNG: Konnte den verwaisten Slot nicht löschen -- pg_basebackup wird gleich scheitern."
	fi

	# -R  schreibt standby.signal + primary_conninfo selbst -- keine von Hand
	#     zusammengebaute recovery-Konfiguration, die bei einem Versionswechsel
	#     veraltet.
	# -C -S legt einen **Replikations-Slot** an und ist hier nicht optional:
	#     Ohne Slot verwirft der Primary WAL-Segmente, sobald er sie selbst
	#     nicht mehr braucht. War der Standby zu dem Zeitpunkt getrennt (Neustart,
	#     Netzwerkaussetzer, Kabel raus), fehlt ihm danach genau das Stück, an dem
	#     er weitermachen müsste -- er kommt nie wieder in Tritt und muss komplett
	#     neu aufgebaut werden. Mit Slot hält der Primary die Segmente zurück, bis
	#     der Standby sie bestätigt hat.
	# -P  Fortschritt ins Log, damit ein langer Erstaufbau nicht wie ein Hänger
	#     aussieht.
	PGPASSWORD="$HA_REPL_PASSWORD" pg_basebackup \
		--host="$HA_PRIMARY_HOST" \
		--username="$HA_REPL_USER" \
		--pgdata="$PGDATA" \
		--wal-method=stream \
		--create-slot --slot="$HA_REPL_SLOT" \
		--write-recovery-conf \
		--progress --verbose

	# pg_basebackup legt die Dateien unter dem aktuellen Benutzer an; Postgres
	# besteht auf 0700 für PGDATA und startet sonst gar nicht erst.
	chmod 0700 "$PGDATA"
	log "Basiskopie fertig -- Standby folgt ab jetzt dem Primary."
else
	log "PGDATA vorhanden -- normaler Start."
fi

# An den regulären Entrypoint des offiziellen Images übergeben: der erkennt
# `standby.signal` und fährt den Cluster im Recovery-/Hot-Standby-Modus hoch.
exec docker-entrypoint.sh postgres
