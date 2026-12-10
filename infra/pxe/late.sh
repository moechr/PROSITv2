#!/bin/sh
# PROSIT -- letzter Schritt im Installer (Autoinstall late-commands)
#
#   sh late.sh <PXE-URL> <hostname> <mac>
#
# Läuft noch im Installer, das neue System liegt unter /target. Legt den
# Erststart an, meldet die Installation beim PXE-Server als erledigt und
# setzt die Platte in der UEFI-Reihenfolge vor den Netzboot (bei BIOS: das
# Boot-Kennzeichen im Schutz-MBR).
set -eu
PXE="$1"; HOST="$2"; MAC="$3"
T=/target

mkdir -p "$T/etc/prosit"
wget -qO "$T/etc/prosit/knoten" "$PXE/seed/$HOST/knoten"
. "$T/etc/prosit/knoten"

# Im Festnetz löst niemand den Namen auf; prosit-a macht es genauso.
echo "$HA_VIP $HA_DOMAIN" >> "$T/etc/hosts"

wget -qO "$T/usr/local/sbin/prosit-erststart" "$PXE/erststart.sh"
chmod 755 "$T/usr/local/sbin/prosit-erststart"
wget -qO "$T/etc/systemd/system/prosit-erststart.service" "$PXE/prosit-erststart.service"
ln -sf ../prosit-erststart.service "$T/etc/systemd/system/multi-user.target.wants/prosit-erststart.service"

# Platte vor Netzboot. Nur Beschleunigung: Auch ohne das bootet das Gerät
# richtig, weil der Installationseintrag gleich unten verschwindet und das
# GRUB-Menü dann von selbst zur Platte weiterreicht.
NUMMER="$(efibootmgr 2>/dev/null | sed -n 's/^Boot\([0-9A-Fa-f]\{4\}\)\*\{0,1\} ubuntu.*/\1/p' | head -n 1)"
if [ -n "$NUMMER" ]; then
	REST="$(efibootmgr | sed -n 's/^BootOrder: //p' | tr ',' '\n' | grep -v "^$NUMMER\$" | paste -sd, -)"
	efibootmgr -q -o "$NUMMER${REST:+,$REST}" || true
fi

# BIOS-Geräte: Ubuntu legt auch dort eine GPT-Platte an. Manche alte BIOS
# starten die nur, wenn im Schutz-MBR das Boot-Kennzeichen gesetzt ist, und
# melden sonst "Insert boot media", obwohl GRUB richtig installiert ist
# (prosit-c, real 2026-12-10). Das Kennzeichen stört kein anderes BIOS.
if [ ! -d /sys/firmware/efi ]; then
	QUELLE="$(findmnt -no SOURCE "$T/boot" 2>/dev/null || findmnt -no SOURCE "$T")"
	PLATTE="$(lsblk -no PKNAME "$QUELLE" 2>/dev/null | head -n 1)"
	if [ -n "$PLATTE" ] && command -v parted >/dev/null; then
		parted -s "/dev/$PLATTE" disk_set pmbr_boot on || true
	fi
fi

wget -qO /dev/null "$PXE/fertig/$MAC"
