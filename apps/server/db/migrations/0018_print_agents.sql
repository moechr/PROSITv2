-- Ebene 8, Stufe 2 der Druckserver-Architektur (hands-on 2026-08-10: "setze
-- als nächstes noch den agent zum drucken um - für windows und linux. es
-- soll dann entsprechend lokal ein oder mehrere bondrucker ausgewählt werden
-- können").
--
-- Der Agent ist der lokale Prozess für `print_instances.transport = 'agent'`
-- (Migration 0017): er holt Jobs über die bestehende Poll-Route ab und gibt
-- sie ans Drucksystem des Betriebssystems weiter (Windows: RAW über den
-- Spooler, Linux: lp -o raw). Ein Agent kann MEHRERE Drucker bedienen -- die
-- Zuordnung "welcher Server-Drucker ist welcher lokale Drucker" lebt bewusst
-- in der Konfiguration des Agenten, nicht hier: nur der Rechner vor Ort weiß,
-- wie seine Drucker heißen.
--
-- Was hier gebraucht wird, ist die Gegenrichtung: eine Kopplung, über die der
-- Agent OHNE handgepflegte Datei an Serveradresse und Druckerliste kommt.
-- OrderSprinter lässt dafür auf jedem Rechner eine config.json pflegen
-- (instance, printcode, baseurl, USB-IDs) -- hier stattdessen ein
-- kurzlebiger Kopplungscode aus der Verwaltung.
create table print_agents (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	name text not null,
	-- Nur der Hash, nie das Token selbst -- der Klartext existiert genau
	-- einmal, in der Antwort auf die Kopplung.
	token_hash text not null,
	created_at timestamptz not null default now(),
	last_seen_at timestamptz
);

create index print_agents_token_hash_idx on print_agents (token_hash);

-- Kurzlebiger Kopplungscode: in der Verwaltung erzeugt, vom Agenten beim
-- ersten Start einmal eingegeben. Kurz genug zum Abtippen, deshalb zwingend
-- mit Ablaufzeit und Einmalverwendung -- ein dauerhaft gültiger Kurzcode
-- wäre ein offenes Scheunentor.
create table print_pairing_codes (
	code text primary key,
	event_id uuid not null references events(id) on delete cascade,
	created_at timestamptz not null default now(),
	expires_at timestamptz not null,
	-- Gesetzt, sobald eingelöst; der Code ist danach verbraucht.
	used_at timestamptz,
	agent_id uuid references print_agents(id) on delete set null
);
