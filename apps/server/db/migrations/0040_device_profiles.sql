-- Geräteprofile: was eine MASCHINE beim Aufbau werden soll (Ebene 11,
-- Auto-Provisionierung).
--
-- Abgrenzung zu `device_roles` (Migration 0039): Dort geht es um einen
-- Browser -- die Kennung entsteht im `localStorage`, also erst, wenn jemand
-- am Gerät die App geöffnet hat. Damit lässt sich nichts VORBEREITEN, und
-- genau das ist der Zweck hier: Auf der Werkbank steht schon fest, dass die
-- Maschine mit dem Hostnamen `kueche-pi` die Ausgabestelle Küche zeigt, den
-- Druck-Agenten betreibt und den Küchendrucker bedient. Die Maschine bringt
-- ihren Hostnamen selbst mit (er wird beim Aufsetzen des Systems vergeben,
-- beim Raspberry Pi sogar schon im Imager), holt sich daran ihr Profil und
-- richtet sich danach selbst ein.
--
-- Beide Tabellen bleiben nebeneinander bestehen und beißen sich nicht:
-- `device_profiles` beantwortet "was soll diese Maschine sein", `device_roles`
-- "welche Ausgabestelle zeigt dieser Browser". Die Provisionierung schreibt
-- die Kiosk-Adresse mit `?geraet=<hostname>`, worüber der Browser sich beim
-- ersten Start selbst in `device_roles` einträgt -- danach gilt für ihn
-- dieselbe Mechanik wie für ein von Hand zugeordnetes Tablet.
create table device_profiles (
	event_id uuid not null references events(id) on delete cascade,
	-- Die Identität der Maschine. Klein geschrieben gespeichert, weil
	-- Hostnamen im Netz ohnehin nicht zwischen Groß- und Kleinschreibung
	-- unterscheiden -- sonst wäre "Kueche-PI" ein anderes Gerät als
	-- "kueche-pi", und der Fehler fiele erst beim Aufbau auf.
	hostname text not null check (hostname = lower(hostname) and length(hostname) between 1 and 63),
	role text not null check (role in ('bedienung', 'station', 'kasse', 'verwaltung')),
	station_id uuid references stations(id) on delete set null,
	-- Läuft auf dieser Maschine der Druck-Agent? Das ist genau die Frage
	-- "hängt hier ein Drucker dran" -- bisher beantwortete sie sich dadurch,
	-- dass jemand den Agenten von Hand installierte.
	agent_enabled boolean not null default false,
	-- Freier Anzeigename für die Verwaltung ("Küchen-Display hinten links").
	label text,
	created_at timestamptz not null default now(),
	-- Wann sich die Maschine zuletzt ihr Profil geholt hat. In der Verwaltung
	-- die Antwort auf "ist die Kiste schon durch?" -- beim Aufbau die
	-- eigentliche Fortschrittsanzeige.
	provisioned_at timestamptz,
	primary key (event_id, hostname)
);

-- Welche Drucker diese Maschine bedient, und wie sie dort heißen.
--
-- `target` ist die Abbildung auf das lokale System: `os:<Warteschlange>`
-- druckt über CUPS bzw. die Windows-Druckerwarteschlange, `file:<Pfad>`
-- schreibt zum Ausprobieren in eine Datei. Dieselbe Schreibweise wie in der
-- `config.json` des Agenten (apps/print-agent/src/config.ts) -- sie zieht mit
-- diesem Schritt nur von der einzelnen Maschine auf den Server um, damit sie
-- vorbereitbar wird und ins Festprofil mitwandert.
create table device_profile_printers (
	event_id uuid not null,
	hostname text not null,
	print_instance_id uuid not null references print_instances(id) on delete cascade,
	target text not null,
	-- Soll die Provisionierung die Warteschlange selbst anlegen? Für einen
	-- Netzwerkdrucker geht das (Adresse und Port stehen in `print_instances`),
	-- für einen USB-Drucker nicht -- den meldet das Betriebssystem selbst an,
	-- unter einem Namen, den erst die Maschine kennt.
	auto_create boolean not null default false,
	primary key (event_id, hostname, print_instance_id),
	foreign key (event_id, hostname) references device_profiles(event_id, hostname) on delete cascade
);

-- Aufbaumodus: Zeitfenster, in dem sich fremde Maschinen ihr Profil abholen
-- und einen Agent-Zugang ausstellen lassen dürfen.
--
-- Ohne dieses Fenster gäbe es ein Henne-Ei-Problem: Eine frisch aufgesetzte
-- Maschine hat noch nichts, womit sie sich ausweisen könnte -- und der
-- Vorgang, der ihr einen Zugang verschafft, wäre selbst zugangspflichtig.
-- Die Alternative wäre ein Geheimnis je Maschine, das beim Aufsetzen
-- abgetippt wird; das widerspricht dem Ziel, gar nichts abtippen zu müssen.
--
-- Deshalb ein ausdrücklich eingeschaltetes, ablaufendes Fenster statt einer
-- Dauerlücke: Beim Aufbau schaltet man es ein, danach schließt es sich von
-- selbst. Ein Angreifer im Festnetz während dieses Fensters könnte sich als
-- Station ausgeben -- dasselbe Vertrauensmodell, unter dem im Zelt ohnehin
-- jedes Gerät im WLAN steht, aber eben zeitlich begrenzt statt immer.
alter table events add column provisioning_until timestamptz;
