-- Nachträglich zu einer bestehenden Bestellung hinzugefügte Positionen
-- (hands-on gewünscht, 2026-08-13): "ein ersatzartikel soll - wenn möglich -
-- der selben bestellung zugeordnet werden können".
--
-- Bisher galt: der Zeitpunkt einer Position ist der Zeitpunkt ihrer
-- Bestellung (`orders.created_at`, in 0001 bewusst nicht dupliziert). Für
-- einen Ersatzartikel stimmt das nicht mehr -- er entsteht Minuten später,
-- und beide Fristen, die daran hängen, wären sonst längst abgelaufen:
--
--   * das Änderungsfenster der Ausgabestelle (`release_delay_seconds`): die
--     Position wäre für die Station sofort sichtbar, ohne dass die Bedienung
--     sie noch spurlos korrigieren könnte,
--   * der Arbeitsbon (`print_jobs.not_before`): der Zettel käme sofort heraus.
--
-- `null` heißt weiterhin "kam mit der Bestellung" -- kein Rückschreiben in
-- bestehende Zeilen, kein geänderter Sinn für alles Bisherige.

alter table order_lines add column added_at timestamptz;

comment on column order_lines.added_at is
	'Nur für nachträglich hinzugefügte Positionen (Ersatzartikel). null = kam mit der Bestellung; dann gilt orders.created_at wie bisher.';
