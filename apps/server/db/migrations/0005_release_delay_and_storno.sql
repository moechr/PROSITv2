-- Neue Anforderung: eine Position soll nach dem Absenden noch stornierbar
-- sein — vor der Freigabe unsichtbar für die Station (freies "Ändern" durch
-- Neu-Bestellen der korrigierten Position), nach der Freigabe sichtbar mit
-- Storno-Markierung (vgl. OrderSprinter: einmal gedruckt/an die Station
-- gegangen, wird ein Entfernen nie kommentarlos, sondern erzeugt einen
-- Storno-Beleg — hier ohne echten Druck, nur als sichtbarer Status).
--
-- release_delay_seconds ist bewusst pro Station, nicht pro Kategorie
-- (OrderSprinter trennt nur food/drinks global) — passt zu Ebene 7, wo die
-- Anzahl/Konfiguration der Stationen schon frei ist. 0 = sofort sichtbar,
-- entspricht OrderSprinter "Nur Arbeitsbons" (Ausschank-Fall).
alter table stations add column release_delay_seconds integer not null default 0;

alter table order_lines drop constraint order_lines_status_check;
alter table order_lines
	add constraint order_lines_status_check
	check (status in ('offen', 'in_arbeit', 'fertig', 'serviert', 'storniert'));
