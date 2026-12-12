-- Arbeitsbon schließt die Position ab (hands-on 2026-12-12: "im modus wo der
-- bon direkt gedruckt wird hat die bedienung dann immer noch die order als in
-- bearbeitung drin stehen, wenn es am display nicht abgehakt wird?").
--
-- Im Modus 'eingang' kommt der Arbeitsbon heraus, der Status der Position
-- blieb aber 'offen', bis jemand am Display abhakte. Arbeitet eine Station nur
-- mit dem Bon, hakt niemand ab: Die Bedienung sieht alles dauerhaft "in
-- Bearbeitung", das Display zeigt nur die ältesten 200, und die offenen
-- Positionen wachsen den ganzen Abend (Lasttest 2026-10-29: 8.400 offene,
-- Postgres bis 258 % CPU).
--
-- Mit dem Haken gilt der bestätigte Druck als erledigt
-- (printing/druckAbschluss.ts). Eine eigene Spalte statt eines vierten
-- bon_mode-Werts: Einreihen, Storno-Bon und Sammelzettel prüfen weiter nur
-- `bon_mode = 'eingang'` und bleiben unberührt.

alter table stations add column arbeitsbon_schliesst_ab boolean not null default false;

comment on column stations.arbeitsbon_schliesst_ab is
	'Nur bei bon_mode = eingang: Der bestätigte Druck des Arbeitsbons schließt die Position ab (fertig), ohne Abhaken am Display.';
