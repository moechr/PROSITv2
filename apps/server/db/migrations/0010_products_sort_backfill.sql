-- products.sort_order existierte schon seit 0001_init.sql, wurde aber nie
-- gesetzt (immer 0) -- GET /menu und GET /products sortieren zwar schon
-- "order by sort_order, name", mit lauter Nullen war das effektiv nur
-- alphabetisch. Ebene 11, hands-on gemeldet, 2026-08-08: "die sortierung
-- der speisekarte sollte auch innerhalb einer kategorie angepasst werden
-- können" -- braucht echte, pro Kategorie eindeutige Werte, sonst findet
-- die Auf/Ab-Nachbar-Suche (POST /products/:id/move) bei lauter Nullen nie
-- einen eindeutigen Nachbarn. Backfill übernimmt die bisherige (effektiv
-- alphabetische) Anzeigereihenfolge 1:1 als Ausgangspunkt, verändert also
-- optisch nichts.
with ranked as (
	select id, row_number() over (partition by event_id, category_id order by sort_order, name) - 1 as rn
	from products
)
update products p set sort_order = ranked.rn
from ranked
where p.id = ranked.id;
