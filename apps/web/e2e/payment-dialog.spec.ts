import { expect, test } from '@playwright/test';

/**
 * Deckt den Zahldialog ab (Ebene 1): "als bezahlt markieren" für den ganzen
 * laufenden Tab eines Tisches. "Tisch 10" (Biergarten) statt "Stammtisch" --
 * die übrigen Specs bestellen alle an "Stammtisch", das würde hier nur
 * unnötig viel fremde Historie in die Rechnung mischen. "Bier 0,5l" hat
 * unbegrenzten Bestand (stock = null im Dev-Fest-Seed), kein Risiko wie bei
 * "Portion Pommes", dessen Bestand durch wiederholte Testläufe leerlaufen kann.
 */

const TABLE = 'Tisch 10';
const PRODUCT = 'Bier 0,5l';

test('Zahldialog: offene Positionen anzeigen und als bezahlt markieren', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await page.getByRole('button', { name: TABLE }).click();
	await page.waitForURL(/\/tables\/.+/);

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	await page.getByRole('button', { name: /Status öffnen/ }).click();
	await page.getByRole('button', { name: 'Bezahldialog öffnen' }).click();

	const dialogLine = page.locator('.line-tap', { hasText: PRODUCT }).last();
	await expect(dialogLine).toBeVisible({ timeout: 10000 });
	await expect(page.locator('.total')).toContainText('€');

	// Nichts ist standardmäßig ausgewählt (s. PaymentDialog.svelte) -- die
	// Summenzeile antippen wählt alles auf einmal aus, schnellster Weg zur
	// ganzen Rechnung.
	await page.locator('.total').click();
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	// Dialog schließt nach erfolgreichem Buchen automatisch (onPaid + onClose in PaymentDialog.svelte).
	await expect(page.locator('.total')).not.toBeVisible();

	// Erneut öffnen: alle vormals offenen Positionen dieses Tisches sind jetzt
	// bezahlt (markTablePaid bucht immer die komplette offene Menge) -- die
	// Rechnung muss also leer sein, unabhängig davon, was frühere Testläufe
	// an diesem Tisch schon bestellt hatten.
	await page.getByRole('button', { name: 'Bezahldialog öffnen' }).click();
	await expect(page.getByText('Keine offenen, unbezahlten Positionen an diesem Tisch.')).toBeVisible({
		timeout: 10000
	});
});
