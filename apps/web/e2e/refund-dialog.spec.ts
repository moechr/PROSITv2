import { expect, test, type APIRequestContext } from './fixtures';
import { stelleTischSicher } from './testDaten.js';

/**
 * Hands-on gewünscht (2026-09-05): "beim stornieren wünsche ich mir den
 * dialog zur rückzahlung direkt." Vorher stand vor dem Storno einer bereits
 * bezahlten Position nur ein reiner `confirm()`-Warntext ("... muss dem Gast
 * zurückgegeben werden") -- ob das Geld tatsächlich zurückging, ließ sich nur
 * über den Umweg der separaten Übersicht offener Rückgaben in "Meine
 * Bestellungen" abhaken (siehe rueckerstattung.spec.ts). Jetzt bietet der
 * Storno-Dialog selbst die Wahl: sofort als zurückgegeben abhaken (häufigster
 * Fall, Storno direkt am Tisch) oder wie bisher der Übersicht überlassen.
 *
 * Eigenes Produkt je Lauf statt eines Seed-Artikels -- gleicher Grund wie in
 * gruppen-storno.spec.ts: eine geteilte Dev-Datenbank sammelt Bestellungen
 * über alle Läufe hinweg an, ein eindeutiger Name macht jeden Treffer diesem
 * Lauf zuordenbar. Aus demselben Grund immer auf `.order`/`.sheet`,
 * gescoped mit dem Produktnamen, statt eines blinden `.first()` -- Tisch 17
 * sammelt über mehrere Läufe hinweg alte, nie stornierte Testbestellungen an,
 * ein blindes `.first()` traf beim Bauen dieses Tests prompt die FALSCHE,
 * liegengebliebene Bestellung eines früheren Laufs.
 */

const API_BASE = 'http://localhost:3000';
const TISCH = 'Tisch 17';

test.beforeEach(async ({ request }) => {
	await stelleTischSicher(request, 17);
});

async function legeUndBezahlePosition(request: APIRequestContext, produktName: string): Promise<number> {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const tableId = rooms
		.flatMap((r: { tables: { id: string; tableNumber: number }[] }) => r.tables)
		.find((t: { tableNumber: number }) => t.tableNumber === 17).id;

	const kategorien = await request.get(`${API_BASE}/categories`).then((r) => r.json());
	const stationen = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	const produkt = await request
		.post(`${API_BASE}/products`, {
			data: {
				name: produktName,
				categoryId: kategorien.categories[0].id,
				price: 2.5,
				stock: null,
				stationId: stationen.stations[0].id,
				isPseudo: false,
				isMixable: false,
				ingredientIds: []
			}
		})
		.then((r) => r.json());

	const lineId = crypto.randomUUID();
	await request.post(`${API_BASE}/orders`, {
		data: {
			id: crypto.randomUUID(),
			tableId,
			waiterName: 'Christoph',
			lines: [{ id: lineId, productId: produkt.id, name: produktName, price: 2.5, qty: 1 }]
		}
	});
	const bezahlt = await request.post(`${API_BASE}/tables/${tableId}/pay`, {
		data: { lines: [{ lineId, qty: 1 }], waiterName: 'Christoph' }
	});
	expect(bezahlt.ok(), await bezahlt.text()).toBe(true);
	return 2.5;
}

async function login(page: import('@playwright/test').Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
}

/** Navigiert bis zur geöffneten Statusansicht von Tisch 17 und liefert die zu dieser Position gehörende Bestellkarte, gescoped auf den eindeutigen Produktnamen (s. o.). */
async function oeffneStatusUndFindeBestellung(page: import('@playwright/test').Page, produktName: string) {
	await login(page);
	await page.getByRole('tab', { name: 'Festzelt', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`${TISCH}(?!\\d)`) }).first().click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: 'Status öffnen' }).click();

	const bestellung = page.locator('.order', { hasText: produktName });
	await expect(bestellung, 'die eigene Testbestellung wurde nicht gefunden').toBeVisible({ timeout: 15000 });
	// Seit 2026-11-19 eine Zeile pro Bestellung -- Stornieren steht erst in den
	// aufgeklappten Einzelheiten.
	await bestellung.locator('.order-summary').click();
	return bestellung;
}

test('Storno einer bezahlten Position bietet den Rückgabe-Dialog statt eines reinen Warntexts', async ({
	page,
	request
}) => {
	const produkt = `e2e-Rueckgabe-${Date.now()}`;
	const preis = await legeUndBezahlePosition(request, produkt);

	const bestellung = await oeffneStatusUndFindeBestellung(page, produkt);
	await bestellung.getByRole('button', { name: 'stornieren' }).click();

	// Der neue Dialog nennt den Betrag UND bietet beide Ausgänge -- kein
	// bloßes natives `confirm()` mehr.
	const dialog = page.getByRole('alertdialog');
	await expect(dialog).toBeVisible();
	await expect(dialog).toContainText(preis.toFixed(2));
	await expect(dialog.getByRole('button', { name: 'Storno, Betrag zurückgegeben' })).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Storno, Betrag noch nicht zurückgegeben' })).toBeVisible();

	await dialog.getByRole('button', { name: 'Abbrechen' }).click();
	await expect(dialog).not.toBeVisible();
});

test('"Betrag zurückgegeben" storniert und taucht NICHT in der Rückgaben-Übersicht auf', async ({
	page,
	request
}) => {
	const produkt = `e2e-Rueckgabe-Erledigt-${Date.now()}`;
	await legeUndBezahlePosition(request, produkt);

	const bestellung = await oeffneStatusUndFindeBestellung(page, produkt);
	await bestellung.getByRole('button', { name: 'stornieren' }).click();
	await page.getByRole('button', { name: 'Storno, Betrag zurückgegeben' }).click();

	// Bezahlt UND storniert heißt erledigt -- die Bestellung wandert deshalb
	// erwartungsgemäß in die eingeklappte Gruppe "N erledigt anzeigen".
	// Das ist hier der Beleg für den erfolgreichen Storno, kein Nebeneffekt.
	await expect(bestellung).not.toBeVisible({ timeout: 15000 });

	// Von der Tisch-Statusansicht aus über den dort vorhandenen Direktlink --
	// "Meine Bestellungen" als Kopf-Knopf gibt es nur auf der Tischliste
	// (/tables), nicht mehr in der Tischdetailansicht, in der wir hier stehen.
	await page.getByRole('link', { name: /Alle Bestellungen ansehen/ }).click();
	await page.waitForURL(/\/my-orders/);
	// Kein Eintrag zu GENAU dieser Position -- direkt beim Storno schon
	// abgehakt. Nicht `.refunds` insgesamt geprüft: alte, liegengebliebene
	// Testbestellungen früherer Läufe können dort weiterhin eigene Einträge
	// haben (siehe Datei-Kommentar).
	await expect(page.locator('.refunds', { hasText: produkt })).toHaveCount(0);
});

test('"Betrag noch nicht zurückgegeben" storniert und landet wie bisher in der Rückgaben-Übersicht', async ({
	page,
	request
}) => {
	const produkt = `e2e-Rueckgabe-Offen-${Date.now()}`;
	const preis = await legeUndBezahlePosition(request, produkt);

	const bestellung = await oeffneStatusUndFindeBestellung(page, produkt);
	await bestellung.getByRole('button', { name: 'stornieren' }).click();
	await page.getByRole('button', { name: 'Storno, Betrag noch nicht zurückgegeben' }).click();

	await expect(bestellung).not.toBeVisible({ timeout: 15000 });

	await page.getByRole('link', { name: /Alle Bestellungen ansehen/ }).click();
	await page.waitForURL(/\/my-orders/);
	const eintrag = page.locator('.refunds li', { hasText: produkt });
	await expect(eintrag).toBeVisible({ timeout: 15000 });
	await expect(eintrag).toContainText(preis.toFixed(2));
});
