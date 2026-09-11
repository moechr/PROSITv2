-- Eigenes Bon-Layout für den Direktverkauf (hands-on vorgemerkt 2026-09-02:
-- "der dv bon soll ein eigenes layout bekommen. ist auch ein ganz anderer bon
-- typ", beauftragt 2026-09-11). Auf Rückfrage: BEIDE DV-Zettel bekommen ein
-- eigenes Layout -- der Arbeitsbon an der Station und der Abholschein für den
-- Gast --, und der Arbeitsbon soll wahlweise je Teil ODER als Sammelzettel je
-- Bestellung und Station kommen ("konfigurierbar beide Optionen").
--
-- 1. Zwei weitere Bausteinlisten neben `blocks` (Tischbestellung). Gleiche
--    Konvention wie dort: NULL heißt "noch nie bearbeitet", dann baut der
--    Server eine Standardliste. Gerätesachen (Papierbreite, Schrift, Umlaute)
--    bleiben gemeinsam -- sie beschreiben den Drucker, nicht den Zettel.

alter table bon_settings add column dv_blocks jsonb;
alter table bon_settings add column receipt_blocks jsonb;
alter table bon_settings add column dv_ticket_mode text not null default 'je_position'
	check (dv_ticket_mode in ('je_position', 'sammel'));

comment on column bon_settings.dv_blocks is
	'Bausteinliste des Direktverkaufs-Arbeitsbons an der Station. NULL = Standardliste.';
comment on column bon_settings.receipt_blocks is
	'Bausteinliste des Abholscheins, den der Gast an der POS-Kasse bekommt. NULL = Standardliste aus den alten Kopf/Fuß/Preis-Spalten.';
comment on column bon_settings.dv_ticket_mode is
	'je_position = ein Arbeitsbon je Teil wie bei Tischen; sammel = ein Zettel je DV-Bestellung und Station.';

-- 2. Der Sammelzettel als eigene Auftragsart. Ein Auftrag bleibt genau ein
--    Stück Papier -- das ist die Voraussetzung dafür, dass Druck-Agent,
--    Spooler, Ablaufgrenze und Nachdruck unverändert weiterlaufen. Welche
--    Positionen draufstehen, hält `order_line_ids` fest (nicht "alle der
--    Bestellung"): ein nachträglich hinzugefügter Ersatzartikel bekommt so
--    einen eigenen Zettel, statt die schon gedruckten noch einmal zu wiederholen.

alter table print_jobs add column order_line_ids uuid[];

comment on column print_jobs.order_line_ids is
	'Nur kind = sammel: die Positionen auf diesem Zettel. Druckstatus, Storno und Nachdruck einer Position suchen hier mit.';

-- Arbeitsbons merken sich ab jetzt ihre Station (vorher nur beim Abholschein):
-- der neue Baustein "Abholstelle" braucht sie, und bei zwei Stationen an
-- einem Drucker ist der Drucker allein nicht eindeutig. Bestehende Zeilen
-- behalten NULL, der Baustein entfällt dort einfach.
alter table print_jobs drop constraint if exists print_jobs_kind_check;
alter table print_jobs drop constraint if exists print_jobs_kind_columns_check;
alter table print_jobs add constraint print_jobs_kind_check
	check (kind in ('ticket', 'receipt', 'storno', 'sammel'));
alter table print_jobs add constraint print_jobs_kind_columns_check check (
	(kind in ('ticket', 'storno') and order_line_id is not null and order_id is null and order_line_ids is null)
	or (kind = 'receipt' and order_id is not null and order_line_id is null and order_line_ids is null)
	or (kind = 'sammel' and order_id is not null and station_id is not null and order_line_id is null
	    and order_line_ids is not null and cardinality(order_line_ids) > 0)
);

-- Die Stationsansicht schlägt je Position ihren neuesten Auftrag nach
-- (orderStatus.ts, `print_job`-Lateral) -- jetzt über BEIDE Wege. Bisher gab
-- es dafür gar keinen Index (jede Position ein Durchlauf über alle
-- Aufträge); mit dem zweiten Weg per Array ohne GIN-Index würde das bei
-- einem langen Festabend spürbar.
create index print_jobs_order_line_id_idx on print_jobs (order_line_id) where order_line_id is not null;
create index print_jobs_order_line_ids_idx on print_jobs using gin (order_line_ids) where order_line_ids is not null;
