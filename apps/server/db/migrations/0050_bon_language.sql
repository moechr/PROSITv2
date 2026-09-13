-- Sprache der gedruckten Bons (Zweisprachigkeit). Bewusst unabhängig von der
-- Sprache, die jemand in der App eingestellt hat: An einem Fest bedienen
-- vielleicht englischsprachige Aushilfen, die Küche liest aber Deutsch -- und
-- ein Bon ist für die Küche. Ein Wert für das ganze Event, Deutsch wie bisher.
--
-- Übersetzt werden nur die festen Bestandteile (Anmerkung, Summe, Abholung,
-- STORNO, "Tisch", Datumsformat). Produktnamen und selbst eingetragene Texte
-- im Bon-Layout bleiben, wie sie eingetragen wurden.
alter table bon_settings add column language text not null default 'de' check (language in ('de', 'en'));
