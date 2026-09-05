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
# **Nach JEDER Änderung an vrrp-check.sh/vrrp-notify.sh erneut ausführen --
# auf BEIDEN Knoten.** Ein `git pull` allein aktualisiert nur den
# Git-Checkout; die tatsächlich von keepalived ausgeführten Kopien liegen
# root-eigen unter /etc/keepalived/scripts/ (siehe Kommentar weiter unten,
# "Unsafe permissions") und werden nur von HIER aus aufgefrischt. Real
# genau so aufgefallen (2026-09-05): Nach der Rollen-Symmetrisierung von
# vrrp-notify.sh lief auf Knoten A unbemerkt noch die alte, asymmetrische
# Kopie weiter -- ein VRRP-Wechsel zu MASTER blieb dadurch folgenlos, statt
# die eigene Datenbank zu befördern. Nur `git pull` gemacht, dieses Skript
# nicht erneut ausgeführt.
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
# laufen als root (siehe `script_user` in keepalived.conf.tpl, dortiger
# Kommentar begründet warum), ohne die interaktive Shell, die $ENV_FILE
# sonst schon geladen hätte.
sudo tee /etc/prosit-ha.env >/dev/null <<EOF
REPO_DIR=$REPO_DIR
HA_LOCAL_SUFFIX=$ROLLE
HA_PEER_HOST=${HA_PEER_HOST:-}
HA_PEER_REPO_DIR=${HA_PEER_REPO_DIR:-$REPO_DIR}
HA_WITNESS_HOST=${HA_WITNESS_HOST:-}
EOF
sudo chown root:root /etc/prosit-ha.env
# 0644, NICHT 0600 (echter Vorfall, 2026-09-05): keepalived führt seine
# Skripte als root aus und kam an die Datei -- der in der Dokumentation
# ausdrücklich vorgesehene MANUELLE Aufruf ("sh infra/ha-failover.sh",
# "sh infra/ha-rebuild-standby.sh") läuft aber als Benutzer `prosit` und
# scheiterte reihenweise mit "cannot open /etc/prosit-ha.env: Permission
# denied". Das fiel erst mitten in einem Vorfall auf, als der Wiederaufbau
# des Standbys scheinbar grundlos nichts tat.
#
# Schreibbar bleibt die Datei nur für root. Lesbar zu sein ist unbedenklich:
# Hier stehen Pfade, ein Buchstabe (a/b) und zwei Adressen aus dem eigenen
# LAN -- keine Zugangsdaten. Die Geheimnisse liegen in infra/.env.ha, und
# die gehört weiterhin dem Benutzer `prosit` allein.
sudo chmod 0644 /etc/prosit-ha.env

# root braucht denselben SSH-Zugang zum Partnerknoten wie der `prosit`-
# Nutzer, sonst scheitert der SSH-Stopp in ha-failover.sh grundlos, sobald es
# root ist, der es ausführt (siehe `script_user` oben) -- real genau so
# aufgefallen (2026-09-05): root hatte gar keinen Schlüssel, ha-failover.sh
# hielt A deshalb fälschlich für unerreichbar und beförderte B, obwohl A
# quicklebendig lief. Nur relevant im echten Zwei-Rechner-Betrieb
# (HA_PEER_HOST gesetzt) -- in der Einzelrechner-Übung gibt es keinen
# zweiten Rechner, zu dem root sich verbinden müsste.
if [ -n "${HA_PEER_HOST:-}" ] && [ -f "$HOME/.ssh/prosit_ha" ]; then
	log 'richte SSH-Zugang für root zum Partnerknoten ein'
	sudo mkdir -p /root/.ssh
	sudo cp "$HOME/.ssh/prosit_ha" "$HOME/.ssh/prosit_ha.pub" /root/.ssh/
	PEER_HOSTNAME="${HA_PEER_HOST#*@}"
	# `grep -q` statt bedingungslos anzuhängen -- ein erneuter Lauf dieses
	# Skripts (z. B. nach einem Update) soll den Host-Block nicht jedes Mal
	# duplizieren.
	if ! sudo grep -q "^Host $PEER_HOSTNAME\$" /root/.ssh/config 2>/dev/null; then
		sudo tee -a /root/.ssh/config >/dev/null <<EOF
Host $PEER_HOSTNAME
	IdentityFile /root/.ssh/prosit_ha
	IdentitiesOnly yes
	StrictHostKeyChecking accept-new
EOF
	fi
	sudo chown -R root:root /root/.ssh
	sudo chmod 700 /root/.ssh
	sudo chmod 600 /root/.ssh/prosit_ha /root/.ssh/config
	sudo chmod 644 /root/.ssh/prosit_ha.pub
fi

# Kopiert nach /etc/keepalived/scripts/, NICHT direkt aus dem Git-Checkout
# heraus referenziert -- mit `script_user root root` (siehe
# keepalived.conf.tpl) verlangt keepaliveds Sicherheitsprüfung, dass ein als
# root laufendes Skript von keinem geringer privilegierten Nutzer änderbar
# ist. Reines `chown root` auf die Datei selbst reicht dafür NICHT: Der
# gesamte Verzeichnispfad im Checkout (/opt/prosit/infra/ha/, .../infra/,
# /opt/prosit/) gehört weiterhin `prosit` -- wer eine Verzeichnis-Schreib-
# berechtigung hat, kann eine Datei darin löschen und durch eine eigene
# gleichnamige ersetzen, unabhängig von deren Eigentümer. /etc/keepalived/
# gehört dagegen von Haus aus root, das Problem entfällt strukturell.
# Erneutes `sh ha-vrrp-setup.sh` nach jeder Änderung an den Originalskripten
# nötig (holt die Kopie nach) -- genau wie bei der Caddy-/Compose-Konfiguration
# auch, kein neuer Mechanismus.
sudo mkdir -p /etc/keepalived/scripts
sudo cp "$REPO_DIR/infra/ha/vrrp-check.sh" "$REPO_DIR/infra/ha/vrrp-notify.sh" /etc/keepalived/scripts/
sudo chown root:root /etc/keepalived/scripts/vrrp-check.sh /etc/keepalived/scripts/vrrp-notify.sh
sudo chmod 0700 /etc/keepalived/scripts/vrrp-check.sh /etc/keepalived/scripts/vrrp-notify.sh

log 'rendere /etc/keepalived/keepalived.conf aus der Vorlage'
export HA_VRRP_INTERFACE="$INTERFACE"
export HA_VRRP_ROUTER_ID HA_VRRP_AUTH_PASS HA_VIP
export HA_VRRP_PREFIX="${HA_VRRP_PREFIX:-24}"
export HA_VRRP_STATE=BACKUP
export HA_VRRP_PRIORITY="$PRIORITY"
export HA_VRRP_LOCAL_IP="$LOCAL_IP"
export HA_VRRP_PEER_IP="$PEER_IP"
export HA_VRRP_CHECK_SCRIPT=/etc/keepalived/scripts/vrrp-check.sh
export HA_VRRP_NOTIFY_SCRIPT=/etc/keepalived/scripts/vrrp-notify.sh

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
