import { expect, test } from '@playwright/test';

/**
 * Deckt die Verwaltung → Event-Seite ab (Ebene 11, hands-on gemeldet,
 * 2026-08-08: "das sind alles einstellungen die in die verwaltung sollen...
 * die direktabrechnug soll global eingestellt werden können und nicht
 * tischweise"): die vier vormals geräte-lokalen bzw. tischweisen Schalter
 * (Sofortabrechnung, Rückgeld als Trinkgeld, Halte-Pause, Unbedruckte
 * Positionen bleiben sichtbar) lassen sich hier für das ganze Event auf
 * einmal setzen und überleben ein Neuladen der Seite. Endet bewusst wieder
 * im Standardzustand (alle aus) -- geteilte, nie zurückgesetzte Dev-DB.
 */

test('Verwaltung Event: die vier globalen Einstellungen speichern und überleben ein Neuladen', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Event' }).click();
	await page.waitForURL('**/verwaltung/event');

	const sofort = page.getByLabel('Sofortabrechnung', { exact: true });
	const tip = page.getByLabel('Rückgeld darf als Trinkgeld verbucht werden');
	const grace = page.getByLabel('Kurze Halte-Pause vor dem Nachrücken');
	const keepUnprinted = page.getByLabel('Unbedruckte Positionen bleiben sichtbar');

	await sofort.check();
	await tip.check();
	await grace.check();
	await keepUnprinted.check();
	await page.getByRole('button', { name: 'Speichern' }).click();
	await expect(page.getByText('Gespeichert.')).toBeVisible();

	await page.reload();
	await expect(sofort).toBeChecked();
	await expect(tip).toBeChecked();
	await expect(grace).toBeChecked();
	await expect(keepUnprinted).toBeChecked();

	// Zurück auf den Standardzustand -- keine Test-Nachlässe in der geteilten Dev-DB.
	await sofort.uncheck();
	await tip.uncheck();
	await grace.uncheck();
	await keepUnprinted.uncheck();
	await page.getByRole('button', { name: 'Speichern' }).click();
	await expect(page.getByText('Gespeichert.')).toBeVisible();

	await page.reload();
	await expect(sofort).not.toBeChecked();
	await expect(tip).not.toBeChecked();
	await expect(grace).not.toBeChecked();
	await expect(keepUnprinted).not.toBeChecked();
});
