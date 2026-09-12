-- Sprache der Oberfläche als persönliche Einstellung (hands-on gewünscht,
-- 2026-09-12: "lass uns die anwendung nun zweisprachig machen - auch englisch
-- soll möglich sein" -- Wahl pro Person, damit eine englischsprachige
-- Aushilfe Englisch sieht, während die Küche daneben bei Deutsch bleibt).
--
-- Gleiches Muster wie font_scale/keyboard_layout (0044, 0046), mit einem
-- Unterschied: NULL heißt ausdrücklich "nicht gewählt". Dann gilt die Wahl
-- des Geräts bzw. dessen Browsersprache (apps/web/src/lib/i18n). Ein fester
-- Standard wie bei keyboard_layout wäre hier falsch -- er nagelte jede
-- Person, die nie gewählt hat, per Datenbank auf eine Sprache fest, auch auf
-- einem Handy, das sie selbst längst auf die andere eingestellt hat.
--
-- Rein additiv: Der alte Code liest die Spalte nicht und schreibt sie nicht,
-- läuft also unverändert weiter, solange beide Stände nebeneinander stehen
-- (siehe docs/architecture.md, "Schema-Migrationen").

alter table staff add column language text check (language in ('de', 'en'));

comment on column staff.language is
	'Persönliche Sprache der Oberfläche: "de" oder "en". NULL = nicht gewählt, es gilt die Sprache des Geräts.';
