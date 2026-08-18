import { expect, test, type APIRequestContext } from '@playwright/test';
import { bearerHeader } from './authHelper';

/**
 * Geschätzte Zubereitungsdauer direkt an der Artikel-Kachel (hands-on
 * vorgemerkt, 2026-08-16: "die geschätzten wartezeiten optional direkt an
 * den artikel mit ran"). Optional, Default AUS (Migration 0034) -- die
 * Statusansicht zeigt die Schätzung unabhängig davon weiterhin wie bisher.
 *
 * "Bier 0,5l" hat durch den bisherigen Testbetrieb bereits einen echten
 * `avgPrepSeconds`-Wert (gleitender Mittelwert aus echten Fertigmeldungen) --
 * kein künstlicher Aufbau nötig, ein frischer Wert ließe sich ohnehin nur
 * durch eine echte Fertigmeldung erzeugen, nicht direkt setzen.
 *
 * Seit 2026-08-18 vorausschauend (hands-on: "die schätzung der wartezeit
 * sollte vorausblickend sein"): die Zahl kommt jetzt bevorzugt aus
 * `estimatedWaitSeconds` (Server: menu/waitEstimate.ts, Warteschlangen-
 * Position × aktuelles Stationstempo), `avgPrepSeconds` ist nur noch der
 * Rückfall ohne verlässliches aktuelles Tempo -- der Anzeige-Text bleibt
 * bewusst identisch ("dauert normalerweise ~X Min"), die beiden obigen Tests
 * decken also weiterhin nur die AN/AUS-Sichtbarkeit ab. Der dritte Test unten
 * deckt gezielt die neue Quelle ab, mit einer eigenen, isolierten
 * Station/Produkt (keine Vermischung mit der jahrelangen Bier-Historie).
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT = 'Bier 0,5l';

async function setShowPrepTime(request: APIRequestContext, enabled: boolean) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, showPrepTimeOnMenu: enabled } });
}

let vorher: boolean | undefined;

test.beforeEach(async ({ request }) => {
	const event = await request.get(`${API_BASE}/event`).then((r) => r.json());
	vorher = event.showPrepTimeOnMenu;
});

test.afterEach(async ({ request }) => {
	if (vorher === undefined) return;
	await setShowPrepTime(request, vorher);
});

test('Mit eingeschalteter Einstellung zeigt die Kachel die geschätzte Dauer', async ({ page, request }) => {
	await setShowPrepTime(request, true);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: /Tisch 1(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	const kachel = page.locator('.product-row', { hasText: PRODUCT });
	await expect(kachel.getByText(/dauert normalerweise ~\d+ Min/)).toBeVisible({ timeout: 10000 });
});

test('Standardmäßig (aus) zeigt die Kachel keine Dauer, obwohl der Wert existiert', async ({ page, request }) => {
	await setShowPrepTime(request, false);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: /Tisch 1(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	const kachel = page.locator('.product-row', { hasText: PRODUCT });
	await expect(kachel).toBeVisible({ timeout: 10000 });
	await expect(kachel.getByText(/dauert normalerweise/)).toHaveCount(0);
});

test('Die Kachel-Schätzung berücksichtigt die aktuelle Warteschlange an der Station, nicht nur den historischen Mittelwert', async ({
	page,
	request
}) => {
	await setShowPrepTime(request, true);

	// Eigene, frische Station + Produkt -- isoliert von der jahrelangen
	// Bier-Historie, damit `estimatedWaitSeconds` hier nachweisbar aus GENAU
	// diesem Testaufbau kommt.
	const productName = `e2e-Wartezeit-Produkt-${Date.now()}`;
	const tableNumber = 40000 + (Date.now() % 10000);

	const station = await request
		.post(`${API_BASE}/stations`, { data: { name: `e2e-Wartezeit-${Date.now()}`, bonMode: 'kein', releaseDelaySeconds: 0 } })
		.then((r) => r.json());
	const { categories } = await request.get(`${API_BASE}/categories`).then((r) => r.json());
	const productId = await request
		.post(`${API_BASE}/products`, {
			data: {
				name: productName,
				categoryId: categories[0]?.id ?? null,
				price: 1,
				stock: null,
				isPseudo: false,
				stationId: station.id,
				ingredientIds: []
			}
		})
		.then((r) => r.json())
		.then((p) => p.id);
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const tableId = await request
		.post(`${API_BASE}/tables`, { data: { roomId: rooms[0].id, alias: null, tableNumber } })
		.then((r) => r.json())
		.then((t) => t.id);

	async function bucheUndSchliesseAb(): Promise<void> {
		const order = await request
			.post(`${API_BASE}/orders`, {
				headers: await bearerHeader(request),
				data: {
					id: crypto.randomUUID(),
					tableId,
					waiterName: 'e2e',
					lines: [{ id: crypto.randomUUID(), productId, name: productName, price: 1, qty: 1 }]
				}
			})
			.then((r) => r.json());
		await request.post(`${API_BASE}/order-lines/${order.lines[0].lineId}/print`, { data: { scope: 'all' } });
	}

	try {
		// Ohne jede Fertigmeldung: kein verlässliches Tempo, also (noch) keine Zahl.
		let menu = await request.get(`${API_BASE}/menu`).then((r) => r.json());
		expect(menu.products.find((p: { id: string }) => p.id === productId).estimatedWaitSeconds).toBeNull();

		// Zwei Fertigmeldungen etablieren ein Tempo für diese Station.
		await bucheUndSchliesseAb();
		await bucheUndSchliesseAb();

		// Eine dritte Position bleibt offen -- sie steht jetzt in der Warteschlange.
		await request.post(`${API_BASE}/orders`, {
			headers: await bearerHeader(request),
			data: {
				id: crypto.randomUUID(),
				tableId,
				waiterName: 'e2e',
				lines: [{ id: crypto.randomUUID(), productId, name: productName, price: 1, qty: 1 }]
			}
		});

		// Jetzt ist ein Tempo bekannt -- die Zahl ist keine erfundene Zeit mehr,
		// sondern eine echte Schätzung (auch wenn sie bei diesem Test durch die
		// beiden schnellen API-Aufrufe selbst nahe 0s liegen kann -- die Kachel
		// zeigt dank formatPrepMinutes()' Mindestwert trotzdem "~1 Min", siehe
		// unten).
		menu = await request.get(`${API_BASE}/menu`).then((r) => r.json());
		const wartezeit = menu.products.find((p: { id: string }) => p.id === productId).estimatedWaitSeconds;
		expect(wartezeit).not.toBeNull();
		expect(wartezeit).toBeGreaterThanOrEqual(0);

		// Und sie kommt auch tatsächlich an der Kachel an.
		await page.goto('/');
		await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
		await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
		await page.getByRole('button', { name: 'Einloggen' }).click();
		await page.waitForURL('**/tables');
		await page.getByRole('button', { name: new RegExp(`Tisch ${tableNumber}(?!\\d)`) }).click();
		await page.waitForURL(/\/tables\/.+/);

		const kachel = page.locator('.product-row', { hasText: productName });
		await expect(kachel.getByText(/dauert normalerweise ~\d+ Min/)).toBeVisible({ timeout: 10000 });
	} finally {
		await request.delete(`${API_BASE}/tables/${tableId}`).catch(() => {});
		await request.delete(`${API_BASE}/products/${productId}`).catch(() => {});
		await request.delete(`${API_BASE}/stations/${station.id}`).catch(() => {});
	}
});
