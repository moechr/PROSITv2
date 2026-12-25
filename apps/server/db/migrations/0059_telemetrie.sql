-- Telemetrie im Betrieb (docs/konzept-telemetrie.md, Stufe 1): Zählerpakete
-- und Geräteprotokolle der Handys, Kassen und Stationsbildschirme.
--
-- Der Schalter steht vorerst auf AUS. Laut Konzept wird er erst Standard,
-- wenn der Lasttest-Vergleich zeigt, dass die Messung nicht stört.
--
-- `telemetrie_lauf` trennt die Feste: "Nächstes Fest vorbereiten" behält das
-- Event und seine Kennung. Ein Handy, das danach noch alte Pakete im Puffer
-- hat, würde sie sonst ins neue Fest schreiben. Die Kennung wird dort neu
-- vergeben, Pakete mit einer fremden verwirft der Server.
alter table events add column telemetrie_enabled boolean not null default false;
alter table events add column telemetrie_lauf uuid not null default gen_random_uuid();

create table telemetrie (
	-- Vergibt das Gerät. Kommt ein Paket doppelt an (Antwort verloren,
	-- Failover), bleibt es bei einer Zeile.
	id uuid primary key,
	event_id uuid not null references events (id) on delete cascade,
	lauf uuid not null,
	art text not null check (art in ('zaehler', 'protokoll')),
	von timestamptz not null,
	bis timestamptz not null,
	eingetroffen timestamptz not null,
	knoten text,
	device_id text not null,
	geraet_name text,
	rolle text,
	person text,
	daten jsonb not null
);

create index telemetrie_event_von on telemetrie (event_id, von);
