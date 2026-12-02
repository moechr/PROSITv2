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
# Welcher Branch ausgerollt wird, steuert DEPLOY_BRANCH (Standard: master).
# Für einen Versuchsstand auf der Demo (hands-on gewünscht 2026-12-03:
# Daumenzone "auf eigenem branch ... auf dem demo server auch ausrollen"):
#   DEPLOY_BRANCH=experiment/daumenzone COMPOSE_FILE=... sh infra/demo-deploy.sh
# Der Wert muss im Cronjob selbst stehen, sonst holt der nächste Lauf
# 15 Minuten später wieder master. Zurück: DEPLOY_BRANCH aus dem Cronjob
# nehmen. Die Datenbank bleibt dabei dieselbe -- ein Versuchs-Branch darf
# deshalb keine Migration mitbringen, die master nicht kennt.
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
BRANCH="${DEPLOY_BRANCH:-master}"
# Dienstnamen in der Compose-Datei -- der Test-Stack
# (docker-compose.cloud-test.yml) heißt anders, weil er im selben Netz wie
# der Haupt-Stack hängt und dort eindeutige Namen braucht.
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
SERVER_SERVICE="${SERVER_SERVICE:-server}"

cd "$REPO_DIR"

echo "[demo-deploy] $(date -Iseconds) -- hole aktuellen Stand von ${BRANCH}"
git fetch origin "$BRANCH"
NACHHER="$(git rev-parse "origin/${BRANCH}")"

# Ohne diese Prüfung baute/rekreierte JEDER Cron-Lauf die Container neu,
# selbst wenn es gar keinen neuen Commit gab (real aufgefallen 2026-09-01,
# hands-on gemeldet: kurzer 502-Ausfall auf der öffentlichen Cloud-Demo
# während einer Vorführung). Ursache: BuildKit hängt an jeden Build eigene
# Provenance-Metadaten an, auch wenn jede einzelne Schicht aus dem Cache
# kommt -- das fertige Image bekommt dadurch bei jedem Lauf eine neue
# Prüfsumme. `docker compose up -d --build` sieht das als geänderte
# Konfiguration und reißt den Container ab und neu auf ("Recreate"), auch
# ganz ohne echte Codeänderung. Alle 15 Minuten, rund um die Uhr, traf das
# irgendwann zwangsläufig auf jemanden, der gerade aktiv auf der Demo war.
#
# Bewusst NICHT einfach "lokaler HEAD == origin/master": `git reset --hard`
# unten setzt HEAD schon VOR dem eigentlich riskanten Teil (Build/Start/
# Migration) auf den neuen Commit. Bräche einer dieser Schritte ab (`set -e`),
# stünde HEAD trotzdem schon auf dem neuen Stand -- ein reiner HEAD-Vergleich
# würde den nächsten Cron-Lauf dann fälschlich auch überspringen, statt den
# fehlgeschlagenen Deploy zu wiederholen. Eine eigene Markierung, die
# ausschließlich ganz am Ende eines WIRKLICH erfolgreichen Laufs geschrieben
# wird, unterscheidet "neuer Commit" sauber von "letzter Versuch lief durch".
# Außerhalb von REPO_DIR (git reset --hard rührt nur versionierte Dateien an,
# aber so ist jeder Zweifel daran von vornherein ausgeschlossen), je
# Compose-Datei ein eigener Stand.
MARKER="/tmp/prosit-deploy-marker-$(basename "$COMPOSE_FILE")"
VORHER="$(cat "$MARKER" 2>/dev/null || true)"
if [ "$VORHER" = "$NACHHER" ]; then
	echo "[demo-deploy] $(date -Iseconds) -- kein neuer Commit seit dem letzten erfolgreichen Lauf, nichts zu tun"
	exit 0
fi

git reset --hard "origin/${BRANCH}"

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
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T "$POSTGRES_SERVICE" \
	sh -c 'until pg_isready -U prosit -d prosit; do sleep 1; done'

echo "[demo-deploy] $(date -Iseconds) -- Migrationen"
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T "$SERVER_SERVICE" \
	npm run migrate

echo "$NACHHER" > "$MARKER"
echo "[demo-deploy] $(date -Iseconds) -- fertig"
