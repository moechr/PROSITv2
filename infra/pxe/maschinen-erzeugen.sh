#!/bin/sh
# PROSIT -- Installationseinträge aus maschinen.conf erzeugen (siehe docs/pxe.md)
#
#   sudo /srv/prosit-pxe/maschinen-erzeugen.sh            # neue Einträge anlegen
#   sudo /srv/prosit-pxe/maschinen-erzeugen.sh --neu NAME  # NAME noch einmal installieren
#
# Für jede Zeile "MAC HOSTNAME ROLLE" entstehen:
#   http/maschinen/<mac>.cfg   GRUB-Eintrag, der die Installation startet
#   http/seed/<host>/          Autoinstall-Daten (user-data, meta-data, knoten)
#
# Eine schon installierte Maschine (<mac>.cfg.erledigt) bleibt unangetastet,
# bis sie ausdrücklich mit --neu freigegeben wird: Eine zweite Installation
# löscht die Platte, das darf nicht nebenbei beim Nachtragen einer anderen
# Maschine passieren.
set -eu

BASIS=/srv/prosit-pxe
. "$BASIS/pxe.env"
HTTP="$BASIS/http"
NEU=""
[ "${1:-}" = "--neu" ] && NEU="${2:?Hostname fehlt}"

mkdir -p "$HTTP/maschinen" "$HTTP/seed"
HASH="$(cat "$BASIS/zugang.hash")"
SCHLUESSEL="$(sed -n 's/^\(ssh-[a-z0-9-]* [A-Za-z0-9+\/=]*\).*/      - "\1"/p' "$BASIS/authorized_keys")"
URL="http://$PXE_IP:$PXE_PORT"

grep -v '^[[:space:]]*\(#\|$\)' "$BASIS/maschinen.conf" | while read -r MAC HOST ROLLE REST; do
	MAC="$(echo "$MAC" | tr 'A-F-' 'a-f:')"
	echo "$MAC" | grep -Eq '^[0-9a-f]{2}(:[0-9a-f]{2}){5}$' || { echo "Übersprungen, keine MAC: $MAC" >&2; continue; }
	echo "$HOST" | grep -Eq '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' || { echo "Übersprungen, kein gültiger Hostname: $HOST" >&2; continue; }
	case "$ROLLE" in kandidat|replikat|station) ;; *) echo "Übersprungen, unbekannte Rolle bei $HOST: $ROLLE" >&2; continue ;; esac

	CFG="$HTTP/maschinen/$MAC.cfg"
	if [ -e "$CFG.erledigt" ]; then
		[ "$NEU" = "$HOST" ] || continue
		rm -f "$CFG.erledigt"
	fi

	SEED="$HTTP/seed/$HOST"
	mkdir -p "$SEED"
	echo "instance-id: prosit-$HOST-$(date +%s)" > "$SEED/meta-data"
	: > "$SEED/vendor-data"
	cat > "$SEED/knoten" <<EOF
# Erzeugt von maschinen-erzeugen.sh -- gelesen von prosit-erststart
HOSTNAME=$HOST
ROLLE=$ROLLE
MAC=$MAC
PXE=$URL
HA_VIP=$HA_VIP
HA_DOMAIN=$HA_DOMAIN
SETUP_URL=https://$HA_DOMAIN/api/setup-station.sh
EOF
	cat > "$SEED/user-data" <<EOF
#cloud-config
autoinstall:
  version: 1
  interactive-sections: []
  refresh-installer:
    update: false
  locale: de_DE.UTF-8
  keyboard:
    layout: de
  timezone: Europe/Berlin
  # Im Festnetz gibt es kein Internet: Der Installer nimmt dann nur, was auf
  # dem ISO liegt. Alles Weitere kommt beim Erststart aus dem Spiegel auf
  # dem PXE-Server.
  apt:
    geoip: false
    fallback: offline-install
  identity:
    hostname: $HOST
    realname: PROSIT
    username: prosit
    password: "$HASH"
  ssh:
    install-server: true
    allow-pw: false
    authorized-keys:
$SCHLUESSEL
  storage:
    layout:
      name: lvm
      sizing-policy: all
      match:
        size: largest
  late-commands:
    - wget -qO /tmp/late.sh $URL/late.sh && sh /tmp/late.sh $URL $HOST $MAC
EOF

	cat > "$CFG" <<EOF
set timeout=5
menuentry 'PROSIT installieren: $HOST ($ROLLE) -- LOESCHT die Festplatte' {
	echo 'Lade Installer fuer $HOST ...'
	linux \$pxe/casper/vmlinuz ip=dhcp url=$URL/ubuntu.iso autoinstall 'ds=nocloud-net;s=$URL/seed/$HOST/' cloud-config-url=/dev/null ---
	initrd \$pxe/casper/initrd
}
EOF
	echo "Installation bereit: $HOST ($ROLLE) an $MAC"
done
