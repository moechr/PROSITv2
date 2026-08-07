-- Eigene Kategorien-Tabelle statt reinem Freitext auf products.category
-- (Ebene 11, hands-on gemeldet, 2026-08-08: "eigene Kategorien-Tabelle mit
-- fester Sortierung" statt nur Freitext) -- Kategorien lassen sich jetzt
-- leer anlegen, umbenennen und per fester Reihenfolge sortieren, nicht mehr
-- nur implizit aus den tatsächlich genutzten Produkt-Werten abgeleitet und
-- alphabetisch sortiert.
create table categories (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	name text not null,
	sort_order integer not null default 0
);

-- Backfill: jede bisher genutzte Freitext-Kategorie wird zu einer echten
-- Zeile, alphabetisch nummeriert -- kein bestehendes Produkt verliert dabei
-- seine Kategorie.
insert into categories (event_id, name, sort_order)
select event_id, category, row_number() over (partition by event_id order by category) - 1
from (select distinct event_id, category from products where category <> '') as used;

alter table products add column category_id uuid references categories(id) on delete set null;

update products p set category_id = c.id
from categories c
where c.event_id = p.event_id and c.name = p.category and p.category <> '';

alter table products drop column category;
