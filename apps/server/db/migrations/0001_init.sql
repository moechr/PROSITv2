-- PROSIT — Postgres-Schema
--
-- Entwurf passend zu docs/architecture.md. Wichtigste Entscheidungen, die sich
-- direkt aus der Architektur ergeben (nicht aus generischer Konvention):
--
--   * orders.id und order_lines.id sind vom Client erzeugte UUIDs (Ebene 1/2:
--     Idempotenz-Key entsteht beim Anlegen der Bestellung, nicht beim Senden).
--     Der Primary Key IST der Dedupe-Mechanismus: ein Retry mit derselben
--     orders.id trifft auf INSERT ... ON CONFLICT (id) DO NOTHING und der
--     Server liefert die schon gespeicherten order_lines zurück, statt neu
--     zu buchen (Ebene 2).
--   * Produkte und Zutaten sind dieselbe Tabelle (Ebene 6): "Portion Pommes"
--     ist gleichzeitig eigenständig bestellbar UND Zutat in "Currywurst mit
--     Pommes". product_ingredients bildet diese Selbstreferenz ab. Der
--     Bestand eines Kombiprodukts wird nie eigenständig gepflegt, sondern
--     beim Bestellen über alle referenzierten Zutaten hinweg atomar
--     dekrementiert (siehe Kommentar bei order_lines weiter unten).
--   * station_id-Zuordnung liegt auf products, nicht auf order_lines — eine
--     Bestellzeile referenziert ein Produkt, das Produkt kennt seine
--     Station(en). "mehreren Stationen" (Ebene 7) ist deshalb eine
--     m:n-Tabelle (product_stations), nicht eine einzelne FK-Spalte.
--   * tables.billing_mode ist bereits angelegt (Konzept aus Ebene 1: zwei
--     Abrechnungsmodi), aber es gibt bewusst noch keine payments-Tabelle —
--     der Zahldialog selbst ist noch nicht gebaut. order_lines.paid_at
--     (Teil des Ebene-3-Audit-Trails) reicht als Grundlage, bis der
--     tatsächliche Flow feststeht.
--
-- Angewendet über `npm run migrate` (db/migrate.ts) — ein schlanker
-- Eigenbau-Runner, kein externes Migrationsframework, siehe dort.

create extension if not exists pgcrypto; -- gen_random_uuid() für serverseitig erzeugte IDs (Events, Räume, ...)

-- ── Event-Profil (Ebene 11) ──────────────────────────────────────────────
-- Alles Fachliche hängt an einem event_id, damit ein Profil exportierbar,
-- klonbar und für Folgeveranstaltungen wiederverwendbar ist.

create table events (
	id uuid primary key default gen_random_uuid(),
	name text not null,
	hybrid_mode_enabled boolean not null default false,
	created_at timestamptz not null default now()
);

create table rooms (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	label text not null,
	sort_order integer not null default 0
);

create table tables (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	room_id uuid not null references rooms(id) on delete cascade,
	label text not null,
	-- eventweit eindeutig (Ebene 1: Tischnummer-Schnelleingabe), deshalb
	-- unique über event_id statt nur über room_id.
	table_number integer,
	billing_mode text not null default 'tab' check (billing_mode in ('tab', 'sofort')),
	unique (event_id, table_number)
);

create table staff (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	name text not null,
	-- Rollen aus Ebene 3/Bassist-Abgleich: simples "welche Ansicht bin ich",
	-- kein Kassen-Login, kein Passwort-Hashing-Aufwand.
	role text not null check (role in ('kellner', 'station', 'admin')),
	pin text
);

create table stations (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	name text not null,
	sort_order integer not null default 0,
	-- Ebene 8: Druckzeitpunkt ist pro Station konfigurierbar.
	print_timing text not null default 'eingang' check (print_timing in ('eingang', 'fertigstellung'))
);

-- ── Produkte & Zutaten (Ebene 6) ─────────────────────────────────────────

create table products (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	name text not null,
	category text not null default '',
	price numeric(8, 2) not null default 0,
	-- eigener Lagerbestand. Bei Kombiprodukten technisch vorhanden, aber
	-- ungenutzt — deren Verfügbarkeit ist immer min() über product_ingredients,
	-- nie dieser Wert (siehe Ebene 6 in docs/architecture.md).
	stock integer,
	-- true: nur Zutat/Kalkulationsbasis, taucht nicht in der Bestellliste auf
	-- ("Currywurst" als Basis, siehe Ebene-6-Tabelle im Architektur-Dokument).
	is_pseudo boolean not null default false,
	sort_order integer not null default 0
);

-- Selbstreferenz: ein Produkt "besteht aus" n anderen Produkten derselben
-- Tabelle. Kein separater Komponenten-Typ (Ebene 6).
create table product_ingredients (
	product_id uuid not null references products(id) on delete cascade,
	ingredient_id uuid not null references products(id) on delete restrict,
	primary key (product_id, ingredient_id),
	check (product_id <> ingredient_id)
);

-- m:n, weil eine Zutat mehreren Stationen zugeordnet sein kann (Ebene 7:
-- "einer oder mehreren Stationen").
create table product_stations (
	product_id uuid not null references products(id) on delete cascade,
	station_id uuid not null references stations(id) on delete cascade,
	primary key (product_id, station_id)
);

-- ── Bestellungen (Ebene 1-3) ─────────────────────────────────────────────

create table orders (
	-- Vom Client erzeugte UUID = Idempotenz-Key. Kein gen_random_uuid()
	-- default hier — der Client liefert die ID immer mit.
	id uuid primary key,
	event_id uuid not null references events(id) on delete cascade,
	table_id uuid not null references tables(id) on delete restrict,
	staff_id uuid references staff(id) on delete set null,
	created_at timestamptz not null default now()
);

create table order_lines (
	-- ebenfalls client-generiert (dieselbe lineId, die schon im
	-- IndexedDB-Outbox-Eintrag steckt, apps/web/src/lib/cart.ts).
	id uuid primary key,
	order_id uuid not null references orders(id) on delete cascade,
	product_id uuid not null references products(id) on delete restrict,
	-- Name/Preis zum Bestellzeitpunkt eingefroren — spätere Preisänderungen
	-- am Produkt dürfen abgeschlossene Bestellungen nicht rückwirkend ändern.
	product_name text not null,
	unit_price numeric(8, 2) not null,
	qty integer not null check (qty > 0),
	note text,
	price_override numeric(8, 2),

	-- Ergebnis des atomaren Check-and-Decrement (Ebene 3). 'ausverkauft'
	-- ist eine Server-Entscheidung, wird nie automatisch wiederholt.
	result text not null default 'gebucht' check (result in ('gebucht', 'ausverkauft')),

	-- Fein aufgelöster Kitchen-/Ausschank-Status (Ebene 1, Bestellstatus
	-- pro Tisch). Bewusst pro Position, nicht pro Bestellung — Bier ist
	-- fertig, während das Schnitzel noch wartet.
	status text not null default 'offen'
		check (status in ('offen', 'in_arbeit', 'fertig', 'serviert')),

	-- Audit-Trail aus Ebene 3: vier Zeitpunkte + Person. created_at/created_by
	-- ergeben sich aus orders.created_at/orders.staff_id und werden hier nicht
	-- dupliziert.
	started_at timestamptz,
	finished_at timestamptz,
	finished_by uuid references staff(id) on delete set null,
	served_at timestamptz,
	cancelled_at timestamptz,
	cancelled_by uuid references staff(id) on delete set null,
	paid_at timestamptz,

	printed_at timestamptz,
	printed_count integer not null default 0
);

create index order_lines_order_id_idx on order_lines (order_id);
create index order_lines_status_idx on order_lines (status) where status <> 'serviert';

-- ── Bestandsführung ───────────────────────────────────────────────────────
--
-- Kein eigenes SQL-Objekt hier (bewusst kein Trigger) — der atomare
-- Check-and-Decrement aus Ebene 3 läuft in der API-Transaktion, die eine
-- Bestellung anlegt:
--
--   1. Für jede order_line: alle Blatt-Zutaten des bestellten Produkts
--      ermitteln (bei is_pseudo=false ohne eigene product_ingredients-Zeilen:
--      das Produkt selbst; sonst rekursiv über product_ingredients).
--   2. Für jede betroffene Zutat in derselben Transaktion:
--        UPDATE products SET stock = stock - qty
--        WHERE id = $1 AND stock >= $2
--      Betrifft das 0 Zeilen, ist die Position ausverkauft -> result =
--      'ausverkauft', kein Decrement für die schon gelaufenen Zutaten dieser
--      Zeile (Transaktion/Savepoint pro Zeile, nicht pro Bestellung — eine
--      ausverkaufte Position darf die anderen Positionen derselben Bestellung
--      nicht blockieren, Ebene 2: "Ergebnis pro Position, nicht pro
--      Bestellung").
--   3. stock kann NULL sein (nicht jedes Produkt hat Bestandsführung, z. B.
--      Getränke vom Fass ohne Stückzählung) — dann keine Prüfung, immer
--      'gebucht'.
