#!/bin/sh
# PROSIT -- Zertifikat auf alle Kandidaten verteilen (docs/konzept-cluster.md,
# Abschnitt 5). Läuft auf dem Rechner, der es erneuert (heute prosit-a mit
# acme.sh), als normaler Benutzer; acme.sh ruft es nach jeder Erneuerung auf:
#
#   sh infra/cert-verteilen.sh
#
# Jeder Kandidat braucht DASSELBE Zertifikat, sonst sehen die Geräte nach
# einem Failover eine Warnung. Danach lädt Caddy auf jedem Knoten neu.
# Gehört in die Checkliste vor jedem Fest.
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/infra/.env.cluster"
QUELLE="$REPO/infra/certs"
[ -s "$QUELLE/fullchain.pem" ] && [ -s "$QUELLE/privkey.pem" ] || { echo "Kein Zertifikat in $QUELLE" >&2; exit 1; }
EIGENE="$(ip -o -4 addr show | awk '{split($4, a, "/"); print a[1]}')"
FEHLER=0

for e in $KANDIDATEN; do
	name="${e%%=*}"; ip="${e#*=}"
	if echo "$EIGENE" | grep -qx "$ip"; then
		sh "$REPO/infra/knoten.sh" exec -T caddy caddy reload --config /etc/caddy/Caddyfile --force >/dev/null 2>&1 \
			&& echo "$name: neu geladen" || echo "$name: Caddy läuft nicht (Zertifikat liegt bereit)"
		continue
	fi
	# Auf dem anderen Knoten liegt das Repo unter /opt/prosit oder ~/prosit.
	if tar -C "$QUELLE" -cf - fullchain.pem privkey.pem | ssh -o BatchMode=yes -o ConnectTimeout=8 "prosit@$ip" '
		set -e
		R=/opt/prosit; [ -d "$R/.git" ] || R="$HOME/prosit"
		mkdir -p "$R/infra/certs"; chmod 700 "$R/infra/certs"
		tar -xf - -C "$R/infra/certs"
		sh "$R/infra/knoten.sh" exec -T caddy caddy reload --config /etc/caddy/Caddyfile --force >/dev/null 2>&1 || true
		openssl x509 -noout -enddate -in "$R/infra/certs/fullchain.pem"'; then
		echo "$name: verteilt"
	else
		echo "$name: NICHT erreichbar" >&2
		FEHLER=1
	fi
done
exit $FEHLER
