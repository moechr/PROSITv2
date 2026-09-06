/**
 * Das Einrichtungsskript für eine Station, ausgeliefert vom Server selbst
 * (Ebene 11, Auto-Provisionierung).
 *
 * Warum der Server es ausliefert und es nicht einfach im Repository liegt:
 * Dann steckt **seine eigene Adresse schon darin** -- sie ist ja die, von der
 * das Skript geholt wurde. Auf der frischen Maschine bleibt damit genau eine
 * Zeile zu tippen, ohne IP-Abtippen:
 *
 *   curl -fsSL http://<server>:3000/setup-station.sh | sudo bash
 *
 * Für den unbeaufsichtigten Fall ruft die `user-data` (Ubuntu autoinstall)
 * bzw. der `firstrun`-Hook (Raspberry Pi Imager) genau diese Zeile auf.
 *
 * Zielsysteme sind **Ubuntu 24.04** und **Raspberry Pi OS Bookworm**. Auf
 * anderem bricht es kontrolliert ab, statt halb durchzulaufen und einen
 * Zustand zu hinterlassen, den niemand mehr auseinandernimmt.
 */
export function buildSetupScript(serverBase: string, webBase: string): string {
	return `#!/usr/bin/env bash
# PROSIT -- Station einrichten
#
# Erzeugt von: ${serverBase}/setup-station.sh
# Alles, was diese Maschine wird, steht in ihrem Geräteprofil auf dem Server.
# Erkannt wird sie an ihrem HOSTNAMEN.
set -euo pipefail

SERVER="${serverBase}"
WEB="${webBase}"
HOSTNAME_LOWER="$(hostname | tr '[:upper:]' '[:lower:]')"
KIOSK_USER="\${SUDO_USER:-\${KIOSK_USER:-}}"

sagen() { printf '\\n\\033[1m==> %s\\033[0m\\n' "$*"; }
fehler() { printf '\\n\\033[1;31mAbbruch: %s\\033[0m\\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fehler "Bitte mit sudo starten."
[ -n "$KIOSK_USER" ] || fehler "Kein Benutzer für die Anzeige gefunden. Mit 'sudo -u <benutzer>' starten oder KIOSK_USER setzen."

# ---------------------------------------------------------------- Plattform
# Bewusst eng: Ein Skript, das auf einer unbekannten Distribution "irgendwie"
# durchläuft, hinterlässt einen halb eingerichteten Rechner -- schlimmer als
# gar keiner, weil niemand weiß, was schon getan ist.
. /etc/os-release
case "\${ID}:\${VERSION_ID:-}" in
	ubuntu:24.04|debian:12|raspbian:12) : ;;
	*) fehler "Nicht unterstützt: \${PRETTY_NAME}. Erwartet: Ubuntu 24.04 oder Raspberry Pi OS / Debian 12." ;;
esac

sagen "Hostname: \${HOSTNAME_LOWER}"

# ------------------------------------------------------------------- Profil
# Ohne Profil hört das Skript hier auf -- und sagt genau, was zu tun ist. Auf
# einer frischen Kiste ohne Bildschirm ist diese Meldung alles, was man hat.
PROFIL="$(curl -fsS "\${SERVER}/provision/\${HOSTNAME_LOWER}" 2>/dev/null)" || {
	echo
	echo "Kein Profil abrufbar. Mögliche Gründe:"
	echo "  * Der Aufbaumodus ist nicht eingeschaltet (Verwaltung -> Geräte)."
	echo "  * Für den Hostnamen \\"\${HOSTNAME_LOWER}\\" ist kein Geräteprofil hinterlegt."
	echo "  * Der Server \${SERVER} ist von hier nicht erreichbar."
	exit 1
}

wert() { printf '%s' "$PROFIL" | python3 -c "import sys,json;d=json.load(sys.stdin);v=d.get('$1');print(v if v is not None else '')"; }

ROLLE="$(wert role)"
STATION_ID="$(wert stationId)"
STATION_NAME="$(wert stationName)"
AGENT="$(wert agentEnabled)"
# Die Anmeldung selbst holt sich der BROWSER beim allerersten Start (die
# Kiosk-Adresse trägt ?geraet=<hostname> mit) -- absichtlich kein Token in
# dieser Kommandozeile: Es stünde in der Prozessliste und im systemd-Unit,
# beides mehr Streuung, als ein Zugangs-Token verdient.
AUTO_LOGIN_NAME="$(printf '%s' "$PROFIL" | python3 -c "import sys,json;d=json.load(sys.stdin).get('autoLogin');print(d['name'] if d else '')")"

sagen "Profil: Rolle=\${ROLLE} Ausgabestelle=\${STATION_NAME:-–} Agent=\${AGENT} Anmeldung=\${AUTO_LOGIN_NAME:-keine (Aufbau am Gerät nötig)}"

# ------------------------------------------------------------------- Pakete
sagen "Pakete installieren"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
# cage: ein Wayland-Compositor, der genau EIN Fenster vollflächig zeigt.
# Bewusst statt eines vollen Desktops -- ein Stationsdisplay braucht keinen,
# und weniger Bewegliches heißt weniger, das sich beim nächsten Release ändert.
apt-get install -y -qq --no-install-recommends cage chromium curl python3 >/dev/null || \\
	apt-get install -y -qq --no-install-recommends cage chromium-browser curl python3 >/dev/null
CHROMIUM="$(command -v chromium || command -v chromium-browser)"

# --------------------------------------------------------------- Kiosk-Start
# Die Kiosk-Adresse trägt den Hostnamen mit (?geraet=...): Damit ordnet sich
# der Browser beim ersten Start selbst der richtigen Ausgabestelle zu, ohne
# dass jemand am Gerät etwas auswählt.
ZIEL="\${WEB}/?geraet=\${HOSTNAME_LOWER}"
sagen "Kiosk einrichten: \${ZIEL}"

cat >/etc/systemd/system/prosit-kiosk.service <<EOF
[Unit]
Description=PROSIT Kiosk
After=network-online.target systemd-user-sessions.service getty@tty1.service
Wants=network-online.target
# Um tty1 kann sich nur einer kümmern. Ohne das streiten getty und cage
# darum, und wer gewinnt, entscheidet der Zufall des Startzeitpunkts.
Conflicts=getty@tty1.service

[Service]
User=\${KIOSK_USER}
# **Ohne echte Anmeldesitzung kein Bildschirm** (echter Vorfall, 2026-09-06,
# beim Ausrollen auf die beiden Festserver): cage ist ein Wayland-Compositor
# und braucht direkten Zugriff auf Grafik- und Eingabegeräte. Den vergibt
# logind aber nur an eine SITZUNG auf einem Sitzplatz (seat0), nicht an einen
# beliebigen Systemdienst. Fehlten die vier Zeilen unten, startete cage,
# scheiterte mit "Could not open VT for client" / "Failed to start a DRM
# session", systemd startete es wieder, und \`systemctl is-active\` meldete
# dabei fröhlich "active" -- ein Dienst, der laut Statusanzeige läuft und
# trotzdem einen schwarzen Bildschirm hinterlässt.
#
# PAMName=login lässt systemd eine richtige Anmeldesitzung öffnen, TTYPath
# bindet sie an tty1, und StandardInput=tty-fail sorgt dafür, dass der Dienst
# ehrlich scheitert, wenn das Terminal nicht zu haben ist, statt halb zu
# laufen.
PAMName=login
TTYPath=/dev/tty1
StandardInput=tty-fail
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
# cage bringt seinen eigenen Sitzungsbus mit; ohne XDG_RUNTIME_DIR startet
# Wayland nicht.
Environment=XDG_RUNTIME_DIR=/run/user/\$(id -u "\${KIOSK_USER}")
# --no-first-run/--no-default-browser-check: Ohne die zeigt Chromium beim
# allerersten Start seine Erstlauf-Begruessung ueber der App -- am Fest
# stand auf beiden Stationsdisplays "In official builds this space will
# show the terms of service", statt der Ausgabestelle (2026-09-06 am
# Bildschirm gesehen). Auf einem Geraet ohne Tastatur, das niemand
# wegklicken soll, ist jede Browser-eigene Einblendung ein Ausfall.
ExecStart=/usr/bin/cage -- \${CHROMIUM} --kiosk --noerrdialogs --disable-infobars --no-first-run --no-default-browser-check --incognito=false --app=\${ZIEL}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

# Damit XDG_RUNTIME_DIR schon vor der ersten Anmeldung existiert.
loginctl enable-linger "\${KIOSK_USER}" || true
systemctl daemon-reload
systemctl enable prosit-kiosk.service >/dev/null

# ------------------------------------------------------------ Bildschirm an
# Ein Stationsdisplay, das nach zehn Minuten schwarz wird, ist im Zelt ein
# Ausfall -- niemand kommt auf die Idee, eine Maus zu suchen.
mkdir -p /etc/systemd/logind.conf.d
printf '[Login]\\nHandleLidSwitch=ignore\\nIdleAction=ignore\\n' >/etc/systemd/logind.conf.d/prosit.conf

# ------------------------------------------------------------------- Drucker
DRUCKER_ANZAHL="$(printf '%s' "$PROFIL" | python3 -c "import sys,json;print(len(json.load(sys.stdin).get('printers',[])))")"
if [ "\${AGENT}" = "True" ] || [ "\${AGENT}" = "true" ]; then
	sagen "Druck-Agent einrichten (\${DRUCKER_ANZAHL} Drucker)"

	apt-get install -y -qq --no-install-recommends cups-client nodejs npm >/dev/null

	# Netzwerkdrucker, die laut Profil selbst angelegt werden sollen. Ein
	# USB-Drucker ist hier bewusst nicht dabei: Den meldet CUPS selbst an,
	# unter einem Namen, den erst diese Maschine kennt -- der Agent meldet
	# ihn zurück, zugeordnet wird er dann in der Verwaltung.
	printf '%s' "$PROFIL" | python3 -c "
import sys, json, subprocess
for d in json.load(sys.stdin).get('printers', []):
    if not d.get('autoCreate'):
        continue
    ziel = d['target']
    if not ziel.startswith('os:'):
        continue
    name = ziel[3:]
    uri = 'socket://%s:%s' % (d.get('host') or '', d.get('port') or 9100)
    print('    Warteschlange %s -> %s' % (name, uri))
    # -m raw: Der Agent schickt fertige ESC/POS-Bytes; ein Filter würde sie
    # umformen und damit zerstören.
    subprocess.run(['lpadmin', '-p', name, '-E', '-v', uri, '-m', 'raw'], check=False)
"

	# Agent-Zugang holen -- ersetzt den Kopplungscode, den bisher jemand
	# von Hand eingetippt hat.
	ZUGANG="$(curl -fsS -X POST "\${SERVER}/provision/\${HOSTNAME_LOWER}/agent")" || fehler "Agent-Zugang konnte nicht ausgestellt werden."
	AGENT_ID="$(printf '%s' "$ZUGANG" | python3 -c "import sys,json;print(json.load(sys.stdin)['agentId'])")"
	AGENT_TOKEN="$(printf '%s' "$ZUGANG" | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")"

	install -d -m 700 -o "\${KIOSK_USER}" -g "\${KIOSK_USER}" "/home/\${KIOSK_USER}/.config/prosit-print-agent"
	# Nur Serveradresse und Zugang -- die Druckerzuordnung holt sich der Agent
	# beim Start vom Server (siehe apps/print-agent/src/cli.ts).
	printf '{"serverUrl":"%s","token":"%s","agentId":"%s","printers":[]}\\n' "\${SERVER}" "\${AGENT_TOKEN}" "\${AGENT_ID}" \\
		>"/home/\${KIOSK_USER}/.config/prosit-print-agent/config.json"
	chown "\${KIOSK_USER}:\${KIOSK_USER}" "/home/\${KIOSK_USER}/.config/prosit-print-agent/config.json"
	chmod 600 "/home/\${KIOSK_USER}/.config/prosit-print-agent/config.json"

	# Der Agent-Code selbst -- bislang musste er von Hand nach
	# /opt/prosit-print-agent kopiert werden, sonst blieb der Dienst unten
	# unangelegt (hands-on gefunden, 2026-09-01: "wird der Druckeragent auch
	# auf den Stationen selbst eingerichtet?"). Ausgeliefert vom selben
	# Server, der schon dieses Skript gebaut hat (siehe GET
	# /print-agent-bundle.tar.gz, routes/provisioning.ts) -- kein zweiter Ort,
	# an dem ein Stand veralten kann.
	sagen "Druck-Agent-Code holen und installieren"
	mkdir -p /opt/prosit-print-agent
	curl -fsSL "\${SERVER}/print-agent-bundle.tar.gz" | tar -xzf - -C /opt/prosit-print-agent \\
		|| fehler "Druck-Agent-Quelltext konnte nicht geholt werden (\${SERVER}/print-agent-bundle.tar.gz)."
	# Volles "npm ci", bewusst OHNE --omit=dev: tsx (der Interpreter, mit dem
	# der Dienst unten läuft) steht in package.json als devDependency --
	# dieselbe Falle wie im Server-Dockerfile (siehe dort), hier aber ohne
	# dessen Umweg über eine separate Build-Stage, weil direkt final
	# installiert wird.
	(cd /opt/prosit-print-agent && npm ci) || fehler "npm ci für den Druck-Agenten schlug fehl."
	chown -R "\${KIOSK_USER}:\${KIOSK_USER}" /opt/prosit-print-agent

	cat >/etc/systemd/system/prosit-print-agent.service <<EOF
[Unit]
Description=PROSIT Druck-Agent
After=network-online.target
Wants=network-online.target

[Service]
User=\${KIOSK_USER}
WorkingDirectory=/opt/prosit-print-agent
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
	systemctl daemon-reload
	systemctl enable prosit-print-agent.service >/dev/null
fi

sagen "Fertig. Nach dem Neustart: \${STATION_NAME:-Startseite}"
echo "    Neustart mit: sudo reboot"
`;
}
