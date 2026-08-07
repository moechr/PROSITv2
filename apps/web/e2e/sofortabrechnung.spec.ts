import { expect, test } from '@playwright/test';

/**
 * Deckt die Sofortabrechnung ab (Ebene 1): Tisch auf `billing_mode = 'sofort'`
 * stellen -> direkt nach "Bestellung senden" poppt derselbe Zahldialog
 * automatisch auf, ohne den Umweg über "Status öffnen" -> "Bezahlen". "Tisch
 * 11" (Biergarten), um nicht mit "payment-dialog.spec.ts" (Tisch 10) oder den
 * "Stammtisch"-Specs zu kollidieren -- jede Zahl-relevante Spec bekommt hier
 * bewusst ihren eigenen Tisch.
 */

const TABLE = 'Tisch 11';
const PRODUCT = 'Radler 0,5l';

test('Sofortabrechnung: Zahldialog poppt automatisch nach dem Senden auf', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await page.getByRole('button', { name: TABLE }).click();
	await page.waitForURL(/\/tables\/.+/);

	// Sofortabrechnung einschalten -- der Umschalter lebt jetzt im Menü
	// (hands-on gemeldet, 2026-08-07: "Lege sämtliche Dinge, die man
	// konfigurieren kann, ins Einstellmenü"), weiterhin an genau diesen
	// Tisch gebunden, solange dessen Detailseite offen ist.
	await page.getByRole('button', { name: 'Menü' }).click();
	const billingToggle = page.getByLabel(/Sofortabrechnung für diesen Tisch/);
	await billingToggle.check();
	await expect(billingToggle).toBeChecked();
	await page.getByRole('button', { name: 'Schließen' }).click();

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	// Kein manueller Umweg über "Status öffnen" -> "Bezahlen" nötig -- der
	// Zahldialog poppt von selbst auf.
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).toBeVisible({ timeout: 10000 });
	const dialogLine = page.locator('.line-tap', { hasText: PRODUCT }).last();
	await expect(dialogLine).toBeVisible({ timeout: 10000 });

	// Nichts ist standardmäßig ausgewählt -- Summenzeile antippen wählt alles auf einmal aus.
	await page.locator('.total').click();
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).not.toBeVisible();
});
