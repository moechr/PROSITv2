-- Der Bon als zusammenklickbare Bausteinliste (hands-on gewünscht,
-- 2026-08-13: "beim bon editor denke ich eher an ein fenster bei dem ich die
-- einzelnen bausteine zusammenklicken kann und dann eine vorschau gezeigt
-- wird, wie der fertige bon aussieht").
--
-- Vorher: feste Reihenfolge im Code, dazu ein paar An/Aus-Schalter. Damit
-- ließ sich nur weglassen, was jemand vorgesehen hatte -- nicht umstellen,
-- nicht doppelt verwenden, nicht neu zusammensetzen.
--
-- `blocks` ist die neue Wahrheit. Die alten Spalten (header_text, footer_text,
-- show_prices, show_waiter, show_ordered_at, show_printed_at, title_size,
-- product_size) bleiben stehen, werden aber nicht mehr gelesen: sie sind die
-- Grundlage für die einmalige Übersetzung unten und halten ältere
-- Sicherungsdateien lesbar. Gerätesachen (Papierbreite, Schriftart,
-- ascii_only) bleiben eigene Spalten -- sie beschreiben den Drucker, nicht
-- den Zettel.
--
-- NULL heißt "noch nie bearbeitet": dann baut der Server die Liste aus den
-- alten Werten. Damit sieht der Bon nach dem Update aus wie vorher, ohne dass
-- jemand etwas tun muss.

alter table bon_settings add column blocks jsonb;

comment on column bon_settings.blocks is
	'Bausteinliste des Bons (Reihenfolge zählt). NULL = noch nie im Editor bearbeitet, dann gilt die aus den alten Spalten abgeleitete Standardliste.';
