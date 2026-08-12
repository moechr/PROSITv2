-- Wie die Bedienung ihren Tisch auswählt (hands-on gewünscht, 2026-08-13:
-- "per verwaltungs konfig schalter auswählen, ob tischnummerneingabe default
-- aktiv oder das scrollmenü verwendet werden soll").
--
-- Beides gibt es längst -- die Tischliste nach Räumen und das Zahlenfeld
-- hinter "# Tischnummer". Welches davon der Normalfall ist, hängt aber am
-- Aufbau: in einem Zelt mit 60 durchnummerierten Tischen tippt man die Nummer
-- schneller, als man sie in einer Liste findet; bei zwei Räumen mit je acht
-- benannten Tischen ist die Liste schneller und verzeihender.
--
-- Default 'liste': das bisherige Verhalten bleibt, bis es jemand umstellt.
-- Der jeweils andere Weg bleibt immer erreichbar, die Einstellung entscheidet
-- nur, was beim Öffnen schon offen ist.

alter table events add column table_entry_mode text not null default 'liste'
	check (table_entry_mode in ('liste', 'nummer'));

comment on column events.table_entry_mode is
	'Womit die Tischauswahl aufgeht: ''liste'' = Raum-/Tischliste, ''nummer'' = Zahlenfeld für die Tischnummer. Der andere Weg bleibt jeweils erreichbar.';
