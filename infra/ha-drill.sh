#!/bin/sh
# Failover-Übung (Ebene 10, Redundanz -- siehe docs/architecture.md).
#
# Spielt den kompletten Weg durch und BELEGT jeden Schritt, statt ihn zu
# behaupten: Bestellung auf A aufgeben -> nachweisen, dass sie auf B
# angekommen ist -> A ausfallen lassen -> B befördern -> nachweisen, dass die
# Bestellung noch da ist und B jetzt selbst schreiben kann.
#
# Das ist der eigentliche Wert dieser Ebene. Eine Redundanz, die man nie
# ausgelöst hat, ist eine Vermutung -- und zwar eine, die man ausgerechnet
# dann prüft, wenn das Fest läuft und der Server gerade gestorben ist.
#
# Läuft gegen den lokalen Zwei-Knoten-Stack (beide Knoten auf einem Rechner).
# ACHTUNG: Der Stack wird dabei umgebaut (A wird gestoppt, B befördert) --
# danach ist er nicht mehr im Ausgangszustand. Zum Zurücksetzen am Ende:
#   docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha down -v
set -e

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
COMPOSE_FILE="infra/docker-compose.ha.yml"
ENV_FILE="${ENV_FILE:-infra/.env.ha}"

cd "$REPO_DIR"
dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }
log() { echo "[ha-drill] $(date -Iseconds) -- $*"; }

FEHLER=0
pruefe() { # pruefe <beschreibung> <ist> <soll>
	if [ "$2" = "$3" ]; then
		echo "  [OK]         $1"
	else
		echo "  [FEHLER]     $1 (erwartet '$3', bekommen '$2')"
		FEHLER=$((FEHLER + 1))
	fi
}

# shellcheck disable=SC1090
. "./$ENV_FILE"
API_A="http://localhost:${HA_A_API_PORT:-3001}"
API_B="http://localhost:${HA_B_API_PORT:-3002}"

sql_a() { dc exec -T postgres-a psql -U prosit -d prosit -tAc "$1" | tr -d '\r'; }
sql_b() { dc exec -T postgres-b psql -U prosit -d prosit -tAc "$1" | tr -d '\r'; }

log '=== Schritt 1: Stack starten und migrieren ==='
GIT_SHA="$(git rev-parse --short HEAD)"; export GIT_SHA
dc up -d --build
dc exec -T postgres-a sh -c 'until pg_isready -U prosit -d prosit; do sleep 1; done'
dc exec -T server-a npm run migrate

# Minimale eigene Testdaten: Die Übung bestellt über die ECHTE HTTP-API
# (Schritt 3) und braucht dafür einen Tisch und ein Produkt. Eine frisch
# migrierte Datenbank ist leer -- `POST /orders` bekommt dann eine leere
# tableId und antwortet völlig zu Recht mit 400 (beim ersten Durchlauf dieser
# Übung genau so passiert und zunächst wie ein Replikationsfehler ausgesehen).
#
# Bewusst NICHT `npm run seed`: Das Demo-Seed lebt in `src/admin/seedDemo.ts`,
# und das Produktions-Image enthält nur `dist` und `db` -- der Import aus
# `db/seed.ts` läuft dort ins Leere. Passt ohnehin besser: Ein Failover-Test
# braucht genau einen Tisch und ein Produkt, nicht ein komplettes Demo-Fest,
# und der HA-Stack soll bewusst kein DEMO_MODE kennen.
dc exec -T postgres-a psql -U prosit -d prosit -v ON_ERROR_STOP=1 -q <<'EOSQL'
	insert into events (name)
	select 'Failover-Uebung'
	where not exists (select 1 from events);

	insert into rooms (event_id, label)
	select (select id from events order by created_at limit 1), 'Uebungsraum'
	where not exists (select 1 from rooms);

	insert into tables (event_id, room_id, table_number)
	select (select id from events order by created_at limit 1),
	       (select id from rooms order by label limit 1), 1
	where not exists (select 1 from tables);

	insert into products (event_id, name, price, stock)
	select (select id from events order by created_at limit 1), 'Uebungsbier', 4.00, null
	where not exists (select 1 from products);
EOSQL

log 'warte, bis der Standby die Basiskopie fertig hat und folgt'
i=0
while [ "$(sql_b 'select pg_is_in_recovery();' 2>/dev/null)" != "t" ]; do
	i=$((i + 1))
	[ "$i" -gt 120 ] && { log 'FEHLER: Standby kam nicht hoch.'; exit 1; }
	sleep 2
done
log 'Standby folgt.'

log '=== Schritt 2: Replikation prüfen ==='
pruefe 'Knoten A ist Primary'                "$(sql_a 'select pg_is_in_recovery();')" 'f'
pruefe 'Knoten B ist Standby (Read-only)'    "$(sql_b 'select pg_is_in_recovery();')" 't'
pruefe 'A sieht genau einen Replikations-Client' "$(sql_a 'select count(*) from pg_stat_replication;')" '1'
pruefe 'Replikations-Slot ist aktiv'         "$(sql_a "select active from pg_replication_slots where slot_name = '${HA_REPL_SLOT:-prosit_standby}';")" 't'

log '=== Schritt 3: echte Bestellung über Knoten A aufgeben ==='
# Über die echte HTTP-API, nicht per SQL -- die Übung soll den Weg testen, den
# ein Kellner-Handy auch geht.
TISCH=$(sql_a "select id from tables order by table_number limit 1;")
# Kein `where available` -- `available` ist KEINE Spalte, sondern wird vom
# Server aus Bestand/Zutaten berechnet (siehe apps/server/src/routes/menu.ts).
# Die Abfrage schlug dadurch still fehl, die Variablen blieben leer, und das
# zusammengebaute JSON war kaputt -- was als "Replikation defekt" aussah.
PRODUKT=$(sql_a "select id from products order by name limit 1;")
BESTELL_ID=$(sql_a "select gen_random_uuid();")
ZEILEN_ID=$(sql_a "select gen_random_uuid();")
PREIS=$(sql_a "select price from products where id = '$PRODUKT';")
NAME=$(sql_a "select name from products where id = '$PRODUKT';")

# Sofort und laut abbrechen, statt aus leeren Werten stillschweigend ungültiges
# JSON zu bauen: Ein Tippfehler in einer der Abfragen oben sah sonst aus wie
# ein Fehler der Replikation -- der Übung ist nur zu trauen, wenn sie ihre
# eigenen Voraussetzungen prüft.
for _v in TISCH PRODUKT PREIS NAME; do
	eval "_wert=\$$_v"
	[ -n "$_wert" ] || { log "FEHLER: Testdaten unvollständig -- \$$_v ist leer. Abbruch."; exit 1; }
done

bestelle() { # bestelle <api-basis> <bestell-id> <zeilen-id> -> HTTP-Code (Body bei Fehler ins Log)
	_body="{\"id\":\"$2\",\"tableId\":\"$TISCH\",\"waiterName\":\"Failover-Uebung\",\"lines\":[{\"id\":\"$3\",\"productId\":\"$PRODUKT\",\"name\":\"$NAME\",\"price\":$PREIS,\"qty\":1,\"note\":null}]}"
	_out=$(curl -s -w '\n%{http_code}' -X POST "$1/orders" -H 'Content-Type: application/json' -d "$_body")
	_code=$(printf '%s' "$_out" | tail -n1)
	if [ "$_code" != '201' ]; then
		# Ohne die Antwort im Log rät man bei einem 400 nur herum -- genau das
		# hat beim Aufbau dieser Übung Zeit gekostet.
		log "Antwort ($_code): $(printf '%s' "$_out" | sed '$d')"
		log "gesendet: $_body"
	fi
	printf '%s' "$_code"
}

pruefe 'POST /orders auf Knoten A angenommen' "$(bestelle "$API_A" "$BESTELL_ID" "$ZEILEN_ID")" '201'

log '=== Schritt 4: kommt die Bestellung beim Standby an? ==='
i=0
while [ "$(sql_b "select count(*) from orders where id = '$BESTELL_ID';")" != "1" ]; do
	i=$((i + 1))
	[ "$i" -gt 30 ] && break
	sleep 0.5
done
pruefe 'Bestellung ist auf Knoten B repliziert' "$(sql_b "select count(*) from orders where id = '$BESTELL_ID';")" '1'
pruefe 'Standby weist Schreibversuche ab' \
	"$(dc exec -T postgres-b psql -U prosit -d prosit -tAc "insert into events (name) values ('darf-nicht');" 2>&1 | grep -c 'read-only')" '1'

log '=== Schritt 5: Ausfall von Knoten A + Failover ==='
sh infra/ha-failover.sh

log '=== Schritt 6: ist der neue Primary vollständig und schreibfähig? ==='
pruefe 'Knoten B ist jetzt Primary'          "$(sql_b 'select pg_is_in_recovery();')" 'f'
pruefe 'Bestellung von vorhin ist noch da'   "$(sql_b "select count(*) from orders where id = '$BESTELL_ID';")" '1'
pruefe 'Position von vorhin ist noch da'     "$(sql_b "select count(*) from order_lines where id = '$ZEILEN_ID';")" '1'

# Und der eigentliche Beweis: Der neue Primary nimmt selbst neue Bestellungen an.
NEUE_ID=$(sql_b "select gen_random_uuid();")
NEUE_ZEILE=$(sql_b "select gen_random_uuid();")
pruefe 'POST /orders auf dem NEUEN Primary angenommen' "$(bestelle "$API_B" "$NEUE_ID" "$NEUE_ZEILE")" '201'

echo ''
if [ "$FEHLER" -eq 0 ]; then
	log 'ÜBUNG BESTANDEN -- Failover funktioniert, kein Datenverlust.'
else
	log "ÜBUNG DURCHGEFALLEN -- $FEHLER Prüfung(en) fehlgeschlagen."
fi
log 'Aufräumen:  docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha down -v'
exit "$FEHLER"
