import { expect, test } from './fixtures';
import { stellePersonSicher } from './testDaten.js';

/**
 * Hands-on gewünscht (2026-08-13): "Bei mobilen Endgeräten soll zwischen der
 * tischweisen Auswahl und der gruppierten Auswahl gewechselt werden können.
 * sonst reicht die breite nicht."
 *
 * Die Ausgabeansicht ist für feste Stationsdisplays im Querformat gebaut
 * (Ebene 7) -- zwei Listen nebeneinander. Auf einem Handy standen sie
 * untereinander: vorhanden, aber unbrauchbar, weil die zweite Liste erst
 * nach der ganzen ersten begann und die Zeilen selbst rechts aus dem Bild
 * liefen.
 *
 * Geprüft wird beides: das Umschalten UND dass nichts mehr seitlich
 * herausragt -- Letzteres ist der eigentliche Beschwerdegrund und lässt sich
 * ehrlich messen.
 */

const HANDY = { width: 390, height: 844 };

/**
 * "Heino" ist eine reine Test-Fixture, kein Teil des Demo-Seeds -- die Spec
 * braucht eine Person, deren Anmeldung sie umstellen darf, ohne die drei
 * Demo-Personen zu verbiegen, auf die andere Specs bauen. Bis 2026-08-31 lag
 * sie zufällig in der geteilten Entwicklungsdatenbank herum, angelegt von
 * einem früheren Lauf; gegen eine frisch aufgebaute Datenbank fiel die Spec
 * deshalb um. Siehe testDaten.ts.
 */
test.beforeEach(async ({ request }) => {
	await stellePersonSicher(request, 'Heino', ['bedienung', 'station'], 'station');
});

async function zurTheke(page: import('@playwright/test').Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Heino' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Ausgabestelle' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/station');
	await page.getByRole('button', { name: 'Theke', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);
}

test('Auf dem Handy zeigt die Ausgabe eine Liste und lässt zur anderen wechseln', async ({ page }) => {
	await page.setViewportSize(HANDY);
	await zurTheke(page);

	const tischweise = page.locator('.columns section').first();
	const gruppiert = page.locator('.columns section').last();

	await expect(tischweise).toBeVisible({ timeout: 15000 });
	await expect(gruppiert, 'beide Listen gleichzeitig -- dafür reicht die Breite nicht').toBeHidden();

	await page.getByRole('tab', { name: 'Insgesamt' }).click();
	await expect(gruppiert).toBeVisible();
	await expect(tischweise).toBeHidden();

	// Und zurück.
	await page.getByRole('tab', { name: 'Nach Tisch' }).click();
	await expect(tischweise).toBeVisible();
});

test('Auf dem Handy ragt in keiner der beiden Listen etwas seitlich heraus', async ({ page }) => {
	await page.setViewportSize(HANDY);
	await zurTheke(page);
	await expect(page.locator('.columns section').first()).toBeVisible({ timeout: 15000 });

	// Der eigentliche Beschwerdegrund, ehrlich gemessen: die Seite darf nicht
	// breiter sein als das Gerät.
	const breiteNachTisch = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(breiteNachTisch, `Seite ist ${breiteNachTisch}px breit, das Gerät ${HANDY.width}px`).toBeLessThanOrEqual(
		HANDY.width
	);

	await page.getByRole('tab', { name: 'Insgesamt' }).click();
	await expect(page.locator('.columns section').last()).toBeVisible();
	const breiteGesamt = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(breiteGesamt, `Seite ist ${breiteGesamt}px breit, das Gerät ${HANDY.width}px`).toBeLessThanOrEqual(
		HANDY.width
	);
});

test('Am Stationsdisplay bleibt alles wie bisher -- beide Listen, kein Umschalter', async ({ page }) => {
	// Die festen Displays sind der Normalfall dieser Ansicht; die Umstellung
	// darf dort nichts ändern.
	await page.setViewportSize({ width: 1280, height: 800 });
	await zurTheke(page);

	await expect(page.locator('.columns section').first()).toBeVisible({ timeout: 15000 });
	await expect(page.locator('.columns section').last()).toBeVisible();
	await expect(page.locator('.spalten-umschalter')).toBeHidden();
});
