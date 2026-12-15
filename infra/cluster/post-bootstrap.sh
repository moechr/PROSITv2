#!/bin/sh
# PROSIT -- läuft genau einmal, auf dem Knoten, der den Cluster anlegt
# (Patroni post_bootstrap, $1 ist die Verbindung als Superuser). Legt die
# Anwendungsrolle und -datenbank an; die Tabellen bringt der Server beim
# Start selbst mit (Migrationen, nur auf dem Primary).
set -eu
psql -v ON_ERROR_STOP=1 "$1" <<SQL
create role prosit login password '$PG_APP_PASSWORD';
create database prosit owner prosit;
-- Ohne pg_monitor zeigt pg_stat_replication einer gewöhnlichen Rolle nur
-- leere Zeilen, und /health meldet "ohne Reserve", obwohl zwei Replikate
-- laufen (Übung 2026-12-11). Im alten Stack war prosit Superuser.
grant pg_monitor to prosit;
SQL
echo "[post-bootstrap] Rolle und Datenbank prosit angelegt."
