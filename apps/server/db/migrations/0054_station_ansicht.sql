-- Ansicht der Ausgabestelle je Gerät voreinstellen (hands-on 2026-12-11:
-- "super wäre es noch, wenn man den modus beides / gesamt auch schon
-- voreinstellen kann", Weg 1: im Geräteprofil).
--
-- Bisher hing die Ansicht allein an der Adresse (?ansicht=gesamt). Ein Kiosk,
-- der beim Einschalten über seine Zuordnung in die Ausgabestelle springt, kam
-- deshalb nach jedem Neustart in "Beides" an, auch wenn dort ein Bildschirm
-- hängt, der nur die Gesamtübersicht zeigen soll.
--
-- In beiden Tabellen, aus demselben Grund wie die Ausgabestelle selbst:
-- `device_profiles` bereitet die Maschine vor, `device_roles` ist das, was der
-- Browser beim Einschalten fragt (die Provisionierung kopiert vom einen ins
-- andere, siehe routes/provisioning.ts). NULL = Vorgabe der Seite ("beide"),
-- damit bestehende Geräte nichts merken.

alter table device_profiles add column station_ansicht text
	check (station_ansicht in ('beide', 'gesamt'));

comment on column device_profiles.station_ansicht is
	'Ansicht der Ausgabestelle beim Einschalten: beide (Tische + Gesamt) oder gesamt. NULL = beide.';

alter table device_roles add column station_ansicht text
	check (station_ansicht in ('beide', 'gesamt'));

comment on column device_roles.station_ansicht is
	'Ansicht der Ausgabestelle beim Einschalten, aus dem Geräteprofil übernommen. NULL = beide.';
