import { expect, test } from './fixtures';

/**
 * Deckt den neuen Speisekarten-Teil der Verwaltung ab (Ebene 11, aus dem
 * OrderSprinter-Abgleich): ein in der Verwaltung angelegtes Produkt
 * muss bis zur Bestellansicht der Bedienung durchschlagen, nicht nur in der
 * Verwaltung selbst sichtbar sein -- das ist der eigentliche Nachweis, dass
 * die neuen Schreib-Routen wirklich mit der schon bestehenden Leseseite
 * (`/menu`, `catalog.svelte.ts`) zusammenspielen.
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT_NAME = `E2E-Testprodukt ${Date.now()}`;

// Räumt das selbst angelegte Testprodukt wieder weg -- sonst häuft sich bei
// wiederholten Testläufen dieselbe Art Karteileiche an wie bei den übrigen
// Specs in der geteilten Dev-DB schon dokumentiert (siehe deren Kommentare).
test.afterEach(async ({ request }) => {
	const products = await request.get(`${API_BASE}/products`).then((r) => r.json());
	const created = products.products.find((p: { name: string }) => p.name === PRODUCT_NAME);
	if (created) await request.delete(`${API_BASE}/products/${created.id}`);
});

test('Verwaltung: neu angelegtes Produkt erscheint in der Bestellansicht der Bedienung', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Speisekarte' }).click();
	await page.waitForURL('**/verwaltung/speisekarte');

	await page.getByRole('button', { name: '+ Neuer Artikel' }).click();
	// Erst der Typ (hands-on gemeldet, 2026-08-08: "bei der Produktneuanlage
	// zuerst unterscheiden was angelegt werden soll") -- erst danach
	// erscheinen die eigentlichen Felder.
	await page.getByRole('button', { name: 'Einzelartikel Normal bestellbar' }).click();
	// Aufs Sheet selbst gescoped: ein Produkt ohne Kategorie zeigt in
	// "Zuordnung offen" ein EIGENES "Kategorie"-Auswahlfeld je Zeile --
	// mehrere solche Karteileichen (aus früheren, unterbrochenen Testläufen)
	// machten `page.getByLabel('Kategorie')` sonst mehrdeutig (real
	// aufgetreten, 2026-08-17).
	const sheet = page.locator('.sheet');
	await sheet.getByLabel('Name').fill(PRODUCT_NAME);
	// Kategorien sind seit Ebene 11 ein eigenes Objekt (Dropdown aus bereits
	// angelegten Kategorien, kein Freitext mehr) -- "Getränke" existiert
	// bereits im Dev-Fest-Seed.
	await sheet.getByLabel('Kategorie').selectOption({ label: 'Getränke' });
	await sheet.getByLabel('Preis').fill('1.23');
	await sheet.getByRole('button', { name: 'Speichern' }).click();

	// Sheet schließt nach erfolgreichem Speichern, Produkt taucht in der Liste
	// auf -- gezielt in der normal gruppierten Kategorie-Karte gesucht (nicht
	// per bloßem Text), weil ein Produkt ohne Ausgabestelle (hier bewusst
	// nicht gesetzt) seit Ebene 11 zusätzlich auch in "Zuordnung offen"
	// auftaucht, siehe admin-speisekarte-zuordnung.spec.ts.
	// Seit dem Umbau nach dem Mockup zeigt die Mitte immer EINE Kategorie.
	await page.locator('.sk-nav').getByRole('button', { name: /^Getränke/ }).click();
	await expect(page.locator('.sk-list').getByText(PRODUCT_NAME)).toBeVisible({ timeout: 10000 });

	// Neu einloggen als Bedienung -- derselbe Server, dieselbe Speisekarte.
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('button', { name: 'Abmelden' }).click();
	await page.waitForURL((url) => url.pathname === '/');

	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: 'Stammtisch' }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
	await expect(page.getByRole('button', { name: PRODUCT_NAME, exact: true })).toBeVisible({ timeout: 10000 });
});
