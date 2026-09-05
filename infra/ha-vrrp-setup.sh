#!/bin/sh
# Richtet die automatische VIP-Übernahme (keepalived/VRRP) auf EINEM Knoten
# ein (Ebene 10, Redundanz -- siehe docs/architecture.md). Muss auf JEDEM der
# beiden echten Rechner einmal separat mit der jeweils passenden Rolle
# laufen -- es gibt bewusst keine Fernsteuerung von einer Maschine aus (das
# wäre selbst wieder ein Single Point of Failure für genau die Funktion, die
# Ausfälle abfangen soll).
#
# Voraussetzung: infra/.env.ha ist auf BEIDEN Rechnern identisch bis auf die
# Host-spezifischen Werte (siehe infra/.env.ha.example, Abschnitt VRRP) --
# genau wie die Zugangsdaten schon für den Datenbankstack gelten müssen.
#
# Aufruf je Knoten:
#   sh infra/ha-vrrp-setup.sh a      # auf dem Rechner, der Knoten A ist
#   sh infra/ha-vrrp-setup.sh b      # auf dem Rechner, der Knoten B ist
#
# Was hier NICHT automatisiert ist (bewusst, siehe docs/architecture.md):
# - Die eigentliche Datenbank-Beförderung bleibt an eine Bedingung geknüpft
#   (siehe infra/ha-failover.sh) -- keepalived löst sie nur aus, ersetzt aber
#   nicht deren eigene Vorsicht.
# - Nach einem Failover startet dieses Skript keepalived auf dem alten
#   Primary NICHT automatisch neu, selbst wenn er wieder ans Netz geht --
#   siehe infra/ha-rebuild-standby.sh. Ein Wiedereinstieg ins Cluster ist ein
#   bewusster, eigener Schritt.
set -e

ROLLE="$1"
if [ "$ROLLE" != 'a' ] && [ "$ROLLE" != 'b' ]; then
	echo 'Aufruf: sh infra/ha-vrrp-setup.sh a|b' >&2
	exit 1
fi

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
ENV_FILE="${ENV_FILE:-$REPO_DIR/infra/.env.ha}"
log() { echo "[ha-vrrp-setup] $(date -Iseconds) -- $*"; }

if [ ! -f "$ENV_FILE" ]; then
	echo "FEHLER: $ENV_FILE fehlt -- siehe infra/.env.ha.example." >&2
	exit 1
fi
# shellcheck disable=SC1090
. "$ENV_FILE"

: "${HA_VIP:?HA_VIP muss in infra/.env.ha gesetzt sein}"
: "${HA_VRRP_ROUTER_ID:?HA_VRRP_ROUTER_ID muss in infra/.env.ha gesetzt sein}"
: "${HA_VRRP_AUTH_PASS:?HA_VRRP_AUTH_PASS muss in infra/.env.ha gesetzt sein}"
: "${HA_A_LOCAL_IP:?HA_A_LOCAL_IP muss in infra/.env.ha gesetzt sein}"
: "${HA_B_LOCAL_IP:?HA_B_LOCAL_IP muss in infra/.env.ha gesetzt sein}"

log 'installiere keepalived'
if command -v apt-get >/dev/null 2>&1; then
	sudo apt-get update -qq
	sudo apt-get install -y keepalived
else
	echo 'Nur Ubuntu/Debian (apt-get) unterstützt -- auf anderen Systemen keepalived manuell installieren.' >&2
	exit 1
fi

if [ "$ROLLE" = 'a' ]; then
	LOCAL_IP="$HA_A_LOCAL_IP"
	PEER_IP="$HA_B_LOCAL_IP"
	PRIORITY="${HA_VRRP_PRIORITY_A:-150}"
	INTERFACE="${HA_A_VRRP_INTERFACE:-${HA_VRRP_INTERFACE:-}}"
else
	LOCAL_IP="$HA_B_LOCAL_IP"
	PEER_IP="$HA_A_LOCAL_IP"
	PRIORITY="${HA_VRRP_PRIORITY_B:-100}"
	INTERFACE="${HA_B_VRRP_INTERFACE:-${HA_VRRP_INTERFACE:-}}"
fi

# Kein NIC-Name in infra/.env.ha gepflegt (der übliche Fall -- zwei
# verschiedene Rechner heißen ihre Netzwerkkarte selten gleich, z. B.
# `enxa845e910868a` vs. `enp1s0`): stattdessen live herausfinden, welches
# Interface die eigene LOCAL_IP tatsächlich trägt.
if [ -z "$INTERFACE" ]; then
	INTERFACE="$(ip -o -4 addr show | awk -v ip="$LOCAL_IP" '$4 ~ ip"/" {print $2; exit}')"
	[ -n "$INTERFACE" ] || {
		echo "FEHLER: Kein Interface mit der Adresse $LOCAL_IP gefunden -- IP falsch, oder noch nicht konfiguriert? Alternativ HA_${ROLLE}_VRRP_INTERFACE in infra/.env.ha setzen." >&2
		exit 1
	}
	log "Interface automatisch erkannt: $INTERFACE (trägt $LOCAL_IP)"
fi

log "Rolle: Knoten $ROLLE (lokal $LOCAL_IP auf $INTERFACE, Partner $PEER_IP, Priorität $PRIORITY)"

# /etc/prosit-ha.env: gemeinsamer Kontext für vrrp-check.sh/vrrp-notify.sh --
# laufen als der `prosit`-Nutzer (siehe `script_user` in keepalived.conf.tpl),
# ohne die interaktive Shell, die $ENV_FILE sonst schon geladen hätte. Gehört
# darum `prosit`, nicht root -- enthält ohnehin nichts, was nicht schon in
# infra/.env.ha steht (Peer-Host, Repo-Pfad, Referenzadresse, keine Geheimnisse).
sudo tee /etc/prosit-ha.env >/dev/null <<EOF
REPO_DIR=$REPO_DIR
HA_LOCAL_SUFFIX=$ROLLE
HA_PEER_HOST=${HA_PEER_HOST:-}
HA_PEER_REPO_DIR=${HA_PEER_REPO_DIR:-$REPO_DIR}
HA_WITNESS_HOST=${HA_WITNESS_HOST:-}
EOF
sudo chown "$(id -un):$(id -gn)" /etc/prosit-ha.env
sudo chmod 0600 /etc/prosit-ha.env

# 0700 statt des Repo-üblichen 0755 -- keepalived weist Skripte zurück
# ("Unsafe permissions"), die für Gruppe/Andere beschreibbar wirken könnten;
# mit `script_user` (nicht root) muss nur der Eigentümer selbst etwas dürfen.
sudo chmod 0700 "$REPO_DIR/infra/ha/vrrp-check.sh" "$REPO_DIR/infra/ha/vrrp-notify.sh"

log 'rendere /etc/keepalived/keepalived.conf aus der Vorlage'
export HA_VRRP_INTERFACE="$INTERFACE"
export HA_VRRP_ROUTER_ID HA_VRRP_AUTH_PASS HA_VIP
export HA_VRRP_PREFIX="${HA_VRRP_PREFIX:-24}"
export HA_VRRP_STATE=BACKUP
export HA_VRRP_PRIORITY="$PRIORITY"
# Tatsächlicher Benutzer/Gruppe dieser Sitzung -- NICHT hartcodiert
# "prosit prosit": Subiquity vergibt der primären Gruppe manchmal den
# Hostnamen statt des Benutzernamens (siehe Kommentar in keepalived.conf.tpl).
export HA_SCRIPT_USER="$(id -un)"
export HA_SCRIPT_GROUP="$(id -gn)"
export HA_VRRP_LOCAL_IP="$LOCAL_IP"
export HA_VRRP_PEER_IP="$PEER_IP"
export HA_VRRP_CHECK_SCRIPT="$REPO_DIR/infra/ha/vrrp-check.sh"
export HA_VRRP_NOTIFY_SCRIPT="$REPO_DIR/infra/ha/vrrp-notify.sh"

if ! command -v envsubst >/dev/null 2>&1; then
	sudo apt-get install -y gettext-base
fi
envsubst <"$REPO_DIR/infra/ha/keepalived.conf.tpl" | sudo tee /etc/keepalived/keepalived.conf >/dev/null

log 'aktiviere und starte keepalived'
sudo systemctl daemon-reload
sudo systemctl enable --now keepalived
sudo systemctl restart keepalived

log ''
log '======================================================================'
log "keepalived läuft auf Knoten $ROLLE. Status prüfen mit:"
log '    systemctl status keepalived'
log '    journalctl -u keepalived -f'
log "    ip addr show $HA_VRRP_INTERFACE     # VIP $HA_VIP nur auf dem aktuellen Master sichtbar"
log ''
log 'WICHTIG: Diese Automatik ersetzt NICHT das Durchspielen des Ernstfalls.'
log 'Sobald beide echten Rechner stehen, den Ausfall wirklich provozieren'
log '(Knoten A vom Netz trennen) und beobachten, dass B übernimmt --'
log 'siehe docs/architecture.md, Ebene 10, "Nachweis statt Vermutung".'
log '======================================================================'
