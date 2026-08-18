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
 * Bewusst NUR für direkte, synchrone API-Aufrufe gedacht (siehe
 * `orderstate/api.ts`) -- das eigentliche Bestellen läuft über die Outbox
 * (`submitOrder` in `$lib/api.ts`) und hat dort schon ein eigenes, bewusst
 * unbegrenztes Retry-Verhalten (Ebene 1); ein hartes Timeout dort würde dem
 * widersprechen, siehe Kommentar in `api.ts`.
 *
 * 8s Default (statt z. B. 5s oder 12s) -- lang genug, eine kurze, sich von
 * selbst lösende WLAN-Delle auf einem belebten Fest-WLAN zu überstehen,
 * kurz genug, dass niemand spürbar lange auf ein eingefrorenes UI starrt.
 */
import { authHeaders } from './auth';
import { clockSync } from './clockSync.svelte';

export class TimeoutError extends Error {
	constructor(timeoutMs: number) {
		super(`Zeitüberschreitung (${Math.round(timeoutMs / 1000)}s) -- bitte Verbindung prüfen und erneut versuchen.`);
		this.name = 'TimeoutError';
	}
}

export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		// Zentral statt an jeder der ~30 Aufrufstellen einzeln (Trial-Branch
		// "experiment/token-auth") -- ein vorhandener eigener Authorization-
		// Header (keiner der bisherigen Aufrufer setzt einen) gewinnt trotzdem,
		// falls doch einmal einer dazukommt.
		const headers = new Headers(init.headers);
		if (!headers.has('Authorization')) {
			const auth = authHeaders().Authorization;
			if (auth) headers.set('Authorization', auth);
		}
		const res = await fetch(url, { ...init, headers, signal: controller.signal });
		// Uhrabgleich hier zentral, nicht an einzelnen Aufrufen: jede Antwort
		// trägt den `Date`-Header, und JEDE Ansicht, die Serverzeitstempel mit
		// ihrer eigenen Uhr vergleicht, braucht den Versatz -- die Ausgabe
		// genauso wie die Bedienung. Einzeln gesetzt wurde er zwangsläufig
		// vergessen (siehe clockSync.svelte.ts).
		clockSync.fromResponse(res);
		return res;
	} catch (err) {
		if (err instanceof DOMException && err.name === 'AbortError') throw new TimeoutError(timeoutMs);
		throw err;
	} finally {
		clearTimeout(timer);
	}
}
