-- Grundlage für echte, offline-taugliche Anmeldung (Ebene 11, hands-on
-- gewünscht 2026-08-27: "baue zunächst die Authentifizierung ein, dass die
-- Lücke weg ist" -- Herleitung siehe project_prosit_auth_plan.md).
-- Vorgearbeitet auf dem Branch experiment/token-auth, dort als 0036; hier
-- umnummeriert, weil 0036/0037 auf master inzwischen vergeben sind.
--
-- `token_version` ist der Widerruf-Mechanismus für signierte, offline gültige
-- Tokens (siehe auth/token.ts): ein ausgestelltes Token trägt die Version, mit
-- der es ausgestellt wurde. Erhöht die Verwaltung diese Zahl (z. B. "alle
-- Sitzungen dieser Person widerrufen"), werden alle ZUVOR ausgestellten
-- Tokens beim nächsten Online-Check ungültig -- ohne eine eigene
-- Sperrlisten-Tabelle für den einfachen Fall "genau diese eine Person".
-- `if not exists`, weil diese Spalte auf Rechnern, die den Vorlauf-Branch
-- experiment/token-auth ausprobiert haben, schon existiert (dort als 0036).
-- Ohne den Zusatz bricht die Migration dort ab, und der Server startet nicht
-- mehr -- für eine Umnummerierung ein unnötig harter Preis.
alter table staff add column if not exists token_version integer not null default 0;

comment on column staff.token_version is
	'Erhöht bei Widerruf aller Sitzungen dieser Person -- ein Token mit älterer Versionsnummer gilt beim nächsten Online-Check als ungültig.';
