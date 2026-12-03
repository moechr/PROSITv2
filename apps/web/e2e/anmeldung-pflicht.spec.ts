import { expect, test } from './fixtures';

/**
 * Regression 2026-12-03 (hands-on gemeldet): Die zum iPhone-Startbildschirm
 * hinzugefügte App startet mit leerem Speicher, aber direkt an der Adresse,
 * die beim Hinzufügen offen war -- mitten im Tisch. Man konnte bestellen,
 * erst der Server lehnte ab ("wartet auf Anmeldung"). Jetzt führt jede
 * Ansicht ohne Anmeldung zuerst auf die Anmeldeseite.
 */
for (const pfad of ['/tables', '/tables/irgendein-tisch', '/my-orders', '/kasse', '/station', '/verwaltung']) {
	test(`ohne Anmeldung: ${pfad} führt zur Anmeldung`, async ({ page }) => {
		await page.goto(pfad);
		await page.waitForURL((url) => url.pathname === '/');
		await expect(page.getByRole('button', { name: 'Einloggen' })).toBeVisible();
	});
}
