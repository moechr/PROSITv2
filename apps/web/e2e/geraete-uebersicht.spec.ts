import { expect, test } from './fixtures';
import { stellePersonSicher } from './testDaten.js';

/**
 * Geräte-Übersicht (Ebene 11) -- der letzte fehlende Verwaltungsbereich,
 * Ersatz für das alte OrderSprinter-Zusatztool "Spider".
 *
 * Die Liste entsteht aus den offenen SSE-Verbindungen, nicht aus einer
 * Tabelle. Genau das macht sie im Betrieb wertvoll (ein Gerät, das ausgeht,
 * verschwindet von selbst) und im Test heikel: geprüft wird deshalb mit einer
 * zweiten, echten Browser-Sitzung -- nicht mit einem erfundenen Eintrag.
 */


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
test('Ein zweites Gerät in der Bedienung taucht in der Verwaltung als online auf', async ({ page, browser }) => {
	// Zweites Gerät: eigener Kontext, damit es eine eigene Geräte-Kennung
	// bekommt (die hängt am Browser-Speicher).
	const zweitesGeraet = await browser.newContext();
	const tablet = await zweitesGeraet.newPage();
	try {
		await tablet.goto('/');
		await tablet.getByLabel('Personal').selectOption({ label: 'Christoph' });
		await tablet.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
		await tablet.getByRole('button', { name: 'Einloggen' }).click();
		await tablet.waitForURL('**/tables');

		await page.goto('/');
		await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
		await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
		await page.getByRole('button', { name: 'Einloggen' }).click();
		await page.waitForURL('**/verwaltung');
		await page.getByRole('link', { name: 'Geräte', exact: true }).click();
		await page.waitForURL('**/verwaltung/geraete');

		// Mindestens zwei: das Tablet und dieses Verwaltungsgerät selbst.
		const zeilen = page.locator('.devices li');
		await expect(zeilen.first()).toBeVisible({ timeout: 15000 });
		await expect(await zeilen.count()).toBeGreaterThanOrEqual(2);

		// Die Rollen stehen dabei -- ohne sie sagt die Liste nur "irgendwer ist da".
		await expect(page.locator('.devices')).toContainText('Bedienung');
		await expect(page.locator('.devices')).toContainText('Verwaltung');
		// Und das eigene Gerät ist als solches erkennbar.
		await expect(page.locator('.devices li.eigenes')).toHaveCount(1);
	} finally {
		await zweitesGeraet.close();
	}
});

test('Ein verschwundenes Gerät wird als weg geführt, statt einfach zu fehlen', async ({ page, browser }) => {
	// Der eigentliche Betriebsfall: ein Tablet fällt aus. Es soll NICHT
	// spurlos aus der Liste fallen -- "zuletzt vor 2 min" ist die
	// Information, nach der jemand suchen geht.
	const zweitesGeraet = await browser.newContext();
	const tablet = await zweitesGeraet.newPage();
	await tablet.goto('/');
	await tablet.getByLabel('Personal').selectOption({ label: 'Heino' });
	await tablet.getByLabel('Ansicht').selectOption({ label: 'Ausgabestelle' });
	await tablet.getByRole('button', { name: 'Einloggen' }).click();
	await tablet.waitForURL('**/station');

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/verwaltung/geraete');

	await expect(page.locator('.devices')).toContainText('Ausgabestelle', { timeout: 15000 });
	// Relativ messen: die Liste ist geteilter Zustand -- aus früheren Tests
	// stehen dort noch verschwundene Geräte im Nachleuchten.
	const zeilenVorher = await page.locator('.devices li').count();
	const wegVorher = await page.locator('.devices li.offline').count();

	// Gerät weg -- wie ein leerer Akku.
	await zweitesGeraet.close();

	await expect(page.locator('.devices li.offline')).toHaveCount(wegVorher + 1, { timeout: 20000 });
	// Und es fällt nicht aus der Liste: die Zeile bleibt, nur der Zustand wechselt.
	await expect(page.locator('.devices li')).toHaveCount(zeilenVorher);
	await expect(page.locator('.devices')).toContainText('weg');
});
