-- „Erkennen“ in Verwaltung › Geräte: Der Agent druckt auf eine gemeldete
-- Warteschlange einen Zettel mit ihrem Namen, damit man zwei gleiche
-- USB-Drucker auseinanderhalten kann. Auch für Warteschlangen, die noch keinem
-- Drucker in PROSIT zugeordnet sind -- deshalb am Agenten, nicht an
-- print_instances.
--
-- Wie beim Leeren der Warteschlange (0058_druckstau) geht die Verbindung vom
-- Agenten aus: Er meldet seine Warteschlangen (POST /print-agents/me/printers)
-- und bekommt in der Antwort den offenen Auftrag mit. Das Ergebnis schickt er
-- mit der nächsten Meldung zurück.
alter table print_agents add column erkennen_id uuid;
alter table print_agents add column erkennen_queue text;
alter table print_agents add column erkennen_at timestamptz;
alter table print_agents add column erkennen_ergebnis jsonb;

comment on column print_agents.erkennen_id is
	'Laufender oder letzter Auftrag "Erkennen". Offen, solange erkennen_ergebnis NULL ist; verfällt nach kurzer Zeit (printing/erkennen.ts).';
comment on column print_agents.erkennen_ergebnis is
	'{"ok": bool, "fehler": text|null} vom Agenten, NULL solange offen.';
