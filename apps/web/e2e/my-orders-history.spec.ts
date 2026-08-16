import { expect, test } from '@playwright/test';

/**
 * Deckt den lange offenen Backlog-Punkt ab: "Meine Bestellungen" zeigte bisher
 * nur den transienten Outbox-Zustand (verschwindet ~2s nach Bestätigung).
 * Der neue Verlauf ist server-gestützt (GET /waiters/:name/orders) und muss
 * einen Reload überstehen, anders als die Outbox.
 */

const TABLE = 'Stammtisch';
const PRODUCT = 'Bier 0,5l';

test('Abgeschickte Bestellung erscheint im Verlauf von "Meine Bestellungen" und übersteht einen Reload', async ({
	page
}) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Andrea' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	await page.getByRole('link', { name: /Meine Bestellungen/ }).click();
	await page.waitForURL(/\/my-orders/);

	// .order scoped statt .history direkt: der neue Tisch-Filter (<select>)
	// im Verlauf enthält den Tischnamen ebenfalls als <option>-Text, das
	// würde sonst fälschlich zuerst matchen.
	const orders = page.locator('.history .order');
	await expect(orders.getByText(TABLE).first()).toBeVisible({ timeout: 10000 });
	await expect(orders.getByText(PRODUCT).first()).toBeVisible();

	// Server-gestützt statt outbox-transient: übersteht einen Reload.
	await page.reload();
	await page.waitForURL(/\/my-orders/);
	await expect(page.locator('.history .order').getByText(TABLE).first()).toBeVisible({ timeout: 10000 });
});
