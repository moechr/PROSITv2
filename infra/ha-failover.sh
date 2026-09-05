#!/bin/sh
# Failover: DIESEN Knoten zum neuen Primary befördern (Ebene 10, Redundanz --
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
# **Rollen-symmetrisch** (echter Vorfall 2026-09-05, zweiter Praxistest):
# Läuft AUF dem Knoten, der befördert werden soll -- WELCHER das ist
# (a oder b), kommt aus HA_LOCAL_SUFFIX (siehe unten), nicht mehr
# hartcodiert "immer B wird befördert, immer A wird gestoppt". Vorher wurde
# genau das zum Bug: Nach einem ersten Rollentausch (B war schon Primary, A
# Standby) übernahm A bei einem zweiten Ausfall zwar die VIP, aber niemand
# beförderte As EIGENE Datenbank -- sie blieb schreibgeschützt, jeder
# Schreibzugriff (Drucken, Abhaken) scheiterte mit 500.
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
# innerhalb der YAML-Datei) -- die HA_PEER_HOST/HA_WITNESS_HOST-Abfragen
# weiter unten sind normale Shell-Variablen DIESES Skripts und brauchen
# infra/.env.ha deshalb zusätzlich selbst geladen. Ohne dieses
# `. "$ENV_FILE"` wären sie beim in der Doku beschriebenen manuellen Aufruf
# ("sh infra/ha-failover.sh") schlicht leer -- real erst beim Beheben eines
# anderen Vorfalls (2026-09-05) aufgefallen, dass sich das Skript darauf
# verlassen hatte, dass irgendjemand sie vorher von Hand exportiert.
if [ -f "$ENV_FILE" ]; then
	set -a
	# shellcheck disable=SC1090
	. "$ENV_FILE"
	set +a
fi

# HA_LOCAL_SUFFIX kommt aus /etc/prosit-ha.env (von ha-vrrp-setup.sh beim
# Einrichten geschrieben) -- dasselbe Prinzip: selbst laden statt auf
# ererbte Umgebungsvariablen zu hoffen, deckt sowohl den automatischen
# Aufruf durch vrrp-notify.sh (dessen `.`-Sourcing exportiert NICHT in
# Kindprozesse) als auch den manuellen Aufruf ab.
if [ -f /etc/prosit-ha.env ]; then
	set -a
	# shellcheck disable=SC1090
	. /etc/prosit-ha.env
	set +a
fi
: "${HA_LOCAL_SUFFIX:?HA_LOCAL_SUFFIX ist unbekannt (/etc/prosit-ha.env fehlt oder wurde nie von ha-vrrp-setup.sh angelegt) -- ohne diese Angabe weiß dieses Skript nicht, WELCHEN Knoten es befördern soll. Für die Einzelrechner-Übung (ha-drill.sh) HA_LOCAL_SUFFIX=b von Hand exportieren.}"

case "$HA_LOCAL_SUFFIX" in
a) PEER_SUFFIX=b ;;
b) PEER_SUFFIX=a ;;
*)
	log "FEHLER: HA_LOCAL_SUFFIX='$HA_LOCAL_SUFFIX' ungültig (erwartet 'a' oder 'b')."
	exit 1
	;;
esac
ME="$HA_LOCAL_SUFFIX"
PEER="$PEER_SUFFIX"
log "Dieser Knoten: $ME -- wird befördert. Alter Primary: $PEER -- wird stillgelegt."

log "Schritt 1/5: alten Primary (Knoten $PEER) stilllegen"
# ZUERST stoppen, VOR dem Befördern -- das ist der Schritt, der Split-Brain
# strukturell ausschließt. Es kann keine zwei Schreiber geben, wenn der eine
# nachweislich gestoppt wurde, bevor der andere überhaupt einer wird. Die
# Reihenfolge (erst App/Proxy, dann Postgres) sorgt dafür, dass keine
# angefangene Anfrage mehr auf eine wegbrechende Datenbank trifft.
#
# Zwei Betriebsformen, unterschieden über HA_PEER_HOST:
#
# - UNGESETZT (Einzelrechner-Übungsform, ha-drill.sh): beide Knoten laufen im
#   selben Compose-Projekt auf dieser Maschine -- `dc stop` erreicht den
#   Partner direkt, wie bisher.
#
# - GESETZT (echte Zwei-Rechner-Hardware): Der Partner läuft auf einer
#   ANDEREN Maschine, `dc stop` sieht ihn hier gar nicht. Erreichbar nur per
#   SSH (key-basiert, kein Passwort -- siehe infra/ha-vrrp-setup.sh für den
#   Schlüsseltausch, inklusive root). Best-effort: klappt der SSH-Stopp, ist
#   das exakt der sichere, oben beschriebene Fall, nur ferngesteuert.
#
#   Ist der Partner per SSH NICHT erreichbar, ist das mehrdeutig: entweder
#   ist er wirklich aus (sicher zu befördern), oder nur die Verbindung
#   DORTHIN ist weg, während er selbst quicklebendig weiter Gäste bedient
#   (Beförderung erzeugt dann zwei Schreiber gleichzeitig -- der
#   Datenverlust, den diese ganze Architektur verhindern soll). Ohne einen
#   echten dritten Zeugen-Knoten (den es hier nicht gibt, siehe
#   docs/architecture.md, Ebene 10) ist das nicht sicher aufzulösen --
#   zwei Gegenchecks als Krücke dagegen:
#
#   1. Den Partner DIREKT über seinen eigenen API-Endpunkt fragen (kein SSH
#      nötig, nur Netzwerkerreichbarkeit). Antwortet er dort, lebt er
#      nachweislich noch -- Abbruch, unabhängig davon, warum SSH gerade
#      nicht klappte (real so aufgefallen, 2026-09-05: root hatte schlicht
#      keinen SSH-Schlüssel, das Skript beförderte trotzdem).
#   2. Sonst HA_WITNESS_HOST (eine dritte, von beiden Knoten unabhängig
#      erreichbare Adresse, z. B. der Router) fragen: Erreicht DIESER
#      Knoten sie, der Partner aber nicht, ist dieser Knoten mit hoher
#      Wahrscheinlichkeit im intakten Netzteil -- weiter, aber laut als
#      "Partner nicht bestätigt gestoppt" protokolliert. Erreicht er sie
#      AUCH nicht, könnte er selbst der isolierte Teil sein -- Abbruch statt
#      eines Ratens, das im schlimmsten Fall aus einem WLAN-Wackler einen
#      Datenriss macht.
if [ -n "$HA_PEER_HOST" ]; then
	log "Zwei-Rechner-Modus: Knoten $PEER per SSH auf $HA_PEER_HOST erreichen."
	if ssh -o BatchMode=yes -o ConnectTimeout=5 "$HA_PEER_HOST" \
		"cd '${HA_PEER_REPO_DIR:-/opt/prosit}' && docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha stop caddy-$PEER server-$PEER postgres-$PEER"
	then
		log "Knoten $PEER per SSH sauber gestoppt."
	else
		log "WARNUNG: Knoten $PEER per SSH nicht erreichbar."
		PEER_HOSTNAME="${HA_PEER_HOST#*@}"
		# Der Partner-API-Port ist knotenspezifisch (HA_A_API_PORT/
		# HA_B_API_PORT) -- welcher gilt, hängt davon ab, WER der Partner
		# gerade ist (PEER, nicht ME).
		if [ "$PEER" = 'a' ]; then PEER_API_PORT="${HA_A_API_PORT:-3001}"; else PEER_API_PORT="${HA_B_API_PORT:-3001}"; fi
		PEER_HEALTH_URL="http://${PEER_HOSTNAME}:${PEER_API_PORT}/health"
		if curl -fsS --connect-timeout 3 --max-time 5 "$PEER_HEALTH_URL" >/dev/null 2>&1; then
			log "FEHLER: Knoten $PEER antwortet unter $PEER_HEALTH_URL -- er lebt eindeutig, nur SSH dorthin klappte gerade nicht (z. B. fehlender Schlüssel für den ausführenden Benutzer)."
			log 'Abbruch statt Split-Brain-Risiko. SSH-Zugang prüfen (welcher Benutzer führt dieses Skript gerade aus -- hat der einen Schlüssel für HA_PEER_HOST?), dann erneut versuchen.'
			exit 1
		fi
		log "Knoten $PEER antwortet NICHT unter $PEER_HEALTH_URL -- stärkeres Indiz für einen echten Ausfall."
		if [ -n "$HA_WITNESS_HOST" ]; then
			if ping -c 1 -W 2 "$HA_WITNESS_HOST" >/dev/null 2>&1; then
				log "Referenzziel $HA_WITNESS_HOST von hier aus erreichbar -- fahre fort, Knoten $PEER gilt als NICHT bestätigt gestoppt."
			else
				log "FEHLER: Auch $HA_WITNESS_HOST ist von hier aus nicht erreichbar -- dieser Knoten könnte selbst der isolierte Teil sein."
				log 'Abbruch statt Split-Brain-Risiko. Von Hand prüfen, dann notfalls FORCE_FAILOVER=1 erneut aufrufen.'
				if [ "${FORCE_FAILOVER:-0}" != '1' ]; then exit 1; fi
				log 'FORCE_FAILOVER=1 gesetzt -- fahre trotz ungeklärter Lage fort (bewusste menschliche Entscheidung).'
			fi
		else
			log 'HA_WITNESS_HOST nicht gesetzt -- kein Gegencheck möglich, fahre auf eigenes Risiko fort.'
		fi
	fi
else
	log "Einzelrechner-Modus (HA_PEER_HOST nicht gesetzt): beide Knoten lokal."
	dc stop "caddy-$PEER" "server-$PEER" || log "Hinweis: caddy-$PEER/server-$PEER liefen bereits nicht."
	dc stop "postgres-$PEER" || log "Hinweis: postgres-$PEER lief bereits nicht."
fi

log "Schritt 2/5: warten, bis dieser Knoten die letzte WAL verarbeitet hat"
# Ohne dieses Warten könnte befördert werden, während noch Änderungen des
# alten Primary in der Empfangs-Warteschlange liegen -- die wären danach
# weg. Sobald Empfangs- und Verarbeitungsposition gleich sind, ist alles
# drin, was der alte Primary noch geschickt hat.
dc exec -T "postgres-$ME" psql -U prosit -d prosit -v ON_ERROR_STOP=1 -tAc "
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

log "Schritt 3/5: diesen Knoten ($ME) zum Primary befördern"
dc exec -T "postgres-$ME" psql -U prosit -d prosit -v ON_ERROR_STOP=1 -tAc \
	'select pg_promote(wait => true, wait_seconds => 60);'

log "Schritt 4/5: prüfen, dass dieser Knoten wirklich schreibend arbeitet"
# `pg_is_in_recovery()` = false ist der einzige verlässliche Beleg dafür, dass
# die Beförderung durch ist. Ohne diese Prüfung liefe der Rest weiter, obwohl
# die Datenbank noch schreibgeschützt ist -- der Fehler zeigte sich dann erst
# beim ersten Gast, der zahlen will.
IN_RECOVERY=$(dc exec -T "postgres-$ME" psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' | tr -d '\r')
if [ "$IN_RECOVERY" != "f" ]; then
	log "FEHLER: postgres-$ME ist weiterhin im Recovery-Modus (pg_is_in_recovery=$IN_RECOVERY). Abbruch."
	exit 1
fi

log "Schritt 5/5: Rolle dauerhaft umschreiben, Druck-Spooler auf diesem Knoten einschalten"
# Zwei unabhängige Dinge, beide dauerhaft in infra/.env.ha geschrieben (NICHT
# nur als einmaliger Kommandozeilen-Override wie ursprünglich) -- sonst
# vergisst der nächste `docker compose up` (z. B. nach einem Neustart dieser
# Maschine) die frische Rolle wieder und fällt auf den Compose-Default
# zurück. Genau DAS war der Kern des Vorfalls vom 2026-09-05: Der vorherige,
# rein einmalige Override erreichte nur server-b, nie postgres-a/server-a
# beim jeweils symmetrischen Gegenstück.
#
# 1) HA_<ME>_ROLE=primary -- postgres-ME startet ab jetzt (auch nach einem
#    Neustart) über den normalen Primary-Pfad statt über
#    standby-entrypoint.sh (siehe ha/role-entrypoint.sh).
# 2) HA_<ME>_STANDBY=false -- server-ME schaltet seinen Druck-Spooler ein
#    (siehe apps/server/src/index.ts).
ME_UPPER=$(echo "$ME" | tr '[:lower:]' '[:upper:]')
setze_env_wert() { # setze_env_wert <SCHLÜSSEL> <WERT>
	if grep -q "^$1=" "$ENV_FILE" 2>/dev/null; then
		sed -i "s/^$1=.*/$1=$2/" "$ENV_FILE"
	else
		printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"
	fi
}
setze_env_wert "HA_${ME_UPPER}_ROLE" 'primary'
setze_env_wert "HA_${ME_UPPER}_STANDBY" 'false'
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
dc up -d --no-deps "postgres-$ME" "server-$ME"

log ''
log '======================================================================'
log "FAILOVER FERTIG. Knoten $ME ist jetzt der Primary."
log ''
log "WICHTIG -- Knoten $PEER jetzt NICHT einfach wieder anstecken/starten."
log 'Nach einer Beförderung ist der alte Primary KEIN gültiger Standby mehr:'
log 'beide haben ab dem Trennungszeitpunkt eine eigene Zeitlinie. Läuft er'
log 'wieder mit, entstehen zwei auseinanderlaufende Datenbestände.'
log ''
log "Knoten $PEER wird stattdessen als neuer Standby neu aufgebaut -- AUF"
log "Knoten $PEER selbst ausführen:"
log '    sh infra/ha-rebuild-standby.sh --ja-wirklich'
log '======================================================================'
