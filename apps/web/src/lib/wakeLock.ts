import { browser } from '$app/environment';

/**
 * Verhindert, dass das Handy der Bedienung während der Nutzung in den
 * Standby geht (Screen Wake Lock API). Der Browser gibt den Wake Lock
 * automatisch frei, sobald der Tab in den Hintergrund geht (Rollenwechsel,
 * Sperrbildschirm, App-Wechsel) — muss beim Zurückkehren aktiv neu angefordert
 * werden, sonst bleibt der Bildschirm ab dann wieder ungeschützt. Gleiches
 * `visibilitychange`-Muster wie beim Polling (`poll.ts`).
 *
 * Kein Hard-Fail, wenn die API fehlt (ältere iOS-Versionen, Desktop-Browser
 * ohne Unterstützung) oder die Anfrage abgelehnt wird (z. B. Akkusparmodus) —
 * das Feature ist ein Nice-to-have, kein Blocker für die App-Nutzung.
 */
export function initWakeLock(): () => void {
	if (!browser || !('wakeLock' in navigator)) return () => {};

	let sentinel: WakeLockSentinel | null = null;

	async function acquire() {
		try {
			sentinel = await navigator.wakeLock.request('screen');
			sentinel.addEventListener('release', () => {
				sentinel = null;
			});
		} catch {
			// Ablehnung ignorieren (z. B. Akkusparmodus, Tab gerade nicht
			// sichtbar) -- der nächste visibilitychange-Trigger versucht es erneut.
		}
	}

	function onVisibilityChange() {
		if (document.visibilityState === 'visible') acquire();
	}

	acquire();
	document.addEventListener('visibilitychange', onVisibilityChange);

	return () => {
		document.removeEventListener('visibilitychange', onVisibilityChange);
		sentinel?.release();
		sentinel = null;
	};
}
