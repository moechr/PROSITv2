import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Deckt den Verwaltungsschalter für die Tischauswahl ab (Migration 0026,
 * hands-on gewünscht 2026-08-13: "per verwaltungs konfig schalter auswählen,
 * ob tischnummerneingabe default aktiv oder das scrollmenü verwendet werden
 * soll").
 *
 * Geprüft wird beides: dass die Einstellung wirklich bestimmt, was beim
 * Öffnen aufgeht -- und dass der jeweils andere Weg erreichbar bleibt. Der
 * zweite Teil ist der wichtigere: eine Einstellung, die einen Weg ganz
 * verschließt, wäre am Festabend eine Sackgasse.
 */

const API_BASE = 'http://localhost:3000';

async function setzeModus(request: APIRequestContext, modus: 'liste' | 'nummer') {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, tableEntryMode: modus } });
}

let modusVorher: 'liste' | 'nummer' | null = null;

test.beforeEach(async ({ request }) => {
	modusVorher = await request.get(`${API_BASE}/event`).then((r) => r.json()).then((e) => e.tableEntryMode);
});

test.afterEach(async ({ request }) => {
	if (modusVorher) await setzeModus(request, modusVorher);
});

async function alsBedienungZurTischliste(page: import('@playwright/test').Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
}

test('Einstellung "Zahlenfeld": die Tischauswahl geht mit dem Zahlenfeld auf, die Liste bleibt erreichbar', async ({
	page,
	request
}) => {
	await setzeModus(request, 'nummer');
	await alsBedienungZurTischliste(page);

	const zahlenfeld = page.locator('.quick-jump');
	await expect(zahlenfeld).toBeVisible({ timeout: 10000 });
	// Die beiden Wege schließen einander aus (hands-on gewünscht,
	// 2026-08-13) -- die Liste ist also weg, aber mit einem Tipp zurück.
	await expect(page.getByRole('button', { name: 'Stammtisch' })).toHaveCount(0);
	await page.getByRole('tab', { name: 'Tischliste' }).click();
	await expect(page.getByRole('button', { name: 'Stammtisch' })).toBeVisible();
	await page.getByRole('tab', { name: '# Zahlenfeld' }).click();
	await expect(zahlenfeld).toBeVisible();

	// Und die Nummer führt wirklich zum Tisch.
	await zahlenfeld.getByRole('button', { name: '1', exact: true }).click();
	await zahlenfeld.getByRole('button', { name: 'OK' }).click();
	await page.waitForURL(/\/tables\/.+/);
});

test('Der Schalter in der Verwaltung wirkt bis in die Bedienung durch', async ({ page, request }) => {
	// Nicht nur die API: der Weg, den der Betreiber wirklich geht.
	await setzeModus(request, 'liste');

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.getByRole('link', { name: 'Event' }).click();
	await page.waitForURL('**/verwaltung/event');

	await page.getByLabel('Zahlenfeld').check();
	// Zwei Knöpfe heißen "Speichern": der im Formular und der in der
	// Speicher-Leiste (SpeicherLeiste.svelte, 2026-08-16). Das Formular ist
	// eindeutig.
	await page.locator('form').getByRole('button', { name: 'Speichern' }).click();
	await expect(page.getByText('Gespeichert.')).toBeVisible();

	await page.goto('/tables');
	await expect(page.locator('.quick-jump')).toBeVisible({ timeout: 10000 });

	// Und die Einstellung überlebt ein Neuladen der Verwaltungsseite.
	await page.goto('/verwaltung/event');
	await expect(page.getByLabel('Zahlenfeld')).toBeChecked();
});

test('Einstellung "Tischliste": das Zahlenfeld ist zu, lässt sich aber weiterhin öffnen', async ({ page, request }) => {
	await setzeModus(request, 'liste');
	await alsBedienungZurTischliste(page);

	await expect(page.getByRole('button', { name: 'Stammtisch' })).toBeVisible({ timeout: 10000 });
	await expect(page.locator('.quick-jump')).toHaveCount(0);

	await page.getByRole('tab', { name: '# Zahlenfeld' }).click();
	await expect(page.locator('.quick-jump')).toBeVisible();
	// Und wieder zurück -- vollflächig, beide Richtungen.
	await page.getByRole('tab', { name: 'Tischliste' }).click();
	await expect(page.getByRole('button', { name: 'Stammtisch' })).toBeVisible();
});
