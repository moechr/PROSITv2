import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * "Zahlung rückgängig machen" und "welche Artikel sind schon bezahlt"
 * (hands-on gewünscht, 2026-08-16: "wenn abkassiert sollte es die
 * möglichkeit geben, das rückgängig zu machen und es soll auch einsehbar
 * sein, welche artikel schon bezahlt sind, in der kellner status ansicht").
 *
 * Jeder Testlauf bekommt einen EIGENEN, frisch angelegten Tisch (hohe,
 * zeitstempelbasierte Nummer) statt eines wiederverwendeten wie "Tisch 10".
 * Der Grund: "Zahlung rückgängig machen" prüft "der Hinweis verschwindet
 * danach ganz" -- das stimmt nur, wenn der Tisch VORHER noch nie bezahlt
 * wurde. Bei einem geteilten Tisch mit eigener Zahlungshistorie (aus
 * früheren Läufen dieser Datei) zeigt der Hinweis nach dem Rückgängigmachen
 * stattdessen die NÄCHSTÄLTERE Zahlung -- korrektes Verhalten, aber ein
 * falscher Testaufbau dafür. Genau das ist beim ersten Anlauf hier passiert
 * (2026-08-16, an "Tisch 11" nach mehreren Testläufen).
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT = 'Bier 0,5l';

/**
 * "Zahlung rückgängig machen" ist standardmäßig AUS (Migration 0032,
 * hands-on entschieden 2026-08-16: "das soll default aus sein") -- der
 * Rückgängig-Knopf selbst braucht die Einstellung eingeschaltet, um
 * überhaupt zu erscheinen. Der erste Test hier prüft nur die reine
 * "bezahlt"-Anzeige, die unabhängig von dieser Einstellung ist.
 */
let paymentUndoVorher: boolean | undefined;

test.beforeEach(async ({ request }) => {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	paymentUndoVorher = event.paymentUndoEnabled;
	await request.patch(`${API_BASE}/event`, { data: { ...event, paymentUndoEnabled: true } });
});

test.afterEach(async ({ request }) => {
	if (paymentUndoVorher === undefined) return;
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, paymentUndoEnabled: paymentUndoVorher } });
});

async function frischerTisch(request: APIRequestContext): Promise<{ id: string; number: number }> {
	const { rooms } = await request.get('http://localhost:3000/sitzplan').then((r) => r.json());
	const biergarten = rooms.find((r: { label: string }) => r.label === 'Biergarten');
	const number = 20000 + (Date.now() % 10000);
	const created = await request
		.post('http://localhost:3000/tables', { data: { roomId: biergarten.id, alias: null, tableNumber: number } })
		.then((r) => r.json());
	return { id: created.id, number };
}

/** Bestellt, bezahlt und liest den tatsächlich gezahlten Betrag aus dem Dialog selbst. */
async function bestellenUndBezahlen(page: Page, tableNumber: number): Promise<number> {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await page.getByRole('button', { name: `Tisch ${tableNumber}`, exact: true }).click();
	await page.waitForURL(/\/tables\/.+/);

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 15000 });

	await page.getByRole('button', { name: /^Bezahlen/ }).click();
	await page.locator('.total').click();
	// Die Oberfläche schreibt Beträge mit Punkt als Dezimaltrenner ("4.00 €").
	const totalText = (await page.locator('.total').innerText()).match(/[\d]+\.[\d]+/)?.[0] ?? '0';
	const total = Number(totalText);

	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.locator('.total')).not.toBeVisible();

	// Die Statusansicht steckt hinter einem Umschalter, nicht dauerhaft offen.
	await page.getByRole('button', { name: 'Status öffnen' }).click();

	return total;
}

test('Bezahlte Artikel sind in der Statusansicht als bezahlt zu erkennen', async ({ page, request }) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);

		// Die Statusansicht auf derselben Seite (tables/[id]) zeigt "✓ bezahlt"
		// an der Position -- nicht erst nach einem Neuladen.
		const status = page.locator('.line', { hasText: PRODUCT }).last();
		await expect(status.getByText('✓ bezahlt')).toBeVisible({ timeout: 10000 });
	} finally {
		await request.delete(`http://localhost:3000/tables/${tisch.id}`).catch(() => {});
	}
});

test('Zahlung rückgängig machen öffnet die Position wieder und entfernt den Hinweis', async ({ page, request }) => {
	const tisch = await frischerTisch(request);
	try {
		const bezahlterBetrag = await bestellenUndBezahlen(page, tisch.number);

		const hinweis = page.locator('.last-payment').first();
		await expect(hinweis).toBeVisible({ timeout: 10000 });
		await expect(hinweis).toContainText('Zuletzt bezahlt');
		await expect(hinweis).toContainText(bezahlterBetrag.toFixed(2));

		page.once('dialog', (dialog) => dialog.accept());
		await hinweis.getByRole('button', { name: /rückgängig/ }).click();

		// Auf einem frischen Tisch ohne vorherige Zahlung verschwindet der
		// Hinweis vollständig -- es gibt keine ältere Zahlung, auf die er
		// zurückfallen könnte.
		await expect(page.locator('.last-payment')).toHaveCount(0, { timeout: 10000 });

		// Und die Position selbst zeigt kein "bezahlt"-Zeichen mehr.
		const status = page.locator('.line', { hasText: PRODUCT }).last();
		await expect(status.getByText('✓ bezahlt')).toHaveCount(0);
	} finally {
		await request.delete(`http://localhost:3000/tables/${tisch.id}`).catch(() => {});
	}
});

test('Ohne die Einstellung bleibt "Zahlung rückgängig machen" verborgen', async ({ page, request }) => {
	// Default AUS (Migration 0032, hands-on entschieden 2026-08-16): "Zuletzt
	// bezahlt" bleibt sichtbar (reine Information), der Rückgängig-Knopf
	// selbst darf ohne die Einstellung nicht erscheinen. Überschreibt hier
	// bewusst das beforeEach oben (das die Einstellung für die anderen beiden
	// Tests einschaltet).
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, paymentUndoEnabled: false } });

	const tisch = await frischerTisch(request);
	try {
		const bezahlterBetrag = await bestellenUndBezahlen(page, tisch.number);

		const hinweis = page.locator('.last-payment').first();
		await expect(hinweis).toBeVisible({ timeout: 10000 });
		await expect(hinweis).toContainText(bezahlterBetrag.toFixed(2));
		await expect(hinweis.getByRole('button', { name: /rückgängig/ })).toHaveCount(0);
	} finally {
		await request.delete(`http://localhost:3000/tables/${tisch.id}`).catch(() => {});
	}
});
