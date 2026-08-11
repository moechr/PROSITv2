-- Direktverkäufe beim Abarbeiten vorziehen (hands-on gewünscht, 2026-08-11).
--
-- Beim Direktverkauf steht der Gast vor der Ausgabe und wartet, während eine
-- Tischbestellung erst noch von einem Helfer ausgetragen wird. Bisher nahm
-- "1×" in "Insgesamt herzustellen" immer strikt die älteste Einheit einer
-- Produktgruppe, egal woher sie kam -- der wartende Gast stand damit hinter
-- jeder älteren Tischbestellung an.
--
-- Bewusst eine Einstellung und keine feste Regel: welche der beiden Sorten
-- Vorrang hat, ist eine Betriebsentscheidung. Wer streng nach Eingang
-- abarbeitet, soll das weiter tun können.
--
-- Default AUS: das bisherige Verhalten bleibt, bis es jemand bewusst
-- umstellt. Ein stiller Wechsel der Abarbeitungsreihenfolge wäre die
-- unangenehmste Sorte Überraschung -- man merkt sie erst, wenn der falsche
-- Bon in der Hand liegt.

alter table events add column prioritize_direktverkauf boolean not null default false;

comment on column events.prioritize_direktverkauf is
	'Wenn true, arbeitet "1×" an der Ausgabestelle innerhalb einer Produktgruppe zuerst die Direktverkäufe ab (Gast wartet vor Ort), danach nach Eingang.';
