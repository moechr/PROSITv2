-- Zahlung rückgängig machen als Einstellung, Default AUS (hands-on gewünscht,
-- 2026-08-16, im selben Atemzug wie die Funktion selbst gebaut).
--
-- Die Funktion selbst (DELETE /payments/:paymentId, "✓ bezahlt"-Badge samt
-- Rückgängig-Knopf in TableOrderStatus.svelte) griff bisher immer -- ohne
-- Schalter davor. Das ist an einer Kasse ein zu offener Weg: Geld, das
-- einmal als bezahlt vermerkt ist, sollte sich nicht ohne bewusste
-- Freigabe der Verwaltung wieder öffnen lassen (Missbrauchspotenzial,
-- Kassensturz-Klarheit). Default AUS statt AN, damit ein frisch
-- aufgesetztes Fest den strengeren Zustand hat und die Verwaltung bewusst
-- lockert, nicht umgekehrt.

alter table events add column payment_undo_enabled boolean not null default false;

comment on column events.payment_undo_enabled is
	'Ob "Zahlung rückgängig machen" in der Kellner-Statusansicht angeboten wird. Default aus.';
