import { t } from '$lib/i18n/index.svelte';
/**
 * `fetch()` mit hartem Timeout. Ohne das kann ein Request, dessen
 * Verbindung genau im falschen Moment hängen bleibt (statt sauber zu
 * fehlern -- z. B. bei einer echten Netzwerk-Interface-Umstellung, siehe
 * `ERR_NETWORK_CHANGED` in einem realen Stresstest-Protokoll, 2026-08-09),
 * auf unbestimmte Zeit warten. Ein `finally`-Block beim Aufrufer (z. B.
 * `PaymentDialog.svelte`: `paying = false`) läuft dann nie -- ein Button
 * bliebe dauerhaft deaktiviert, ohne Fehlermeldung, ohne Möglichkeit für
 * die Bedienung, es erneut zu versuchen. Genau dieser Fall wurde per
 * Stresstest-Protokoll gefunden (siehe apps/web/stress/README.md).
 *
 * Auch `submitOrder` (`$lib/api.ts`, der Outbox-Versand) läuft inzwischen
 * darüber, mit einem längeren Timeout als dem Default -- siehe Kommentar
 * dort: ohne Timeout blieb ein Versuch auf einer Verbindung, die lautlos
 * hängen bleibt statt zu fehlern, auf unbestimmte Zeit stecken, und die
 * Outbox plant einen erneuten Versuch nur im catch-Block, der dann nie kam
 * (hands-on gemeldet, 2026-08-19).
 *
 * 8s Default (statt z. B. 5s oder 12s) -- lang genug, eine kurze, sich von
 * selbst lösende WLAN-Delle auf einem belebten Fest-WLAN zu überstehen,
 * kurz genug, dass niemand spürbar lange auf ein eingefrorenes UI starrt.
 */
import { authHeaders } from './auth';
import { clockSync } from './clockSync.svelte';
import { messwertMerken } from './messwerte';
import { telemetrie } from './telemetrie';

export class TimeoutError extends Error {
	constructor(timeoutMs: number) {
		super(t('fehler.zeitueberschreitung', { sekunden: Math.round(timeoutMs / 1000) }));
		this.name = 'TimeoutError';
	}
}

export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	// Für den Messmodus (messwerte.ts); ausgeschaltet ein reiner Funktionsaufruf.
	const beginn = performance.now();
	const methode = init.method ?? 'GET';
	telemetrie.anfrageBeginnt();
	try {
		// Token zentral anhängen statt an jeder der ~30 Aufrufstellen einzeln.
		// Ein eigener Authorization-Header gewinnt trotzdem -- der Print-Agent
		// schickt seinen eigenen Token-Typ.
		const headers = new Headers(init.headers);
		const eigene = authHeaders();
		if (!headers.has('Authorization') && eigene.Authorization) headers.set('Authorization', eigene.Authorization);
		// Sprache der App, damit Fehlermeldungen des Servers passend kommen.
		if (!headers.has('Accept-Language')) headers.set('Accept-Language', eigene['Accept-Language']);
		const res = await fetch(url, { ...init, headers, signal: controller.signal });
		messwertMerken(methode, url, res.status, performance.now() - beginn);
		telemetrie.anfrageFertig(methode, url, res.status, performance.now() - beginn);
		// Uhrabgleich hier zentral, nicht an einzelnen Aufrufen: jede Antwort
		// trägt den `Date`-Header, und JEDE Ansicht, die Serverzeitstempel mit
		// ihrer eigenen Uhr vergleicht, braucht den Versatz -- die Ausgabe
		// genauso wie die Bedienung. Einzeln gesetzt wurde er zwangsläufig
		// vergessen (siehe clockSync.svelte.ts).
		clockSync.fromResponse(res);
		return res;
	} catch (err) {
		messwertMerken(methode, url, 0, performance.now() - beginn);
		telemetrie.anfrageFertig(methode, url, 0, performance.now() - beginn, controller.signal.aborted);
		if (err instanceof DOMException && err.name === 'AbortError') throw new TimeoutError(timeoutMs);
		throw err;
	} finally {
		clearTimeout(timer);
	}
}
