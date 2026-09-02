-- Produktauswahl per Kategorie-Kacheln oder per Buchstaben-Schnellsuche
-- (hands-on gewünscht, 2026-09-02: "du kannst mit der integration beginnen"
-- nach mehreren Mockup-Runden zu "Produktsuche über verbleibende Buchstaben").
--
-- Gleiches Zwei-Ebenen-Muster wie table_entry_mode (0026_table_entry_mode.sql/
-- 0044_staff_preferences.sql): ein event-weiter Standard (Verwaltung → Event)
-- plus eine persönliche Übersteuerung je Person, NULL = keine Übersteuerung,
-- es gilt der event-weite Standard. Bewusst beide Spalten in einer Migration,
-- anders als beim historischen table_entry_mode-Paar (dort zeitlich
-- auseinandergezogen) -- hier gehören beide von Anfang an zusammen.

alter table events add column product_picker_mode text not null default 'kacheln'
	check (product_picker_mode in ('kacheln', 'suche'));

comment on column events.product_picker_mode is
	'Womit die Produktauswahl beim Bestellen/Kassieren aufgeht: ''kacheln'' = Kategorie-Kacheln (bisheriges Verhalten), ''suche'' = Buchstaben-Schnellsuche. Der jeweils andere Weg bleibt über den Umschalter im Kopf jederzeit erreichbar.';

alter table staff add column product_picker_mode text
	check (product_picker_mode is null or product_picker_mode in ('kacheln', 'suche'));

comment on column staff.product_picker_mode is
	'Persönliche Übersteuerung von events.product_picker_mode. NULL = kein Override, es gilt die event-weite Vorgabe.';
