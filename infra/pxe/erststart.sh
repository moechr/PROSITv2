#!/bin/sh
# PROSIT -- Erststart nach der Netzinstallation (prosit-erststart.service)
#
# Macht aus dem nackten Ubuntu eine Station:
#   1. Paketquelle auf den Spiegel des PXE-Servers stellen (offline)
#   2. Chromium und seine Snaps offline einspielen
#   3. Kandidat/Replikat: Docker
#   4. setup-station.sh vom PROSIT-Server -- alles Weitere steht im
#      Geräteprofil zum Hostnamen (Kiosk, Ausgabestelle, Drucker)
#
# Jeder Schritt ist wiederholbar. Scheitert einer, startet systemd das Ganze
# nach einer Minute neu (meist: Aufbaufenster noch zu oder kein Profil).
set -eu
. /etc/prosit/knoten
export DEBIAN_FRONTEND=noninteractive
sagen() { echo "[prosit-erststart] $*"; }

# ------------------------------------------------------------ Paketquelle
if [ ! -e /etc/apt/sources.list.d/prosit-spiegel.list ]; then
	sagen "Paketquelle: Spiegel auf $PXE"
	echo "deb [trusted=yes] $PXE/repo ./" > /etc/apt/sources.list.d/prosit-spiegel.list
fi
# Ohne Internet bricht "apt-get update" an den Ubuntu-Quellen ab, und
# setup-station.sh mit ihm. Mit Internet bleiben sie, dann kommen auch
# Sicherheitsupdates.
if [ -e /etc/apt/sources.list.d/ubuntu.sources ] && ! wget -q -T 5 -t 1 -O /dev/null http://archive.ubuntu.com/ubuntu/; then
	sagen "Kein Internet: Ubuntu-Quellen ruhen (ubuntu.sources.offline)"
	mv /etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list.d/ubuntu.sources.offline
fi
apt-get update -qq

# ------------------------------------------------------------------ Snaps
# Reihenfolge aus snaps/liste: erst Basen und Inhaltsgeber, Chromium zuletzt.
if [ ! -x /snap/bin/chromium ]; then
	sagen "Chromium offline einspielen"
	TMP="$(mktemp -d)"
	wget -qO "$TMP/liste" "$PXE/snaps/liste"
	while read -r DATEI; do
		[ -n "$DATEI" ] || continue
		wget -qO "$TMP/$DATEI.assert" "$PXE/snaps/$DATEI.assert"
		wget -qO "$TMP/$DATEI.snap" "$PXE/snaps/$DATEI.snap"
		snap ack "$TMP/$DATEI.assert"
		snap install "$TMP/$DATEI.snap"
	done < "$TMP/liste"
	rm -rf "$TMP"
fi

# ----------------------------------------------------------------- Docker
case "$ROLLE" in
	kandidat|replikat)
		if ! command -v docker >/dev/null; then
			sagen "Docker für Rolle $ROLLE"
			apt-get install -y -qq --no-install-recommends docker-ce docker-ce-cli containerd.io docker-compose-plugin >/dev/null
			usermod -aG docker prosit
		fi
		;;
esac

# ---------------------------------------------------------------- Station
sagen "Station einrichten über $SETUP_URL"
SKRIPT="$(mktemp)"
wget -qO "$SKRIPT" "$SETUP_URL"
[ -s "$SKRIPT" ] || { sagen "Einrichtungsskript leer"; exit 1; }
KIOSK_USER=prosit bash "$SKRIPT"
rm -f "$SKRIPT"

mkdir -p /var/lib/prosit
touch /var/lib/prosit/erststart-fertig
sagen "Fertig."
