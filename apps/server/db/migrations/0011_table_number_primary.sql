-- Die Tischnummer wird überall zum primären Bezeichner (Bon, Abarbeitung,
-- Bestellansicht) statt des bisherigen freien "label" -- hands-on gemeldet,
-- 2026-08-08: "Die Tischnummer sollte meiner Meinung nach überall das
-- präsente sein. Es kann dann bei Bedarf ein 'Alias' in der Tischverwaltung
-- gesetzt werden um einen Tisch noch zusätzlich zu benennen. Aber basis soll
-- überall die tischnummer sein."

-- Backfill etwaiger NULL-Tischnummern (aktuell keine im Dev-Fest, aber die
-- Spalte war bisher nullable) -- fortlaufend je Event ab dem bisherigen
-- Höchstwert, damit die anschließende NOT NULL-Absicherung nicht bricht.
with numbered as (
	select
		t.id,
		(select coalesce(max(t2.table_number), 0) from tables t2 where t2.event_id = t.event_id)
			+ row_number() over (partition by t.event_id order by t.label) as new_number
	from tables t
	where t.table_number is null
)
update tables t set table_number = numbered.new_number
from numbered
where t.id = numbered.id;

alter table tables alter column table_number set not null;

-- label -> alias: nur noch eine optionale Zusatzbenennung, keine Pflichtangabe mehr.
alter table tables rename column label to alias;
alter table tables alter column alias drop not null;

-- Redundante Aliase ("Tisch 2" bei Tischnummer 2) leeren -- sonst stünde
-- überall unnötig "Tisch 2 · Tisch 2".
update tables set alias = null where alias = 'Tisch ' || table_number;

-- Eine Quelle der Wahrheit für die überall gleiche Anzeige (Bon, Abarbeitung,
-- Bestellansicht, Zahldialog, Verwaltung) statt dieselbe Formatierungslogik
-- in mehreren SQL-Abfragen/TS-Dateien zu duplizieren.
alter table tables add column display_name text generated always as (
	case when alias is not null and alias <> '' then 'Tisch ' || table_number || ' · ' || alias
	     else 'Tisch ' || table_number
	end
) stored;
