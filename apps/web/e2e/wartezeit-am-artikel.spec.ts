import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Geschätzte Zubereitungsdauer direkt an der Artikel-Kachel (hands-on
 * vorgemerkt, 2026-08-16: "die geschätzten wartezeiten optional direkt an
 * den artikel mit ran"). Optional, Default AUS (Migration 0034) -- die
 * Statusansicht zeigt die Schätzung unabhängig davon weiterhin wie bisher.
 *
 * "Bier 0,5l" hat durch den bisherigen Testbetrieb bereits einen echten
 * `avgPrepSeconds`-Wert (gleitender Mittelwert aus echten Fertigmeldungen) --
 * kein künstlicher Aufbau nötig, ein frischer Wert ließe sich ohnehin nur
 * durch eine echte Fertigmeldung erzeugen, nicht direkt setzen.
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT = 'Bier 0,5l';

async function setShowPrepTime(request: APIRequestContext, enabled: boolean) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, showPrepTimeOnMenu: enabled } });
}

let vorher: boolean | undefined;

test.beforeEach(async ({ request }) => {
	const event = await request.get(`${API_BASE}/event`).then((r) => r.json());
	vorher = event.showPrepTimeOnMenu;
});

test.afterEach(async ({ request }) => {
	if (vorher === undefined) return;
	await setShowPrepTime(request, vorher);
});

test('Mit eingeschalteter Einstellung zeigt die Kachel die geschätzte Dauer', async ({ page, request }) => {
	await setShowPrepTime(request, true);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: /Tisch 1(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	const kachel = page.locator('.product-row', { hasText: PRODUCT });
	await expect(kachel.getByText(/dauert normalerweise ~\d+ Min/)).toBeVisible({ timeout: 10000 });
});

test('Standardmäßig (aus) zeigt die Kachel keine Dauer, obwohl der Wert existiert', async ({ page, request }) => {
	await setShowPrepTime(request, false);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: /Tisch 1(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	const kachel = page.locator('.product-row', { hasText: PRODUCT });
	await expect(kachel).toBeVisible({ timeout: 10000 });
	await expect(kachel.getByText(/dauert normalerweise/)).toHaveCount(0);
});
