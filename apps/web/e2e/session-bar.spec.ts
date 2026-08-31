import { expect, test } from './fixtures';

/**
 * Deckt den Backlog-Punkt "Rollen-Navigation und Logout" ab: vorher gab es
 * keinen Weg zurück zur Rollenwahl außer manueller URL-Eingabe, und
 * `session.currentUser` blieb dabei unangetastet -- ein Schichtwechsel am
 * selben Gerät hätte unbemerkt unter dem alten Namen weiterlaufen können.
 * Liegt hinter einem Menü-Icon statt einer dauerhaft sichtbaren Leiste (die
 * zu viel Platz wegnahm, siehe Nutzerfeedback) -- aus dem ursprünglichen
 * reinen Einstellungs-Icon wurde später ein Hamburger-Menü (hands-on
 * gemeldet, 2026-08-07: enthält jetzt auch den Ansichtswechsel).
 */

test('Menü zeigt den aktuellen Namen, Abmelden führt zurück zur Rollenwahl und setzt die Session zurück', async ({
	page
}) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: 'Menü' }).click();
	await expect(page.getByText('Christoph')).toBeVisible();

	await page.getByRole('button', { name: 'Abmelden' }).click();
	await page.waitForURL((url) => url.pathname === '/');

	const stored = await page.evaluate(() => localStorage.getItem('prosit-session-user'));
	expect(stored).toBeNull();
});

test('Das Menü-Icon ist auch in der Ausgabestellen-Rolle vorhanden', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Ausgabestelle' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/station');

	await page.getByRole('button', { name: 'Menü' }).click();
	await expect(page.getByRole('button', { name: 'Abmelden' })).toBeVisible();
});
