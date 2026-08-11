-- Direktverkaufs-Bons heißen "DV-9001" statt "Tisch 9001".
--
-- Grund (hands-on gemeldet, 2026-08-10): ein Direktverkauf hat gar keinen
-- Tisch -- der Gast steht am Stand und nimmt seinen Bon mit. Die Bezeichnung
-- "Tisch 9001" führt an der Ausgabe in die Irre, weil sie nach einem Platz
-- im Zelt aussieht, den es nicht gibt. An einer Ausgabestelle stehen beide
-- Sorten nebeneinander; sie müssen auf einen Blick unterscheidbar sein.
--
-- Umgesetzt an der erzeugten Spalte `display_name` und damit an genau EINER
-- Stelle: sie ist seit 0011 die gemeinsame Quelle für Bon, Abarbeitung,
-- Bestellansicht, Zahldialog und Verwaltung. Wer sie liest, bekommt die neue
-- Bezeichnung ohne eigenes Zutun.
--
-- Die Markierung kommt als eigene Spalte auf `tables`, nicht über die
-- Tischnummer (>= 9000) und nicht über den Raum: eine erzeugte Spalte darf
-- nur Werte derselben Zeile verwenden, und eine magische Zahl im Schema wäre
-- eine stille Kopplung an die Nummernvergabe in direktverkauf.ts.

alter table tables add column is_direktverkauf boolean not null default false;

-- Bestehende Bons nachtragen -- sie hängen alle im Direktverkaufs-Raum (0015).
update tables t
set is_direktverkauf = true
from rooms r
where r.id = t.room_id and r.is_direktverkauf;

-- Erzeugte Spalten lassen sich nicht ändern, nur ersetzen. Kein Datenverlust:
-- der Inhalt wird ohnehin aus den anderen Spalten berechnet.
alter table tables drop column display_name;

alter table tables add column display_name text generated always as (
	case
		-- Kein Alias-Zweig: ein Direktverkaufs-Bon bekommt nie einen.
		when is_direktverkauf then 'DV-' || table_number
		when alias is not null and alias <> '' then 'Tisch ' || table_number || ' · ' || alias
		else 'Tisch ' || table_number
	end
) stored;
