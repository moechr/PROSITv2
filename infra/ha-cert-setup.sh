#!/bin/sh
# Echtes Zertifikat für HA_DOMAIN besorgen/erneuern -- unabhängig von Caddys
# eigenem ACME-Client (Ebene 10, Redundanz -- siehe docs/architecture.md).
#
# Warum ein komplett anderes Werkzeug als Caddys eingebautes `dns hetzner`
# nötig ist: `caddy-dns/hetzner` v2 hat einen real bestätigten, offenen
# Upstream-Bug beim TXT-Record-Anlegen (`invalid character '<' looking for
# beginning of value`, github.com/caddy-dns/hetzner Issue #32) -- gefunden
# beim Aufsetzen der Demo-Instanz, bis auf reine Hetzner-API-Ebene
# durchgetestet (Token/Zone/Rechte alle einzeln per curl verifiziert, sauberes
# JSON). Der Fehler sitzt im Plugin selbst. Ein eigenes Caddy-Image mit
# diesem Plugin würde denselben, bereits dokumentierten Fehler reproduzieren.
#
# acme.sh ist eine komplett unabhängige Implementierung (eigener
# `dns_hetznercloud`-Hook) -- holt das Zertifikat für sich, Caddy lädt am Ende nur
# die fertigen Dateien (`tls fullchain.pem privkey.pem` in Caddyfile.ha,
# siehe Kommentar dort). Exakt dasselbe Prinzip, mit dem auch die Demo ihr
# Zertifikat bekommt (dort: DSMs eigener Zertifikatsmanager statt acme.sh) --
# Caddy verwaltet ACME für diese Domain gar nicht erst selbst.
#
# Läuft auf JEDEM der beiden Knoten unabhängig -- kein Synchronisieren
# zwischen A und B nötig: Beide beantragen ihr eigenes, gültiges Zertifikat
# für denselben Domainnamen bei Let's Encrypt; das Vertrauen kommt von der
# öffentlichen CA, nicht von einem geteilten privaten Schlüssel.
#
# Aufruf: sh infra/ha-cert-setup.sh
# (HA_DOMAIN, HA_CERT_DIR, HETZNER_API_TOKEN aus infra/.env.ha)
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
ENV_FILE="${ENV_FILE:-$REPO_DIR/infra/.env.ha}"
log() { echo "[ha-cert-setup] $(date -Iseconds) -- $*"; }

if [ ! -f "$ENV_FILE" ]; then
	echo "FEHLER: $ENV_FILE fehlt -- siehe infra/.env.ha.example." >&2
	exit 1
fi
# shellcheck disable=SC1090
. "$ENV_FILE"

: "${HA_DOMAIN:?HA_DOMAIN muss in infra/.env.ha gesetzt sein}"
: "${HETZNER_API_TOKEN:?HETZNER_API_TOKEN muss in infra/.env.ha gesetzt sein}"
CERT_DIR="${HA_CERT_DIR:-$REPO_DIR/infra/certs}"

log "installiere acme.sh (falls noch nicht vorhanden)"
if [ ! -x "$HOME/.acme.sh/acme.sh" ]; then
	curl -fsSL https://get.acme.sh | sh -s email="admin@${HA_DOMAIN#*.}" >/dev/null
fi
ACME="$HOME/.acme.sh/acme.sh"

log "beantrage/erneuere Zertifikat für $HA_DOMAIN per Hetzner-DNS-01"
# Hook heißt `dns_hetznercloud` (nicht `dns_hetzner`) und erwartet
# HETZNER_TOKEN in Großbuchstaben -- benannt nach der neuen Hetzner-Cloud-
# DNS-API, real erst beim Ausprobieren so vorgefunden (acme.sh v3.1.5).
export HETZNER_TOKEN="$HETZNER_API_TOKEN"
# Exit-Code 2 = "Zertifikat ist noch gültig, übersprungen" (acme.sh-eigene
# Konvention, kein Fehler) -- kommt bei jedem erneuten Lauf innerhalb der
# Gültigkeit vor (z. B. erneutes Ausführen dieses Skripts von Hand). `set -e`
# würde das sonst wie einen echten Fehlschlag behandeln und abbrechen, bevor
# --install-cert (der eigentliche Zweck bei einem erneuten Lauf) überhaupt
# drankommt.
"$ACME" --issue --dns dns_hetznercloud -d "$HA_DOMAIN" --server letsencrypt || {
	ISSUE_EXIT=$?
	if [ "$ISSUE_EXIT" != 2 ]; then
		log "FEHLER: acme.sh --issue schlug fehl (Exit-Code $ISSUE_EXIT)."
		exit "$ISSUE_EXIT"
	fi
	log 'Zertifikat war bereits gültig -- übersprungen, fahre mit --install-cert fort.'
}

# Existiert der Pfad schon als root-eigenes, leeres Verzeichnis (Docker legt
# einen fehlenden Bind-Mount-Pfad selbst als root an -- passiert hier
# routinemäßig, wenn caddy-a/caddy-b schon VOR diesem Skript per
# docker-compose.ha.yml gestartet wurden), gehört es sich selbst korrigieren
# statt an chmod zu scheitern ("Operation not permitted", real so
# aufgefallen).
if [ -d "$CERT_DIR" ] && [ ! -w "$CERT_DIR" ]; then
	sudo chown "$(id -un):$(id -gn)" "$CERT_DIR"
fi
mkdir -p "$CERT_DIR"
chmod 700 "$CERT_DIR"

# --install-cert statt nur --issue: acme.sh richtet damit gleich den
# Renewal-Hook ein (`--reloadcmd`), der nach jeder automatischen Erneuerung
# (der Cronjob steht seit dem Installer oben, läuft 2x täglich, erneuert
# selbst aber erst ab 60 Tagen Restlaufzeit) automatisch den passenden
# Caddy-Container neu lädt -- ohne diesen Hook läge nach 90 Tagen ein
# erneuertes Zertifikat auf der Platte, das Caddy erst nach einem manuellen
# Neustart überhaupt einliest.
#
# `--force` ist dabei der eigentliche Punkt: Die Caddyfile ändert sich bei
# einer Erneuerung nicht, und ein `caddy reload` mit unveränderter
# Konfiguration tut nichts -- auch die per `tls <datei>` geladenen
# Zertifikate liest Caddy dann NICHT neu ein. Ohne `--force` lief der Hook
# also durch, und Caddy lieferte weiter das alte Zertifikat bis zum Ablauf.
#
# Beide Container nacheinander statt "a, sonst b": Auf echter Hardware gibt
# es je Knoten nur einen (der andere Aufruf scheitert still), in der
# Einzelrechner-Übung laufen beide und teilen sich dasselbe HA_CERT_DIR.
"$ACME" --install-cert -d "$HA_DOMAIN" \
	--fullchain-file "$CERT_DIR/fullchain.pem" \
	--key-file "$CERT_DIR/privkey.pem" \
	--reloadcmd "cd '$REPO_DIR' && for c in caddy-a caddy-b; do docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha exec -T \$c caddy reload --force --config /etc/caddy/Caddyfile 2>/dev/null; done; true"

log ''
log '======================================================================'
log "Zertifikat liegt unter: $CERT_DIR/{fullchain.pem,privkey.pem}"
log ''
log 'Automatische Erneuerung ist eingerichtet (acme.sh-Cronjob, https://github.com/acmesh-official/acme.sh).'
log ''
log 'NOCH ZU TUN, EINMALIG VON HAND (siehe Kommentar in infra/Caddyfile.ha):'
log '    tls internal'
log '    ersetzen durch:'
log '    tls /certs/fullchain.pem /certs/privkey.pem'
log '(setzt HA_CERT_DIR in infra/.env.ha voraus, damit der obige Host-Pfad'
log " ($CERT_DIR) auch tatsächlich nach /certs im Container gemountet ist)"
log 'Danach: docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha up -d --force-recreate caddy-a caddy-b'
log '======================================================================'
