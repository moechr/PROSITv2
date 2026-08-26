#!/bin/sh
# Läuft EINMALIG beim allerersten Start des Primary-Containers (das offizielle
# postgres-Image führt alles unter /docker-entrypoint-initdb.d/ nach dem
# initdb aus, aber nur solange PGDATA noch leer war).
#
# Postgres 17 ist ab Werk schon replikationsbereit -- am laufenden
# Dev-Container nachgeschaut statt angenommen: wal_level=replica,
# max_wal_senders=10, max_replication_slots=10, hot_standby=on. Es fehlen
# daher nur zwei Dinge: eine Rolle, die sich replizieren darf, und ein
# pg_hba-Eintrag, der sie hereinlässt.
set -e

# Eigene Rolle statt des App-Users: Der Standby braucht ausschließlich
# REPLICATION, nicht die Schreibrechte der Anwendung. Läuft die Replikation
# über den App-Login, hätte ein Leck dieses Passworts sofort vollen
# Datenzugriff -- und man könnte das eine Passwort nicht wechseln, ohne das
# andere mit anzufassen.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
	create role $HA_REPL_USER with replication login password '$HA_REPL_PASSWORD';
EOSQL

# `scram-sha-256` passt zum Default des Images (POSTGRES_HOST_AUTH_METHOD ist
# hier bewusst NICHT auf trust gesetzt). Der Adressbereich bleibt absichtlich
# weit: Im Compose-Netz bekommt der Standby eine dynamische Container-IP, und
# auf echter Hardware ist es die LAN-IP des zweiten Knotens -- beides ist beim
# Erzeugen dieser Datei nicht bekannt. Der Schutz liegt beim Passwort und
# daran, dass Postgres nach außen nie veröffentlicht wird (siehe
# docker-compose.ha.yml: kein `ports:`-Eintrag für postgres-b im echten
# Betrieb, nur die LAN-interne Verbindung zwischen den beiden Knoten).
cat >> "$PGDATA/pg_hba.conf" <<-EOHBA

	# Ebene 10 (Redundanz): Streaming-Replikation vom Standby-Knoten.
	host    replication     $HA_REPL_USER      0.0.0.0/0       scram-sha-256
	host    replication     $HA_REPL_USER      ::/0            scram-sha-256
EOHBA

echo "[primary-init] Replikationsrolle '$HA_REPL_USER' und pg_hba-Eintrag angelegt."
