-- Trial-Branch "experiment/token-auth": Grundlage für echte, offline-taugliche
-- Anmeldung (Ebene 11, hands-on gewünscht 2026-08-18: "kannst du das [Auth-
-- Konzept] auf einem branch mal testweise umsetzen?", siehe Artefakt
-- "Auth ohne Netzzwang" / Session-Memory project_prosit_auth_plan.md).
--
-- `token_version` ist der Widerruf-Mechanismus für signierte, offline gültige
-- Tokens (siehe auth/token.ts): ein ausgestelltes Token trägt die Version, mit
-- der es ausgestellt wurde. Erhöht die Verwaltung diese Zahl (z. B. "alle
-- Sitzungen dieser Person widerrufen"), werden alle ZUVOR ausgestellten
-- Tokens beim nächsten Online-Check ungültig -- ohne eine eigene
-- Sperrlisten-Tabelle für den einfachen Fall "genau diese eine Person".
alter table staff add column token_version integer not null default 0;

comment on column staff.token_version is
	'Erhöht bei Widerruf aller Sitzungen dieser Person -- ein Token mit älterer Versionsnummer gilt beim nächsten Online-Check als ungültig.';
