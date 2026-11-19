import { expect, test } from './fixtures';

/**
 * Deckt die Umstellung des Sonderwunsch-Gedächtnisses von einer globalen auf
 * eine produktbezogene Liste ab (hands-on gemeldet, 2026-08-28: "Es sollen
 * ein paar Gedächtniseinträge vom Produkt stehen Belieben, danach noch ein
 * paar andere von letzten Artikeln"). Reiner Warenkorb-Vorgang (LineEditor,
 * vor dem Senden) -- es wird nie eine Bestellung abgeschickt, daher auch kein
 * Bill-Cleanup nötig wie bei anderen Specs am selben Tisch.
 *
 * "Bier 0,5l" und "Radler 0,5l" liegen beide auf dem Standard-Tab (Theke),
 * kein Kategorie-Wechsel nötig.
 */

const TABLE = 'Tisch 3';
const PRODUCT_A = 'Bier 0,5l';
const PRODUCT_B = 'Radler 0,5l';

test('Sonderwunsch-Gedächtnis schlägt eigene Einträge zuerst vor, danach die aus anderen Produkten', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);

	// PRODUCT_A in den Warenkorb, mit eigenem Sonderwunsch versehen.
	await page.getByRole('button', { name: PRODUCT_A, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: `${PRODUCT_A} bearbeiten` }).click();
	await page.getByLabel('Sonderwunsch').fill('extra kalt');
	await page.getByRole('button', { name: 'Übernehmen' }).click();

	// Warenkorb schließen, um wieder an die Produktliste zu kommen. Seit
	// 2026-11-19 ist die Kopfzeile bei offenem Warenkorb gesperrt (lib/modal.ts),
	// geschlossen wird wie bei jedem Fenster über Escape bzw. den Hintergrund.
	await page.keyboard.press('Escape');

	// PRODUCT_B ebenfalls in den Warenkorb, mit einem ANDEREN Sonderwunsch.
	await page.getByRole('button', { name: PRODUCT_B, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: `${PRODUCT_B} bearbeiten` }).click();
	await page.getByLabel('Sonderwunsch').fill('ohne Schuss');
	await page.getByRole('button', { name: 'Übernehmen' }).click();

	// PRODUCT_B erneut öffnen: eigener Vorschlag ("ohne Schuss") UND der
	// allgemeine aus PRODUCT_A ("extra kalt") müssen beide als Chip da sein --
	// und zwar in dieser Reihenfolge (eigene Vorschläge vor den allgemeinen),
	// nicht nur irgendwo in der Liste.
	await page.getByRole('button', { name: `${PRODUCT_B} bearbeiten` }).click();
	await expect(page.locator('.note-chips button')).toHaveText(['ohne Schuss', 'extra kalt']);
	await page.getByRole('button', { name: 'Abbrechen' }).click();

	// Umgekehrt: PRODUCT_A öffnen, dieselbe Erwartung spiegelverkehrt.
	await page.getByRole('button', { name: `${PRODUCT_A} bearbeiten` }).click();
	await expect(page.locator('.note-chips button')).toHaveText(['extra kalt', 'ohne Schuss']);
});
