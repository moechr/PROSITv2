-- Persönliche Einstellungen je Person (hands-on gewünscht, 2026-09-01): "es
-- wäre gut, wenn es noch eine anpassbare Schriftgröße pro user gespeichert
-- gibt ... ebenfalls per user einstellbar werden soll: bestätigung vor dem
-- kassieren, tischauswahl öffnet mit". Bewusst am Personal-Konto statt
-- gerätelokal (localStorage, wie die Darstellung/Theme-Einstellung) --
-- ausdrücklich entschieden, damit die Einstellungen der Person folgen, egal
-- an welchem Gerät sie sich anmeldet, nicht nur an diesem einen Tablet.
--
-- `confirm_before_payment`/`table_entry_mode` bewusst NULLABLE: NULL heißt
-- "keine persönliche Übersteuerung", es gilt weiter die event-weite Vorgabe
-- aus der Verwaltung (events.confirm_before_payment/table_entry_mode). Erst
-- ein gesetzter Wert übersteuert sie für genau diese Person. `font_scale`
-- hat kein event-weites Gegenstück, dafür NOT NULL mit Standardwert.

alter table staff add column font_scale text not null default 'normal'
	check (font_scale in ('klein', 'normal', 'gross', 'sehr-gross'));

alter table staff add column confirm_before_payment boolean;

alter table staff add column table_entry_mode text
	check (table_entry_mode is null or table_entry_mode in ('liste', 'nummer'));

comment on column staff.font_scale is
	'Persönliche Schriftgröße dieser Person, app-weit. Kein event-weites Gegenstück, deshalb NOT NULL mit Standardwert "normal".';
comment on column staff.confirm_before_payment is
	'Persönliche Übersteuerung von events.confirm_before_payment. NULL = kein Override, es gilt die event-weite Vorgabe.';
comment on column staff.table_entry_mode is
	'Persönliche Übersteuerung von events.table_entry_mode (Liste/Zahlenfeld). NULL = kein Override, es gilt die event-weite Vorgabe.';
