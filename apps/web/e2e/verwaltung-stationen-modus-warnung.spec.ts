import { expect, test, type APIRequestContext, type Dialog, type Page } from '@playwright/test';
import { bearerHeader } from './authHelper';

/**
 * Absicherung vor dem Bon-Modus-Wechsel (hands-on gemeldet, 2026-08-17:
 * "wenn der modus bei den stationen geändert wird, dann ist das eine
 * kritische generelle umstellung ... das hin und herschalten die
 * stationsansicht unbrauchbar macht für die station").
 *
 * Der Modus wirkt nur auf Ereignisse (Eintreffen/Abschließen), nicht
 * rückwirkend -- eine schon laufende Position bekommt bei einem Wechsel
 * weder nachträglich einen Arbeitsbon noch verliert sie einen bereits
 * fälligen Storno-Bon-Anspruch. Ein Wechsel mitten im Betrieb kann deshalb
 * zu Zetteln führen, die nie kommen, oder erwartet, aber nicht gedruckt
 * werden. Die Verwaltung fragt jetzt nach, WENN es dafür gerade offene
 * Positionen gibt -- und lässt einen Wechsel ohne Rückfrage durch, wenn
 * nachweislich nichts betroffen sein kann.
 */

const API_BASE = 'http://localhost:3000';

interface AdminStationApi {
	id: string;
	name: string;
	bonMode: 'kein' | 'fertigstellung' | 'eingang';
	releaseDelaySeconds: number;
}

async function createStation(request: APIRequestContext, name: string): Promise<AdminStationApi> {
	const created = await request
		.post(`${API_BASE}/stations`, { data: { name, bonMode: 'kein', releaseDelaySeconds: 0 } })
		.then((r) => r.json());
	return { id: created.id, name, bonMode: 'kein', releaseDelaySeconds: 0 };
}

/**
 * Mit einer ECHTEN Kategorie statt `categoryId: null` (real aufgefallen,
 * 2026-08-17): ein Produkt ohne Kategorie landet in der Speisekarten-Seite
 * unter "Zuordnung offen" mit einem EIGENEN "Kategorie"-Auswahlfeld pro
 * Zeile -- und weil dieses Testprodukt hier bestellt wird (s. u.), lässt es
 * sich danach nie mehr löschen (`DELETE /products/:id` lehnt mit "in_use"
 * ab, sobald eine order_line existiert). Ohne Kategorie hätte jeder
 * Testlauf eine weitere Karteileiche hinterlassen, die früher oder später
 * `getByLabel('Kategorie')` in ANDEREN Specs mehrdeutig gemacht hätte
 * (strict-mode violation, tatsächlich so aufgetreten -- admin-speisekarte.
 * spec.ts/product-sort.spec.ts liefen beide in genau diesen Fehler, nachdem
 * sich hier mehrere Läufe angesammelt hatten).
 */
async function createRoutedProduct(request: APIRequestContext, stationId: string, name: string): Promise<string> {
	const { categories } = await request.get(`${API_BASE}/categories`).then((r) => r.json());
	const categoryId = categories[0]?.id ?? null;
	const created = await request
		.post(`${API_BASE}/products`, {
			data: { name, categoryId, price: 1, stock: null, isPseudo: false, stationId, ingredientIds: [] }
		})
		.then((r) => r.json());
	return created.id;
}

async function frischerTisch(request: APIRequestContext): Promise<string> {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const raum = rooms[0];
	const number = 30000 + (Date.now() % 10000);
	const created = await request
		.post(`${API_BASE}/tables`, { data: { roomId: raum.id, alias: null, tableNumber: number } })
		.then((r) => r.json());
	return created.id;
}

/** Bestellt am gegebenen Tisch, ohne über die Bedienoberfläche zu klicken -- die Buchungsroute selbst ist hier nicht der Prüfgegenstand. */
async function bucheOffenePosition(request: APIRequestContext, tableId: string, productId: string, productName: string) {
	await request.post(`${API_BASE}/orders`, {
		headers: await bearerHeader(request),
		data: {
			id: crypto.randomUUID(),
			tableId,
			waiterName: 'e2e',
			lines: [{ id: crypto.randomUUID(), productId, name: productName, price: 1, qty: 1 }]
		}
	});
}

async function alsVerwaltung(page: Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/verwaltung/stationen');
}

test('Bon-Modus-Wechsel mit offener Position fragt nach -- Abbrechen lässt den Modus unverändert', async ({
	page,
	request
}) => {
	const station = await createStation(request, `e2e-Modus-offen-${Date.now()}`);
	const productId = await createRoutedProduct(request, station.id, `e2e-Produkt-${Date.now()}`);
	const tableId = await frischerTisch(request);
	try {
		await bucheOffenePosition(request, tableId, productId, 'e2e-Produkt');

		await alsVerwaltung(page);
		const zeileVorher = page.locator('.station-item', { hasText: station.name });
		await zeileVorher.getByRole('button', { name: `${station.name} bearbeiten` }).click();
		// Ab hier steckt die Zeile im Bearbeiten-Formular -- ihr Text ist jetzt
		// ein Eingabefeld-WERT, kein Textknoten mehr, `hasText` faende sie also
		// nicht mehr. Nur ein Formular kann gleichzeitig offen sein.
		const editForm = page.locator('.edit-form');
		await editForm.getByLabel('Bon-Druck').selectOption({ label: 'Bon beim Abschließen (Laufzettel)' });

		let dialogMessage = '';
		page.once('dialog', async (dialog: Dialog) => {
			dialogMessage = dialog.message();
			await dialog.dismiss();
		});
		await editForm.getByRole('button', { name: 'Speichern' }).click();
		await expect.poll(() => dialogMessage).toContain('1 offene Position');
		expect(dialogMessage).toContain(station.name);

		// Abgebrochen -- der Bearbeiten-Modus bleibt offen (kein "Speichern"
		// hat stattgefunden), und am Server steht weiterhin der alte Modus.
		const nachher = await request.get(`${API_BASE}/stations`).then((r) => r.json());
		const gefunden = nachher.stations.find((s: AdminStationApi) => s.id === station.id);
		expect(gefunden.bonMode).toBe('kein');
	} finally {
		await request.delete(`${API_BASE}/tables/${tableId}`).catch(() => {});
		await request.delete(`${API_BASE}/products/${productId}`).catch(() => {});
		await request.delete(`${API_BASE}/stations/${station.id}`).catch(() => {});
	}
});

test('Bon-Modus-Wechsel mit offener Position: Bestätigen übernimmt den neuen Modus', async ({ page, request }) => {
	const station = await createStation(request, `e2e-Modus-bestaetigt-${Date.now()}`);
	const productId = await createRoutedProduct(request, station.id, `e2e-Produkt-${Date.now()}`);
	const tableId = await frischerTisch(request);
	try {
		await bucheOffenePosition(request, tableId, productId, 'e2e-Produkt');

		await alsVerwaltung(page);
		const zeileVorher = page.locator('.station-item', { hasText: station.name });
		await zeileVorher.getByRole('button', { name: `${station.name} bearbeiten` }).click();
		const editForm = page.locator('.edit-form');
		await editForm.getByLabel('Bon-Druck').selectOption({ label: 'Bon beim Abschließen (Laufzettel)' });

		page.once('dialog', (dialog) => dialog.accept());
		await editForm.getByRole('button', { name: 'Speichern' }).click();

		await expect(page.locator('.station-item', { hasText: station.name })).toContainText('Bon beim Abschließen', {
			timeout: 10000
		});
	} finally {
		await request.delete(`${API_BASE}/tables/${tableId}`).catch(() => {});
		await request.delete(`${API_BASE}/products/${productId}`).catch(() => {});
		await request.delete(`${API_BASE}/stations/${station.id}`).catch(() => {});
	}
});

test('Bon-Modus-Wechsel ohne offene Positionen braucht keine Rückfrage', async ({ page, request }) => {
	const station = await createStation(request, `e2e-Modus-leer-${Date.now()}`);
	try {
		await alsVerwaltung(page);
		const zeileVorher = page.locator('.station-item', { hasText: station.name });
		await zeileVorher.getByRole('button', { name: `${station.name} bearbeiten` }).click();
		const editForm = page.locator('.edit-form');
		await editForm.getByLabel('Bon-Druck').selectOption({ label: 'Arbeitsbon beim Eintreffen' });

		// Kein Dialog-Zuhörer registriert: würde Playwright hier tatsächlich
		// einen echten Dialog anbieten (statt ihn automatisch abzulehnen),
		// bliebe die Seite hängen -- das folgende toContainText liefe dann in
		// den Timeout und der Test schlüge fehl. Genau das ist die Prüfung.
		await editForm.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.locator('.station-item', { hasText: station.name })).toContainText('Arbeitsbon beim Eintreffen', {
			timeout: 10000
		});
	} finally {
		await request.delete(`${API_BASE}/stations/${station.id}`).catch(() => {});
	}
});
