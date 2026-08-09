-- Ebene 8, Druckserver-Architektur (hands-on gefragt 2026-08-10: "es kann
-- entweder der server selbst als spooler für den drucker sein (vorallem
-- netzwerkdrucker) oder die station kann für einen drucker zuständig sein").
--
-- Entscheidung: pro Drucker wird konfiguriert, WIE er erreicht wird
-- (Transport) -- nicht, "von welcher Station er seine Daten bekommt". Ein
-- Browser/Tablet kann einen Drucker ohnehin nicht selbst ansteuern (kein
-- Raw-TCP, WebUSB nicht auf iOS), "die Station druckt" hieße also immer
-- "auf dem Stationsgerät läuft zusätzlich ein Agent" -- das ist derselbe
-- Agent, nur woanders aufgestellt. Die Stations-Zuordnung
-- (stations.print_instance_id) bleibt deshalb, was sie ist: die
-- Workflow-Frage "wessen Bons landen auf diesem Drucker", nicht die
-- physische Anbindung. Siehe docs/architecture.md, Ebene 8.
--
--   'manual'  -- heutiges Verhalten: Job wartet in der Warteschlange, bis
--               ihn jemand in der Verwaltung bestätigt. BEWUSST der Default,
--               damit diese Migration das Verhalten bestehender Drucker
--               (und der e2e-Tests, die genau darauf bauen) nicht still
--               ändert.
--   'network' -- der Server schickt die ESC/POS-Bytes selbst per TCP an
--               host:port (üblicherweise 9100). Braucht keinerlei
--               Zusatzsoftware -- der einfachste Fall, nicht der schwerste.
--   'agent'   -- ein lokaler Prozess holt die Jobs über die schon
--               vorhandene Poll-Route ab (USB-Drucker, oder ein nur lokal
--               erreichbarer Drucker). Der Agent selbst ist Stufe 2.
alter table print_instances add column transport text not null default 'manual'
	check (transport in ('manual', 'network', 'agent'));

-- Nur für transport='network' gefüllt. Kein Default-Port in der DB: der
-- Vorschlagswert 9100 gehört in die Eingabemaske, damit "nicht gesetzt"
-- unterscheidbar bleibt von "bewusst auf 9100 gesetzt".
alter table print_instances add column host text;
alter table print_instances add column port int check (port is null or (port > 0 and port <= 65535));

alter table print_instances add constraint print_instances_network_needs_host_check check (
	transport <> 'network' or (host is not null and port is not null)
);

-- Lebenszeichen + letzter Fehler. Fehlte bisher komplett -- ein toter
-- Drucker war von einem unbenutzten nicht zu unterscheiden. OrderSprinter
-- hält dafür 'lastprtserveraccess' vor (printserver/printqueue.php);
-- last_seen_at wird hier sowohl bei einem erfolgreichen Netzwerk-Druck als
-- auch bei jedem Agent-Poll gesetzt.
alter table print_instances add column last_seen_at timestamptz;
alter table print_instances add column last_error text;
alter table print_instances add column last_error_at timestamptz;

-- Zählt fehlgeschlagene Zustellversuche (Drucker aus, Kabel ab, falscher
-- Port). Der Job bleibt dabei liegen und wird weiter versucht -- ein
-- ausgeschalteter Drucker darf nichts verlieren, sondern soll nachdrucken,
-- sobald er wieder da ist. Basis fürs Backoff im Spooler.
alter table print_jobs add column attempts int not null default 0;
alter table print_jobs add column last_attempt_at timestamptz;
