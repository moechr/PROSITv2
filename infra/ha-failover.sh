#!/bin/sh
# Failover: Knoten B zum neuen Primary befördern (Ebene 10, Redundanz --
# siehe docs/architecture.md).
#
# **Bewusst von Hand ausgelöst, nicht automatisch.** Bei nur zwei Knoten kann
# eine automatische Erkennung nicht sicher zwischen "der andere ist tot" und
# "ich sehe den anderen gerade nicht" unterscheiden. Rät sie falsch, schreiben
# beide Knoten weiter, die Datenbestände laufen auseinander -- genau der
# Datenverlust, den diese ganze Architektur vermeiden soll. Ein Mensch, der
# nachsieht, ob die Kiste wirklich aus ist, rät nicht.
#
# Der Preis dafür ist gering: Die Outbox (Ebene 1) hält alle Bestellungen
# lokal auf den Geräten fest, solange der Server weg ist -- Bestellen läuft
# während des Failovers ununterbrochen weiter, nur Kassieren und frische
# Zahlen pausieren für die paar Minuten.
#
# Kommt später keepalived dazu (sobald echte zweite Hardware existiert), ruft
# es genau dieses Skript auf -- an der Reihenfolge unten ändert sich nichts.
#
# `set -e`: bei jedem Fehlschlag sofort abbrechen. Ein halb durchgeführter
# Failover ist schlimmer als gar keiner.
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
COMPOSE_FILE="infra/docker-compose.ha.yml"
ENV_FILE="${ENV_FILE:-infra/.env.ha}"

cd "$REPO_DIR"
dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }
log() { echo "[ha-failover] $(date -Iseconds) -- $*"; }

log 'Schritt 1/5: alten Primary (Knoten A) stilllegen'
# ZUERST stoppen, VOR dem Befördern -- das ist der Schritt, der Split-Brain
# strukturell ausschließt. Es kann keine zwei Schreiber geben, wenn der eine
# nachweislich gestoppt wurde, bevor der andere überhaupt einer wird. Die
# Reihenfolge (erst App/Proxy, dann Postgres) sorgt dafür, dass keine
# angefangene Anfrage mehr auf eine wegbrechende Datenbank trifft.
dc stop caddy-a server-a || log 'Hinweis: caddy-a/server-a liefen bereits nicht.'
dc stop postgres-a || log 'Hinweis: postgres-a lief bereits nicht.'

log 'Schritt 2/5: warten, bis der Standby die letzte WAL verarbeitet hat'
# Ohne dieses Warten könnte B befördert werden, während noch Änderungen von A
# in seiner Empfangs-Warteschlange liegen -- die wären danach weg. Sobald
# Empfangs- und Verarbeitungsposition gleich sind, ist alles drin, was A noch
# geschickt hat.
dc exec -T postgres-b psql -U prosit -d prosit -v ON_ERROR_STOP=1 -tAc "
	do \$\$
	begin
		for i in 1..60 loop
			exit when pg_last_wal_receive_lsn() = pg_last_wal_replay_lsn();
			perform pg_sleep(0.5);
		end loop;
	end
	\$\$;
	select 'empfangen=' || coalesce(pg_last_wal_receive_lsn()::text, '-')
	    || ' verarbeitet=' || coalesce(pg_last_wal_replay_lsn()::text, '-');
"

log 'Schritt 3/5: Knoten B zum Primary befördern'
dc exec -T postgres-b psql -U prosit -d prosit -v ON_ERROR_STOP=1 -tAc \
	'select pg_promote(wait => true, wait_seconds => 60);'

log 'Schritt 4/5: prüfen, dass B wirklich schreibend arbeitet'
# `pg_is_in_recovery()` = false ist der einzige verlässliche Beleg dafür, dass
# die Beförderung durch ist. Ohne diese Prüfung liefe der Rest weiter, obwohl
# die Datenbank noch schreibgeschützt ist -- der Fehler zeigte sich dann erst
# beim ersten Gast, der zahlen will.
IN_RECOVERY=$(dc exec -T postgres-b psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' | tr -d '\r')
if [ "$IN_RECOVERY" != "f" ]; then
	log "FEHLER: postgres-b ist weiterhin im Recovery-Modus (pg_is_in_recovery=$IN_RECOVERY). Abbruch."
	exit 1
fi

log 'Schritt 5/5: Druck-Spooler auf Knoten B einschalten'
# server-b lief bisher mit PROSIT_STANDBY=true, damit er die Bons nicht ein
# zweites Mal druckt (siehe apps/server/src/index.ts). Jetzt IST er der aktive
# Knoten und muss drucken. Die Compose-Datei liest den Wert aus
# HA_B_STANDBY (Default true) -- hier einmal überschrieben, statt die Datei zu
# ändern: So beschreibt sie weiterhin den Normalzustand.
HA_B_STANDBY=false dc up -d --no-deps server-b

log ''
log '======================================================================'
log 'FAILOVER FERTIG. Knoten B ist jetzt der Primary.'
log ''
log 'WICHTIG -- Knoten A jetzt NICHT einfach wieder starten.'
log 'Nach einer Beförderung ist der alte Primary KEIN gültiger Standby mehr:'
log 'beide haben ab dem Trennungszeitpunkt eine eigene Zeitlinie. Startet A'
log 'wieder mit, entstehen zwei auseinanderlaufende Datenbestände.'
log ''
log 'A wird stattdessen als neuer Standby von B neu aufgebaut:'
log '    sh infra/ha-rebuild-standby.sh'
log '======================================================================'
