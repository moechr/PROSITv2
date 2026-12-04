-- Arbeitsbons papiersparend, Wichtiges groß (hands-on 2026-12-04: "den
-- default bon noch sinnvoller gestalten. die arbeitsbons papiersparend und
-- wichtiges groß", Vorschläge 1-5 beauftragt, "5 konfigurierbar").
--
-- 1. Vorlage je Fest. Solange niemand das Bon-Layout bearbeitet hat, baut der
--    Server die Bausteinliste selbst (renderTicket.ts, bonBloecke()). Welche
--    Liste, entscheidet ab jetzt diese Spalte: 'klassisch' ist der Bon wie
--    bisher, 'kompakt' der neue (großer Tisch, Artikel und Anmerkung hoch,
--    kein Preis/Fußtext/zweiter Zeitstempel). Gleiches Muster wie 0036:
--    bestehende Feste behalten ihr Papier ('klassisch' beim Anlegen der
--    Spalte), erst danach wird 'kompakt' der Spalten-Default für neue Feste.
--    Ein rückwirkender Wechsel wäre genau das, was ein Update nicht darf: Der
--    Bon sähe am nächsten Festabend plötzlich anders aus.

alter table events add column bon_vorgabe text not null default 'klassisch'
	check (bon_vorgabe in ('klassisch', 'kompakt'));
alter table events alter column bon_vorgabe set default 'kompakt';

comment on column events.bon_vorgabe is
	'Vorlage für nie bearbeitete Bon-Layouts: klassisch (vor 0053) oder kompakt. Neue Feste: kompakt.';

-- 2. Knapper Abriss: GS V 66 0 (bis zur Schnittkante vorschieben, dann
--    schneiden) statt drei Zeilen Vorschub + GS V 1. NULL = folgt der Vorlage
--    (kompakt -> knapp), damit auch hier ein bestehendes Fest nichts merkt.

alter table bon_settings add column knapper_abriss boolean;

comment on column bon_settings.knapper_abriss is
	'true = GS V 66 0 (Drucker schiebt bis zum Messer vor), false = 3 Zeilen Vorschub + Schnitt. NULL = nach events.bon_vorgabe.';

-- 3. Sammelzettel auch für Tische -- wie dv_ticket_mode (0048), nur für
--    Tischbestellungen. Vorgabe bleibt je Teil: Dort nimmt der Helfer jeden
--    Zettel mit dem Teller an den Tisch.

alter table bon_settings add column table_ticket_mode text not null default 'je_position'
	check (table_ticket_mode in ('je_position', 'sammel'));

comment on column bon_settings.table_ticket_mode is
	'je_position = ein Arbeitsbon je Teil; sammel = ein Zettel je Tischbestellung und Station ("6x Bier").';
