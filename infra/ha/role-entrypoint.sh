#!/bin/sh
# Rollen-Weiche vor Postgres' eigenem Entrypoint (Ebene 10, Redundanz --
# siehe docs/architecture.md).
#
# **Warum es das braucht (echter Vorfall, 2026-09-05):** docker-compose.ha.yml
# definierte postgres-a/postgres-b bisher FEST als Primary bzw. Standby --
# passend für den Erstaufbau, aber nach dem ersten echten Failover UND
# Rollentausch (B wurde Primary, A wurde per Overlay-Datei zum Standby
# umgebaut) galt diese Fest-Zuordnung nicht mehr. Beim zweiten Test (B fiel
# aus, A sollte übernehmen) hatte niemand A gesagt, dass es jetzt SEIN
# EIGENES Postgres befördern muss -- A blieb schreibgeschützter Standby,
# obwohl es per VIP schon wieder aktiv bediente. Jeder Schreibzugriff
# (Drucken, Abhaken) scheiterte mit 500.
#
# Diese Datei macht beide Knoten-Postgres-Dienste symmetrisch: EIN Skript,
# die tatsächliche Rolle kommt zur Laufzeit aus HA_ROLE (in infra/.env.ha je
# Knoten gepflegt, siehe HA_A_ROLE/HA_B_ROLE dort) -- kein separates Overlay
# mehr nötig, kein Auseinanderlaufen von "welche Datei ist gerade aktiv".
set -e

: "${HA_ROLE:?HA_ROLE muss gesetzt sein (primary oder standby) -- siehe infra/.env.ha}"

case "$HA_ROLE" in
standby)
	exec /usr/local/bin/ha-standby-entrypoint.sh
	;;
primary)
	# Nichts Besonderes vor dem normalen Start -- primary-init.sh (mit
	# eingebunden über /docker-entrypoint-initdb.d/) läuft ohnehin nur
	# einmalig bei einem echten `initdb`, das steuert der offizielle
	# Postgres-Entrypoint selbst.
	exec docker-entrypoint.sh postgres
	;;
*)
	echo "[role-entrypoint] FEHLER: HA_ROLE='$HA_ROLE' -- erwartet 'primary' oder 'standby'." >&2
	exit 1
	;;
esac
