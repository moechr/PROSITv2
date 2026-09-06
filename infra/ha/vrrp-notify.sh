#!/bin/sh
# keepalived-Notify-Skript (Ebene 10, Redundanz -- siehe docs/architecture.md).
#
# Von keepalived bei jedem VRRP-Zustandswechsel aufgerufen als:
#   vrrp-notify.sh <TYPE> <NAME> <STATE> [PRIORITY]
# STATE ist eines von MASTER|BACKUP|FAULT|STOP.
#
# Trennung der Zuständigkeiten, bewusst so gehalten: keepalived entscheidet
# NUR, wer gerade die virtuelle IP hält (VRRP-Wahl + der Split-Brain-Wächter
# in vrrp-check.sh). Ob deswegen tatsächlich eine Datenbank-Beförderung
# nötig ist, entscheidet dieses Skript anhand des ECHTEN, gerade
# gemessenen Postgres-Zustands -- nicht anhand der bloßen Tatsache, dass
# gerade eine VRRP-Wahl stattgefunden hat. Ein Knoten, der schon Primary
# ist und (wieder) MASTER wird, tut nichts; nur ein Knoten, der MASTER wird,
# obwohl seine eigene Datenbank noch Standby ist, hat wirklich etwas zu tun.
#
# **Rollen-symmetrisch für BEIDE Knoten** (echter Vorfall, 2026-09-05,
# zweiter Praxistest): Prüfte ursprünglich hartcodiert nur "bin ich Knoten
# B", unter der Annahme "A ist immer Primary, B ist immer Standby". Nach dem
# ERSTEN Rollentausch (B war schon Primary geworden) griff diese Annahme
# nicht mehr -- als B bei einem zweiten Ausfall wegfiel, wurde A zwar
# VRRP-MASTER, aber dieser Zweig hier tat nichts (weil `HA_LOCAL_SUFFIX`
# nicht "b" war), obwohl As eigene Datenbank noch Standby war. Jeder
# Schreibzugriff über A (Drucken, Abhaken) scheiterte mit 500. Jetzt prüft
# dieser Zweig den eigenen Postgres-Zustand unabhängig davon, ob dieser
# Knoten "a" oder "b" heißt.
set -eu

STATE="${3:-}"

# shellcheck disable=SC1091
. /etc/prosit-ha.env

# infra/.env.ha zusätzlich laden -- für die Adresse und den API-Port des
# Partners in der Selbstprüfung weiter unten (dieselbe Quelle, aus der auch
# ha-failover.sh sie liest, damit beide garantiert dieselben Werte benutzen).
if [ -f "$REPO_DIR/infra/.env.ha" ]; then
	set -a
	# shellcheck disable=SC1090
	. "$REPO_DIR/infra/.env.ha"
	set +a
fi

# Zusätzlich ins Systemjournal (echter Vorfall, 2026-09-05): keepalived
# fängt die Ausgabe seiner Notify-Skripte NICHT ab -- sie landet im Nichts.
# Dieses Skript legt im Ernstfall aber die Dienste eines ganzen Knotens still;
# wenn danach niemand nachvollziehen kann, WARUM, ist die Aktion schlimmer als
# ihr Nutzen. Beim Nachstellen des ersten Split-Brains stand im Journal genau
# eine Zeile "Entering BACKUP STATE" und sonst nichts.
# `logger` ist Teil von util-linux und auf jedem Ubuntu vorhanden; schlägt es
# wider Erwarten fehl, bleibt es beim echo, statt das Skript abzubrechen.
log() {
	echo "[vrrp-notify] $(date -Iseconds) -- $*"
	logger -t prosit-ha -p daemon.notice -- "[vrrp-notify] $*" 2>/dev/null || true
}

case "${HA_LOCAL_SUFFIX:-}" in
a) PEER_SUFFIX=b ;;
b) PEER_SUFFIX=a ;;
*) PEER_SUFFIX='' ;;
esac

# Merkdatei für die Schreibschutz-Aufsicht in vrrp-check.sh: hält fest, SEIT
# WANN dieser Knoten die VIP hat. Ohne den Zeitpunkt könnte vrrp-check nicht
# zwischen "wurde gerade MASTER und befördert sich noch" (völlig normal, muss
# die VIP behalten) und "hält die VIP seit Minuten, ist aber immer noch
# schreibgeschützt" (kaputt, muss sie abgeben) unterscheiden.
MASTER_SEIT='/run/prosit-ha-master-since'

# Lebt der Partner -- und ist er Primary? Genau EINE Stelle dafür, weil die
# Frage an drei Stellen gestellt wird (MASTER-Zweig, Anlaufsperre,
# Selbstprüfung) und drei leicht verschiedene Fassungen davon der sichere Weg
# zu drei leicht verschiedenen Fehlern wären.
#
# `lage` kommt aus dem echten Datenbankzustand des Partners (siehe
# apps/server/src/haStatus.ts): 'ok' und 'ohne_reserve' heißen beide "ich bin
# Primary", 'schreibgeschuetzt' heißt "ich bin Standby". Keine Antwort =
# Rückgabewert 1, und das heißt ausdrücklich NUR "keine Auskunft", nicht "tot".
partner_ist_primary() {
	[ -n "$PEER_SUFFIX" ] && [ -n "${HA_PEER_HOST:-}" ] || return 1
	_ph="${HA_PEER_HOST#*@}"
	if [ "$PEER_SUFFIX" = 'a' ]; then _pp="${HA_A_API_PORT:-3001}"; else _pp="${HA_B_API_PORT:-3001}"; fi
	_antwort=$(curl -fsS --connect-timeout 3 --max-time 5 "http://${_ph}:${_pp}/health" 2>/dev/null || echo '')
	case "$_antwort" in
	*'"lage":"ok"'* | *'"lage":"ohne_reserve"'*) return 0 ;;
	*) return 1 ;;
	esac
}

# Hält DIESER Knoten die virtuelle IP gerade wirklich? Tatsache statt
# gemeldetem VRRP-Zustand -- siehe Begründung im BACKUP-Zweig.
habe_vip() {
	[ -n "${HA_VIP:-}" ] || return 1
	ip -o -4 addr show 2>/dev/null | grep -q "[[:space:]]${HA_VIP}/"
}

log "VRRP-Zustandswechsel: $STATE (Knoten-Rolle: $HA_LOCAL_SUFFIX)"

case "$STATE" in
MASTER)
	cd "$REPO_DIR"
	dc() { docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha "$@"; }
	date +%s >"$MASTER_SEIT" 2>/dev/null || true
	IN_RECOVERY=$(dc exec -T "postgres-$HA_LOCAL_SUFFIX" psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' 2>/dev/null | tr -d '\r' || echo '?')
	case "$IN_RECOVERY" in
	t)
		# VOR dem Failover: Lebt der Partner vielleicht einfach noch?
		#
		# Der Fall, gegen den das schützt, ist der gemeinsame Kaltstart: Beide
		# Rechner booten, einer ist ein paar Sekunden schneller, hört vom
		# anderen noch nichts und wird völlig regelkonform MASTER. Seine
		# Datenbank ist Standby -- ohne diese Prüfung liefe daraufhin ein
		# Failover, der den gerade hochfahrenden, kerngesunden Partner
		# stilllegt. Ein Rollentausch bei jedem Neustart, ausgelöst von einer
		# Wettlaufsituation.
		#
		# Dieselbe Prüfung deckt den zweiten Fall mit ab: VRRP-Verbindung
		# gestört, beide Knoten aber sonst gesund. Auch dann ist Nichtstun die
		# richtige Antwort -- der Partner bedient ja weiter.
		#
		# Antwortet der Partner NICHT, bleibt es beim Failover: Das ist der
		# echte Ausfall, für den die ganze Mechanik da ist. `ha-failover.sh`
		# prüft anschließend selbst noch einmal gegen (siehe dort).
		if partner_ist_primary; then
			log "Partner $PEER_SUFFIX antwortet und ist Primary -- es fehlten also nur seine VRRP-Meldungen (z. B. gemeinsamer Neustart). KEIN Failover; der Partner bedient weiter."
			exit 0
		fi

		# ------------------------------------------------------------------
		# Anlaufsperre: In den ersten Minuten nach dem eigenen Hochfahren
		# heißt "der Partner antwortet nicht" noch gar nichts.
		#
		# Der Fall: Beide Rechner werden gemeinsam eingeschaltet. Dieser hier
		# ist ein paar Sekunden schneller, sein Stack läuft, er wird MASTER --
		# und der Partner ist noch beim Hochfahren, sein Server antwortet
		# schlicht noch nicht. Die Prüfung oben kann ihn deshalb nicht
		# bestätigen, obwohl er kerngesund ist. Ohne diese Sperre liefe
		# daraufhin bei JEDEM gemeinsamen Neustart ein Failover, der den
		# Partner stilllegt (deshalb stand der keepalived-Autostart bis jetzt
		# auf "aus").
		#
		# Statt zu entscheiden, wird die Entscheidung VERTAGT -- im
		# Hintergrund, damit keepalived weiterläuft. Nach Ablauf der
		# Anlaufphase wird die Lage komplett neu bewertet: Halte ich die VIP
		# überhaupt noch? Ist der Partner inzwischen da? Ist meine eigene
		# Datenbank inzwischen Primary? Nur wenn dann immer noch alles auf
		# einen echten Ausfall zeigt, wird befördert.
		#
		# Der Preis ist ehrlich: Stirbt der Primary GENAU während dieser
		# Anlaufphase endgültig, verzögert sich die Übernahme entsprechend.
		# Dafür passiert der viel häufigere Fall -- ein simpler Neustart --
		# nie mehr versehentlich.
		# ------------------------------------------------------------------
		UPTIME_S=$(cut -d. -f1 /proc/uptime 2>/dev/null || echo 999999)
		ANLAUF_S="${HA_ANLAUF_S:-300}"
		if [ "$UPTIME_S" -lt "$ANLAUF_S" ]; then
			REST=$((ANLAUF_S - UPTIME_S))
			log "Anlaufphase: Dieser Knoten läuft erst seit ${UPTIME_S}s, der Partner antwortet noch nicht -- das kann schlicht am gemeinsamen Hochfahren liegen. Vertage die Entscheidung um ${REST}s, KEIN sofortiger Failover."
			(
				sleep "$REST"
				if ! habe_vip; then
					log 'Anlaufphase vorbei: Ich halte die VIP nicht mehr -- kein Failover nötig.'
					exit 0
				fi
				if partner_ist_primary; then
					log "Anlaufphase vorbei: Partner $PEER_SUFFIX ist inzwischen da und Primary -- KEIN Failover."
					exit 0
				fi
				JETZT=$(dc exec -T "postgres-$HA_LOCAL_SUFFIX" psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' 2>/dev/null | tr -d '' || echo '?')
				if [ "$JETZT" != 't' ]; then
					log "Anlaufphase vorbei: Eigene Datenbank ist inzwischen selbst Primary (Antwort: '$JETZT') -- nichts zu tun."
					exit 0
				fi
				log "Anlaufphase vorbei: Ich halte weiterhin die VIP, meine Datenbank ist weiterhin Standby, und Partner $PEER_SUFFIX antwortet immer noch nicht. Das ist ein echter Ausfall -- löse jetzt den Failover aus."
				sh "$REPO_DIR/infra/ha-failover.sh"
			) &
			exit 0
		fi

		log "Knoten $HA_LOCAL_SUFFIX ist VRRP-MASTER geworden, lokale Datenbank ist noch Standby -- löse Failover aus (ha-failover.sh)."
		# ha-failover.sh lädt HA_LOCAL_SUFFIX/HA_PEER_HOST/HA_WITNESS_HOST
		# mittlerweile selbst aus /etc/prosit-ha.env bzw. infra/.env.ha
		# (siehe dortiger Kommentar) -- kein manuelles Durchreichen mehr
		# nötig, damit hier und beim dokumentierten manuellen Aufruf
		# ("sh infra/ha-failover.sh") garantiert dieselben Werte gelten.
		sh "$REPO_DIR/infra/ha-failover.sh"
		;;
	f)
		log "Knoten $HA_LOCAL_SUFFIX ist VRRP-MASTER, lokale Datenbank ist bereits Primary -- nichts zu tun."
		;;
	*)
		log "WARNUNG: Konnte eigenen Recovery-Status nicht bestimmen (Antwort: '$IN_RECOVERY'). Von Hand prüfen, KEIN automatischer Failover ausgelöst."
		;;
	esac
	;;
BACKUP)
	rm -f "$MASTER_SEIT" 2>/dev/null || true
	log 'Dieser Knoten hält die VIP nicht (mehr).'

	# ---------------------------------------------------------------------
	# Selbstprüfung beim Wiedereinstieg (echter Vorfall, 2026-09-05, zweimal
	# an einem Abend).
	#
	# Der Ablauf, der dazu führte: Dem Primary wird das Netzwerkkabel
	# gezogen. Er hört auf zu senden, der Partner wird regelkonform MASTER,
	# nimmt die VIP und befördert sich selbst -- alles korrekt. Kommt das
	# Kabel zurück, geht der alte Primary brav in BACKUP. Aber seine
	# DATENBANK ist weiterhin Primary, und niemand sagt es ihm: Der Partner
	# konnte ihn im entscheidenden Moment nicht erreichen (genau deshalb war
	# ja ein Failover nötig) und ihn also auch nicht stilllegen. Ergebnis:
	# zwei eigenständige Primaries, von denen einer stillschweigend veraltet.
	#
	# Das ist der Kern der Zwei-Knoten-Ambiguität: Einen Partner, den man
	# nicht erreicht, kann man nicht stilllegen. Was aber geht: Der
	# zurückkehrende Knoten prüft SICH SELBST, sobald er wieder reden kann.
	#
	# Die Bedingung ist bewusst eng gefasst -- alle drei müssen zutreffen:
	#   1. Ich halte die VIP nicht (sonst wäre ich hier nicht im BACKUP-Zweig)
	#   2. Meine eigene Datenbank ist trotzdem Primary
	#   3. Der Partner ist erreichbar UND ebenfalls Primary
	# Im Normalbetrieb ist ein Standby immer im BACKUP-Zustand, aber seine
	# Datenbank ist im Recovery-Modus -- Bedingung 2 trifft nicht zu, hier
	# passiert nichts.
	#
	# Die Maßnahme ist ABSICHTLICH nur das Stilllegen der eigenen Dienste,
	# nicht der vollständige Wiederaufbau: Dieser Knoten kann Bestellungen
	# enthalten, die er in seinen letzten Sekunden noch angenommen hat und
	# die es nie zum Partner geschafft haben. Die stehen weiter auf der
	# Platte und gehen niemandem verloren. Ob sie verworfen werden, ist eine
	# menschliche Entscheidung (ha-rebuild-standby.sh) -- kein Automatismus
	# um drei Uhr nachts.
	# ---------------------------------------------------------------------
	#
	# ZWEI Sicherungen dagegen, dass sich der FALSCHE Knoten stilllegt
	# (beim ersten Praxistest sofort passiert -- beide Knoten schalteten
	# sich gegenseitig ab):
	#
	# a) Schonfrist und Wiederholungsprüfung statt Sofortentscheidung. Beim
	#    Neustart von keepalived durchläuft auch ein völlig gesunder MASTER
	#    kurz den BACKUP-Zustand. Wer in diesem Sekundenfenster zuschlägt,
	#    legt den legitimen Primary still.
	#
	# b) Es zählt die TATSÄCHLICHE VIP, nicht der gemeldete VRRP-Zustand.
	#    "Ich bin BACKUP" ist eine Momentaufnahme; "die VIP liegt nicht auf
	#    meiner Netzwerkkarte" ist eine Tatsache. Hält dieser Knoten die VIP
	#    nach der Schonfrist wieder/immer noch, ist er der bedienende -- dann
	#    wird hier nichts stillgelegt.
	#
	# Im Hintergrund, damit keepalived nicht auf die Schonfrist wartet: Ein
	# blockierendes Notify-Skript verzögert alle weiteren Zustandswechsel.
	if [ -n "$PEER_SUFFIX" ] && [ -n "${HA_PEER_HOST:-}" ] && [ -n "${HA_VIP:-}" ]; then
		(
		sleep "${HA_FENCE_GRACE_S:-20}"
		if ip -o -4 addr show 2>/dev/null | grep -q "[[:space:]]${HA_VIP}/"; then
			log 'Selbstprüfung: Halte die VIP inzwischen (wieder) selbst -- war nur ein Durchgangszustand. Keine Aktion.'
			exit 0
		fi
		cd "$REPO_DIR"
		dc() { docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha "$@"; }
		SELBST=$(dc exec -T "postgres-$HA_LOCAL_SUFFIX" psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' 2>/dev/null | tr -d '\r' || echo '?')
		if [ "$SELBST" = 'f' ]; then
			log "WARNUNG: Dieser Knoten hält die VIP nicht, seine Datenbank ist aber Primary. Prüfe den Partner ($PEER_SUFFIX)."
			PEER_HOSTNAME="${HA_PEER_HOST#*@}"
			if [ "$PEER_SUFFIX" = 'a' ]; then PEER_API_PORT="${HA_A_API_PORT:-3001}"; else PEER_API_PORT="${HA_B_API_PORT:-3001}"; fi
			# Hier bewusst die rohe Antwort statt partner_ist_primary(): Der
			# Zweig unterscheidet DREI Fälle -- Partner ist Primary (dann bin
			# ich der Abgelöste), Partner schweigt (keine Aussage möglich),
			# Partner ist Standby (kein Split-Brain). Ein Ja/Nein würde die
			# mittlere Möglichkeit verschlucken, und genau die verlangt
			# Nichtstun statt einer Maßnahme.
			PEER_ANTWORT=$(curl -fsS --connect-timeout 3 --max-time 5 "http://${PEER_HOSTNAME}:${PEER_API_PORT}/health" 2>/dev/null || echo '')
			# `lage` kommt aus dem echten Datenbankzustand des Partners
			# (siehe apps/server/src/haStatus.ts): 'ok' und 'ohne_reserve'
			# heißen beide "ich bin Primary", 'schreibgeschuetzt' heißt
			# "ich bin Standby". Bleibt die Antwort aus, wird NICHTS
			# stillgelegt -- lieber zwei Primaries als versehentlich den
			# letzten verbliebenen abschalten.
			case "$PEER_ANTWORT" in
			*'"lage":"ok"'* | *'"lage":"ohne_reserve"'*)
				log "SPLIT-BRAIN ERKANNT: Partner $PEER_SUFFIX ist ebenfalls Primary und hält die VIP. Dieser Knoten ist der abgelöste."
				log 'Lege die eigenen Dienste still, damit hier nichts weiter geschrieben wird. Der lokale Datenbestand bleibt unangetastet.'
				dc stop "caddy-$HA_LOCAL_SUFFIX" "server-$HA_LOCAL_SUFFIX" "postgres-$HA_LOCAL_SUFFIX" || true
				log 'Zum Wiedereingliedern AUF DIESEM KNOTEN:  sh infra/ha-rebuild-standby.sh --ja-wirklich'
				;;
			'')
				log "Partner $PEER_SUFFIX antwortet nicht -- keine Aussage möglich, lasse alles unverändert. Von Hand prüfen."
				;;
			*)
				log "Partner $PEER_SUFFIX ist erreichbar, aber nicht Primary -- kein Split-Brain. Keine Aktion."
				;;
			esac
		fi
		) &
	fi
	;;
FAULT)
	rm -f "$MASTER_SEIT" 2>/dev/null || true
	log 'Track-Script meldet diesen Knoten als ungeeignet (eigene Dienste down oder Referenzziel unerreichbar) -- VIP wird abgegeben/nicht beansprucht.'
	;;
STOP)
	rm -f "$MASTER_SEIT" 2>/dev/null || true
	log 'keepalived wird beendet.'
	;;
*)
	log "Unbekannter Zustand: $STATE"
	;;
esac
