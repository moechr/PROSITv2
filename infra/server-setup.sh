#!/bin/sh
# Richtet einen Festserver von Grund auf ein (Einzelserver, docker-compose.fest.yml).
# Gegenstück zu setup-station.sh, das der Server für die Stationen ausliefert.
#
# Voraussetzung: Ubuntu 24.04 oder Debian 12, Internet (nur für die
# Einrichtung), das Repo ist schon geklont:
#
#   sudo apt-get install -y git
#   sudo git clone https://github.com/moechr/PROSITv2.git /opt/prosit
#   sudo sh /opt/prosit/infra/server-setup.sh
#
# Was es tut, Schritt für Schritt (jeder Schritt ist wiederholbar, das Skript
# darf also nach einem Abbruch einfach erneut laufen):
#   1. Docker, chrony (Zeitserver für die Stationen) und openssl installieren
#   2. auf die neueste freigegebene Version wechseln (Git-Tag), siehe update.sh
#   3. infra/.env.fest anlegen: Adresse und Zertifikatsart abfragen,
#      Geheimnisse erzeugen -- eine schon vorhandene Datei bleibt unangetastet
#   4. chrony als Zeitquelle fürs LAN einrichten, auf Wunsch dnsmasq für den Namen
#   5. Stack bauen und starten; der Server legt das Datenbankschema selbst an
#   6. warten, bis /health antwortet, und die nächsten Schritte ausgeben
#
# Anleitung drumherum: docs/handbuch-installation.md
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
ENV_FILE="$REPO_DIR/infra/.env.fest"
COMPOSE_FILE="$REPO_DIR/infra/docker-compose.fest.yml"

# Einzelnen Wert aus der .env lesen, statt sie per `.` auszuführen: Ein Wert
# mit Leerzeichen (FEST_TLS=/certs/fullchain.pem /certs/privkey.pem) wäre für
# die Shell sonst ein Befehl.
wert() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1 | sed 's/^"\(.*\)"$/\1/'; }
log() { echo "[server-setup] $*"; }
fehler() { echo "[server-setup] FEHLER: $*" >&2; exit 1; }
frage() {
	# frage "Text" "Vorgabe" -> Antwort auf stdout; liest vom Terminal, auch
	# wenn das Skript per Pipe gestartet wurde.
	printf '%s [%s]: ' "$1" "$2" >/dev/tty
	read -r antwort </dev/tty || antwort=""
	echo "${antwort:-$2}"
}

[ "$(id -u)" -eq 0 ] || fehler "bitte mit sudo starten: sudo sh $0"
. /etc/os-release 2>/dev/null || true
case "${ID:-}" in
	ubuntu | debian | raspbian) ;;
	*) fehler "nur für Ubuntu/Debian gebaut (gefunden: ${ID:-unbekannt}). Von Hand: siehe docs/handbuch-installation.md." ;;
esac

# ── 1. Pakete ────────────────────────────────────────────────────────────────
log "1/6 Pakete"
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl git openssl chrony >/dev/null
if ! docker compose version >/dev/null 2>&1; then
	# Das offizielle Installationsskript von Docker -- die Distributionspakete
	# bringen auf Debian 12 nur das alte docker-compose v1 mit.
	log "    installiere Docker (get.docker.com)"
	curl -fsSL https://get.docker.com | sh >/dev/null
fi
systemctl enable --now docker >/dev/null 2>&1 || true

# ── 2. Version ───────────────────────────────────────────────────────────────
log "2/6 Version"
cd "$REPO_DIR"
git config --global --add safe.directory "$REPO_DIR" 2>/dev/null || true
git fetch --tags --quiet origin
VERSION="${1:-$(git tag --list 'v*' --sort=-v:refname | head -n1)}"
if [ -n "$VERSION" ]; then
	git -c advice.detachedHead=false checkout --quiet "$VERSION"
	log "    Version $VERSION"
else
	log "    noch keine freigegebene Version (kein Git-Tag v*) -- bleibe auf $(git rev-parse --abbrev-ref HEAD)"
fi

# ── 3. Konfiguration ─────────────────────────────────────────────────────────
log "3/6 Konfiguration"
LAN_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
if [ -f "$ENV_FILE" ]; then
	log "    $ENV_FILE existiert schon, bleibt wie sie ist"
else
	echo >/dev/tty
	echo "Unter welcher Adresse sollen Handys und Stationen den Server erreichen?" >/dev/tty
	echo "Ein Name (z. B. prosit.meinverein.de) oder die feste LAN-IP dieses Rechners." >/dev/tty
	ADRESSE="$(frage "Adresse" "${LAN_IP:-192.168.178.50}")"
	echo >/dev/tty
	echo "Zertifikat:" >/dev/tty
	echo "  1 = eigenes (geht ohne Internet; jedes Gerät zeigt einmal eine Warnung)" >/dev/tty
	echo "  2 = echtes Zertifikat für den Namen (Dateien liegen in infra/certs/)" >/dev/tty
	TLS_WAHL="$(frage "Auswahl" "1")"
	if [ "$TLS_WAHL" = "2" ]; then TLS="/certs/fullchain.pem /certs/privkey.pem"; else TLS="internal"; fi

	sed -e "s|^FEST_ADRESSE=.*|FEST_ADRESSE=$ADRESSE|" \
		-e "s|^FEST_TLS=.*|FEST_TLS=\"$TLS\"|" \
		-e "s|^AUTH_TOKEN_SECRET=.*|AUTH_TOKEN_SECRET=$(openssl rand -base64 32)|" \
		-e "s|^FEST_POSTGRES_PASSWORD=.*|FEST_POSTGRES_PASSWORD=$(openssl rand -hex 16)|" \
		"$REPO_DIR/infra/.env.fest.example" >"$ENV_FILE"
	chmod 600 "$ENV_FILE"
	log "    $ENV_FILE angelegt (enthält Geheimnisse, nur für root lesbar)"
fi
FEST_ADRESSE="$(wert FEST_ADRESSE)"
FEST_TLS="$(wert FEST_TLS)"
FEST_CERT_DIR="$(wert FEST_CERT_DIR)"
FEST_API_PORT="$(wert FEST_API_PORT)"
FEST_HTTPS_PORT="$(wert FEST_HTTPS_PORT)"
[ -n "$FEST_ADRESSE" ] || fehler "FEST_ADRESSE fehlt in $ENV_FILE"
case "$FEST_TLS" in
	/certs/*)
		CERT_DIR="${FEST_CERT_DIR:-./certs}"
		case "$CERT_DIR" in /*) ;; *) CERT_DIR="$REPO_DIR/infra/${CERT_DIR#./}" ;; esac
		[ -f "$CERT_DIR/fullchain.pem" ] && [ -f "$CERT_DIR/privkey.pem" ] ||
			fehler "echtes Zertifikat gewählt, aber $CERT_DIR/fullchain.pem bzw. privkey.pem fehlt. Erst hinlegen (siehe Handbuch, Abschnitt Zertifikat), dann erneut starten."
		;;
esac

# ── 4. Uhrzeit und Namensauflösung ──────────────────────────────────────────
log "4/6 Zeitserver und Namensauflösung"
# Stationen ohne Pufferbatterie (Raspberry Pi) holen ihre Zeit von hier
# (setup-station.sh stellt sie um). Ohne Internet muss dieser Rechner trotzdem
# antworten -- "local stratum" erlaubt genau das.
mkdir -p /etc/chrony/conf.d
cat >/etc/chrony/conf.d/prosit.conf <<'EOF'
# Von infra/server-setup.sh angelegt: Zeitquelle für die Geräte im Fest-WLAN.
allow 10.0.0.0/8
allow 172.16.0.0/12
allow 192.168.0.0/16
local stratum 10
EOF
systemctl restart chrony 2>/dev/null || systemctl restart chronyd 2>/dev/null || true

if echo "$FEST_ADRESSE" | grep -q '[a-zA-Z]'; then
	echo >/dev/tty
	echo "Ohne Internet kennt im Fest-WLAN niemand den Namen $FEST_ADRESSE." >/dev/tty
	echo "Dieser Rechner kann ihn selbst auflösen (dnsmasq); im Router wird er dann als DNS-Server eingetragen." >/dev/tty
	if [ "$(frage "dnsmasq einrichten? (j/n)" "j")" = "j" ]; then
		[ -n "$LAN_IP" ] || fehler "LAN-IP nicht ermittelbar"
		apt-get install -y -qq --no-install-recommends dnsmasq >/dev/null
		cat >/etc/dnsmasq.d/prosit.conf <<EOF
# Von infra/server-setup.sh angelegt.
# Nur auf der LAN-Adresse lauschen: systemd-resolved belegt 127.0.0.53 schon.
listen-address=$LAN_IP
bind-interfaces
address=/$FEST_ADRESSE/$LAN_IP
EOF
		systemctl restart dnsmasq
		log "    dnsmasq: $FEST_ADRESSE -> $LAN_IP. Im Router $LAN_IP als DNS-Server fürs Fest-WLAN eintragen."
	fi
fi

# ── 5. Starten ───────────────────────────────────────────────────────────────
log "5/6 Bauen und starten (dauert beim ersten Mal einige Minuten)"
GIT_SHA="$(git describe --tags --always)"
export GIT_SHA
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" up -d --build --remove-orphans

# ── 6. Prüfen ────────────────────────────────────────────────────────────────
log "6/6 Warte auf den Server"
i=0
until curl -fsS "http://127.0.0.1:${FEST_API_PORT:-3000}/health" >/dev/null 2>&1; do
	i=$((i + 1))
	[ "$i" -lt 90 ] || fehler "Server antwortet nach 3 Minuten nicht. Log: docker compose -f infra/docker-compose.fest.yml --env-file infra/.env.fest logs server"
	sleep 2
done

PORT_ANHANG=""
[ "${FEST_HTTPS_PORT:-443}" = "443" ] || PORT_ANHANG=":$FEST_HTTPS_PORT"
cat <<EOF

PROSIT läuft: https://$FEST_ADRESSE$PORT_ANHANG   (Stand $GIT_SHA)

Nächste Schritte (docs/handbuch-installation.md):
  - Fest einspielen: mit der Zentrale ein Profil von der Werkbank ausrollen
    (Systemadresse http://${LAN_IP:-<lan-ip>}:${FEST_API_PORT:-3000}),
    oder zum Ausprobieren Demodaten:
    docker compose -f infra/docker-compose.fest.yml --env-file infra/.env.fest exec server npm run seed
  - Stationen: in der Verwaltung → Geräte das Aufbaufenster öffnen, dann je Station
    curl -fsSL http://${LAN_IP:-<lan-ip>}:${FEST_API_PORT:-3000}/setup-station.sh | sudo bash
EOF
if [ "$FEST_TLS" = "internal" ]; then
	cat <<EOF
  - Eigenes Zertifikat: Die Stammzertifizierungsstelle für die Geräte liegt nach dem
    ersten Aufruf der Seite unter
    docker compose -f infra/docker-compose.fest.yml --env-file infra/.env.fest exec caddy cat /data/caddy/pki/authorities/local/root.crt
EOF
fi
