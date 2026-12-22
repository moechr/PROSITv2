import { expect, test, type Page } from './fixtures';

/**
 * Daumenzone (Branch experiment/daumenzone, 2026-12-03):
 *  - Sobald etwas im Warenkorb liegt, steht unten eine Leiste "Bon prüfen".
 *    Sie öffnet den Bon zur Kontrolle -- gesendet wird erst dort, nie direkt
 *    aus der Leiste (Rückmeldung zum Prototyp: keine Kontrolle vor dem
 *    Senden ist schlecht).
 *  - Ein Minus-Knopf an der Kachel korrigiert die Menge, ohne den Bon zu
 *    öffnen.
 */

async function zuTisch4Getraenke(page: Page) {
	await page.setViewportSize({ width: 375, height: 812 });
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: /Tisch 4(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
}

test('Bon prüfen unten: erst sichtbar mit Inhalt, öffnet den Bon, verschwindet nach dem Senden', async ({ page }) => {
	await zuTisch4Getraenke(page);

	const leiste = page.getByRole('button', { name: /Bon prüfen/ });
	await expect(leiste).toHaveCount(0);

	await page.getByRole('button', { name: 'Spezi 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();

	await expect(leiste).toBeVisible();
	await expect(leiste).toContainText('2 Stück');

	// Liegt im Daumenbereich: unterer Bildschirmrand.
	const box = (await leiste.boundingBox())!;
	expect(box.y + box.height).toBeGreaterThan(812 - 40);

	// Öffnet den Bon -- kein Senden ohne Blick auf die Positionen.
	await leiste.click();
	const bon = page.getByRole('dialog', { name: 'Warenkorb' });
	await expect(bon).toBeVisible();
	await expect(bon).toContainText('Spezi 0,5l');
	await expect(bon).toContainText('Bier 0,5l');
	// Einzelpreis klein beim Artikel (2026-12-03), nicht nur die Zeilensumme.
	await expect(bon.getByText(/^à \d/)).toHaveCount(2);

	await bon.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });
	await expect(leiste).toHaveCount(0);
});

test('Minus an der Kachel: Menge korrigieren, ohne den Bon zu öffnen', async ({ page }) => {
	await zuTisch4Getraenke(page);

	const minus = page.getByRole('button', { name: '1× Bier 0,5l weniger' });
	await expect(minus).toHaveCount(0);

	const bier = page.getByRole('button', { name: 'Bier 0,5l', exact: true });
	await bier.click();
	await bier.click();
	await bier.click();
	const leiste = page.getByRole('button', { name: /Bon prüfen/ });
	await expect(leiste).toContainText('3 Stück');

	await minus.click();
	await expect(leiste).toContainText('2 Stück');

	// Sagt in Worten, was passiert ist, und macht es ungeschehen.
	const hinweis = page.locator('.weniger-hinweis');
	await expect(hinweis).toContainText('1× Bier 0,5l entfernt');
	await hinweis.getByRole('button', { name: 'Rückgängig' }).click();
	await expect(leiste).toContainText('3 Stück');
	await minus.click();
	await expect(leiste).toContainText('2 Stück');
	await minus.click();
	await minus.click();

	// Letzte Einheit weg: Minus und Leiste verschwinden, Warenkorb leer.
	await expect(minus).toHaveCount(0);
	await expect(leiste).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/);
});
