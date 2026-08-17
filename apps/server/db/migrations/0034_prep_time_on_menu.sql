-- Geschätzte Zubereitungsdauer optional direkt an den Artikel (hands-on
-- vorgemerkt, 2026-08-16): "die geschätzten wartezeiten optional direkt an
-- den artikel mit ran."
--
-- Die Schätzung selbst gibt es schon (products.avg_prep_seconds, Ebene 7) --
-- bisher stand sie nur nachträglich in "Meine Bestellungen"
-- (estimatedPrepText() in TableOrderStatus.svelte). Wer am Tisch steht,
-- wird nach der Wartezeit gefragt, BEVOR bestellt wird, nicht danach.
--
-- Default AUS, wie die übrigen Event-weiten Anzeige-Schalter: auf einer
-- vollen Speisekarte ist eine zweite Zeile je Kachel viel Rauschen, das
-- sich niemand ungefragt wünscht.

alter table events add column show_prep_time_on_menu boolean not null default false;

comment on column events.show_prep_time_on_menu is
	'Ob die Bestellansicht der Bedienung die geschätzte Zubereitungsdauer direkt an der Artikel-Kachel zeigt (nur bei Artikeln mit gepflegtem avg_prep_seconds). Default aus.';
