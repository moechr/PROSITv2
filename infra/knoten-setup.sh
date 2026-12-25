#!/bin/sh
# PROSIT -- diesen Rechner als Cluster-Knoten einrichten (docs/konzept-cluster.md,
# Schritt 4). Auf jedem Knoten gleich, wiederholbar:
#
#   sudo sh infra/knoten-setup.sh
#
# Voraussetzung: infra/.env.cluster, auf allen Knoten dieselbe Datei
# (Mitglieder, VIP, Domain, Passwörter). Einmal anlegen, auf dem ersten Knoten:
#
#   sudo KANDIDATEN="prosit-a=10.10.10.11 prosit-b=10.10.10.12 prosit-c=10.10.10.13" \
#        sh infra/knoten-setup.sh --cluster-anlegen
#
# und dann auf die anderen Knoten kopieren (scp, nicht ins Git: Passwörter).
#
# Was es tut:
#   - Watchdog: softdog laden (auch nach Neustart), Gerät für Patroni freigeben
#   - chrony: Kandidaten sind gegenseitig Peers, mit Orphan-Modus für Feste
#     ohne Internet (Abschnitt 6); ersetzt systemd-timesyncd
#   - feste Adresse statt DHCP, damit der Knoten auch ohne Router startet
#   - automatische Ubuntu-Updates abschalten (sie starten Dienste neu)
#   - infra/.env.knoten schreiben (Name, Adresse, Schnittstelle, etcd-Listen)
#   - den Knoten-Stack als normaler Benutzer starten (infra/knoten.sh)
set -eu

REPO="$(cd "$(dirname "$0")/.." && pwd)"
NUTZER="${SUDO_USER:-prosit}"
CLUSTER="$REPO/infra/.env.cluster"
KNOTEN_ENV="$REPO/infra/.env.knoten"

sagen() { printf '\n==> %s\n' "$*"; }
fehler() { printf '\nAbbruch: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || fehler "Bitte mit sudo starten."

geheimnis() { openssl rand -base64 33 | tr -d '/+=\n' | cut -c1-32; }

# ---------------------------------------------------------- Cluster anlegen
if [ "${1:-}" = "--cluster-anlegen" ]; then
	[ -e "$CLUSTER" ] && fehler "$CLUSTER gibt es schon. Löschen nur, wenn der Cluster neu entsteht."
	: "${KANDIDATEN:?KANDIDATEN=\"name=ip name=ip name=ip\" angeben}"
	ALT="$REPO/infra/.env.ha"
	wert() { [ -f "$ALT" ] && sed -n "s/^$1=//p" "$ALT" | tail -n 1; }
	AUTH="$(wert AUTH_TOKEN_SECRET)"
	VIP="${HA_VIP:-$(wert HA_VIP)}"
	DOMAIN="${HA_DOMAIN:-$(wert HA_DOMAIN)}"
	[ -n "$VIP" ] && [ -n "$DOMAIN" ] || fehler "HA_VIP und HA_DOMAIN angeben (oder infra/.env.ha mit beiden)."
	umask 077
	cat > "$CLUSTER" <<KONF
# PROSIT -- Cluster-weite Einstellungen, auf ALLEN Knoten gleich.
# Enthält Passwörter: nicht ins Git, nur per scp verteilen.
KANDIDATEN="$KANDIDATEN"
REPLIKATE="${REPLIKATE:-}"
HA_VIP=$VIP
VIP_NETZMASKE=${VIP_NETZMASKE:-24}
HA_DOMAIN=$DOMAIN
# Aus infra/.env.ha übernommen, wenn da: Dann bleiben bestehende Anmeldungen
# auf den Geräten gültig.
AUTH_TOKEN_SECRET=${AUTH:-$(geheimnis)}
PG_SUPER_PASSWORD=$(geheimnis)
PG_REPL_PASSWORD=$(geheimnis)
PG_APP_PASSWORD=$(geheimnis)
HA_CERT_DIR=./certs
BACKUP_DIR=./backups
KONF
	chown "$NUTZER:" "$CLUSTER"
	sagen "$CLUSTER angelegt. Auf die anderen Knoten kopieren, dann dort: sudo sh infra/knoten-setup.sh"
	exit 0
fi

[ -s "$CLUSTER" ] || fehler "$CLUSTER fehlt (siehe Kopf dieses Skripts)."
# shellcheck disable=SC1090
. "$CLUSTER"

# ----------------------------------------------------------- dieser Knoten
NAME="$(hostname)"
adresse_von() { for e in $1; do [ "${e%%=*}" = "$2" ] && { echo "${e#*=}"; return; }; done; }
IP="$(adresse_von "$KANDIDATEN" "$NAME")"
ROLLE=kandidat
if [ -z "$IP" ]; then
	IP="$(adresse_von "${REPLIKATE:-}" "$NAME")"
	ROLLE=replikat
fi
[ -n "$IP" ] || fehler "$NAME steht weder in KANDIDATEN noch in REPLIKATE ($CLUSTER)."
IFACE="$(ip -o -4 addr show | awk -v ip="$IP" '{split($4, a, "/"); if (a[1] == ip) print $2}' | head -n 1)"
[ -n "$IFACE" ] || fehler "Die Adresse $IP liegt auf keiner Schnittstelle dieses Rechners."
sagen "$NAME: $ROLLE, $IP auf $IFACE"

ETCD_INITIAL_CLUSTER=""; ETCD_HOSTS=""; ETCD_ENDPOINTS=""; PEERS=""
for e in $KANDIDATEN; do
	n="${e%%=*}"; a="${e#*=}"
	ETCD_INITIAL_CLUSTER="${ETCD_INITIAL_CLUSTER:+$ETCD_INITIAL_CLUSTER,}$n=http://$a:2380"
	ETCD_HOSTS="${ETCD_HOSTS:+$ETCD_HOSTS,}$a:2379"
	ETCD_ENDPOINTS="${ETCD_ENDPOINTS:+$ETCD_ENDPOINTS,}http://$a:2379"
	[ "$a" != "$IP" ] && PEERS="$PEERS $a"
done

# ------------------------------------------------------ VIP nicht mehr fest
# Bisher stand die VIP auf dem ersten Gerät als zweite feste Adresse in
# netplan (docs/pxe.md). Ab jetzt setzt vip-manager sie, und nur auf dem
# Leader. Eine feste Adresse daneben hieße: zwei Rechner mit derselben IP.
for f in /etc/netplan/*.yaml; do
	# Nur echte Einträge zählen, nicht Kommentare (auf prosit-a erklärt ein
	# Kommentar die VIP, real 2026-12-11).
	vip_drin() { grep -v '^[[:space:]]*#' "$1" | grep -q "$HA_VIP/"; }
	[ -f "$f" ] && vip_drin "$f" || continue
	sagen "VIP $HA_VIP aus $f entfernen (Sicherung: $f.vor-cluster)"
	cp -p "$f" "$f.vor-cluster"
	sed -i -e "s#, *$HA_VIP/[0-9]*##" -e "s#$HA_VIP/[0-9]*, *##" -e "\#^[[:space:]]*- *$HA_VIP/[0-9]*[[:space:]]*\$#d" "$f"
	if vip_drin "$f" || ! netplan generate; then
		cp -p "$f.vor-cluster" "$f"
		fehler "Konnte die VIP nicht sauber aus $f entfernen -- bitte von Hand, dann erneut starten."
	fi
	netplan apply
done

# ----------------------------------------------------------- feste Adresse
# Mit DHCP hat ein Knoten nach einem Neustart kein Netz, solange der Router
# aus ist (Übung 2026-12-25). Nur, wenn netplan genau diese eine Datei mit DHCP
# hat -- alles andere hat jemand bewusst eingestellt.
N=/etc/netplan/50-cloud-init.yaml
GATEWAY="$(ip route | awk '/^default/ {print $3; exit}')"
if [ "$(ls /etc/netplan/*.yaml 2>/dev/null)" = "$N" ] && grep -q '^[[:space:]]*dhcp4: true' "$N" && [ -n "$GATEWAY" ]; then
	sagen "Feste Adresse $IP auf $IFACE (Sicherung: $N.vor-fest)"
	cp -p "$N" "$N.vor-fest"
	# Sonst schreibt cloud-init die Datei beim nächsten Start wieder zurück.
	printf 'network: {config: disabled}\n' > /etc/cloud/cloud.cfg.d/99-netz-fest.cfg
	cat > "$N" <<NETZ
network:
  version: 2
  ethernets:
    $IFACE:
      dhcp4: false
      addresses: [$IP/${VIP_NETZMASKE:-24}]
      routes: [{to: default, via: $GATEWAY}]
      nameservers: {addresses: [$GATEWAY]}
NETZ
	chmod 600 "$N"
	if ! netplan generate; then
		cp -p "$N.vor-fest" "$N"
		fehler "Feste Adresse ließ sich nicht einstellen, alte Einstellung ist wieder da."
	fi
	netplan apply
fi

# ---------------------------------------------------- automatische Updates
# unattended-upgrades läuft täglich zu einer zufälligen Zeit und startet danach
# Dienste neu: am 2026-12-25 mitten im Betrieb CUPS, containerd und den
# Druck-Agenten. Updates deshalb nur von Hand (docs/handbuch-technik.md).
sagen "Automatische Updates abschalten"
printf '%s\n' '// PROSIT: Updates nur von Hand, siehe docs/handbuch-technik.md' \
	'APT::Periodic::Unattended-Upgrade "0";' > /etc/apt/apt.conf.d/99-prosit-keine-auto-updates
systemctl disable --now apt-daily-upgrade.timer unattended-upgrades.service >/dev/null 2>&1 || true

# ---------------------------------------------------------------- Watchdog
sagen "Watchdog (softdog)"
# NICHT über /etc/modules-load.d: Ubuntu sperrt softdog in
# /lib/modprobe.d/blacklist_linux_*.conf, und systemd-modules-load hält sich
# an diese Sperre ("Module 'softdog' is deny-listed"). Echter Vorfall
# 2026-12-11: Nach dem Einschalten fehlte /dev/watchdog, Docker verweigerte
# den Start des Patroni-Containers ("error gathering device information"),
# und der Verbund lief auf einem Knoten ohne Reserve. Ein ausdrückliches
# `modprobe softdog` übergeht die Sperre -- deshalb ein eigener Dienst, der
# das VOR Docker erledigt.
rm -f /etc/modules-load.d/prosit-softdog.conf
cat > /etc/systemd/system/prosit-softdog.service <<'DIENST'
[Unit]
Description=PROSIT: softdog laden (Watchdog für Patroni)
After=systemd-udevd.service systemd-udev-trigger.service
Before=docker.service

[Service]
Type=oneshot
ExecStart=/sbin/modprobe softdog
# Die udev-Regel unten (OWNER 999) griff beim Laden nicht immer -- auf
# prosit-b gehörte das Gerät danach root. Patroni sieht es dann als nicht
# beschreibbar und läuft STILL ohne Watchdog. Deshalb hier nachstoßen.
ExecStartPost=-/usr/bin/udevadm trigger --subsystem-match=misc --action=change
ExecStartPost=-/usr/bin/udevadm settle
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target docker.service
DIENST
systemctl daemon-reload
systemctl enable --now prosit-softdog.service
# UID 999 ist postgres im Patroni-Image (postgres:17). Nur dieser Prozess
# soll den Watchdog halten.
cat > /etc/udev/rules.d/60-prosit-watchdog.rules <<'REGEL'
KERNEL=="watchdog", OWNER="999", MODE="0600"
REGEL
udevadm control --reload
udevadm trigger --subsystem-match=misc --action=change || true
ls -l /dev/watchdog

# ------------------------------------------------------------------ chrony
sagen "Uhrzeit: chrony mit den Kandidaten als Peers"
if ! command -v chronyd >/dev/null; then
	# Geräte, die beim Erststart kein Internet hatten, haben nur den
	# PXE-Spiegel als Quelle (erststart.sh parkt ubuntu.sources). Dann für
	# diesen einen Schritt die Ubuntu-Quellen dazunehmen.
	if ! DEBIAN_FRONTEND=noninteractive apt-get install -y -qq chrony >/dev/null 2>&1; then
		Q=/etc/apt/sources.list.d/ubuntu.sources
		[ -f "$Q.offline" ] && [ ! -f "$Q" ] && cp "$Q.offline" "$Q" && GEPARKT=1
		apt-get update -qq
		DEBIAN_FRONTEND=noninteractive apt-get install -y -qq chrony >/dev/null
		[ "${GEPARKT:-}" = 1 ] && rm -f "$Q" && apt-get update -qq
	fi
fi
mkdir -p /etc/chrony/conf.d
{
	echo "# PROSIT-Cluster (infra/knoten-setup.sh), docs/konzept-cluster.md Abschnitt 6"
	if [ "$ROLLE" = kandidat ]; then
		for p in $PEERS; do echo "peer $p iburst"; done
		# Ohne Internet einigen sich die Kandidaten auf eine gemeinsame Zeit,
		# statt dass jeder seiner eigenen Uhr folgt.
		echo "local stratum 10 orphan"
		echo "allow ${IP%.*}.0/24"
	else
		for e in $KANDIDATEN; do echo "server ${e#*=} iburst"; done
	fi
} > /etc/chrony/conf.d/prosit.conf
systemctl enable --now chrony >/dev/null 2>&1 || true
systemctl restart chrony

# ----------------------------------------------------------- .env.knoten
sagen "infra/.env.knoten"
umask 077
{
	cat "$CLUSTER"
	echo
	echo "# --- dieser Knoten (knoten-setup.sh, $(date +%F)) ---"
	echo "KNOTEN_NAME=$NAME"
	echo "KNOTEN_IP=$IP"
	echo "COMPOSE_PROFILES=$ROLLE"
	[ "$ROLLE" = replikat ] && echo "NOFAILOVER=true"
	echo "VIP_SCHNITTSTELLE=$IFACE"
	echo "ETCD_INITIAL_CLUSTER=$ETCD_INITIAL_CLUSTER"
	echo "ETCD_HOSTS=$ETCD_HOSTS"
	echo "ETCD_ENDPOINTS=$ETCD_ENDPOINTS"
} > "$KNOTEN_ENV"
chown "$NUTZER:" "$KNOTEN_ENV"
mkdir -p "$REPO/infra/certs" "$REPO/infra/backups"
chown "$NUTZER:" "$REPO/infra/certs" "$REPO/infra/backups"
chmod 700 "$REPO/infra/certs"

if [ "$ROLLE" = kandidat ] && [ ! -s "$REPO/infra/certs/fullchain.pem" ]; then
	sagen "Noch kein Zertifikat in infra/certs -- Caddy startet erst danach (infra/cert-verteilen.sh)."
fi

sagen "Knoten-Stack starten"
sudo -u "$NUTZER" sh "$REPO/infra/knoten.sh" up -d --build

sagen "Fertig. Stand: sh infra/knoten.sh exec patroni patronictl -c /tmp/patroni.yml list"
