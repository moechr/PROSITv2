import { expect, test } from '@playwright/test';

/**
 * Deckt die Bassist-inspirierte Überarbeitung des Zahldialogs ab (Manual
 * S.20-25): Positionen antippen wählt Mengen für einen Teilbetrag aus (statt
 * immer nur die ganze Rechnung), plus das Trinkgeld-Feld ("erhalten" minus
 * ausgewähltem Betrag). "Tisch 12"/Biergarten, um nicht mit den anderen
 * Zahl-Specs (Tisch 10/11) zu kollidieren.
 *
 * Anders als die übrigen Specs räumt dieser Test den Tisch vorher über die
 * echte API leer (statt nur auf Ausgewogenheit zu den eigenen Positionen zu
 * achten) -- die letzte Prüfung ("alles bezahlt -> Dialog schließt") braucht
 * einen wirklich sauberen Tisch, sonst bleibt der Dialog wegen fremder, nie
 * bezahlter Alt-Positionen an diesem Tisch für immer offen.
 */

const API_BASE = 'http://localhost:3000';
const TABLE = 'Tisch 12';
const PRODUCT = 'Spezi 0,5l';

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
	// Auf "tab" zurücksetzen, unabhängig vom bisherigen Stand (derselbe Grund
	// wie in table-overview-badge.spec.ts) -- dieser Test öffnet den
	// Zahldialog selbst über den neuen "Bezahlen"-Header-Button; steht der
	// Tisch noch auf "sofort", poppt der Dialog schon automatisch nach
	// "Bestellung senden" auf und blockiert den nachfolgenden manuellen Klick.
	await request.patch(`${API_BASE}/tables/${table.id}/billing-mode`, { data: { billingMode: 'tab' } });
});

test('Zahldialog: Teilbetrag antippen, Trinkgeld eintragen, in zwei Runden fertig kassieren', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	// "Rückgeld als Trinkgeld" ist standardmäßig ausgeblendet (hands-on
	// gemeldet, 2026-08-07: "soll nur angezeigt werden, wenn es konfiguriert
	// wurde") -- für diesen Test, der genau diesen Ablauf prüft, im Menü
	// erst einschalten.
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByLabel('Rückgeld darf als Trinkgeld verbucht werden').check();
	await page.getByRole('button', { name: 'Schließen' }).click();

	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await page.getByRole('button', { name: TABLE }).click();
	await page.waitForURL(/\/tables\/.+/);

	// 3× Spezi bestellen -- der Produkt-Button legt pro Tap eine Einheit in den Warenkorb.
	const productButton = page.getByRole('button', { name: PRODUCT, exact: true });
	await productButton.click();
	await productButton.click();
	await productButton.click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	// Header-Schnellzugriff statt des früheren "Status öffnen" -> "Bezahldialog
	// öffnen"-Umwegs (hands-on gemeldet, 2026-08-07).
	await page.getByRole('button', { name: /^Bezahlen/ }).click();

	const line = page.locator('.line-tap', { hasText: PRODUCT }).last();
	await expect(line).toBeVisible({ timeout: 10000 });
	await expect(line).toContainText('3×');

	// Standard: nichts ausgewählt.
	await expect(page.locator('.total')).toContainText('0.00');
	await expect(page.getByRole('button', { name: 'Als bezahlt markieren' })).toBeDisabled();

	// Einmal antippen -> 1 von 3 ausgewählt (3,00 €).
	await line.click();
	await expect(line).toContainText('1/3×');
	await expect(page.locator('.total')).toContainText('3.00');

	// 5,00 € gegeben auf 3,00 € Teilbetrag -> standardmäßig 2,00 € Rückgeld
	// (nicht automatisch Trinkgeld) -- erst die Checkbox macht daraus Trinkgeld.
	// Eigener Zifferblock statt Systemtastatur (hands-on gemeldet,
	// 2026-08-07) -- die letzten beiden Ziffern sind Cent, "500" -> 5,00 €.
	await page.getByLabel('Erhaltenen Betrag eingeben').click();
	const keypad = page.locator('.keypad-sheet');
	for (const digit of ['5', '0', '0']) {
		await keypad.getByRole('button', { name: digit, exact: true }).click();
	}
	await keypad.getByRole('button', { name: 'OK', exact: true }).click();
	await expect(page.getByText('Rückgeld: 2.00')).toBeVisible();
	await page.getByLabel(/Gast lässt das Rückgeld als Trinkgeld da/).check();
	await expect(page.getByText('Trinkgeld: 2.00')).toBeVisible();

	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();

	// Nur ein Teil war ausgewählt -> Dialog bleibt offen, Rest (2×) ist wieder
	// unausgewählt, zeigt aber weiterhin den vollen Preis dieser Restmenge
	// (2 × 3,00 €), nicht 0,00 € -- der Preis ist immer sichtbar, nur die
	// Hervorhebung ändert sich mit der Auswahl.
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).toBeVisible();
	await expect(line).toContainText('2×');
	await expect(line).toContainText('6.00');
	// Erhalten-Anzeige ist nach dem Bezahlen zurückgesetzt -- zeigt wieder nur
	// den (jetzt neuen) Restbetrag als Platzhalter, nicht mehr die vorherige
	// Eingabe "5,00 €".
	await expect(page.getByLabel('Erhaltenen Betrag eingeben')).not.toContainText('5,00');

	// Summenzeile antippen wählt den Rest komplett aus -> "Alles ausgewählt"-
	// Beschriftung (kein Abwählen mehr möglich, hands-on gemeldet,
	// 2026-08-08: "nach der Maximalauswahl ... einfach bei max stehen
	// bleiben"), ganzer Restbetrag.
	await page.locator('.total').click();
	await expect(line).toContainText('2×');
	await expect(page.locator('.total')).toContainText('Alles ausgewählt');
	await expect(page.locator('.total')).toContainText('6.00');
	await expect(page.locator('.total')).toBeDisabled();

	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).not.toBeVisible();
});
