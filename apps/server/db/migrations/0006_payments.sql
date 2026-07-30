-- Teilzahlung + Trinkgeld (Ebene 1, Bassist-Vorbild S.20-25): eine
-- order_line kann jetzt in mehreren Schritten bezahlt werden (verschiedene
-- Gäste am selben Tisch), nicht mehr nur "ganz oder gar nicht".
--
-- paid_qty ersetzt die bisherige boolesche Lesart von paid_at (null/gesetzt)
-- -- offen ist eine Zeile jetzt, solange paid_qty < qty. paid_at bleibt als
-- Zeitpunkt "wann wurde diese Zeile vollständig bezahlt" erhalten (gesetzt,
-- sobald paid_qty = qty erreicht), ist aber nicht mehr die Quelle der
-- Wahrheit für "offen/bezahlt" -- das ist jetzt paid_qty.
alter table order_lines add column paid_qty integer not null default 0 check (paid_qty >= 0 and paid_qty <= qty);

-- Ein Kassiervorgang (ein Tap auf "Als bezahlt markieren") kann mehrere
-- Zeilen und/oder nur einen Teil einer Zeile abdecken -- payment_lines hält
-- fest, wie viele Einheiten welcher Zeile in diesem Vorgang beglichen
-- wurden. Trinkgeld hängt am Vorgang, nicht an einer einzelnen Position
-- (Ebene 3: Audit-Trail statt Kassenmodul, s. docs/architecture.md).
create table payments (
	id uuid primary key default gen_random_uuid(),
	table_id uuid not null references tables(id) on delete cascade,
	amount numeric(8, 2) not null,
	tip_amount numeric(8, 2) not null default 0,
	waiter_name text,
	paid_at timestamptz not null default now()
);

create table payment_lines (
	payment_id uuid not null references payments(id) on delete cascade,
	order_line_id uuid not null references order_lines(id) on delete cascade,
	qty integer not null check (qty > 0),
	primary key (payment_id, order_line_id)
);

create index payments_table_id_idx on payments (table_id);
