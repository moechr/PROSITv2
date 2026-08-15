import { expect, test, type Page } from '@playwright/test';

/**
 * Ungespeicherte Änderungen müssen auf der Seite selbst zu sehen sein
 * (hands-on gewünscht, 2026-08-16: "sämtliche einstellungen die ein speichern
 * bedingen ... damit man es nicht vergisst zu speichern, weil der speichern
 * button schlecht sichtbar sein kann").
 *
 * Geprüft wird die Wirkung, nicht das Vorhandensein: Erscheint der Hinweis
 * bei einer Änderung, verschwindet er beim Zurückstellen, und bringt er den
 * Speichern-Knopf mit?
 */

async function alsVerwaltung(page: Page, ziel: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto(ziel);
}

test('Bon-Layout: Änderung meldet sich, Zurückstellen nimmt die Meldung zurück', async ({ page }) => {
	await alsVerwaltung(page, '/verwaltung/bon');
	await expect(page.locator('.preview')).not.toBeEmpty({ timeout: 15000 });

	const leiste = page.locator('.speicher-leiste');
	await expect(leiste, 'ohne Änderung keine Leiste').toHaveCount(0);

	// Papierbreite umstellen.
	await page.getByRole('radio', { name: '80 mm' }).check();
	await expect(leiste).toContainText('Ungespeicherte Änderungen');
	await expect(leiste.getByRole('button', { name: 'Speichern' })).toBeVisible();

	// Zurückstellen: Der Stand entspricht wieder dem gespeicherten -- eine
	// Warnung wäre jetzt falsch.
	await page.getByRole('radio', { name: '58 mm' }).check();
	await expect(leiste, 'nach dem Zurückstellen wieder still').toHaveCount(0);
});

test('Bon-Layout: Speichern über die Leiste räumt die Meldung weg', async ({ page, request }) => {
	const vorher = await request.get('http://localhost:3000/bon-settings').then((r) => r.json());
	try {
		await alsVerwaltung(page, '/verwaltung/bon');
		await expect(page.locator('.preview')).not.toBeEmpty({ timeout: 15000 });

		await page.getByRole('radio', { name: '80 mm' }).check();
		const leiste = page.locator('.speicher-leiste');
		await leiste.getByRole('button', { name: 'Speichern' }).click();

		await expect(leiste).toContainText('Gespeichert', { timeout: 15000 });
		await expect(leiste).toHaveCount(0, { timeout: 15000 });
	} finally {
		await request.patch('http://localhost:3000/bon-settings', { data: vorher });
	}
});

test('Event: dieselbe Meldung, derselbe Weg', async ({ page }) => {
	await alsVerwaltung(page, '/verwaltung/event');
	const leiste = page.locator('.speicher-leiste');
	await expect(page.getByRole('button', { name: 'Speichern' }).first()).toBeVisible({ timeout: 15000 });
	await expect(leiste).toHaveCount(0);

	await page.getByRole('checkbox', { name: 'Rückgeld darf als Trinkgeld verbucht werden' }).click();
	await expect(leiste).toContainText('Ungespeicherte Änderungen');

	await page.getByRole('checkbox', { name: 'Rückgeld darf als Trinkgeld verbucht werden' }).click();
	await expect(leiste).toHaveCount(0);
});
