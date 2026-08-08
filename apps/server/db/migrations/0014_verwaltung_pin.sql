-- Ebene 11, hands-on gemeldet 2026-08-08: "das verwaltungsmenü soll über
-- eine pin gesperrt sein" -- ein einzelner, geteilter PIN fürs ganze
-- Verwaltungsmenü (kein Login pro Person, siehe docs/architecture.md "kein
-- Kassen-Login"), rein gegen zufälligen/versehentlichen Zugriff (jemand
-- tippt aus Neugier drauf, ein unbeaufsichtigtes Gerät liegt rum) -- kein
-- echter Sicherheitsmechanismus gegen jemanden, der gezielt die API selbst
-- anspricht. NULL = kein PIN gesetzt = Verwaltung weiterhin frei zugänglich
-- (Standardverhalten wie bisher, verhindert außerdem ein Aussperren beim
-- allerersten Einrichten, bevor überhaupt ein PIN vergeben wurde).
alter table events add column verwaltung_pin text;
