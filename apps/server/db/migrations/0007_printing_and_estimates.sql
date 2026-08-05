-- Druck-Warteschlange + Bon-Layout (Ebene 8) + Wartezeit-Schätzung (Ebene 7)
--
-- Druck-Modell abgeleitet aus einer echten Analyse von OrderSprinters
-- printserver/printqueue.php (siehe docs/architecture.md Ebene 8, 2026-08-05):
-- server-vermittelte Pull-Warteschlange statt Station-spricht-direkt-mit-
-- Drucker. Die Zuordnung "welche Station druckt auf welchem Drucker" ist eine
-- reine Indirektion über print_instances -- beliebig viele Stationen dürfen
-- auf dieselbe Instanz zeigen (geteilter Drucker). Der umgekehrte Fall (eine
-- Station bedient mehrere Drucker) ist mit dieser einfachen 1:1-Spalte auf
-- stations noch NICHT abgedeckt -- bewusste Vereinfachung fürs erste, siehe
-- docs/architecture.md.

create table print_instances (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	name text not null,
	created_at timestamptz not null default now()
);

alter table stations
	add column print_instance_id uuid references print_instances(id) on delete set null;

-- Eine Zeile pro tatsächlich zu druckendem Bon-Job. `payload` ist strukturiert
-- (nicht schon zu ESC/POS-Bytes gerendert) -- das eigentliche Rendern passiert
-- serverseitig beim Abholen (siehe printing/escpos.ts), damit ein späteres
-- Layout-Update (bon_settings) auch auf schon wartende Jobs wirkt, nicht nur
-- auf neu erzeugte.
create table print_jobs (
	id uuid primary key default gen_random_uuid(),
	print_instance_id uuid not null references print_instances(id) on delete cascade,
	order_line_id uuid not null references order_lines(id) on delete cascade,
	-- 'ticket' = Arbeitsbon an der Station (heute der einzige tatsächlich
	-- ausgelöste Fall) -- 'receipt' (Kassenbon bei Zahlung) ist vorbereitet,
	-- aber noch nirgends verdrahtet, der Zahldialog löst noch keinen Druck aus.
	kind text not null default 'ticket' check (kind in ('ticket', 'receipt')),
	created_at timestamptz not null default now(),
	printed_at timestamptz
);

create index print_jobs_pending_idx on print_jobs (print_instance_id, created_at) where printed_at is null;

-- Ein Bon-Layout pro Event (Singleton via event_id als Primary Key) -- ein
-- Vereinsfest hat ein Layout, nicht eines pro Station/Drucker. Textfelder statt
-- eines Rich-Layout-Formats: reicht für den grafischen Editor-Erstwurf
-- (Ebene 8 Backlog), lässt sich später erweitern, ohne bestehende Zeilen zu
-- brechen.
create table bon_settings (
	event_id uuid primary key references events(id) on delete cascade,
	header_text text not null default '',
	footer_text text not null default 'Danke für den Besuch!',
	show_prices boolean not null default true,
	show_waiter boolean not null default true,
	updated_at timestamptz not null default now()
);

-- Gleitender Mittelwert der tatsächlichen Zubereitungsdauer je Produkt
-- (docs/architecture.md Ebene 7, "geschätzte Wartezeit pro Gericht"). NULL =
-- noch keine einzige Position dieses Produkts abgeschlossen, kein Schätzwert
-- verfügbar.
alter table products
	add column avg_prep_seconds numeric;
