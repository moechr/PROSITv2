import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockSync } from './clockSync.svelte';
import { fetchWithTimeout, TimeoutError } from './fetchWithTimeout';

/** Bildet nach, wie ein echter `fetch()` auf ein `AbortSignal` reagiert (lehnt mit einem `AbortError` ab, statt einfach für immer offenzubleiben wie ein naiver Mock). */
function hangingFetchMock() {
	return vi.fn((_url: string, init?: RequestInit) => {
		return new Promise((_resolve, reject) => {
			init?.signal?.addEventListener('abort', () => {
				reject(new DOMException('The operation was aborted.', 'AbortError'));
			});
		});
	});
}

describe('fetchWithTimeout', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('gibt die Antwort normal zurück, wenn fetch rechtzeitig antwortet', async () => {
		const response = new Response('ok');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));

		const result = await fetchWithTimeout('http://x/y', {}, 8000);
		expect(result).toBe(response);
	});

	it('bricht ab und wirft TimeoutError, wenn die Verbindung hängen bleibt', async () => {
		vi.stubGlobal('fetch', hangingFetchMock());

		const promise = fetchWithTimeout('http://x/y', {}, 8000);
		const assertion = expect(promise).rejects.toBeInstanceOf(TimeoutError);
		await vi.advanceTimersByTimeAsync(8000);
		await assertion;
	});

	it('feuert nicht vor Ablauf des Timeouts', async () => {
		vi.stubGlobal('fetch', hangingFetchMock());

		let settled = false;
		fetchWithTimeout('http://x/y', {}, 8000).catch(() => {
			settled = true;
		});
		await vi.advanceTimersByTimeAsync(7999);
		expect(settled).toBe(false);
	});

	it('reicht andere Fehler (kein Abbruch) unverändert durch', async () => {
		const networkError = new TypeError('Failed to fetch');
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(networkError));

		await expect(fetchWithTimeout('http://x/y', {}, 8000)).rejects.toBe(networkError);
	});

	it('gleicht die Uhr an jeder Antwort ab -- nicht nur bei einzelnen Aufrufen', async () => {
		// Der Abgleich hing früher an zwei Bedienungs-Aufrufen. Die Ausgabe
		// (Wartezeit, Änderungsfenster) lädt über andere Funktionen und lief
		// deshalb ungebremst auf der Geräteuhr. Zentral hier, damit kein
		// künftiger Aufruf es wieder vergisst.
		clockSync.offsetMs = 0;
		// Glatte Sekunde als Gerätezeit: der Date-Header trägt keine
		// Millisekunden, mit einem krummen Wert wäre der Test wackelig.
		vi.setSystemTime(new Date('2026-08-11T08:00:00.000Z'));
		const serverTime = new Date('2026-08-11T08:01:30.000Z');
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(new Response('ok', { headers: { date: serverTime.toUTCString() } }))
		);

		await fetchWithTimeout('http://x/beliebiger-endpunkt');
		expect(clockSync.offsetMs).toBe(90_000);
	});
});
