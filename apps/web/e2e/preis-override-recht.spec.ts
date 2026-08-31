import { expect, test, type APIRequestContext } from './fixtures';

/**
 * Deckt den eigentlichen Zweck der Einstellung ab (hands-on gemeldet,
 * 2026-08-28): "Dann sollte es in der Verwaltung auskonfigurierbar sein,
 * dass der Preis angepasst werden darf. Die Option soll dann einfach gar
 * nicht angezeigt werden wenn nicht konfiguriert." Die reine
 * Speichern/Laden-Mechanik der Verwaltungsseite deckt schon
 * verwaltung-event-settings.spec.ts ab -- hier geht es um die tatsächliche
 * Auswirkung im Warenkorb-Editor: das Preisfeld fehlt komplett (kein
 * `disabled`, ein `{#if}`), nicht nur gesperrt.
 *
 * Setzt die Einstellung direkt per API statt über die Verwaltungsseite zu
 * klicken -- das UI-Speichern selbst ist schon anderswo getestet, hier soll
 * nur die Auswirkung geprüft werden. `catalog.svelte.ts` lädt
 * `eventSettings` beim Seitenaufruf, deshalb PATCH VOR `page.goto`.
 */

const API_BASE = 'http://localhost:3000';
const TABLE = 'Tisch 6';
const PRODUCT = 'Bier 0,5l';

let eventVorher: Record<string, unknown> | null = null;

test.beforeEach(async ({ request }: { request: APIRequestContext }) => {
	eventVorher = await request.get(`${API_BASE}/event`).then((r) => r.json());
});

test.afterEach(async ({ request }: { request: APIRequestContext }) => {
	if (!eventVorher) return;
	const { id, verwaltungPinSet, ...rest } = eventVorher;
	await request.patch(`${API_BASE}/event`, { data: rest });
});

async function zumWarenkorbLineEditor(page: import('@playwright/test').Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: `${PRODUCT} bearbeiten` }).click();
}

test('Preisfeld fehlt im Warenkorb-Editor, solange die Einstellung aus ist', async ({ page, request }) => {
	await request.patch(`${API_BASE}/event`, { data: { ...eventVorher, priceOverrideEnabled: false } });

	await zumWarenkorbLineEditor(page);
	await expect(page.getByLabel('Preis pro Stück abweichend')).toHaveCount(0);
});

test('Preisfeld erscheint im Warenkorb-Editor, sobald die Einstellung an ist', async ({ page, request }) => {
	await request.patch(`${API_BASE}/event`, { data: { ...eventVorher, priceOverrideEnabled: true } });

	await zumWarenkorbLineEditor(page);
	await expect(page.getByLabel('Preis pro Stück abweichend')).toBeVisible();
});
