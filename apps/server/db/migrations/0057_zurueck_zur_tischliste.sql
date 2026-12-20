-- Nach dem Abschicken (und bei Sofortabrechnung nach dem Abkassieren) zurück
-- zur Tischliste bzw. zum Zahlenfeld (Feedback Weihnachtsfeier 2026-12-19:
-- Bedienungen gingen zum nächsten Tisch und bestellten versehentlich weiter
-- auf den alten, weil die App auf dem gerade abgeschlossenen Tisch stehen
-- blieb).
--
-- Default AN: das ist das neue gewünschte Verhalten, und genau wer nicht
-- daran denkt, bräuchte es. Wer an einem Stand mit wenigen Tischen lieber am
-- Tisch bleibt, schaltet es in der Verwaltung → Event ab.
alter table events add column return_to_tables_after_order boolean not null default true;
