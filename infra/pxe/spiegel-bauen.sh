#!/bin/sh
# PROSIT -- Paket- und Snap-Spiegel für die Netzinstallation (siehe docs/pxe.md)
#
#   sudo http_proxy=... https_proxy=... sh infra/pxe/spiegel-bauen.sh /pfad/ubuntu-24.04.x-live-server-amd64.iso
#
# Braucht als Einziges im ganzen Ablauf Internet, und das nur einmal (und
# wieder, wenn die Pakete aufgefrischt werden sollen). Im Festnetz hat
# prosit-a keins; dann über das Notebook tunneln (tunnel-proxy.py).
#
# Was entsteht unter /srv/prosit-pxe/http:
#   ubuntu.iso, casper/   Installer (ISO, Kernel, Initrd)
#   repo/                 alle .deb, die eine frische Station über das ISO
#                         hinaus braucht, mit Abhängigkeiten -- als flache
#                         apt-Quelle
#   snaps/                Chromium samt Basen und Inhaltsgebern, mit
#                         Zusicherungen, aus dem snapd dieses Rechners
set -eu

ISO="${1:?Pfad zum Ubuntu-Server-ISO fehlt}"
BASIS=/srv/prosit-pxe
HTTP="$BASIS/http"
# Was setup-station.sh und erststart.sh per apt installieren. dnsmasq ist
# für den PXE-Server selbst, damit er sich auch offline neu aufsetzen lässt.
PAKETE="cage curl python3 cups-client nodejs npm docker-ce docker-ce-cli containerd.io docker-compose-plugin dnsmasq chrony"
# Reihenfolge = Installationsreihenfolge auf der Station.
SNAPS="snapd bare core22 core24 gtk-common-themes gnome-46-2404 mesa-2404 cups chromium"

sagen() { printf '\n==> %s\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo starten." >&2; exit 1; }
mkdir -p "$HTTP/casper" "$HTTP/repo" "$HTTP/snaps" "$BASIS/basis"

# -------------------------------------------------------------------- ISO
sagen "Installer aus $ISO"
[ "$(readlink -f "$ISO")" = "$HTTP/ubuntu.iso" ] || cp "$ISO" "$HTTP/ubuntu.iso"
MNT="$(mktemp -d)"
mount -o loop,ro "$HTTP/ubuntu.iso" "$MNT"
trap 'umount "$MNT" 2>/dev/null; rmdir "$MNT"' EXIT
cp "$MNT/casper/vmlinuz" "$MNT/casper/initrd" "$HTTP/casper/"
# Paketstand einer frischen Server-Installation: Gegen den rechnet apt aus,
# was eine Station zusätzlich braucht. Die oberste Schicht des Server-Images
# trägt die vollständige dpkg-Statusdatei.
unsquashfs -q -f -d "$BASIS/basis/fs" "$MNT/casper/ubuntu-server-minimal.ubuntu-server.squashfs" var/lib/dpkg/status
cp "$BASIS/basis/fs/var/lib/dpkg/status" "$BASIS/basis/status"
umount "$MNT"; rmdir "$MNT"; trap - EXIT

# ------------------------------------------------------------------- Pakete
sagen "Paketlisten auffrischen"
apt-get update -qq
# grub-pc-bin: GRUB für den Netzboot alter Geräte ohne UEFI (pxe-setup.sh).
apt-get install -y -qq dnsmasq grub-pc-bin >/dev/null

sagen "Pakete mit Abhängigkeiten laden"
mkdir -p "$HTTP/repo/partial"
apt-get install -y -qq --download-only --no-install-recommends \
	-o Dir::State::status="$BASIS/basis/status" \
	-o Dir::Cache::archives="$HTTP/repo" \
	$PAKETE
rm -rf "$HTTP/repo/partial" "$HTTP/repo/lock"
(cd "$HTTP/repo" && apt-ftparchive packages . > Packages && gzip -kf Packages)
echo "$(ls "$HTTP/repo"/*.deb | wc -l) Pakete, $(du -sh "$HTTP/repo" | cut -f1)"

# -------------------------------------------------------------------- Snaps
# Aus dem snapd dieses Rechners statt aus dem Store: Die Dateien liegen schon
# da, und die Zusicherungen auch. Spart gut 1 GB über die Leitung des Notebooks.
# Auf einem frisch installierten Rechner ist noch kein Snap da (real 2026-12-10,
# erstes Gerät vom Stick): dann einmal aus dem Store holen. Ohne das bricht die
# Schleife unten bei readlink still ab (set -e).
FEHLT=""
for NAME in $SNAPS; do [ -e "/snap/$NAME/current" ] || FEHLT="$FEHLT $NAME"; done
if [ -n "$FEHLT" ]; then
	sagen "Snaps installieren:$FEHLT"
	# shellcheck disable=SC2086
	snap install $FEHLT
fi

sagen "Snaps exportieren"
: > "$HTTP/snaps/liste"
for NAME in $SNAPS; do
	REV="$(readlink "/snap/$NAME/current")"
	DATEI="${NAME}_${REV}"
	cp "/var/lib/snapd/snaps/$DATEI.snap" "$HTTP/snaps/$DATEI.snap"
	SHA="$(python3 -c 'import base64,hashlib,sys;print(base64.urlsafe_b64encode(hashlib.sha3_384(open(sys.argv[1],"rb").read()).digest()).decode().rstrip("="))' "$HTTP/snaps/$DATEI.snap")"
	DECL="$(snap known snap-declaration snap-name="$NAME" series=16)"
	REVA="$(snap known snap-revision snap-sha3-384="$SHA")"
	PUB="$(echo "$DECL" | sed -n 's/^publisher-id: //p')"
	{
		for KEY in $(printf '%s\n%s\n' "$DECL" "$REVA" | sed -n 's/^sign-key-sha3-384: //p' | sort -u); do
			snap known account-key public-key-sha3-384="$KEY"; echo
		done
		snap known account account-id="$PUB"; echo
		echo "$DECL"; echo
		echo "$REVA"
	} > "$HTTP/snaps/$DATEI.assert"
	echo "$DATEI" >> "$HTTP/snaps/liste"
	echo "  $DATEI"
done

chmod -R a+rX "$HTTP"
sagen "Spiegel fertig: $(du -sh "$HTTP" | cut -f1)"
