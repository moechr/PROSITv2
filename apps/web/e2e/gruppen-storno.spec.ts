import { expect, test, type APIRequestContext } from './fixtures';
import { stelleTischSicher } from './testDaten.js';

/**
 * Hands-on gewünscht (2026-08-27): "ein storno auch für die zusammengefassten
 * produkte zu haben inkl auswahl welcher artikel dann storniert werden soll."
 *
 * Vorher ging Stornieren nur je Einzelposition: Gruppe aufklappen, dann jede
 * Einheit einzeln antippen und einzeln bestätigen. Bei "3× Bier, davon 2
 * zurück" waren das mehrere Handgriffe am Tisch, während der Gast wartet.
 *
 * **Eigenes Produkt je Lauf statt eines Seed-Artikels.** Die Dev-Datenbank ist
 * über alle Specs hinweg geteilt und sammelt Bestellungen an -- mit einem
 * gemeinsamen Produkt wie "Bier 0,5l" trifft jede Zusage auch stornierte
 * Gruppen FRÜHERER Läufe. Beim Bauen dieses Tests genau so passiert: Er lief
 * grün, obwohl das Sheet versuchsweise IMMER alles stornierte -- die passende
 * "2×"-Gruppe stammte aus dem Lauf davor. Ein eigener Artikelname macht jeden
 * Treffer eindeutig diesem Lauf zuordenbar.
 */

const API_BASE = 'http://localhost:3000';
const TISCH = 'Tisch 16';

// Der Seed legt nur Festzelt 1-6 und Biergarten 10-13 an -- diese Nummer
// gehört bewusst nicht dazu (siehe testDaten.ts), also selbst anlegen.
test.beforeEach(async ({ request }) => {
	await stelleTischSicher(request, 16);
});

async function legeProduktAn(request: APIRequestContext, name: string): Promise<void> {
	const kategorien = await request.get(`${API_BASE}/categories`).then((r) => r.json());
	const stationen = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	await request.post(`${API_BASE}/products`, {
		data: {
			name,
			categoryId: kategorien.categories[0].id,
			price: 3,
			stock: null,
			stationId: stationen.stations[0].id,
			isPseudo: false,
			isMixable: false,
			ingredientIds: []
		}
	});
}

test('Aus einer zusammengefassten Position gezielt einzelne Einheiten stornieren', async ({
	page,
	request
}) => {
	const produkt = `e2e-Storno-${Date.now()}`;
	await legeProduktAn(request, produkt);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('tab', { name: 'Festzelt', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`${TISCH}(?!\\d)`) }).first().click();
	await page.waitForURL(/\/tables\/.+/);

	// Drei Einheiten desselben Produkts -- die fasst die Statusansicht zu einer
	// Zeile zusammen, und genau darum geht es hier.
	for (let i = 0; i < 3; i++) {
		await page.getByRole('button', { name: produkt, exact: true }).click();
	}
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: /Bestellung senden/ }).click();

	await page.getByRole('button', { name: 'Status öffnen' }).click();

	const gruppe = page.locator('.group-wrap', { hasText: produkt }).first();
	await expect(gruppe).toBeVisible({ timeout: 15000 });
	await expect(gruppe, 'die drei Einheiten wurden nicht zusammengefasst').toContainText('3×');

	// Der eigentliche Punkt: Stornieren direkt an der Gruppe, ohne sie erst
	// aufklappen zu müssen. Diese Bestellung hat nur EINE Gruppe -- der
	// Storno-Knopf sitzt deshalb hochgezogen als kleiner Tonnen-Knopf oben in
	// der Kopfzeile (`.order-head`, hands-on gewünscht 2026-09-03: "Storno
	// auch mit einem kleinen Tonnen Button ... in die Leiste?"), nicht mehr
	// als `.storno-btn` neben der Gruppe selbst -- die Zeile darunter zeigt
	// bei genau einer Gruppe keinen eigenen Storno-Knopf mehr (siehe
	// TableOrderStatus.svelte, `hoisted`). Auf `.order` statt `.group-wrap`
	// gescoped, sonst träfe ein `page.getByRole`-Zugriff auch Tonnen-Knöpfe
	// älterer Bestellungen auf demselben (wiederverwendeten) Tisch.
	const bestellung = page.locator('.order', { hasText: produkt }).first();
	await bestellung.getByRole('button', { name: 'stornieren' }).click();

	const sheet = page.locator('.sheet', { hasText: 'stornieren' });
	await expect(sheet).toBeVisible();
	const boxen = sheet.locator('input[type="checkbox"]');
	await expect(boxen, 'jede Einheit muss einzeln wählbar sein').toHaveCount(3);

	// Zwei von drei -- der Teilrückzug ist der häufige Fall, nicht "alles zurück".
	await boxen.nth(0).check();
	await boxen.nth(1).check();
	await expect(sheet.getByRole('button', { name: '2 stornieren' })).toBeVisible();
	await sheet.getByRole('button', { name: '2 stornieren' }).click();

	// Erst sichtbar werden lassen, dass überhaupt storniert wurde ...
	await expect(page.locator('.group-row.cancelled', { hasText: produkt })).toBeVisible({
		timeout: 15000
	});

	/**
	 * ... und den ENDZUSTAND dann über die API prüfen, nicht über die Anzeige.
	 *
	 * Grund: Die Stornos laufen bewusst nacheinander (siehe
	 * `gruppeStornieren` in TableOrderStatus.svelte). Die Oberfläche
	 * durchläuft dabei "1 storniert", "2 storniert", "3 storniert" -- und
	 * Playwrights `toContainText` wiederholt so lange, bis es einmal passt.
	 * Eine DOM-Zusage auf "2×" trifft deshalb auch dann zu, wenn am Ende ALLE
	 * drei storniert sind: Sie erwischt einfach den Durchgangszustand. Genau
	 * das ist hier passiert -- der Test blieb grün, obwohl das Sheet
	 * versuchsweise immer alles stornierte.
	 */
	const tableId = page.url().split('/tables/')[1].split('?')[0];
	await expect
		.poll(
			async () => {
				const orders = await request.get(`${API_BASE}/tables/${tableId}/orders`).then((r) => r.json());
				const zeilen = orders
					.flatMap((o: { lines: { name: string; status: string }[] }) => o.lines)
					.filter((l: { name: string }) => l.name === produkt);
				return {
					storniert: zeilen.filter((l: { status: string }) => l.status === 'storniert').length,
					offen: zeilen.filter((l: { status: string }) => l.status !== 'storniert').length
				};
			},
			{ message: 'Endzustand: genau 2 storniert, 1 unberührt', timeout: 15000 }
		)
		.toEqual({ storniert: 2, offen: 1 });
});
