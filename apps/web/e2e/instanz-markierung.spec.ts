import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Markierung einer Übungs-/Demo-Instanz (Variante "getönte Kopfzeile",
 * 2026-12-22). Der Server der Tests läuft als Festbetrieb, deshalb wird hier
 * nur seine Auskunft in `/health` ergänzt.
 */
async function alsInstanz(page: Page, art: string | null) {
	await page.route('**/health', async (route) => {
		const antwort = await route.fetch();
		await route.fulfill({ response: antwort, json: { ...(await antwort.json()), instanz: art } });
	});
}

async function zurVerwaltung(page: Page) {
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
}

const kopf = (page: Page) =>
	page.locator('header.topbar').evaluate((el) => ({
		farbe: getComputedStyle(el).backgroundColor,
		text: getComputedStyle(el, '::after').content
	}));

test('Demo: Kopfzeile getönt, "Kein Produktivsystem" ohne Namen der Instanz', async ({ page }) => {
	await alsInstanz(page, 'demo');
	await page.goto('/');
	// Anmeldung hat keine Kopfzeile, dort steht die Plakette am unteren Rand.
	await expect(page.locator('.rand-plakette')).toBeVisible();
	await expect(page.locator('.rand-plakette')).toHaveText('Kein Produktivsystem');
	await expect(page).toHaveTitle(/^Kein Produktivsystem · /);

	await zurVerwaltung(page);
	await expect(page.locator('.rand-plakette')).toBeHidden();
	await expect.poll(() => kopf(page)).toEqual({ farbe: 'rgb(245, 196, 179)', text: '"Kein Produktivsystem"' });
});

test('Festbetrieb: keine Markierung', async ({ page }) => {
	await alsInstanz(page, null);
	await page.goto('/');
	await zurVerwaltung(page);
	await expect(page.locator('header.topbar')).toBeVisible();
	await expect(page.getByTestId('instanz-markierung')).toHaveCount(0);
	expect((await kopf(page)).text).toBe('none');
	expect(await page.title()).not.toContain('Produktivsystem');
});
