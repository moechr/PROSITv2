-- Preis-Override als eigenes, admin-konfigurierbares Recht (hands-on
-- gemeldet, 2026-08-28): "Dann sollte es in der Verwaltung
-- auskonfigurierbar sein, dass der Preis angepasst werden darf. Die Option
-- soll dann einfach gar nicht angezeigt werden wenn nicht konfiguriert."
--
-- Bisher war `mayChangePrice` an allen drei Aufrufstellen
-- (LineEditor/ServerLineEditor via tables/[id], kasse, TableOrderStatus)
-- fest auf `true` verdrahtet, obwohl ein Code-Kommentar dort schon lange
-- sagte "Preis-Override ist ein eigenes Recht, nicht jeder Kellner darf
-- das" -- dieses Recht existierte nur als Absicht, nicht als Schalter.
--
-- Default AUS, wie die übrigen Event-weiten Schalter: das Preisfeld nur
-- zeigen, wenn es bewusst eingeschaltet wurde, nicht umgekehrt.

alter table events add column price_override_enabled boolean not null default false;

comment on column events.price_override_enabled is
	'Ob die Bedienung/Kasse den Preis einer Position abweichend vom Listenpreis eintragen darf. Bei aus wird das Preisfeld gar nicht erst angezeigt, nicht nur gesperrt. Default aus.';
