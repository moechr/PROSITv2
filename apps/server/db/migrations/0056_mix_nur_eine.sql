-- Zusammenstellbares Getränk mit nur EINER Auswahl (Wodka + Cola oder
-- Wasser oder Fanta): Die Bedienung wählt genau eine Zutat, einfach. Ohne
-- Haken bleibt es beim freien Zusammenstellen (Cocktails: mehrere, mehrfach).
-- Gilt nur zusammen mit is_mixable.
alter table products add column mix_single boolean not null default false;
