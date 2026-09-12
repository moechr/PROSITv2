import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiBase } from './api';
import { saveStaffPreferences } from './auth';
import { session } from './session.svelte';

/**
 * `login()` selbst ist serverseitig in routes/auth.test.ts durchgestochen
 * (echte DB, echtes Token) -- hier nur `saveStaffPreferences`, eine reine
 * `fetch()`-Hülle ohne eigene Geschäftslogik, deshalb reicht ein Mock.
 */
describe('saveStaffPreferences', () => {
	beforeEach(() => {
		session.token = 'test-token';
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		session.token = null;
	});

	it('schickt alle Felder per PATCH an /staff/me/preferences, mit Token', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: true });
		vi.stubGlobal('fetch', fetchMock);

		await saveStaffPreferences({
			fontScale: 'gross',
			confirmBeforePayment: true,
			tableEntryMode: 'nummer',
			productPickerMode: 'suche',
			keyboardLayout: 'qwertz',
			language: 'en'
		});

		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe(`${apiBase}/staff/me/preferences`);
		expect(init.method).toBe('PATCH');
		expect(init.headers.Authorization).toBe('Bearer test-token');
		expect(JSON.parse(init.body)).toEqual({
			fontScale: 'gross',
			confirmBeforePayment: true,
			tableEntryMode: 'nummer',
			productPickerMode: 'suche',
			keyboardLayout: 'qwertz',
			language: 'en'
		});
	});

	it('reicht einen Fehlschlag (offline) an die Aufrufstelle durch, statt ihn hier zu verschlucken', async () => {
		// Bewusst KEIN eigenes try/catch in saveStaffPreferences selbst -- die
		// Aufrufstelle (PreferencesSheet.svelte) fängt ab (`.catch(() => {})`),
		// damit ein Fehlschlag dort niemanden beunruhigt, ohne dass die
		// Funktion selbst einen echten Fehler stillschweigend verschluckt.
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
		await expect(
			saveStaffPreferences({
				fontScale: 'normal',
				confirmBeforePayment: null,
				tableEntryMode: null,
				productPickerMode: null,
				keyboardLayout: 'alphabet',
				language: null
			})
		).rejects.toThrow();
	});
});
