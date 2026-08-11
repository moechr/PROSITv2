-- "Druckzeitpunkt" durch "druckt diese Ausgabestelle überhaupt einen Bon?"
-- ersetzt (hands-on geklärt, 2026-08-11).
--
-- `print_timing` bot 'eingang' (Bon läuft beim Eintreffen der Bestellung
-- heraus, als Arbeitsauftrag) oder 'fertigstellung' (Bon läuft beim
-- Abschließen heraus, als Laufzettel). Zwei Probleme damit:
--
-- 1. Die Spalte wurde beim Einreihen NIE ausgewertet -- gedruckt wurde immer
--    erst beim Abschließen. 'eingang' war also eine Einstellung ohne
--    Wirkung; die Verwaltung versprach etwas, das nicht passierte.
--
-- 2. Der angebotene Gegensatz war der falsche. Im tatsächlichen Ablauf
--    ("die bestellung kommt digital rein, wird bearbeitet und zum schluss
--    wird ein bon gedruckt für den helfer zum austragen an den korrekten
--    tisch") gibt es den Arbeitsauftrag-Fall gar nicht. Die echte
--    Unterscheidung ist eine andere: Bon am Ende -- oder die Bearbeitung
--    rein digital, ganz ohne Bon.
--
-- Deshalb eine schlichte Ja/Nein-Angabe statt eines Zeitpunkts. Das
-- bisherige Verhalten (Bon beim Abschließen) bleibt der Standard, für beide
-- alten Werte: 'eingang' hat ohnehin nie etwas anderes bewirkt, ein
-- automatisches Umdeuten auf "kein Bon" würde also stillschweigend Bons
-- abschalten, die heute herauskommen.

alter table stations add column prints_bon boolean not null default true;

comment on column stations.prints_bon is
	'false = diese Ausgabestelle arbeitet rein digital, es entsteht kein Druckauftrag (weder Arbeitsbon noch Laufzettel).';

alter table stations drop column print_timing;
