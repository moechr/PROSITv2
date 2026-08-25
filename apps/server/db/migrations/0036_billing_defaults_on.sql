-- Ebene 12, hands-on gewünscht 2026-08-25: "für demo und verwaltung default
-- die abrechnung direkt öffnen, die sicherheitsabfrage bei der abrechnung
-- aktiv und das nachrücken bei der ausgabe aktivieren" -- ändert nur den
-- SPALTEN-DEFAULT für künftig neu angelegte Events (Demo-Reseed über
-- routes/demo.ts, oder ein neues echtes Event über die Verwaltung), keine
-- rückwirkende Änderung an schon bestehenden Zeilen: das laufende lokale
-- Dev-Fest (und jedes andere schon existierende Event) behält seinen
-- aktuellen Stand unverändert. Ein rückwirkendes UPDATE hätte hier real
-- schon einmal Kollateralschaden angerichtet -- ein aus einem älteren
-- Testlauf liegen gebliebenes confirm_before_payment=true auf Dev-Fest ließ
-- an dieser Session zuvor mehrere unbeteiligte e2e-Specs fehlschlagen (siehe
-- Session-Notiz), weil sie mit einer stillschweigend an dieser Einstellung
-- vorbeigehenden Rückfrage nicht rechneten.
alter table events alter column sofortabrechnung_enabled set default true;
alter table events alter column confirm_before_payment set default true;
alter table events alter column grace_hold_enabled set default true;
