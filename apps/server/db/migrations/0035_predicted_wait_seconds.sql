-- Schatten-Modus für die vorausschauende Wartezeit-Schätzung (Ebene 7,
-- hands-on gewünscht 2026-08-18: "es soll auch möglich sein, den
-- wartezeit algo erst mal im hintergrund zu verifizieren. d.h. der kellner
-- sieht die anzeige noch nicht, nach dem fest wird dann ausgewertet, wie
-- präzise die anzeige war.").
--
-- Speichert die Schätzung, die zum BESTELLZEITPUNKT galt (menu/waitEstimate.ts,
-- estimateProductWaitSeconds) -- die live berechnete Zahl selbst wird nirgends
-- persistiert (ändert sich mit jeder Warteschlangen-Bewegung), aber genau DIESER
-- eine Zeitpunkt-Schnappschuss ist die einzige ehrliche Grundlage für eine
-- spätere Genauigkeitsauswertung: "wie lange hätte es laut Vorhersage gedauert"
-- vs. "wie lange hat es tatsächlich gedauert" (finished_at - bestellt).
--
-- Bewusst KEIN eigenes "tatsächliche Dauer"-Feld -- die lässt sich aus den
-- längst vorhandenen Zeitstempeln (added_at/orders.created_at, finished_at)
-- jederzeit nachträglich berechnen, ein weiteres Feld wäre nur Duplikat.
alter table order_lines add column predicted_wait_seconds integer;

comment on column order_lines.predicted_wait_seconds is
	'Vorausschauende Wartezeit-Schätzung zum Bestellzeitpunkt (Sekunden), für die spätere Genauigkeitsauswertung -- siehe reports/buildReportSummary.ts. Nicht für die Anzeige gedacht (die berechnet live neu).';
