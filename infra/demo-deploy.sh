#!/bin/sh
# Deploy-Skript (Ebene 12, siehe docs/architecture.md) -- rollt
# ausschließlich Code aus (aktueller master-Stand). Ursprünglich als
# Synology DSM-Aufgabenplaner-Skript gedacht (Systemsteuerung ->
# Aufgabenplaner -> Erstellen -> Geplante Aufgabe -> Benutzerdefiniertes
# Skript), läuft aber überall, wo `docker`/`docker compose`/`git` verfügbar
# sind -- z. B. per Cronjob auf einer Cloud-VM.
#
# COMPOSE_FILE/ENV_FILE per Umgebungsvariable überschreibbar (Standard
# weiterhin die NAS-Demo, siehe unten) -- eine Quelle statt eines zweiten,
# fast identischen Skripts für docker-compose.cloud.yml:
#   COMPOSE_FILE=infra/docker-compose.cloud.yml ENV_FILE=infra/.env.cloud \
#     sh infra/demo-deploy.sh
#
# Fasst den Demo-Datensatz NICHT MEHR an (bis 2026-08-24 lief hier zusätzlich
# `npm run seed`, jede Nacht um 03:00 Uhr) -- ein echter Vorfall zeigte, dass
# das einer zu diesem Zeitpunkt noch lokal in der Outbox wartenden Bestellung
# den Tisch unter den Füßen wegzog (der bestand danach nicht mehr, 404
# "unknown_table"). Der Reset ist jetzt ein bewusster, manueller Schritt in
# der Verwaltung ("Demodaten füllen", siehe apps/server/src/routes/demo.ts,
# nur mit DEMO_MODE=true erreichbar) -- wer vor Ort ist, entscheidet, nicht
# mehr eine Uhrzeit.
#
# Erwartet:
#   - Dieses Repo ist bereits einmal geklont, REPO_DIR zeigt darauf.
#   - infra/.env.demo existiert (aus infra/.env.demo.example kopiert, mit
#     echten Werten gefüllt) -- NICHT eingecheckt, siehe .gitignore.
#   - `docker compose` (v2 Plugin-Syntax) ist installiert.
#
# `set -e`: bricht bei jedem Fehlschlag sofort ab, statt z. B. mit einem nur
# halb aktualisierten Code-Stand weiterzumachen.
set -e

REPO_DIR="${REPO_DIR:-/volume1/docker/prosit}"
COMPOSE_FILE="${COMPOSE_FILE:-infra/docker-compose.demo.yml}"
ENV_FILE="${ENV_FILE:-infra/.env.demo}"

cd "$REPO_DIR"

echo "[demo-deploy] $(date -Iseconds) -- hole aktuellen master-Stand"
git fetch origin master
git reset --hard origin/master

# Für die sichtbare Build-Kennung in der App (apps/web/vite.config.ts,
# hands-on hinterfragt 2026-08-24: "warum wird beim stand der app nicht der
# verwendete release/commit mit angezeigt?") -- der Docker-Build-Kontext von
# web sieht `.git` nicht (auf apps/web beschränkt), deshalb hier VOR dem
# Build ermittelt und per --build-arg durchgereicht (docker-compose.demo.yml
# liest GIT_SHA aus der Umgebung).
export GIT_SHA="$(git rev-parse --short HEAD)"
echo "[demo-deploy] $(date -Iseconds) -- Commit ${GIT_SHA}"

echo "[demo-deploy] $(date -Iseconds) -- baue Images neu und starte Stack"
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" up -d --build --remove-orphans

echo "[demo-deploy] $(date -Iseconds) -- warte auf Postgres"
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T postgres \
	sh -c 'until pg_isready -U prosit -d prosit; do sleep 1; done'

echo "[demo-deploy] $(date -Iseconds) -- Migrationen"
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T server \
	npm run migrate

echo "[demo-deploy] $(date -Iseconds) -- fertig"
