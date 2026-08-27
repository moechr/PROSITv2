-- Festprofil (Ebene 11, hands-on 2026-08-27): Derselbe Hardware-Satz wandert
-- zwischen Festen, die Topologie ändert sich dabei ("Server mal auf einer
-- Station, mal separat"). Der komplette Einrichtungsstand soll sich in einem
-- Schritt wieder aufspielen lassen -- inklusive Drucker, gekoppelter Agenten
-- und der Frage, welches Tablet welche Ausgabestelle ist.
--
-- Zwei Dinge fehlten dafür in der Datenbank.

-- 1. Welches Gerät ist welche Station?
--
-- Existierte bisher NIRGENDS -- weder hier noch im localStorage. Die Station
-- steckte allein in der URL (/station/:id), also im Lesezeichen des jeweiligen
-- Geräts. Beim Aufbau musste sie an jedem Display neu ausgewählt werden.
--
-- `device_id` ist die schon vorhandene, geräteeigene Zufallskennung aus
-- apps/web/src/lib/deviceId.ts (localStorage `prosit-device-id`) -- dieselbe,
-- auf der die Geräte-Übersicht aufbaut. Kein neues Identitätskonzept, kein
-- Fingerprinting.
create table device_roles (
	device_id text not null,
	event_id uuid not null references events(id) on delete cascade,
	role text not null check (role in ('bedienung', 'station', 'kasse', 'verwaltung')),
	-- Nur für 'station' gefüllt: die anderen Rollen haben kein Ziel innerhalb
	-- ihrer Ansicht. `on delete cascade`, weil eine gelöschte Station keine
	-- Zuordnung mehr tragen kann.
	station_id uuid references stations(id) on delete cascade,
	-- Anzeigename des Geräts ("Theke links") -- bisher rein gerätelokal und
	-- damit beim Aufbau jedes Mal neu zu vergeben.
	name text,
	primary key (device_id, event_id)
);

-- 2. Ist die Drucker-Adresse an DIESEM Ort schon bestätigt?
--
-- Adressen sind das Einzige, was sich beim Topologiewechsel wirklich ändert:
-- Ein Netzwerkdrucker hat an einem anderen Ort eine andere IP. Ein Profil
-- bringt die zuletzt bekannte Adresse mit -- die ist als Ausgangspunkt
-- wertvoll, als stille Wahrheit aber gefährlich.
--
-- Deshalb: Nach einem Profil-Restore steht hier `null` ("ungeprüft"), und die
-- Verwaltung fordert einen Testdruck an. Erst der setzt den Zeitstempel. So
-- steht nach dem Aufbau nie eine veraltete IP unbemerkt in der Konfiguration
-- -- der wahrscheinlichste Fehler in genau diesem Szenario.
alter table print_instances add column if not exists address_confirmed_at timestamptz;

comment on column print_instances.address_confirmed_at is
	'Wann die Adresse zuletzt durch einen erfolgreichen Testdruck bestätigt wurde. NULL = ungeprüft (z. B. frisch aus einem Festprofil übernommen).';
