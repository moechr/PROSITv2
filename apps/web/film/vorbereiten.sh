#!/bin/sh
# Baut die Film-Datenbank frisch auf (siehe film/README.md).
# Vorher den Film-Server (Port 3100) beenden -- er hält Verbindungen offen.
set -e
DB=${FILM_DB:-prosit_film}
# Name des Postgres-Containers: je nach Ordnername des Projekts anders
# (z. B. prositv2-postgres-1).
PG=${PG_CONTAINER:-prosit-postgres-1}
cd "$(dirname "$0")/../../server"
docker exec $PG psql -U prosit -d prosit -c "DROP DATABASE IF EXISTS $DB WITH (FORCE);" -c "CREATE DATABASE $DB OWNER prosit;"
export DATABASE_URL=postgres://prosit:prosit@localhost:5432/$DB
npx tsx db/migrate.ts > /dev/null
SEED_EVENT_NAME="Sommerfest" npx tsx db/seed.ts
# Kein Änderungsfenster: im Film wären 30 Sekunden Warten nur Leerlauf.
docker exec $PG psql -U prosit -d $DB -c "update stations set release_delay_seconds = 0;"
