import { expect, test } from '@playwright/test';

/**
 * Deckt die Zusammenfassung gleicher Artikel im Zahldialog ab (Ebene 1,
 * Nutzerfeedback: "das hat ja nichts mit der Bestellung zu tun"): zwei
 * getrennte Bestellungen desselben Produkts (zwei echte order_lines) sollen
 * als eine einzige Zeile mit addierter Menge erscheinen, nicht als zwei
 * separate Zeilen. "Tisch 3"/Festzelt (Standard-Tab), bisher von keiner
 * anderen Spec benutzt.
 */

const API_BASE = 'http://localhost:3000';
const TABLE = 'Tisch 3';
const PRODUCT = 'Bier 0,5l';

test.beforeEach(async ({ request }) => {
	const sitzplan = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const table = sitzplan.rooms.flatMap((r: { tables: { id: string; displayName: string }[] }) => r.tables).find(
		(t: { displayName: string }) => t.displayName === TABLE
	);
	const bill = await request.get(`${API_BASE}/tables/${table.id}/bill`).then((r) => r.json());
	if (bill.lines.length > 0) {
		const lines = bill.lines.map((l: { lineId: string; openQty: number }) => ({ lineId: l.lineId, qty: l.openQty }));
		await request.post(`${API_BASE}/tables/${table.id}/pay`, { data: { lines, tipAmount: 0 } });
	}
});

test('Zahldialog fasst zwei getrennte Bestellungen desselben Artikels zu einer Zeile zusammen', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	// Anker-Regex statt bloßem Text/exact:true: eine lockere Suche nach
	// "Tisch 3" träfe auch "Tisch 3xxxx" & Co. (andere Specs legen eigene
	// Tische mit zeitstempelbasierten Nummern an) -- exact:true wiederum
	// träfe die eigene Zeile nicht mehr, sobald sie ein Aktivitäts-Badge im
	// aria-label trägt ("Tisch 3, 2 in Arbeit", siehe tables/+page.svelte).
	// Nicht am Anfang verankert (Alias-Tische wie "Tisch 1 · Stammtisch" tragen
	// die Bezeichnung erst am Ende) -- stattdessen ein negativer Lookahead:
	// keine Ziffer direkt danach, das schließt "Tisch 30374" & Co. aus, ohne
	// das Badge-Komma vorauszusetzen.
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);

	// Zwei getrennte Bestellvorgänge desselben Produkts -- zwei echte order_lines.
	const productButton = page.getByRole('button', { name: PRODUCT, exact: true });
	for (let i = 0; i < 2; i++) {
		await productButton.click();
		await page.getByRole('button', { name: 'Warenkorb' }).click();
		await page.getByRole('button', { name: 'Bestellung senden' }).click();
	}

	// Header-Schnellzugriff statt des früheren "Status öffnen" -> "Bezahldialog
	// öffnen"-Umwegs (hands-on gemeldet, 2026-08-07).
	await page.getByRole('button', { name: /^Bezahlen/ }).click();

	const rows = page.locator('.line-tap', { hasText: PRODUCT });
	await expect(rows).toHaveCount(1, { timeout: 10000 });
	await expect(rows).toContainText('2×');
	await expect(rows).toContainText('8.00'); // 2 × 4,00 €

	// Antippen erhöht die Gruppe als Ganzes (befüllt die erste zugrunde
	// liegende Zeile zuerst) -- Anzeige bleibt eine Zeile.
	await rows.click();
	await expect(rows).toContainText('1/2×');
	await expect(rows).toContainText('4.00');

	// Summenzeile wählt den Rest wieder komplett aus -> alles bezahlt -> Dialog schließt automatisch.
	await page.locator('.total').click();
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).not.toBeVisible({ timeout: 10000 });
});
