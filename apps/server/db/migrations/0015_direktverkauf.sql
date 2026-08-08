-- Ebene 11, hands-on gemeldet 2026-08-08: "dann soll es auch einen
-- direktverkaufsmöglichkeit geben. dies aber nur, wenn es in der konfig
-- aktiviert wird." Bon-Verkauf-Modell (per Rückfrage bestätigt): eine
-- zentrale Kasse verkauft einen Bon, der Gast läuft damit zu den
-- zuständigen Ausgabestellen -- kein neues Datenmodell für "Bestellung",
-- ein Direktverkauf ist einfach eine ganz normale, aber sofort bezahlte
-- Tisch-Bestellung in einem eigenen, aus dem normalen Sitzplan
-- ausgeblendeten Raum. `is_direktverkauf` markiert diesen einen
-- Sonder-Raum pro Event (wird bei der ersten Kassierung automatisch
-- angelegt, siehe routes/direktverkauf.ts).
alter table rooms add column is_direktverkauf boolean not null default false;

-- Sechster globaler Event-Schalter im selben PATCH /event-Mechanismus wie
-- die fünf bestehenden (Sofortabrechnung/Rückgeld als Trinkgeld/Halte-
-- Pause/Unbedruckte Positionen/Bestätigung vor dem Kassieren) -- Default
-- aus, Direktverkauf ist nur sichtbar/nutzbar, wenn explizit eingeschaltet.
alter table events add column direktverkauf_enabled boolean not null default false;
