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
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	// Der frühere Umweg über "Status öffnen" -> "Bezahldialog öffnen" entfiel
	// (hands-on gemeldet, 2026-08-07: "im Status selbst brauche ich den
	// 'Bezahldialog öffnen'-Button dann nicht mehr") -- der Header-
	// Schnellzugriff "Bezahlen" ist jetzt der einzige Weg, erscheint sobald
	// an diesem Tisch etwas offen ist.
	await page.getByRole('button', { name: /^Bezahlen/ }).click();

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
	// an diesem Tisch schon bestellt hatten. Der Header-Button ist jetzt weg
	// (nichts mehr offen, s. o.) -- derselbe Direktzugriff wie aus dem
	// Sitzplan heraus (`?pay=1`, siehe quick-pay-access.spec.ts) öffnet den
	// Dialog trotzdem, unabhängig vom offenen Betrag.
	await page.goto(`${page.url()}?pay=1`);
	await expect(page.getByText('Keine offenen, unbezahlten Positionen an diesem Tisch.')).toBeVisible({
		timeout: 10000
	});
});
