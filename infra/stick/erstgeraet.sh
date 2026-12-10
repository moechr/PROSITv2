#!/bin/sh
# PROSIT -- erstes Gerät nach der Installation vom Stick einrichten
#
#   sudo sh /opt/prosit-stick/erstgeraet.sh
#
# Holt das Repo aus dem Bundle vom Stick nach /opt/prosit und legt das
# Ubuntu-ISO dorthin, wo spiegel-bauen.sh es erwartet. Braucht kein Internet
# und ist wiederholbar. Danach folgen die Schritte, die einmal Internet über
# das Notebook brauchen (siehe Ausgabe am Ende und docs/pxe.md).
set -eu

STICK=/opt/prosit-stick
REPO=/opt/prosit
BRANCH="$(cat "$STICK/branch" 2>/dev/null || echo feature/cluster)"
NUTZER="${SUDO_USER:-prosit}"
HEIM="$(getent passwd "$NUTZER" | cut -d: -f6)"

sagen() { printf '\n==> %s\n' "$*"; }
fehler() { printf '\nAbbruch: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || fehler "Bitte mit sudo starten."
command -v git >/dev/null || fehler "git fehlt. Ist das ein Ubuntu-Server-System?"
[ -s "$STICK/repo.bundle" ] || fehler "$STICK/repo.bundle fehlt. Wurde vom vorbereiteten Stick installiert?"

sagen "Repo nach $REPO (Branch $BRANCH)"
if [ -d "$REPO/.git" ]; then
	git -C "$REPO" fetch "$STICK/repo.bundle" "+refs/heads/*:refs/remotes/stick/*"
	echo "$REPO gibt es schon. Stand vom Stick liegt unter stick/$BRANCH, nichts überschrieben."
else
	git clone --branch "$BRANCH" "$STICK/repo.bundle" "$REPO"
	git -C "$REPO" remote set-url origin https://github.com/moechr/PROSITv2.git
fi
chown -R "$NUTZER:" "$REPO"
git config --system --add safe.directory "$REPO" 2>/dev/null || true

sagen "Ubuntu-ISO nach $HEIM"
for ISO in "$STICK"/ubuntu-*.iso; do
	[ -e "$ISO" ] || fehler "Kein Ubuntu-ISO in $STICK."
	ZIEL="$HEIM/$(basename "$ISO")"
	[ -s "$ZIEL" ] || install -o "$NUTZER" -m 644 "$ISO" "$ZIEL"
	echo "$ZIEL"
done

IP="$(ip -o -4 route get 10.10.10.1 2>/dev/null | sed -n 's/.* src \([^ ]*\).*/\1/p')"
cat <<EOF

Fertig. Dieses Gerät: $(hostname), Adresse ${IP:-unbekannt}.

Weiter wie bei prosit-a, jeweils mit Internet über das Notebook (docs/pxe.md,
Abschnitt "prosit-a einrichten"):

  Auf dem Notebook:   python infra/pxe/tunnel-proxy.py
                      ssh -R 3128:127.0.0.1:3128 prosit@${IP:-<adresse>}

  In dieser SSH-Sitzung:
    export http_proxy=http://127.0.0.1:3128 https_proxy=http://127.0.0.1:3128
    1. Docker:  curl -fsSL https://get.docker.com | sudo -E sh && sudo usermod -aG docker $NUTZER
    2. PROSIT-Server, bis der Cluster-Stack fertig ist der HA-Stack wie auf prosit-a
       (docs/handbuch-installation.md, Abschnitt 12):
         cp $REPO/infra/.env.ha.example $REPO/infra/.env.ha   und ausfüllen
         dabei HA_A_HTTPS_PORT=443: Stationen und Netzboot erwarten den Server ohne Port,
         und die Web-App bekommt den Port beim Bauen fest eingebaut.
         sudo -E sh $REPO/infra/ha-setup.sh
         sudo -E sh $REPO/infra/ha-cert-setup.sh
       NICHT server-setup.sh: Es wechselt auf die letzte Freigabe und verlässt den Branch.
       Ohne zweiten Server-Knoten kein ha-vrrp-setup.sh: die VIP (10.10.10.10)
       als zweite Adresse in netplan eintragen (docs/pxe.md, "Erstes Gerät vom Stick").
    3. Offline-Spiegel:  sudo -E sh $REPO/infra/pxe/spiegel-bauen.sh $HEIM/$(basename "$(ls "$STICK"/ubuntu-*.iso | head -n 1)")
    4. PXE-Server:       sudo sh $REPO/infra/pxe/pxe-setup.sh

Danach die beiden anderen Geräte per Netzboot installieren (docs/pxe.md, "Ablauf").
EOF
