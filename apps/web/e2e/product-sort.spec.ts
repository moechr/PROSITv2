import { expect, test } from './fixtures';

/**
 * Deckt die Sortierung innerhalb einer Kategorie ab (Ebene 11, hands-on
 * gemeldet, 2026-08-08: "die sortierung der speisekarte sollte auch
 * innerhalb einer kategorie angepasst werden können. gerne auch mit einem
 * button alphabetisch sortieren"). Zwei frisch angelegte Produkte in
 * bewusst umgekehrt-alphabetischer Anlage-Reihenfolge (Zebra zuerst, dann
 * Apfel) -- landen dadurch erst in Anlage-Reihenfolge (Zebra vor Apfel,
 * beide ans Ende der Kategorie angehängt), nicht schon zufällig alphabetisch.
 */

const API_BASE = 'http://localhost:3000';
const STAMP = Date.now();
const ZEBRA = `E2E-Sort-Zebra-${STAMP}`;
const APFEL = `E2E-Sort-Apfel-${STAMP}`;

test.afterEach(async ({ request }) => {
	const { products } = await request.get(`${API_BASE}/products`).then((r) => r.json());
	for (const p of products) {
		if (p.name === ZEBRA || p.name === APFEL) await request.delete(`${API_BASE}/products/${p.id}`);
	}
});

async function createProduct(page: import('@playwright/test').Page, name: string) {
	await page.getByRole('button', { name: '+ Neuer Artikel' }).click();
	await page.getByRole('button', { name: 'Einzelartikel Normal bestellbar' }).click();
	// Aufs Sheet selbst gescoped: ein Produkt ohne Kategorie zeigt in
	// "Zuordnung offen" ein EIGENES "Kategorie"-Auswahlfeld je Zeile --
	// mehrere solche Karteileichen machten `page.getByLabel('Kategorie')`
	// sonst mehrdeutig (real aufgetreten, 2026-08-17).
	const sheet = page.locator('.sheet');
	await sheet.getByLabel('Name').fill(name);
	await sheet.getByLabel('Kategorie').selectOption({ label: 'Getränke' });
	await sheet.getByLabel('Preis').fill('1');
	await sheet.getByRole('button', { name: 'Speichern' }).click();
	// Gezielt in der Kategorie-Karte gesucht, nicht per bloßem Text -- ein
	// Produkt ohne Ausgabestelle (hier nicht gesetzt) taucht seit Ebene 11
	// zusätzlich auch in "Zuordnung offen" auf, siehe
	// admin-speisekarte-zuordnung.spec.ts.
	await page.locator('.sk-nav').getByRole('button', { name: /^Getränke/ }).click();
	await expect(page.locator('.sk-list').getByText(name)).toBeVisible({ timeout: 10000 });
}

function rowNames(page: import('@playwright/test').Page) {
	return page.locator('.sk-list .product-row .name').allTextContents();
}

test('Produkte innerhalb einer Kategorie: Auf/Ab verschieben und alphabetisch sortieren', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Speisekarte' }).click();
	await page.waitForURL('**/verwaltung/speisekarte');

	await createProduct(page, ZEBRA);
	await createProduct(page, APFEL);

	// Anlage-Reihenfolge: Zebra vor Apfel (beide ans Ende angehängt).
	let names = await rowNames(page);
	expect(names.indexOf(ZEBRA)).toBeLessThan(names.indexOf(APFEL));

	// Die Mitte zeigt die in der Übersicht gewählte Kategorie (Getränke).
	const getraenkeCard = page.locator('.sk-list');
	await expect(getraenkeCard.locator('h3')).toHaveText('Getränke');
	// Pfeile und A→Z gibt es erst im Modus "Reihenfolge" (docs/konzept-verwaltung-mobil.md).
	await getraenkeCard.getByRole('button', { name: 'Reihenfolge' }).click();
	await getraenkeCard.getByRole('button', { name: 'A→Z sortieren' }).click();
	await expect.poll(async () => {
		const n = await rowNames(page);
		return n.indexOf(APFEL) < n.indexOf(ZEBRA);
	}).toBe(true);

	// Zebra jetzt nach Apfel -- einen Platz nach oben verschieben tauscht die beiden wieder.
	const zebraRow = getraenkeCard.locator('.product-row', { hasText: ZEBRA });
	await zebraRow.getByRole('button', { name: `${ZEBRA} nach oben` }).click();
	await expect.poll(async () => {
		const n = await rowNames(page);
		return n.indexOf(ZEBRA) < n.indexOf(APFEL);
	}).toBe(true);
});
