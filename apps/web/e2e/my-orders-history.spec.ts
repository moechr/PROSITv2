import { expect, test } from './fixtures';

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
	await page.getByLabel('Personal').selectOption({ label: 'Anna' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	// Kein Bottom-Nav mehr -- der Weg zum tischübergreifenden Verlauf führt
	// jetzt über den Status-Knopf dieses Tisches (siehe
	// tables/[id]/+page.svelte).
	await page.getByRole('button', { name: 'Status öffnen' }).click();
	await page.getByRole('link', { name: 'Alle Bestellungen ansehen' }).click();
	await page.waitForURL(/\/my-orders/);

	// Der Link von oben öffnet bewusst SCHON auf diesen Tisch gefiltert
	// (hands-on gewünscht 2026-09-02) -- für diesen Test zurück auf "Alle
	// Tische", denn nur dort zeigt jede Zeile auch den Tischnamen
	// (`showTable={tableFilter === 'alle'}`, my-orders/+page.svelte), den die
	// folgende Prüfung braucht.
	await page.getByRole('combobox').selectOption({ label: 'Alle Tische' });

	// .order scoped statt .history direkt: der Tisch-Filter (<select>) im
	// Verlauf enthält den Tischnamen ebenfalls als <option>-Text, das würde
	// sonst fälschlich zuerst matchen.
	const orders = page.locator('.history .order');
	await expect(orders.getByText(TABLE).first()).toBeVisible({ timeout: 10000 });
	await expect(orders.getByText(PRODUCT).first()).toBeVisible();

	// Server-gestützt statt outbox-transient: übersteht einen Reload.
	// Der Reload liest den Tisch-Filter erneut aus der URL (immer noch
	// `?tisch=...` vom Link oben) -- "Alle Tische" muss also nach dem Reload
	// erneut gewählt werden, sonst fehlt der Tischname wieder (s. o.).
	await page.reload();
	await page.waitForURL(/\/my-orders/);
	await page.getByRole('combobox').selectOption({ label: 'Alle Tische' });
	await expect(page.locator('.history .order').getByText(TABLE).first()).toBeVisible({ timeout: 10000 });
});
