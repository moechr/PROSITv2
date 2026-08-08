import { expect, test } from '@playwright/test';

/**
 * Deckt "Zuordnung offen" ab (Ebene 11, hands-on gemeldet, 2026-08-08: "die
 * produktzordnung ist noch etwas komisch... ein produkt ohne kategorie
 * sollte noch separat auftauchen damit es zugeordnet werden kann"): ein
 * Produkt ganz ohne Kategorie UND ohne Ausgabestelle landet in einer eigenen
 * Übersicht oben auf der Speisekarten-Seite, mit Dropdowns direkt in der
 * Zeile statt eines vollen Bearbeiten-Dialogs -- verschwindet aus dieser
 * Übersicht erst, wenn BEIDE Lücken geschlossen sind.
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
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Speisekarte' }).click();
	await page.waitForURL('**/verwaltung/speisekarte');

	const assignRow = page.locator('.assign-row').filter({ hasText: PRODUCT_NAME });
	await expect(assignRow).toBeVisible();
	await assignRow.getByLabel('Kategorie').selectOption({ label: 'Beilage' });

	// Kategorie ist jetzt gesetzt -- die Zeile bleibt (Station fehlt noch),
	// aber das Kategorie-Dropdown darin ist weg.
	await expect(assignRow).toBeVisible();
	await expect(assignRow.getByLabel('Kategorie')).toHaveCount(0);
	await expect(assignRow.getByLabel('Ausgabestelle')).toBeVisible();

	await assignRow.getByLabel('Ausgabestelle').selectOption({ label: 'Theke' });

	// Beide Lücken geschlossen -- Zeile verschwindet komplett aus "Zuordnung offen".
	await expect(page.locator('.assign-row').filter({ hasText: PRODUCT_NAME })).toHaveCount(0);

	// Taucht stattdessen normal in der zugeordneten Kategorie auf, ohne "keine Station"-Badge.
	const normalRow = page.locator('.product-row').filter({ hasText: PRODUCT_NAME });
	await expect(normalRow).toBeVisible();
	await expect(normalRow.locator('.no-station-badge')).toHaveCount(0);
});
