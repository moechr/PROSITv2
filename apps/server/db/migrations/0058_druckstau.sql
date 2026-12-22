-- Hängende Druckaufträge aus der Verwaltung löschen (Festtag-Tests
-- 2026-12-19: 109 Bons steckten in der CUPS-Warteschlange eines Knotens, für
-- PROSIT galten sie als gedruckt; leeren ging nur per ssh).
--
-- Der Agent meldet, wie viele Aufträge im Drucksystem SEINES Rechners stecken,
-- und holt sich mit derselben Meldung den Auftrag zum Leeren ab. Der Server
-- kann den Rechner nicht selbst ansprechen, die Verbindung geht immer vom
-- Agenten aus.
alter table print_instances add column geraet_jobs int;
alter table print_instances add column geraet_jobs_at timestamptz;
alter table print_instances add column geraet_leeren_id uuid;
alter table print_instances add column geraet_leeren_at timestamptz;
alter table print_instances add column geraet_leeren_ergebnis jsonb;

comment on column print_instances.geraet_jobs is
	'Aufträge in der Warteschlange des Betriebssystems, zuletzt vom Agenten gemeldet (geraet_jobs_at). NULL = meldet nichts (kein Agent, Netzwerk- oder Dateiziel).';
comment on column print_instances.geraet_leeren_id is
	'Laufender oder letzter Auftrag "Warteschlange am Gerät leeren". Offen, solange geraet_leeren_ergebnis NULL ist; verfällt nach kurzer Zeit (printing/druckstau.ts).';
