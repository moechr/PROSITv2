#!/bin/sh
# Nächtlicher Demo-Deploy + Datensatz-Reset (Ebene 12, siehe
# docs/architecture.md) -- kombiniert in einem Job: erst den aktuellen
# master-Stand ausrollen, danach garantiert einen sauberen Demo-Datensatz
# ("Demo-Fest", getrennt vom lokalen Dev-/Produktivbetrieb). Als Synology
# DSM-Aufgabenplaner-Skript gedacht (Systemsteuerung -> Aufgabenplaner ->
# Erstellen -> Geplante Aufgabe -> Benutzerdefiniertes Skript), läuft aber
# überall, wo `docker`/`docker compose`/`git` verfügbar sind.
#
# Erwartet:
#   - Dieses Repo ist bereits einmal geklont, REPO_DIR zeigt darauf.
#   - infra/.env.demo existiert (aus infra/.env.demo.example kopiert, mit
#     echten Werten gefüllt) -- NICHT eingecheckt, siehe .gitignore.
#   - `docker compose` (v2 Plugin-Syntax) ist installiert.
#
# `set -e`: bricht bei jedem Fehlschlag sofort ab, statt z. B. mit einem
# alten Code-Stand trotzdem den Datensatz zu resetten oder umgekehrt.
set -e

REPO_DIR="${REPO_DIR:-/volume1/docker/prosit}"
COMPOSE_FILE="infra/docker-compose.demo.yml"
ENV_FILE="infra/.env.demo"

cd "$REPO_DIR"

echo "[demo-deploy] $(date -Iseconds) -- hole aktuellen master-Stand"
git fetch origin master
git reset --hard origin/master

echo "[demo-deploy] $(date -Iseconds) -- baue Images neu und starte Stack"
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" up -d --build --remove-orphans

echo "[demo-deploy] $(date -Iseconds) -- warte auf Postgres"
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T postgres \
	sh -c 'until pg_isready -U prosit -d prosit; do sleep 1; done'

echo "[demo-deploy] $(date -Iseconds) -- Migrationen"
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T server \
	npm run migrate

echo "[demo-deploy] $(date -Iseconds) -- Demo-Datensatz zurücksetzen (Demo-Fest)"
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T \
	-e SEED_EVENT_NAME=Demo-Fest server npm run seed

echo "[demo-deploy] $(date -Iseconds) -- fertig"
