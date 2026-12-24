import { expect, test, type APIRequestContext, type Page } from './fixtures';

/**
 * Verwaltungs-Umbau nach docs/konzept-verwaltung-mobil.md und dem
 * Speisekarten-Mockup vom 14.12.2026 (fertiggestellt 2026-12-20):
 * - Editor: Art als Auswahl, Zutaten als Chips mit Suche, „Steckt in“ bei
 *   Zutaten, Speichern am Handy fest unten.
 * - „Zuordnung offen“: was fehlt, Fortschritt, Vorschlag für die
 *   Ausgabestelle.
 * - Ausgabestellen: Zeile antippen = bearbeiten, Löschen im Formular,
 *   Erklärung am gewählten Bon-Modus.
 * - Event: Erklärtexte am Handy hinter ⓘ.
 */

const API_BASE = 'http://localhost:3000';
const STAMM = Date.now();

interface ApiProduct {
	id: string;
	name: string;
	categoryId: string | null;
	stationId: string | null;
	isPseudo: boolean;
	ingredientIds: string[];
}

async function alsVerwaltung(page: Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
}

async function produkte(request: APIRequestContext): Promise<ApiProduct[]> {
	return (await request.get(`${API_BASE}/products`).then((r) => r.json())).products;
}

async function anlegen(request: APIRequestContext, data: Partial<ApiProduct> & { name: string; price?: number; stock?: number | null }) {
	const res = await request.post(`${API_BASE}/products`, {
		data: { categoryId: null, price: 2, stock: null, isPseudo: false, stationId: null, ingredientIds: [], ...data }
	});
	expect(res.ok(), await res.text()).toBeTruthy();
	return (await res.json()).id as string;
}

/** Erste Kategorie mit einer eindeutigen Mehrheit bei der Ausgabestelle. */
async function kategorieMitMehrheit(request: APIRequestContext) {
	const liste = (await produkte(request)).filter((p) => !p.isPseudo && p.categoryId && p.stationId);
	const jeKategorie = new Map<string, Map<string, number>>();
	for (const p of liste) {
		const m = jeKategorie.get(p.categoryId!) ?? new Map<string, number>();
		m.set(p.stationId!, (m.get(p.stationId!) ?? 0) + 1);
		jeKategorie.set(p.categoryId!, m);
	}
	for (const [categoryId, m] of jeKategorie) {
		const s = [...m.entries()].sort((a, b) => b[1] - a[1]);
		if (s.length === 1 || s[0][1] > s[1][1]) return { categoryId, stationId: s[0][0] };
	}
	throw new Error('Keine Kategorie mit eindeutiger Ausgabestelle im Seed');
}

test.describe('Desktop', () => {
	test.use({ viewport: { width: 1280, height: 900 } });

	test('Editor: Art umstellen, Zutat per Suche dazu, „Steckt in“ an der Zutat', async ({ page, request }) => {
		const { categoryId, stationId } = await kategorieMitMehrheit(request);
		const zutatName = `e2e-Zutat-${STAMM}`;
		const artikelName = `e2e-Teller-${STAMM}`;
		const zutatId = await anlegen(request, { name: zutatName, isPseudo: true, stock: 10 });
		const artikelId = await anlegen(request, { name: artikelName, categoryId, stationId });
		try {
			await alsVerwaltung(page);
			await page.goto('/verwaltung/speisekarte');
			const kategorie = await request.get(`${API_BASE}/categories`).then((r) => r.json());
			const katName = (kategorie.categories as { id: string; name: string }[]).find((c) => c.id === categoryId)!.name;
			await page.locator('.sk-nav').getByRole('button', { name: new RegExp(`^${katName}`) }).click();
			await page.getByRole('button', { name: `${artikelName} bearbeiten` }).click();

			const editor = page.locator('.sk-editor');
			await editor.getByRole('button', { name: 'Feste Zutaten' }).click();
			await expect(editor.getByRole('button', { name: 'Feste Zutaten' })).toHaveAttribute('aria-pressed', 'true');
			await editor.getByRole('button', { name: '+ Zutat' }).click();
			await editor.getByLabel('Zutat suchen').fill(`e2e-zutat-${STAMM}`);
			await editor.getByRole('button', { name: `+ ${zutatName}` }).click();
			await expect(editor.getByRole('button', { name: `${zutatName} entfernen` })).toBeVisible();
			await editor.getByRole('button', { name: 'Speichern' }).click();

			await expect
				.poll(async () => (await produkte(request)).find((p) => p.id === artikelId)?.ingredientIds)
				.toEqual([zutatId]);
			await expect(page.locator('.product-row', { hasText: artikelName })).toContainText('feste Zutaten');

			// An der Zutat: worin sie steckt, und kein Preisfeld.
			await page.locator('.sk-nav').getByRole('button', { name: /^Alle Zutaten/ }).click();
			await expect(page.locator('.product-row', { hasText: zutatName })).toContainText('in 1 Artikel');
			await page.getByRole('button', { name: `${zutatName} bearbeiten` }).click();
			await expect(editor.getByText('Steckt in')).toBeVisible();
			await expect(editor.getByRole('listitem').filter({ hasText: artikelName })).toBeVisible();
			await expect(editor.getByLabel('Preis')).toHaveCount(0);
		} finally {
			await request.delete(`${API_BASE}/products/${artikelId}`).catch(() => {});
			await request.delete(`${API_BASE}/products/${zutatId}`).catch(() => {});
		}
	});

	test('Zuordnung offen: was fehlt, Vorschlag übernehmen, Fortschritt', async ({ page, request }) => {
		const { categoryId, stationId } = await kategorieMitMehrheit(request);
		const name = `e2e-Vorschlag-${STAMM}`;
		const id = await anlegen(request, { name, categoryId });
		const stationen = (await request.get(`${API_BASE}/stations`).then((r) => r.json())).stations as { id: string; name: string }[];
		const stationName = stationen.find((s) => s.id === stationId)!.name;
		try {
			await alsVerwaltung(page);
			await page.goto('/verwaltung/speisekarte');
			await page.locator('.sk-nav').getByRole('button', { name: /^Zuordnung offen/ }).click();
			// Ohne Editorspalte: die Karten bekommen die Breite.
			await expect(page.locator('.sk-editor')).toHaveCount(0);
			const karte = page.locator('.assign-card', { hasText: name });
			await expect(karte).toContainText('fehlt: Ausgabestelle');
			await karte.getByRole('button', { name: `Vorschlag übernehmen: ${stationName}` }).click();
			await expect(karte.getByText('zugeordnet')).toBeVisible();
			await expect(page.locator('.fortschritt')).toContainText(/\d+ von \d+ zugeordnet/);
			await expect.poll(async () => (await produkte(request)).find((p) => p.id === id)?.stationId).toBe(stationId);
		} finally {
			await request.delete(`${API_BASE}/products/${id}`).catch(() => {});
		}
	});

	test('Ausgabestellen: Zeile antippen öffnet das Formular, Erklärung zum Modus, Löschen dort', async ({ page, request }) => {
		const name = `e2e-Stelle-${STAMM}`;
		const { id } = await request
			.post(`${API_BASE}/stations`, { data: { name, bonMode: 'kein', releaseDelaySeconds: 0 } })
			.then((r) => r.json());
		try {
			await alsVerwaltung(page);
			await page.goto('/verwaltung/stationen');
			// Kein Erklärblock mehr vor der Liste, keine ✕ in den Zeilen.
			await expect(page.locator('dl.modes')).toHaveCount(0);
			await expect(page.getByRole('button', { name: `${name} löschen` })).toHaveCount(0);

			await page.getByRole('button', { name: `${name} bearbeiten` }).click();
			const form = page.locator('.edit-form');
			await expect(form).toContainText('Rein digital');
			await form.getByLabel('Bon-Druck').selectOption({ label: 'Arbeitsbon beim Eintreffen' });
			await expect(form).toContainText('Arbeitsauftrag');
			await expect(form).not.toContainText('Rein digital');

			page.once('dialog', (d) => d.accept());
			await form.getByRole('button', { name: `${name} löschen` }).click();
			await expect(page.locator('.station-item', { hasText: name })).toHaveCount(0);
		} finally {
			await request.delete(`${API_BASE}/stations/${id}`).catch(() => {});
		}
	});
});

test.describe('Handy', () => {
	test.use({ viewport: { width: 375, height: 812 } });

	test('Speisekarte: Speichern bleibt im Editor unten sichtbar', async ({ page }) => {
		await alsVerwaltung(page);
		await page.goto('/verwaltung/speisekarte');
		await page.locator('.sk-nav .nav-list .nav-item').first().click();
		await page.locator('.sk-list .product-row .row-main').first().click();
		const speichern = page.locator('.sheet').getByRole('button', { name: 'Speichern' });
		await expect(speichern).toBeInViewport();
		const box = (await speichern.boundingBox())!;
		expect(box.y + box.height).toBeLessThanOrEqual(812);
		await page.locator('.sheet').getByRole('button', { name: 'Abbrechen' }).click();
		// Neu angelegt wird unter der Liste, in der offenen Kategorie.
		await expect(page.locator('.sk-list').getByRole('button', { name: '+ Neuer Artikel' })).toBeVisible();
	});

	test('Event: Erklärtext erst nach ⓘ', async ({ page }) => {
		await alsVerwaltung(page);
		await page.goto('/verwaltung/event');
		const karte = page.locator('.toggle').first();
		const hinweis = karte.locator('.field-hint').first();
		await expect(hinweis).toBeHidden();
		await karte.getByRole('button', { name: /einblenden/i }).click();
		await expect(hinweis).toBeVisible();
	});
});
