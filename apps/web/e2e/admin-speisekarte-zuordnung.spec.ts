import { expect, test } from './fixtures';

/**
 * Deckt "Zuordnung offen" ab (Ebene 11, hands-on gemeldet, 2026-08-08: "die
 * produktzordnung ist noch etwas komisch... ein produkt ohne kategorie
 * sollte noch separat auftauchen damit es zugeordnet werden kann"): ein
 * Produkt ganz ohne Kategorie UND ohne Ausgabestelle landet in einer eigenen
 * Übersicht auf der Speisekarten-Seite, mit Knöpfen direkt in der Karte
 * statt eines vollen Bearbeiten-Dialogs -- erledigt erst, wenn BEIDE
 * Lücken geschlossen sind.
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT_NAME = `E2E-Zuordnung ${Date.now()}`;

test.afterEach(async ({ request }) => {
	const products = await request.get(`${API_BASE}/products`).then((r) => r.json());
	const created = products.products.find((p: { name: string }) => p.name === PRODUCT_NAME);
	if (created) await request.delete(`${API_BASE}/products/${created.id}`);
});

test('Speisekarte: Produkt ohne Kategorie/Station taucht in "Zuordnung offen" auf und verschwindet erst nach beiden Zuordnungen', async ({
	page,
	request
}) => {
	await request.post(`${API_BASE}/products`, {
		data: {
			name: PRODUCT_NAME,
			categoryId: null,
			price: 2.5,
			stock: null,
			isPseudo: false,
			stationId: null,
			ingredientIds: []
		}
	});

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Speisekarte' }).click();
	await page.waitForURL('**/verwaltung/speisekarte');

	// Eigener Bereich "Zuordnung offen" (Speisekarten-Mockup, 2026-12-14):
	// Karten mit Knöpfen statt Auswahllisten, Antippen speichert sofort.
	await page.locator('.sk-nav').getByRole('button', { name: /^Zuordnung offen/ }).click();
	const card = page.locator('.assign-card').filter({ hasText: PRODUCT_NAME });
	await expect(card).toBeVisible();
	await card.getByRole('group', { name: `Kategorie von ${PRODUCT_NAME}` }).getByRole('button', { name: 'Beilage' }).click();

	// Kategorie gesetzt, Ausgabestelle fehlt noch: Karte noch offen.
	await expect(card.getByRole('group', { name: `Kategorie von ${PRODUCT_NAME}` }).getByRole('button', { name: 'Beilage' })).toHaveAttribute('aria-pressed', 'true');
	await expect(card).not.toHaveClass(/fertig/);

	await card.getByRole('group', { name: `Ausgabestelle von ${PRODUCT_NAME}` }).getByRole('button', { name: 'Theke' }).click();

	// Beide Lücken geschlossen: Karte bleibt zum Korrigieren stehen, ist aber erledigt.
	await expect(card).toHaveClass(/fertig/);
	await expect(card.getByText('zugeordnet')).toBeVisible();

	// Taucht normal in der zugeordneten Kategorie auf, ohne "keine Ausgabestelle"-Hinweis.
	await page.locator('.sk-nav').getByRole('button', { name: /^Beilage/ }).click();
	const normalRow = page.locator('.product-row').filter({ hasText: PRODUCT_NAME });
	await expect(normalRow).toBeVisible();
	await expect(normalRow.locator('.no-station-badge')).toHaveCount(0);
});
