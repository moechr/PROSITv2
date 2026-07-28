import { browser } from '$app/environment';

/**
 * `setInterval` friert im Hintergrund ein oder wird stark gedrosselt (iOS
 * pausiert Timer für Tabs/PWAs im Hintergrund besonders aggressiv) — beim
 * Reaktivieren (`visibilitychange` auf sichtbar, `online`) sofort nachholen
 * statt auf den nächsten Tick zu warten. Sonst bleibt eine App nach dem
 * Wiederaufwecken auf altem Stand hängen, bis sie manuell neu geladen wird.
 * Gleiches Muster wie beim Outbox-/Catalog-Retry (Ebene 1/2), hier für
 * reine Lese-Polling-Loops (Tisch-/Stationsstatus).
 */
export function startPolling(fn: () => void, intervalMs: number): () => void {
	if (!browser) return () => {};

	fn();
	const timer = setInterval(fn, intervalMs);

	const onVisible = () => {
		if (document.visibilityState === 'visible') fn();
	};
	document.addEventListener('visibilitychange', onVisible);
	window.addEventListener('online', fn);

	return () => {
		clearInterval(timer);
		document.removeEventListener('visibilitychange', onVisible);
		window.removeEventListener('online', fn);
	};
}
