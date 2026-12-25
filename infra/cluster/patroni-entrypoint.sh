#!/bin/sh
# PROSIT -- schreibt die Patroni-Konfiguration aus der Umgebung und startet
# Patroni. Patroni verwaltet Postgres vollständig: initdb auf dem ersten
# Knoten, Basissicherung und Replikation auf den anderen, Beförderung,
# Rückstufung und Wiederaufbau per pg_rewind.
#
# Umgebung (Pflicht):
#   KNOTEN_NAME        eindeutiger Name, z. B. prosit-a
#   KNOTEN_ADRESSE     unter dieser Adresse erreichen die anderen Knoten
#                      Postgres (5432) und die Patroni-API (8008)
#   ETCD_HOSTS         etcd-Mitglieder, z. B. 10.10.10.11:2379,10.10.10.12:2379
#   PG_SUPER_PASSWORD  Passwort für den Superuser postgres
#   PG_REPL_PASSWORD   Passwort für die Replikationsrolle
#   PG_APP_PASSWORD    Passwort für die Anwendungsrolle prosit
# Optional:
#   NOFAILOVER=true    Replikat, das nie Primary wird (Rolle "replikat")
#   CLUSTER_NAME       Standard prosit
set -eu

: "${KNOTEN_NAME:?}" "${KNOTEN_ADRESSE:?}" "${ETCD_HOSTS:?}"
: "${PG_SUPER_PASSWORD:?}" "${PG_REPL_PASSWORD:?}" "${PG_APP_PASSWORD:?}"
NOFAILOVER="${NOFAILOVER:-false}"
CLUSTER_NAME="${CLUSTER_NAME:-prosit}"
DATEN=/var/lib/postgresql/data/pgdata
WATCHDOG=off
[ -w /dev/watchdog ] && WATCHDOG=automatic

KONFIG=/tmp/patroni.yml
umask 077
cat > "$KONFIG" <<KONF
scope: $CLUSTER_NAME
name: $KNOTEN_NAME

restapi:
  listen: 0.0.0.0:8008
  connect_address: $KNOTEN_ADRESSE:8008

etcd3:
  hosts: $ETCD_HOSTS

bootstrap:
  dcs:
    # Werte aus docs/konzept-cluster.md, Abschnitt 3. Sie landen beim ersten
    # Start in etcd und gelten dann für alle Knoten; spätere Änderungen hier
    # wirken nicht mehr (dafür: patronictl edit-config).
    ttl: 20
    # loop_wait und retry_timeout zusammen klein halten: Wackelt das Netz des
    # Leaders, wartet Patroni mehrmals nacheinander je retry_timeout, bevor er
    # die Führung abgibt. Mit 5/5 dauerte das bis über 15 s, und der Watchdog
    # (ttl minus 5 s) startete den Rechner neu. Mit 3/3 waren es in der Übung
    # höchstens 11 s (2026-12-25).
    loop_wait: 3
    retry_timeout: 3
    maximum_lag_on_failover: 1048576
    synchronous_mode: true
    synchronous_mode_strict: false
    failsafe_mode: true
    postgresql:
      use_pg_rewind: true
      use_slots: true
      parameters:
        wal_log_hints: 'on'
        max_connections: 200
        max_wal_senders: 10
        max_replication_slots: 10
        wal_keep_size: 512MB
        # Verliert der Leader das Netz, wartet Postgres beim Beenden auf die
        # unerreichbaren Replikate, höchstens so lange. Mit dem Standard (60 s)
        # griff vorher der Watchdog und startete den Rechner neu (Übung
        # 2026-12-25). Muss deutlich unter ttl minus 5 s bleiben.
        wal_sender_timeout: 6s
  initdb:
    - encoding: UTF8
    - data-checksums
  post_bootstrap: /usr/local/bin/post-bootstrap.sh

postgresql:
  listen: 0.0.0.0:5432
  connect_address: $KNOTEN_ADRESSE:5432
  data_dir: $DATEN
  pgpass: /tmp/pgpass
  # Sofortiger Checkpoint für die Basissicherung eines neuen Replikats. Sonst
  # wartet pg_basebackup auf den verteilten Checkpoint des Leaders, im
  # Ruhebetrieb bis zu 4,5 Minuten (in der Übung beobachtet).
  basebackup:
    - checkpoint: fast
  authentication:
    superuser:
      username: postgres
      password: '$PG_SUPER_PASSWORD'
    replication:
      username: replikator
      password: '$PG_REPL_PASSWORD'
    rewind:
      username: postgres
      password: '$PG_SUPER_PASSWORD'
  pg_hba:
    - local all all trust
    - host replication replikator 0.0.0.0/0 scram-sha-256
    - host all all 0.0.0.0/0 scram-sha-256
    - host all all ::/0 scram-sha-256

watchdog:
  mode: $WATCHDOG
  device: /dev/watchdog

tags:
  nofailover: $NOFAILOVER
  noloadbalance: false
  clonefrom: false
  nosync: false
KONF

export PG_APP_PASSWORD
exec patroni "$KONFIG"
