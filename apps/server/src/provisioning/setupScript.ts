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
apt-get install -y -qq --no-install-recommends cage curl python3 >/dev/null
# Chromium ist auf Ubuntu ein Snap. Nach einer PXE-Installation hat der
# Erststart ihn schon offline eingespielt (infra/pxe/erststart.sh) -- das
# Übergangspaket chromium-browser würde ihn sonst aus dem Store holen wollen,
# den es im Festnetz nicht gibt.
if [ ! -x /snap/bin/chromium ] && ! command -v chromium >/dev/null && ! command -v chromium-browser >/dev/null; then
	apt-get install -y -qq --no-install-recommends chromium >/dev/null || \\
		apt-get install -y -qq --no-install-recommends chromium-browser >/dev/null
fi
CHROMIUM="$(command -v chromium || command -v chromium-browser || echo /snap/bin/chromium)"

# --------------------------------------------------------------- Kiosk-Start
# Die Kiosk-Adresse trägt den Hostnamen mit (?geraet=...): Damit ordnet sich
# der Browser beim ersten Start selbst der richtigen Ausgabestelle zu, ohne
# dass jemand am Gerät etwas auswählt.
ZIEL="\${WEB}/?geraet=\${HOSTNAME_LOWER}"
# Sprache des Kiosks = Sprache des Systems (hands-on, 2026-09-12). Nachgemessen
# auf den Festservern: System auf de_DE.UTF-8, der Kiosk-Chromium lief trotzdem
# OHNE jede Spracheinstellung und meldete sich deshalb als en-US. Seit die App
# zweisprachig ist und sich vor der Anmeldung nach der Browsersprache richtet,
# hätte jedes Stationsdisplay die Anmeldung auf Englisch gezeigt. Nur zwei
# Buchstaben als Sprache ("de"); ein C.UTF-8 oder Unbekanntes wird Deutsch.
KIOSK_LANG="$(. /etc/default/locale 2>/dev/null; printf '%s' "\${LANG:-}")"
KIOSK_SPRACHE="\${KIOSK_LANG%%_*}"
case "\${KIOSK_SPRACHE}" in
	[a-z][a-z]) : ;;
	*) KIOSK_LANG="de_DE.UTF-8"; KIOSK_SPRACHE="de" ;;
esac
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
# Leeres Zeiger-Thema, siehe Abschnitt "Mauszeiger aus" weiter unten.
Environment=XCURSOR_THEME=prosit-leer
Environment=LANG=\${KIOSK_LANG}
# --no-first-run/--no-default-browser-check: Ohne die zeigt Chromium beim
# allerersten Start seine Erstlauf-Begruessung ueber der App -- am Fest
# stand auf beiden Stationsdisplays "In official builds this space will
# show the terms of service", statt der Ausgabestelle (2026-09-06 am
# Bildschirm gesehen). Auf einem Geraet ohne Tastatur, das niemand
# wegklicken soll, ist jede Browser-eigene Einblendung ein Ausfall.
# **Erst starten, wenn der Server antwortet** (echter Vorfall, 2026-12-11,
# erster Kaltstart des Clusters): Die Kioske auf den Knoten öffneten die
# Seite, bevor die VIP stand. Danach schickten sie bis zum Neustart von cage
# keine einzige Anfrage mehr -- auch keine Update-Prüfung, die sie hätte
# heilen können. Gewartet wird höchstens rund drei Minuten: Ist der Server
# dann noch weg, ist die zwischengespeicherte App ohne Netz immer noch besser
# als ein schwarzer Bildschirm. -k, weil es nur um "antwortet überhaupt"
# geht, nicht um das Zertifikat.
ExecStartPre=-/bin/sh -c 'i=0; while [ \\$\\$i -lt 60 ] && ! curl -fsk -o /dev/null --max-time 3 "\${SERVER}/health"; do i=\\$\\$((i+1)); sleep 2; done'
TimeoutStartSec=420
ExecStart=/usr/bin/cage -- \${CHROMIUM} --kiosk --noerrdialogs --disable-infobars --no-first-run --no-default-browser-check --lang=\${KIOSK_SPRACHE} --incognito=false --app=\${ZIEL}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

# Damit XDG_RUNTIME_DIR schon vor der ersten Anmeldung existiert.
loginctl enable-linger "\${KIOSK_USER}" || true
systemctl daemon-reload
systemctl enable prosit-kiosk.service >/dev/null

# ----------------------------------------------------------- Mauszeiger aus
# Ein Stationsdisplay wird per Finger bedient; ein Pfeil, der unbewegt mitten
# im Bild steht, stört nur (hands-on gemeldet, 2026-09-06). Den Zeiger über
# der Seite blendet die App selbst aus (Kiosk-Modus, siehe
# apps/web/src/lib/kiosk.svelte.ts) -- den, den cage vor der ersten Bewegung
# SELBST zeichnet, erreicht sie nicht.
#
# Warum ein eigenes, leeres Thema und nicht XCURSOR_SIZE=1: Auf einem
# schlanken Server ist oft gar kein Zeiger-Thema installiert (real so auf den
# beiden Festservern). cage zeichnet dann den fest eingebauten Ersatz-Zeiger
# von wlroots, und der lässt sich nicht verkleinern -- ein Versuch mit
# XCURSOR_SIZE=1 änderte am Bildschirm schlicht nichts. Ein Thema, dessen
# Zeiger ein einziges durchsichtiges Pixel ist, greift dagegen immer.
sagen "Mauszeiger ausblenden"
LEER=/usr/share/icons/prosit-leer
mkdir -p "\${LEER}/cursors"
# Xcursor-Format von Hand: Kopf, Inhaltsverzeichnis, je Nenngröße ein Bild aus
# einem durchsichtigen Pixel. Kein xcursorgen nötig -- das bräuchte ein ganzes
# X11-Werkzeugpaket auf einem Rechner, der kein X11 hat.
python3 - "\${LEER}/cursors/leer" <<'PY'
import struct, sys
groessen = [16, 24, 32, 48, 64]
bilder = [struct.pack('<9I', 36, 0xfffd0002, g, 1, 1, 1, 0, 0, 0) + struct.pack('<I', 0) for g in groessen]
kopf = struct.pack('<4sIII', b'Xcur', 16, 0x10000, len(groessen))
pos = 16 + 12 * len(groessen)
verzeichnis = b""
for g, bild in zip(groessen, bilder):
    verzeichnis += struct.pack('<III', 0xfffd0002, g, pos)
    pos += len(bild)
open(sys.argv[1], 'wb').write(kopf + verzeichnis + b"".join(bilder))
PY
printf '[Icon Theme]\\nName=PROSIT leer\\nComment=Unsichtbarer Mauszeiger fuer Stationsdisplays\\n' >"\${LEER}/index.theme"
for n in left_ptr default arrow top_left_arrow pointer hand1 hand2 text xterm watch wait progress \\
	left_ptr_watch crosshair cross grab grabbing fleur move all-scroll not-allowed help question_arrow \\
	col-resize row-resize n-resize s-resize e-resize w-resize ne-resize nw-resize se-resize sw-resize \\
	ew-resize ns-resize nesw-resize nwse-resize sb_h_double_arrow sb_v_double_arrow context-menu copy \\
	alias cell vertical-text zoom-in zoom-out; do
	ln -sf leer "\${LEER}/cursors/\${n}"
done
# cage 0.1.5 fragt womöglich gar nicht nach XCURSOR_THEME, sondern nach dem
# Thema "default". Das zeigt deshalb für den Kiosk-Benutzer auf dasselbe leere
# Thema -- nur für ihn, nicht systemweit. Ein schon vorhandenes eigenes
# default-Thema (etwa auf einem Desktop-System) bleibt unangetastet.
KIOSK_HOME="$(getent passwd "\${KIOSK_USER}" | cut -d: -f6)"
if [ -n "\${KIOSK_HOME}" ]; then
	mkdir -p "\${KIOSK_HOME}/.icons"
	if [ -e "\${KIOSK_HOME}/.icons/default" ] && [ ! -L "\${KIOSK_HOME}/.icons/default" ]; then
		sagen "Hinweis: \${KIOSK_HOME}/.icons/default existiert schon -- belassen."
	else
		ln -sfn "\${LEER}" "\${KIOSK_HOME}/.icons/default"
	fi
	chown -h "\${KIOSK_USER}": "\${KIOSK_HOME}/.icons" "\${KIOSK_HOME}/.icons/default" 2>/dev/null || true
fi

# ---------------------------------------------------- Phantom-Maus am Touch
# Das leere Thema allein reicht nicht (gemessen 2026-12-11 an den
# All-in-One-Geräten prosit-b/-c): Der eGalax-Touchcontroller meldet neben
# dem Touchscreen eine zweite Schnittstelle "<Name> UNKNOWN" an
# (hid-multitouch), die udev als MAUS einstuft. Damit hat der Sitzplatz einen
# Zeiger, cage gibt ihn an Chromium weiter, und Chromium zeichnet beim
# Betreten des Fensters seinen eigenen Pfeil -- aus seinem Snap, das
# XCURSOR_PATH selbst setzt und von unserem Thema nichts sieht. Per Finger
# bewegt sich dieser Pfeil nie, er bleibt mitten im Bild stehen.
#
# Ohne Maus-Gerät meldet cage keinen Zeiger, und dann gibt es keinen Pfeil,
# weder von cage noch von Chromium. Darum blendet libinput diese
# Schnittstellen aus. Eine echte, angesteckte Maus bleibt sichtbar und
# bekommt ihren Zeiger -- die heißt nie "... UNKNOWN".
sagen "Phantom-Maus des Touchcontrollers ausblenden"
cat >/etc/udev/rules.d/70-prosit-touch-ohne-maus.rules <<'EOF'
# PROSIT (setup-station.sh): hid-multitouch-Zusatzschnittstellen, die udev als
# Maus einstuft, ignorieren -- sonst steht ein Mauszeiger fest im Bild.
ACTION=="add|change", SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_MOUSE}=="1", ATTRS{name}=="* UNKNOWN", ENV{LIBINPUT_IGNORE_DEVICE}="1"
EOF
udevadm control --reload-rules || true
udevadm trigger --subsystem-match=input --action=change || true

# ------------------------------------------------------------ Bildschirm an
# Ein Stationsdisplay, das nach zehn Minuten schwarz wird, ist im Zelt ein
# Ausfall -- niemand kommt auf die Idee, eine Maus zu suchen.
mkdir -p /etc/systemd/logind.conf.d
printf '[Login]\\nHandleLidSwitch=ignore\\nIdleAction=ignore\\n' >/etc/systemd/logind.conf.d/prosit.conf

# ------------------------------------------------------------------- Uhrzeit
# Uhrzeit vom Festserver statt aus dem Internet. Ein Raspberry Pi hat keine
# batteriegepufferte Uhr und startet im Zelt ohne Internet mit falscher
# Zeit -- dann hält Chromium das HTTPS-Zertifikat für "noch nicht gültig"
# bzw. "abgelaufen", und die Station erreicht den Server nicht mehr. Die
# Internet-Zeitserver bleiben als Rückfall stehen. Voraussetzung: Auf dem
# Server läuft ein Zeitdienst (docs/handbuch-technik.md, "Komplett offline").
SERVER_HOST="$(printf '%s' "\${SERVER}" | sed -E 's#^[a-z]+://##; s#[:/].*$##')"
if [ -n "$(systemctl list-unit-files systemd-timesyncd.service --no-legend 2>/dev/null)" ]; then
	sagen "Uhrzeit vom Server \${SERVER_HOST} beziehen"
	mkdir -p /etc/systemd/timesyncd.conf.d
	printf '[Time]\\nNTP=%s\\n' "\${SERVER_HOST}" >/etc/systemd/timesyncd.conf.d/prosit.conf
	timedatectl set-ntp true 2>/dev/null || true
	systemctl restart systemd-timesyncd 2>/dev/null || true
else
	sagen "Hinweis: systemd-timesyncd fehlt -- Uhrzeit bitte selbst auf \${SERVER_HOST} stellen."
fi

# ------------------------------------------------------------------- Drucker
DRUCKER_ANZAHL="$(printf '%s' "$PROFIL" | python3 -c "import sys,json;print(len(json.load(sys.stdin).get('printers',[])))")"
if [ "\${AGENT}" = "True" ] || [ "\${AGENT}" = "true" ]; then
	sagen "Druck-Agent einrichten (\${DRUCKER_ANZAHL} Drucker)"

	# Der volle CUPS-Dienst, nicht nur cups-client: Ohne den Dienst gibt es
	# keine Warteschlange, an die \`lp\` drucken könnte, und ein USB-Drucker
	# bliebe unsichtbar (gemessen 2026-12-11 auf prosit-b: Epson TM-T70II
	# als /dev/usb/lp1 erkannt, aber kein lpstat, kein Drucker für den Agenten).
	apt-get install -y -qq --no-install-recommends cups cups-client nodejs npm >/dev/null

	# Netzwerkdrucker, die laut Profil selbst angelegt werden sollen. Ein
	# USB-Drucker ist hier nicht dabei: Seine Warteschlange legt der Abschnitt
	# "USB-Bondrucker" weiter unten an, unter einem Namen, den erst diese
	# Maschine kennt -- der Agent meldet ihn zurück, zugeordnet wird er dann in
	# der Verwaltung.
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

	# ------------------------------------------------------ USB-Bondrucker
	# CUPS legt für einen USB-Bondrucker von selbst KEINE Warteschlange an --
	# es gibt keinen Treiber, den es dafür auswählen könnte. Gebraucht wird
	# eine Roh-Warteschlange (-m raw): Der Agent schickt fertige ESC/POS-Bytes,
	# jeder Filter würde sie zerstören. Angelegt wird sie beim Start und
	# jedes Mal, wenn ein Drucker eingesteckt wird -- am Fest wird umgesteckt,
	# und ein Drucker, der erst nach dem Hochfahren Strom bekommt, ist normal.
	sagen "USB-Bondrucker automatisch als Roh-Warteschlange anlegen"
	cat >/usr/local/sbin/prosit-usb-drucker <<'SKRIPT'
#!/bin/sh
# PROSIT (setup-station.sh): legt für jeden USB-Drucker, den CUPS sieht und
# der noch keine Warteschlange hat, eine Roh-Warteschlange an. Name aus
# Hersteller, Modell und dem Ende der Seriennummer -- zwei gleiche Drucker
# an einem Gerät bleiben so unterscheidbar.
export LC_ALL=C
i=0
until lpstat -r 2>/dev/null | grep -q "is running"; do
	i=$((i + 1))
	[ "$i" -gt 30 ] && { echo "CUPS antwortet nicht" >&2; exit 1; }
	sleep 1
done
# Ein gerade eingesteckter Drucker braucht einen Moment, bis CUPS ihn sieht.
sleep 2
lpinfo --include-schemes usb -v 2>/dev/null | awk '$1 == "direct" && index($2, "usb://") == 1 { print $2 }' |
while read -r uri; do
	lpstat -v 2>/dev/null | grep -qF "$uri" && continue
	modell="$(printf '%s' "$uri" | sed -e 's#^usb://##' -e 's#?.*##' -e 's#%20#_#g' | tr -c 'A-Za-z0-9_-' '_')"
	serie="$(printf '%s' "$uri" | sed -n 's#.*[?&]serial=##p' | cut -d'&' -f1 | tr -cd 'A-Za-z0-9' | tail -c 6)"
	name="$modell"
	[ -n "$serie" ] && name="\${modell}_\${serie}"
	if lpadmin -p "$name" -E -v "$uri" -m raw 2>/dev/null; then
		echo "Warteschlange $name -> $uri"
	else
		echo "Warteschlange für $uri konnte nicht angelegt werden" >&2
	fi
done
SKRIPT
	chmod 755 /usr/local/sbin/prosit-usb-drucker

	cat >/etc/systemd/system/prosit-usb-drucker.service <<'EOF'
[Unit]
Description=PROSIT: USB-Bondrucker als Roh-Warteschlange anlegen
After=cups.service
Wants=cups.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/prosit-usb-drucker

[Install]
WantedBy=multi-user.target
EOF

	# Schnittstellenklasse 7/1 = Drucker. Startet den Dienst oben bei jedem
	# eingesteckten Drucker, ohne dass jemand am Gerät etwas tun muss.
	cat >/etc/udev/rules.d/71-prosit-usb-drucker.rules <<'EOF'
# PROSIT (setup-station.sh): eingesteckter USB-Drucker -> Roh-Warteschlange anlegen
ACTION=="add", SUBSYSTEM=="usb", ENV{DEVTYPE}=="usb_interface", ENV{INTERFACE}=="7/1/*", TAG+="systemd", ENV{SYSTEMD_WANTS}+="prosit-usb-drucker.service"
EOF
	systemctl daemon-reload
	systemctl enable --now cups.service >/dev/null 2>&1 || true
	systemctl enable prosit-usb-drucker.service >/dev/null
	udevadm control --reload-rules || true
	systemctl start prosit-usb-drucker.service || sagen "Hinweis: USB-Drucker konnten gerade nicht angelegt werden -- passiert beim nächsten Start bzw. Einstecken."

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
