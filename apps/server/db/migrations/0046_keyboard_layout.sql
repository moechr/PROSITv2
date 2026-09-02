-- Tastatur-Anordnung der Buchstaben-Schnellsuche (Migration 0045) als
-- persönliche Einstellung statt eines Umschalters direkt in der Suche
-- (hands-on gewünscht, 2026-09-02: "Den Alphabet Tastatur slider in die
-- Einstellungen verlagern" -- die Suche selbst sollte auf einem iPhone
-- kompakter werden, jede Wahl weniger direkt darin hilft dabei).
--
-- Gleiches Ein-Ebenen-Muster wie font_scale (0044_staff_preferences.sql):
-- eine reine Geräte-/Personen-Vorliebe OHNE event-weites Gegenstück -- es
-- gibt keinen sinnvollen "Standard fürs ganze Fest", das ist Geschmackssache
-- je Person. Deshalb NOT NULL mit Standardwert statt einer Übersteuerung
-- einer Verwaltungs-Vorgabe.

alter table staff add column keyboard_layout text not null default 'alphabet'
	check (keyboard_layout in ('alphabet', 'qwertz'));

comment on column staff.keyboard_layout is
	'Persönliche Tastatur-Anordnung in der Buchstaben-Schnellsuche (Migration 0045): "alphabet" = A-Z-Raster, "qwertz" = Tastaturzeilen. Kein event-weites Gegenstück, wie font_scale.';
