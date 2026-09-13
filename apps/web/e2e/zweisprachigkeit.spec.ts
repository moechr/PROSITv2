import { expect, test } from './fixtures';

/**
 * Zweisprachigkeit (hands-on gewünscht, 2026-09-12: "lass uns die anwendung
 * nun zweisprachig machen - auch englisch soll möglich sein").
 *
 * Alle übrigen Specs laufen auf einem deutschen Gerät (playwright.config.ts)
 * und sichern damit ab, dass Deutsch unverändert bleibt. Diese hier prüft die
 * andere Seite: dass Englisch wirklich ankommt -- über die Browsersprache vor
 * der Anmeldung, über den Umschalter auf der Anmeldeseite, und bis in Daten
 * hinein, die fertig aus der Datenbank kommen ("Tisch 5").
 */

test.describe('Englisches Gerät', () => {
	test.use({ locale: 'en-GB' });

	test('die Anmeldung spricht die Sprache des Browsers', async ({ page }) => {
		await page.goto('/');
		await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
		await expect(page.getByLabel('Staff')).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	});

	test('die Bedienung zeigt Tische auf Englisch, samt Tischnamen aus der Datenbank', async ({ page }) => {
		await page.goto('/');
		await page.getByLabel('Staff').selectOption({ label: 'Christoph' });
		await page.getByLabel('View').selectOption({ label: 'Waiter' });
		await page.getByRole('button', { name: 'Sign in' }).click();
		await page.waitForURL('**/tables');

		await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible();
		await expect(page.getByRole('button', { name: /^Table \d+/ }).first()).toBeVisible();
		await expect(page.getByText(/\bTisch \d+/)).toHaveCount(0);
	});
});

test('der Umschalter auf der Anmeldeseite wechselt sofort, ohne Neuladen', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('button', { name: 'Einloggen' })).toBeVisible();

	await page.getByRole('button', { name: 'English' }).click();
	await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');

	// Die Wahl gilt für dieses Gerät und übersteht ein Neuladen.
	await page.reload();
	await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

	await page.getByRole('button', { name: 'Deutsch' }).click();
	await expect(page.getByRole('button', { name: 'Einloggen' })).toBeVisible();
});
