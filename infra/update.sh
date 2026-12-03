#!/bin/sh
# Aktualisiert einen Festserver auf eine freigegebene Version.
#
#   sudo sh infra/update.sh            # neueste Version (höchster Git-Tag v*)
#   sudo sh infra/update.sh v2027.1    # genau diese Version
#   sudo sh infra/update.sh master     # Entwicklungsstand -- nicht vor einem Fest
#
# Erkennt selbst, was auf diesem Rechner läuft:
#   - infra/.env.fest -> Einzelserver (docker-compose.fest.yml)
#   - infra/.env.ha   -> ein Knoten des HA-Paars (docker-compose.ha.yml),
#                        aktualisiert NUR diesen Knoten, siehe unten
#
# Migrationen muss niemand mehr anstoßen: Der Server wendet sie beim Start
# selbst an (apps/server/src/migrations.ts) -- auf dem Standby überspringt er
# sie, das Schema kommt dort über die Replikation.
#
# Endgeräte brauchen nichts: Die App holt sich den neuen Stand selbst, sobald
# niemand mitten in einer Eingabe ist (docs/handbuch-technik.md, "App aktualisieren").
#
# Bricht ein Schritt ab, steht der alte Stand weiter (set -e), und der Aufruf
# lässt sich einfach wiederholen. Zurück auf die vorige Version: dasselbe
# Skript mit deren Tag -- solange die neuere keine Migration mitgebracht hat,
# die der alte Code nicht verträgt (Migrationen sind bisher immer additiv).
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$REPO_DIR"
log() { echo "[update] $(date +%H:%M:%S) $*"; }
fehler() { echo "[update] FEHLER: $*" >&2; exit 1; }

if [ -f infra/.env.fest ]; then
	MODUS=fest
	ENV_FILE=infra/.env.fest
	COMPOSE_FILE=infra/docker-compose.fest.yml
elif [ -f infra/.env.ha ]; then
	MODUS=ha
	ENV_FILE=infra/.env.ha
	COMPOSE_FILE=infra/docker-compose.ha.yml
	[ -f /etc/prosit-ha.env ] && . /etc/prosit-ha.env
	: "${HA_LOCAL_SUFFIX:?HA_LOCAL_SUFFIX unbekannt (/etc/prosit-ha.env fehlt, siehe ha-vrrp-setup.sh)}"
else
	fehler "weder infra/.env.fest noch infra/.env.ha gefunden -- ist das ein Festserver? Einrichten: infra/server-setup.sh"
fi
# Einzelnen Wert aus der .env lesen, statt sie per `.` auszuführen: Ein Wert
# mit Leerzeichen (FEST_TLS=/certs/fullchain.pem /certs/privkey.pem) wäre für
# die Shell sonst ein Befehl.
wert() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1 | sed 's/^"\(.*\)"$/\1/'; }
dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

git config --global --add safe.directory "$REPO_DIR" 2>/dev/null || true
log "hole Versionen"
git fetch --tags --quiet origin
ZIEL="${1:-$(git tag --list 'v*' --sort=-v:refname | head -n1)}"
[ -n "$ZIEL" ] || fehler "keine freigegebene Version gefunden (kein Git-Tag v*). Ausdrücklich: sh infra/update.sh master"

VORHER="$(git describe --tags --always)"
if [ "$ZIEL" = "master" ] || git show-ref --verify --quiet "refs/remotes/origin/$ZIEL"; then
	git fetch --quiet origin "$ZIEL"
	git -c advice.detachedHead=false checkout --quiet "origin/$ZIEL"
else
	git rev-parse --verify --quiet "refs/tags/$ZIEL" >/dev/null || fehler "Version $ZIEL gibt es nicht. Vorhanden: $(git tag --list 'v*' --sort=-v:refname | head -n5 | tr '\n' ' ')"
	git -c advice.detachedHead=false checkout --quiet "$ZIEL"
fi
GIT_SHA="$(git describe --tags --always)"
export GIT_SHA
log "$VORHER -> $GIT_SHA"

if [ "$MODUS" = fest ]; then
	log "baue und starte neu (kurze Unterbrechung; die Geräte puffern Bestellungen in der Outbox)"
	dc up -d --build --remove-orphans
	PORT="$(wert FEST_API_PORT)"; PORT="${PORT:-3000}"
else
	ME="$HA_LOCAL_SUFFIX"
	log "HA-Knoten $ME: baue und starte server-$ME, web-$ME, caddy-$ME neu (Postgres bleibt unberührt)"
	dc up -d --no-deps --build "server-$ME" "web-$ME" "caddy-$ME"
	# Echte Falle (2026-09-05): keepalived führt KOPIEN der Prüfskripte unter
	# /etc/keepalived/scripts aus. Ohne erneutes Einrichten liefe dort der alte
	# Stand weiter.
	if [ -d /etc/keepalived/scripts ]; then
		log "frische keepalived-Skripte auf (ha-vrrp-setup.sh)"
		sh infra/ha-vrrp-setup.sh
	fi
	if [ "$ME" = a ]; then PORT="$(wert HA_A_API_PORT)"; PORT="${PORT:-3001}"; else PORT="$(wert HA_B_API_PORT)"; PORT="${PORT:-3002}"; fi
fi

log "warte auf /health"
i=0
until STAND="$(curl -fsS "http://127.0.0.1:$PORT/health" 2>/dev/null)"; do
	i=$((i + 1))
	[ "$i" -lt 90 ] || fehler "Server antwortet nach 3 Minuten nicht. Log: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE logs --tail 50"
	sleep 2
done
echo "$STAND" | grep -q "\"$GIT_SHA\"" || log "WARNUNG: /health meldet noch nicht $GIT_SHA -- Log prüfen: $STAND"
log "fertig: $GIT_SHA läuft"

if [ "$MODUS" = ha ]; then
	cat <<'EOF'

HA-Paar: Dieser Knoten ist aktualisiert. Danach den ANDEREN Knoten genauso.
  - Zwischen zwei Festen: Reihenfolge egal.
  - Während eines Fests ohne Unterbrechung: erst den Standby, dann bewusst
    umschalten (sh infra/ha-failover.sh auf dem Standby), dann den alten
    Primary als neuen Standby aufbauen (sh infra/ha-rebuild-standby.sh --ja-wirklich).
EOF
fi
