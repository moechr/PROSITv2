import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { broadcast } from './broadcast.svelte';

/**
 * `subscribeToEvents` selbst ist in sse.test.ts abgedeckt -- hier geht es
 * nur um `load()`s eigene "ist das neu?"-Erkennung fürs Toast (Ebene 11,
 * hands-on gemeldet, 2026-08-08: "wenn eine neue nachricht reinkommt gerne
 * so anzeigen, dass es auch gesehen wird und nicht nur versteckt"), deshalb
 * `fetch` direkt gemockt statt über eine echte SSE-Verbindung zu gehen.
 */
function mockFetchOnce(broadcasts: { id: string; senderName: string; message: string; createdAt: number }[]) {
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue({
			ok: true,
			// `headers` gehört dazu, seit die Abrufe über `fetchWithTimeout`
			// laufen (Anmeldung: das Token hängt dort zentral dran). Der
			// Uhrabgleich liest den `Date`-Header jeder Antwort -- ein Mock
			// ohne `headers` bildet keine echte Response ab und lief prompt
			// auf einen Fehler.
			headers: { get: () => null },
			json: async () => ({ broadcasts })
		})
	);
}

const msg = (id: string, createdAt = Date.now()) => ({ id, senderName: 'Christoph', message: `Nachricht ${id}`, createdAt });

describe('broadcast (Toast-Erkennung)', () => {
	beforeEach(() => {
		broadcast.messages = [];
		broadcast.dismissToast();
		// Privaten "schon einmal geladen"-Zustand zwischen Tests zurücksetzen --
		// sonst würde der erste `load()` eines späteren Tests fälschlich als
		// "Nachlade-Event" statt als Erstladung gelten.
		broadcast['hasLoadedOnce'] = false;
		broadcast['knownIds'] = new Set();
		broadcast['inboxOpenCount'] = 0;
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('löst beim allerersten Laden kein Toast aus (kein Rückblick auf schon länger ungelesene Nachrichten)', async () => {
		mockFetchOnce([msg('a'), msg('b')]);
		await broadcast.load();

		expect(broadcast.latestToast).toBeNull();
		expect(broadcast.messages).toHaveLength(2);
	});

	it('löst bei einer wirklich neuen Nachricht seit dem letzten Laden ein Toast aus', async () => {
		mockFetchOnce([msg('a')]);
		await broadcast.load();

		mockFetchOnce([msg('a'), msg('b')]);
		await broadcast.load();

		expect(broadcast.latestToast?.id).toBe('b');
	});

	it('zeigt kein Toast, solange die Inbox schon offen ist', async () => {
		mockFetchOnce([msg('a')]);
		await broadcast.load();

		broadcast.setInboxOpen(true);
		mockFetchOnce([msg('a'), msg('b')]);
		await broadcast.load();

		expect(broadcast.latestToast).toBeNull();
	});

	it('dismissToast blendet das Toast aus, ohne die Nachricht aus der Liste zu entfernen', async () => {
		mockFetchOnce([msg('a')]);
		await broadcast.load();
		mockFetchOnce([msg('a'), msg('b')]);
		await broadcast.load();
		expect(broadcast.latestToast).not.toBeNull();

		broadcast.dismissToast();

		expect(broadcast.latestToast).toBeNull();
		expect(broadcast.messages).toHaveLength(2);
	});
});
