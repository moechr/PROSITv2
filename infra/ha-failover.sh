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
# Kommt keepalived dazu (Ebene 10, seit echte zweite Hardware existiert, siehe
# infra/ha-vrrp-setup.sh), ruft dessen notify-Skript GENAU DIESES Skript auf,
# ausgelöst durch die VRRP-Wahl -- an der Reihenfolge unten ändert sich nichts,
# nur WER es aufruft (ein Mensch oder keepalived) und WIE Schritt 1 den alten
# Primary erreicht (siehe HA_PEER_HOST unten).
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

# `--env-file` oben gilt NUR für Docker Compose (Variablen-Ersetzung
# innerhalb der YAML-Datei) -- die HA_PEER_HOST/HA_WITNESS_HOST/
# HA_PRIMARY_HOST_OVERRIDE-Abfragen weiter unten sind normale Shell-
# Variablen DIESES Skripts und brauchen infra/.env.ha deshalb zusätzlich
# selbst geladen. Ohne dieses `. "$ENV_FILE"` wären sie beim in der Doku
# beschriebenen manuellen Aufruf ("sh infra/ha-failover.sh") schlicht leer --
# real erst beim Beheben eines anderen Vorfalls (2026-09-05) aufgefallen,
# dass sich das Skript darauf verlassen hatte, dass irgendjemand sie vorher
# von Hand exportiert.
if [ -f "$ENV_FILE" ]; then
	set -a
	# shellcheck disable=SC1090
	. "$ENV_FILE"
	set +a
fi

log 'Schritt 1/5: alten Primary (Knoten A) stilllegen'
# ZUERST stoppen, VOR dem Befördern -- das ist der Schritt, der Split-Brain
# strukturell ausschließt. Es kann keine zwei Schreiber geben, wenn der eine
# nachweislich gestoppt wurde, bevor der andere überhaupt einer wird. Die
# Reihenfolge (erst App/Proxy, dann Postgres) sorgt dafür, dass keine
# angefangene Anfrage mehr auf eine wegbrechende Datenbank trifft.
#
# Zwei Betriebsformen, unterschieden über HA_PEER_HOST:
#
# - UNGESETZT (Einzelrechner-Übungsform, ha-drill.sh): beide Knoten laufen im
#   selben Compose-Projekt auf dieser Maschine -- `dc stop` erreicht Knoten A
#   direkt, wie bisher.
#
# - GESETZT (echte Zwei-Rechner-Hardware): Knoten A läuft auf einer ANDEREN
#   Maschine, `dc stop` sieht ihn hier gar nicht. Erreichbar nur per SSH
#   (key-basiert, kein Passwort -- siehe infra/ha-vrrp-setup.sh für den
#   Schlüsseltausch). Best-effort: klappt der SSH-Stopp, ist das exakt der
#   sichere, oben beschriebene Fall, nur ferngesteuert.
#
#   Ist A per SSH NICHT erreichbar, ist das mehrdeutig: entweder ist A
#   wirklich aus (sicher zu befördern), oder nur die Verbindung DORTHIN ist
#   weg, während A selbst quicklebendig weiter Gäste bedient (Beförderung
#   erzeugt dann zwei Schreiber gleichzeitig -- der Datenverlust, den diese
#   ganze Architektur verhindern soll). Ohne einen echten dritten
#   Zeugen-Knoten (den es hier nicht gibt, siehe docs/architecture.md, Ebene
#   10) ist das nicht sicher aufzulösen -- HA_WITNESS_HOST ist die
#   Krücke dagegen: eine dritte, von beiden Knoten unabhängig erreichbare
#   Adresse (z. B. der Router). Erreicht DIESER Knoten (B) sie, A aber nicht,
#   ist B mit hoher Wahrscheinlichkeit im intakten Netzteil -- weiter, aber
#   laut als "A nicht bestätigt gestoppt" protokolliert. Erreicht B sie
#   AUCH nicht, könnte B selbst der isolierte Teil sein -- Abbruch statt
#   eines Ratens, das im schlimmsten Fall aus einem WLAN-Wackler einen
#   Datenriss macht.
if [ -n "$HA_PEER_HOST" ]; then
	log "Zwei-Rechner-Modus: Knoten A per SSH auf $HA_PEER_HOST erreichen."
	if ssh -o BatchMode=yes -o ConnectTimeout=5 "$HA_PEER_HOST" \
		"cd '${HA_PEER_REPO_DIR:-/opt/prosit}' && docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha stop caddy-a server-a postgres-a"
	then
		log 'Knoten A per SSH sauber gestoppt.'
	else
		log 'WARNUNG: Knoten A per SSH nicht erreichbar.'
		# Realer Vorfall (2026-09-05): Dieser SSH-Fehlschlag bedeutete beim
		# ersten Einsatz NICHT "A ist tot", sondern schlicht "root (der
		# Ausführende, seit script_user root in keepalived.conf.tpl) hat
		# keinen SSH-Schlüssel für Knoten A -- der liegt nur beim `prosit`-
		# Benutzer". Der damalige Gegencheck (nur die Referenzadresse fragen)
		# konnte diesen Fall nicht von einem echten Ausfall unterscheiden und
		# beförderte B, während A quicklebendig weiterlief -- genau das
		# Split-Brain-Risiko, vor dem dieser ganze Absatz schützen soll.
		#
		# Deshalb JETZT zusätzlich: A direkt über seinen eigenen API-Endpunkt
		# fragen (nicht per SSH, sondern ein einfacher HTTP-Aufruf -- braucht
		# keinen Schlüssel, nur Netzwerkerreichbarkeit). Antwortet A dort,
		# lebt es nachweislich noch, ganz unabhängig davon, warum SSH gerade
		# nicht klappte -- Abbruch, keine Beförderung.
		if [ -n "$HA_PRIMARY_HOST_OVERRIDE" ]; then
			A_HEALTH_URL="http://${HA_PRIMARY_HOST_OVERRIDE}:${HA_A_API_PORT:-3001}/health"
			if curl -fsS --connect-timeout 3 --max-time 5 "$A_HEALTH_URL" >/dev/null 2>&1; then
				log "FEHLER: Knoten A antwortet unter $A_HEALTH_URL -- A lebt eindeutig, nur SSH dorthin klappte gerade nicht (z. B. fehlender Schlüssel für den ausführenden Benutzer)."
				log 'Abbruch statt Split-Brain-Risiko. SSH-Zugang prüfen (welcher Benutzer führt dieses Skript gerade aus -- hat der einen Schlüssel für HA_PEER_HOST?), dann erneut versuchen.'
				exit 1
			fi
			log "Knoten A antwortet NICHT unter $A_HEALTH_URL -- stärkeres Indiz für einen echten Ausfall."
		else
			log 'HA_PRIMARY_HOST_OVERRIDE nicht gesetzt -- kann A nicht direkt über seinen API-Endpunkt befragen.'
		fi
		if [ -n "$HA_WITNESS_HOST" ]; then
			if ping -c 1 -W 2 "$HA_WITNESS_HOST" >/dev/null 2>&1; then
				log "Referenzziel $HA_WITNESS_HOST von hier aus erreichbar -- fahre fort, A gilt als NICHT bestätigt gestoppt."
			else
				log "FEHLER: Auch $HA_WITNESS_HOST ist von hier aus nicht erreichbar -- dieser Knoten könnte selbst der isolierte Teil sein."
				log 'Abbruch statt Split-Brain-Risiko. Von Hand prüfen (Ist A wirklich aus? Ist NUR das Netz zu diesem Knoten weg?), dann notfalls FORCE_FAILOVER=1 erneut aufrufen.'
				if [ "${FORCE_FAILOVER:-0}" != '1' ]; then exit 1; fi
				log 'FORCE_FAILOVER=1 gesetzt -- fahre trotz ungeklärter Lage fort (bewusste menschliche Entscheidung).'
			fi
		else
			log 'HA_WITNESS_HOST nicht gesetzt -- kein Gegencheck möglich, fahre auf eigenes Risiko fort.'
		fi
	fi
else
	log 'Einzelrechner-Modus (HA_PEER_HOST nicht gesetzt): beide Knoten lokal.'
	dc stop caddy-a server-a || log 'Hinweis: caddy-a/server-a liefen bereits nicht.'
	dc stop postgres-a || log 'Hinweis: postgres-a lief bereits nicht.'
fi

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
