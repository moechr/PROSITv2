#!/bin/sh
# Richtet den Zwei-Knoten-Stack einsatzbereit ein (Ebene 10, Redundanz --
# siehe docs/architecture.md).
#
# **Warum es diesen Schritt braucht:** Ein blankes
# `docker compose -f infra/docker-compose.ha.yml up -d` startet zwar alle acht
# Container, hinterlässt aber eine LEERE Datenbank -- keine Migrationen, keine
# Tabellen. Die Weboberfläche lädt dann zwar (HTTP 200), aber jeder API-Aufruf
# antwortet mit 500, und die App bleibt mit "Offline"/"Lädt…" stehen, als wäre
# das Netz weg. Genau so ist es real passiert (hands-on gemeldet, 2026-08-27:
# "und 8451 und 8452 läuft nicht"), nachdem ein vorheriges `down -v` die
# Volumes mitgenommen hatte -- der Fehler sieht dabei nach einem
# Verbindungsproblem aus, ist aber schlicht eine leere Datenbank.
#
# Ist idempotent: Migrationen überspringen, was schon angewendet ist, und das
# Seed läuft nur, wenn noch gar kein Event existiert.
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
COMPOSE_FILE="infra/docker-compose.ha.yml"
ENV_FILE="${ENV_FILE:-infra/.env.ha}"

cd "$REPO_DIR"
dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }
log() { echo "[ha-setup] $(date -Iseconds) -- $*"; }

# shellcheck disable=SC1090
. "./$ENV_FILE"

log 'starte beide Knoten'
GIT_SHA="$(git rev-parse --short HEAD)"; export GIT_SHA
dc up -d --build

log 'warte auf den Primary'
dc exec -T postgres-a sh -c 'until pg_isready -U prosit -d prosit; do sleep 1; done'

log 'Migrationen auf dem Primary'
dc exec -T server-a npm run migrate

log 'warte, bis der Standby folgt'
i=0
while [ "$(dc exec -T postgres-b psql -U prosit -d prosit -tAc 'select pg_is_in_recovery();' 2>/dev/null | tr -d '\r')" != "t" ]; do
	i=$((i + 1))
	[ "$i" -gt 120 ] && { log 'FEHLER: Standby kam nicht hoch.'; exit 1; }
	sleep 2
done

# Demodaten nur beim allerersten Mal, im Container wie in server-setup.sh.
# Früher lief das vom HOST aus, weil das Image `src/` nicht enthielt. Das ist
# seit 2026-09-01 behoben (siehe apps/server/Dockerfile), und auf einem
# frisch installierten Knoten gibt es kein npm (real aufgelaufen 2026-12-10).
if [ "$(dc exec -T postgres-a psql -U prosit -d prosit -tAc 'select count(*) from events;' | tr -d '\r')" = "0" ]; then
	log 'Datenbank ist leer -- lege Demodaten an'
	dc exec -T -e SEED_EVENT_NAME=Demo-Fest server-a npm run --silent seed
else
	log 'Daten vorhanden -- Seed übersprungen'
fi

log 'prüfe, dass beide Knoten wirklich antworten'
for port in "${HA_A_HTTPS_PORT:-8451}" "${HA_B_HTTPS_PORT:-8452}"; do
	# Mit HA_DOMAIN antwortet Caddy nur unter diesem Namen, nicht unter
	# localhost (TLS-Fehler, curl meldet 000). Deshalb den Namen auf localhost
	# zeigen lassen statt localhost selbst zu fragen.
	if [ -n "${HA_DOMAIN:-}" ]; then
		code=$(curl -sk --resolve "${HA_DOMAIN}:${port}:127.0.0.1" -o /dev/null -w '%{http_code}' "https://${HA_DOMAIN}:${port}/api/event")
	else
		code=$(curl -sk -o /dev/null -w '%{http_code}' "https://localhost:${port}/api/event")
	fi
	if [ "$code" = "200" ]; then
		echo "  [OK]     https://localhost:${port} antwortet"
	else
		echo "  [FEHLER] https://localhost:${port}/api/event -> HTTP ${code}"
		exit 1
	fi
done

log ''
log 'Fertig. Knoten A: https://localhost:'"${HA_A_HTTPS_PORT:-8451}"'  (aktiv)'
log '        Knoten B: https://localhost:'"${HA_B_HTTPS_PORT:-8452}"'  (Standby, nur lesend)'
log 'Zertifikatswarnung einmal wegklicken -- Caddys eigene CA (siehe Caddyfile.ha).'
