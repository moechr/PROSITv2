#!/bin/sh
# PROSIT -- PXE-Server auf diesem Rechner einrichten (siehe docs/pxe.md)
#
#   sudo sh infra/pxe/pxe-setup.sh
#
# Voraussetzung: spiegel-bauen.sh ist einmal gelaufen (Installer, Pakete,
# Snaps, dnsmasq). Dieses Skript braucht kein Internet und ist wiederholbar;
# maschinen.conf, Zugangsdaten und Spiegel bleiben dabei erhalten.
set -eu

QUELLE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$QUELLE/../.." && pwd)"
BASIS=/srv/prosit-pxe
HTTP="$BASIS/http"
PXE_PORT=8088
NUTZER="${SUDO_USER:-prosit}"
HEIM="$(getent passwd "$NUTZER" | cut -d: -f6)"

sagen() { printf '\n==> %s\n' "$*"; }
fehler() { printf '\nAbbruch: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || fehler "Bitte mit sudo starten."
[ -s "$HTTP/casper/initrd" ] && [ -s "$HTTP/repo/Packages" ] || fehler "Erst spiegel-bauen.sh laufen lassen."
command -v dnsmasq >/dev/null || fehler "dnsmasq fehlt -- spiegel-bauen.sh installiert es."

# ------------------------------------------------------------------ Netz
IFACE="$(ip -o route get 10.10.10.1 | sed -n 's/.* dev \([^ ]*\).*/\1/p')"
# Die eigene, feste Adresse -- nicht die VIP: Die kann beim Failover zu
# einem Rechner wandern, der gar keinen PXE-Server hat.
PXE_IP="$(ip -o -4 addr show dev "$IFACE" | awk '{print $4}' | cut -d/ -f1 | grep -vx "$(sed -n 's/^HA_VIP=//p' "$REPO/infra/.env.ha")" | head -n 1)"
. "$REPO/infra/.env.ha"
sagen "Schnittstelle $IFACE, PXE-Adresse $PXE_IP, Server $HA_DOMAIN ($HA_VIP)"
cat > "$BASIS/pxe.env" <<EOF
PXE_IP=$PXE_IP
PXE_PORT=$PXE_PORT
HA_VIP=$HA_VIP
HA_DOMAIN=$HA_DOMAIN
EOF

# ------------------------------------------------------------ Bootloader
sagen "Bootloader (signierter shim + GRUB)"
mkdir -p "$BASIS/tftp/grub"
cp /usr/lib/shim/shimx64.efi.signed "$BASIS/tftp/shimx64.efi"
cp /usr/lib/grub/x86_64-efi-signed/grubnetx64.efi.signed "$BASIS/tftp/grubx64.efi"
# Alte Geräte ohne UEFI (BIOS-PXE, z. B. das Reservegerät, real 2026-12-10):
# GRUB für i386-pc mit seinen Modulen nach tftp/grub/i386-pc. core.0 lädt
# dort grub.cfg, und die liest dasselbe Menü wie bei UEFI.
if [ ! -d /usr/lib/grub/i386-pc ]; then
	apt-get install -y -qq grub-pc-bin >/dev/null 2>&1 || true
fi
if [ -d /usr/lib/grub/i386-pc ]; then
	grub-mknetdir --net-directory="$BASIS/tftp" --subdir=grub -d /usr/lib/grub/i386-pc >/dev/null
	# core.0 von grub-mknetdir sucht den TFTP-Server aus der DHCP-Antwort.
	# Bei Proxy-DHCP steht dort der Router, und GRUB landete nach dem
	# Timeout in grub rescue (real 2026-12-10, Intel UNDI PXE-2.1). Daher
	# selbst gebaut: Serveradresse fest im Präfix, die Module für Menü und
	# Installer gleich eingebaut, damit vor dem Menü nichts nachzuladen ist.
	grub-mkimage -O i386-pc-pxe -d /usr/lib/grub/i386-pc \
		-p "(tftp,$PXE_IP)/grub" -o "$BASIS/tftp/grub/i386-pc/core.0" \
		pxe tftp http net normal configfile linux echo test sleep minicmd gzio chain biosdisk part_gpt part_msdos
else
	printf '    Hinweis: grub-pc-bin fehlt, Netzboot nur für UEFI-Geräte.\n'
fi
sed -e "s/@PXE_IP@/$PXE_IP/g" -e "s/@PXE_PORT@/$PXE_PORT/g" "$QUELLE/grub.cfg" > "$BASIS/tftp/grub/grub.cfg"

# --------------------------------------------------------------- Zugang
# Ein Passwort für die Konsole, falls SSH einmal nicht geht. Steht nur hier,
# lesbar für root.
if [ ! -s "$BASIS/zugang.hash" ]; then
	sagen "Konsolen-Passwort für Benutzer prosit erzeugen ($BASIS/zugang)"
	PASSWORT="$(openssl rand -base64 12 | tr -d '/+=' | cut -c1-12)"
	printf 'Benutzer: prosit\nPasswort: %s\n' "$PASSWORT" > "$BASIS/zugang"
	openssl passwd -6 "$PASSWORT" > "$BASIS/zugang.hash"
	chmod 600 "$BASIS/zugang" "$BASIS/zugang.hash"
fi
# SSH: wer hier hereinkommt, kommt auch auf die Stationen; dazu dieser Rechner
# selbst (für die Cluster-Pflege von prosit-a aus).
cat "$HEIM/.ssh/authorized_keys" "$HEIM"/.ssh/id_*.pub 2>/dev/null | grep '^ssh-' | sort -u > "$BASIS/authorized_keys"
[ -s "$BASIS/authorized_keys" ] || fehler "Kein SSH-Schlüssel in $HEIM/.ssh gefunden."

# --------------------------------------------------------------- Dateien
cp "$QUELLE/late.sh" "$QUELLE/erststart.sh" "$QUELLE/prosit-erststart.service" "$HTTP/"
install -m 755 "$QUELLE/maschinen-erzeugen.sh" "$BASIS/maschinen-erzeugen.sh"
install -m 755 "$QUELLE/pxe-http.py" "$BASIS/pxe-http.py"
[ -e "$BASIS/maschinen.conf" ] || cp "$QUELLE/maschinen.conf.example" "$BASIS/maschinen.conf"

id prosit-pxe >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin prosit-pxe
mkdir -p "$HTTP/maschinen" "$HTTP/seed"
chown -R prosit-pxe: "$HTTP/maschinen"
chmod -R a+rX "$BASIS/tftp" "$HTTP"

# ---------------------------------------------------------------- Dienste
sagen "Dienste"
cat > /etc/systemd/system/prosit-pxe-http.service <<EOF
[Unit]
Description=PROSIT Netzboot (HTTP)
After=network-online.target
Wants=network-online.target

[Service]
User=prosit-pxe
Environment=PXE_PORT=$PXE_PORT
ExecStart=/usr/bin/python3 $BASIS/pxe-http.py
Restart=always

[Install]
WantedBy=multi-user.target
EOF
sed -e "s/@IFACE@/$IFACE/g" -e "s/@PXE_IP@/$PXE_IP/g" "$QUELLE/dnsmasq.conf" > /etc/dnsmasq.d/prosit-pxe.conf

if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then
	ufw allow in on "$IFACE" to any port 67,69,4011 proto udp >/dev/null
	ufw allow in on "$IFACE" to any port "$PXE_PORT" proto tcp >/dev/null
fi

systemctl daemon-reload
systemctl enable --now prosit-pxe-http.service >/dev/null
systemctl enable dnsmasq >/dev/null 2>&1
systemctl restart prosit-pxe-http.service dnsmasq

"$BASIS/maschinen-erzeugen.sh"

sagen "PXE-Server läuft. Geräte eintragen: $BASIS/maschinen.conf, dann $BASIS/maschinen-erzeugen.sh"
