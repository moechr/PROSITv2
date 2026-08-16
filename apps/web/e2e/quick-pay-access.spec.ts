import { expect, test } from '@playwright/test';

/**
 * Deckt die Übersicht in der Tischliste ab (Ebene 1, Bassist-Vorbild S.20):
 * ein Tisch mit offenem Betrag ist in der Liste **erkennbar** -- ohne ihn
 * öffnen zu müssen.
 *
 * Umgebaut am 2026-08-13 (am Handy gemeldet: "die Übersicht bzgl. bezahlen
 * und was noch offen in Arbeit ist, soll etwas aufgeräumter und klarer
 * werden. klickbar muss das euro symbol nicht sein"). Vorher stand dort ein
 * antippbarer €-Chip, dessen Betrag nur im Tooltip stand: sichtbar war ein
 * Symbol, und geöffnet wurde beim Danebentippen der Tisch. Jetzt trägt die
 * Zeile die Zahl, und der Zahldialog bleibt über die Tischseite erreichbar
 * (`?pay=1` als Deep-Link bleibt unverändert bestehen, siehe unten).
 *
 * "Tisch 13"/Biergarten, um nicht mit den anderen Zahl-Specs zu kollidieren.
 * Räumt den Tisch vorher über die echte API leer, damit der Betrag vor der
 * Bestellung nachweisbar fehlt (nicht nur "irgendein Betrag", der schon von
 * fremder Alt-Historie da sein könnte).
 */

const API_BASE = 'http://localhost:3000';
const TABLE = 'Tisch 13';
const PRODUCT = 'Wasser 0,5l';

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

test('Tischliste: offener Betrag ist an der Zeile erkennbar, Zahldialog bleibt einen Schritt entfernt', async ({
	page
}) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();

	// Vor der Bestellung kein Betrag an diesem Tisch -- die Zeile selbst
	// existiert immer, der Platz bleibt reserviert (visibility statt Weglassen).
	const zeile = page.locator('.table-row', { hasText: TABLE });
	await expect(zeile.locator('.open-mark')).toHaveClass(/invisible/);
	await expect(page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) })).toBeVisible();

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	await page.getByRole('button', { name: 'Zurück' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();

	// Jetzt markiert die Zeile, dass etwas offen ist -- ohne den Tisch zu
	// öffnen. Bewusst nur ein Zeichen und nicht der ausgeschriebene Betrag:
	// der brauchte so viel Breite, dass der Tischname abgeschnitten wurde
	// (am Handy gewünscht, 2026-08-13). Die Zahl bleibt in der Beschriftung.
	const marke = page.locator('.table-row', { hasText: TABLE }).locator('.open-mark');
	await expect(marke).toBeVisible({ timeout: 15000 });
	await expect(marke).not.toHaveClass(/invisible/);
	await expect(marke).toHaveAttribute('aria-label', /2[,.]50/); // 1× Wasser 0,5l à 2,50 €
	// Und er ist kein eigenes Tippziel mehr neben der fast zeilenbreiten
	// Tischschaltfläche.
	await expect(page.locator('.table-row', { hasText: TABLE }).getByRole('button', { name: /€/ })).toHaveCount(0);

	// Der Weg zum Zahlen bleibt kurz: Tisch antippen, dort der
	// Bezahlen-Schnellzugriff in der Kopfzeile.
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: /^Bezahlen/ }).click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).toBeVisible({ timeout: 10000 });
	await expect(page.locator('.line-tap', { hasText: PRODUCT })).toBeVisible();
});
