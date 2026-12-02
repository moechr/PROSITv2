import { expect, test } from './fixtures';

/**
 * Daumenzone, erster Schritt (Branch experiment/daumenzone, 2026-12-03):
 * Sobald etwas im Warenkorb liegt, steht unten eine Leiste "Bon prüfen".
 * Sie öffnet den Bon zur Kontrolle -- gesendet wird erst dort, nie direkt
 * aus der Leiste (Rückmeldung zum Prototyp: keine Kontrolle vor dem Senden
 * ist schlecht).
 */

test('Bon prüfen unten: erst sichtbar mit Inhalt, öffnet den Bon, verschwindet nach dem Senden', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 812 });
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: /Tisch 4(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	const leiste = page.getByRole('button', { name: /Bon prüfen/ });
	await expect(leiste).toHaveCount(0);

	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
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

	await bon.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });
	await expect(leiste).toHaveCount(0);
});
