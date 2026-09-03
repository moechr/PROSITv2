import { expect, test, type APIRequestContext } from './fixtures';

/**
 * Hands-on gewünscht (2026-08-13): "je nachdem ob der ausverkaufte artikel
 * oder die ausverkauften artikel schon bezahlt wurden anzeigen, wie viel
 * rückerstattet werden muss, wenn der kunde lieber nichts mag und
 * storniert/gelöscht wird."
 *
 * Der heikle Fall ist der zeitliche Abstand: bezahlt wird am Tisch,
 * storniert wird oft Minuten später und woanders. Ohne eine Zahl, die
 * stehen bleibt, merkt niemand, dass Geld beim Verein liegt, das dem Gast
 * gehört.
 *
 * Geprüft wird beides -- dass der Server den bezahlten Betrag je Position
 * überhaupt herausgibt, und dass die Bedienung ihn in "Meine Bestellungen"
 * als offene Rückgabe vorfindet.
 */

const API_BASE = 'http://localhost:3000';
const PRODUKT = 'Radler 0,5l';

async function tischId(request: APIRequestContext): Promise<string> {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	return rooms.flatMap((r: { tables: { id: string }[] }) => r.tables)[0].id;
}

/** Bestellt eine Position, bezahlt sie und storniert sie anschließend -- der volle Weg zum Rückgabefall. */
async function bezahlteUndStornierteZeile(request: APIRequestContext): Promise<{ lineId: string; preis: number }> {
	const tableId = await tischId(request);
	const { products } = await request.get(`${API_BASE}/products`).then((r) => r.json());
	const produkt = (products as { id: string; name: string; price: number }[]).find((p) => p.name === PRODUKT)!;

	const lineId = crypto.randomUUID();
	await request.post(`${API_BASE}/orders`, {
		data: {
			id: crypto.randomUUID(),
			tableId,
			waiterName: 'Christoph',
			lines: [{ id: lineId, productId: produkt.id, name: produkt.name, price: produkt.price, qty: 1 }]
		}
	});

	const bezahlt = await request.post(`${API_BASE}/tables/${tableId}/pay`, {
		data: { lines: [{ lineId, qty: 1 }], waiterName: 'Christoph' }
	});
	expect(bezahlt.ok(), await bezahlt.text()).toBe(true);

	const storniert = await request.post(`${API_BASE}/order-lines/${lineId}/cancel`);
	expect(storniert.ok(), await storniert.text()).toBe(true);

	return { lineId, preis: produkt.price };
}

test('Der Server nennt zu einer stornierten, bereits bezahlten Position den Rückgabebetrag', async ({ request }) => {
	const { lineId, preis } = await bezahlteUndStornierteZeile(request);

	const bestellungen = await request.get(`${API_BASE}/waiters/Christoph/orders`).then((r) => r.json());
	const zeile = (bestellungen as { lines: { lineId: string; status: string; paidAmount?: number }[] }[])
		.flatMap((o) => o.lines)
		.find((l) => l.lineId === lineId);

	expect(zeile, 'stornierte Position fehlt im Verlauf').toBeTruthy();
	expect(zeile!.status).toBe('storniert');
	// Genau der Betrag, den jemand aus der Kasse nehmen muss.
	expect(zeile!.paidAmount).toBeCloseTo(preis, 2);
});

test('Meine Bestellungen führt die offene Rückgabe mit Betrag und lässt sie abhaken', async ({ page, request }) => {
	const { preis } = await bezahlteUndStornierteZeile(request);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	// Kein Bottom-Nav mehr -- der neue Kopf-Knopf auf der Tischliste (siehe
	// tables/+page.svelte).
	await page.getByRole('button', { name: 'Meine Bestellungen', exact: true }).click();
	await page.waitForURL(/\/my-orders/);

	const kasten = page.locator('.refunds');
	await expect(kasten).toBeVisible({ timeout: 15000 });
	await expect(kasten).toContainText('Rückerstattung offen');
	await expect(kasten).toContainText(preis.toFixed(2));

	// Abhaken lassen: der Server weiß nicht, ob das Bargeld zurückgegeben
	// wurde -- ohne diesen Knopf stünde der Hinweis für immer da.
	const zeilenVorher = await kasten.locator('li').count();
	await kasten.locator('li').first().getByRole('button', { name: 'zurückgegeben' }).click();
	if (zeilenVorher === 1) {
		await expect(kasten).toHaveCount(0);
	} else {
		await expect(kasten.locator('li')).toHaveCount(zeilenVorher - 1);
	}
});
