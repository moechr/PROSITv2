import { expect, test } from './fixtures';

/**
 * Deckt den zuletzt offenen Backlog-Punkt ab: bis hierhin war eine gesendete
 * Position nur stornierbar, nicht bearbeitbar. "Bearbeiten" darf nur
 * innerhalb des Änderungsfensters (vor der Freigabe an die Station)
 * erscheinen -- deshalb ein Produkt mit echter release_delay_seconds > 0
 * (Küche, 30s im Dev-Fest-Seed), nicht "Bier 0,5l" (Theke, 0s), das sofort
 * freigegeben wäre und den Button gar nicht erst zeigen würde.
 *
 * Kein Mengen-Editieren mehr (2026-08-04): seit jede bestellte Einheit eine
 * eigene Zeile ist (bookOrder.ts), gibt es in ServerLineEditor keinen
 * Mengen-Stepper mehr -- "bearbeiten" ändert nur noch Sonderwunsch/Preis,
 * "eine Einheit weniger" heißt jetzt stornieren, "mehr" heißt nachbestellen.
 */

const TABLE = 'Stammtisch';
const PRODUCT = 'Portion Pommes';

test('Eine noch nicht freigegebene Position lässt sich in-place bearbeiten (Sonderwunsch)', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	// "Portion Pommes" liegt unter der Kategorie "Beilage", nicht der Default-Tab.
	// CategoryTabs setzt role="tab" explizit, keine role="button".
	await page.getByRole('tab', { name: 'Beilage', exact: true }).click();
	// Kein exact:true -- bei knappem Bestand hängt der Button-Name um "nur noch
	// N×" an (isLowStock, LOW_STOCK_THRESHOLD in catalog.svelte.ts), das würde
	// eine exakte Namensprüfung sonst brechen, sobald der Bestand knapp wird.
	await page.getByRole('button', { name: PRODUCT }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	// Status-Einblendzeile im Header öffnen, um an die gerade gesendete Position zu kommen.
	await page.getByRole('button', { name: /Status öffnen/ }).click();
	// Die neue Bestellung erscheint erst nach der Serverantwort, und der
	// Aufklapp-Zustand hängt an der Listenposition: ein Klick auf "die oberste
	// Zeile" trifft je nach Takt die neue oder die vorige. Deshalb alle
	// zugeklappten Bestellungen öffnen -- gefunden wird die Position unten
	// über Produkt UND "noch änderbar".
	await expect(page.locator('section.order').first()).toBeVisible();
	await page.waitForTimeout(1500);
	// Ein Aufklappen verschiebt die Indizes: immer die oberste zugeklappte
	// nehmen, und nur die neuesten drei -- die jüngste Bestellung ist dabei.
	for (let i = 0; i < 3; i++) {
		await page.locator('.order-summary[aria-expanded="false"]').first().click();
	}

	// .last(): der Dev-Fest-Seed sammelt über wiederholte Testläufe mehrere
	// "Portion Pommes"-Positionen an diesem Tisch an, ältere davon sind
	// inzwischen über das 30s-Änderungsfenster hinaus (nicht mehr "noch
	// änderbar"). sortedLines sortiert bei gleicher Dringlichkeit aufsteigend
	// nach Bestellzeit, die soeben gesendete (jüngste) Position landet also
	// zuletzt unter den noch offenen Positionen -- kombiniertes Filtern auf
	// Produkt UND "noch änderbar" plus .last() trifft zuverlässig sie.
	const line = page.locator('.line', { hasText: PRODUCT }).filter({ hasText: 'noch änderbar' }).last();
	await expect(line).toBeVisible({ timeout: 10000 });

	await line.getByRole('button', { name: 'bearbeiten' }).click();
	await page.getByLabel('Sonderwunsch').fill('extra knusprig');
	await page.getByRole('button', { name: 'Übernehmen' }).click();

	await expect(line.getByText('extra knusprig')).toBeVisible({ timeout: 10000 });
});
