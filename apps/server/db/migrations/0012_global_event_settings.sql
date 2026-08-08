-- Ebene 11, hands-on gemeldet 2026-08-08: "das und die einstellung aus dem
-- bezahldialog sollten in die verwaltung. die direktabrechnug soll global
-- eingestellt werden können und nicht tischweise" -- vier bisher
-- geräte-lokale (localStorage: billingSettings.svelte.ts/
-- stationSettings.svelte.ts) bzw. tischweise (tables.billing_mode)
-- Einstellungen werden zu Event-weiten Server-Einstellungen, verwaltbar über
-- die neue Event-Seite in der Verwaltung statt im Einstellmenü/Zahldialog
-- jedes einzelnen Geräts.
alter table events add column sofortabrechnung_enabled boolean not null default false;
alter table events add column tip_as_change_enabled boolean not null default false;
alter table events add column grace_hold_enabled boolean not null default false;
alter table events add column keep_unprinted_visible boolean not null default false;

-- Der bisherige Tisch-Flag entfällt ersatzlos -- Sofortabrechnung gilt jetzt
-- einheitlich für alle Tische des Events (events.sofortabrechnung_enabled
-- oben), kein PATCH .../billing-mode mehr pro Tisch.
alter table tables drop column billing_mode;
