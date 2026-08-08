import { expect, test } from '@playwright/test';

/**
 * Deckt den Direktzugriff aus dem Sitzplan ab (Ebene 1, Bassist-Vorbild
 * S.20): ein Tisch mit offenem Betrag zeigt ihn als Chip direkt in der
 * Tischliste, ein Tap springt direkt in den Zahldialog -- kein Umweg über
 * Tisch öffnen -> Status öffnen -> Bezahlen. "Tisch 13"/Biergarten, um nicht
 * mit den anderen Zahl-Specs zu kollidieren.
 *
 * Räumt den Tisch vorher über die echte API leer, damit der Chip vor der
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

test('Sitzplan: offener Betrag als Chip, Tap springt direkt in den Zahldialog', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();

	// Vor der Bestellung: kein Betrags-Chip an diesem Tisch (die Zeile selbst
	// existiert immer, s. TableOverview mit activeCount/openTotal-Badges).
	const tableRowBefore = page.locator('.table-row', { hasText: TABLE });
	await expect(tableRowBefore.getByRole('button', { name: /€/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: TABLE })).toBeVisible();

	await page.getByRole('button', { name: TABLE }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	await page.getByRole('button', { name: 'Zurück' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();

	// Der Chip zeigt nur noch ein Symbol, keinen Betragstext mehr (Nutzerfeedback:
	// der volle Eurobetrag pro Zeile wirkte unruhig) -- der genaue Betrag steht
	// im aria-label/title statt im sichtbaren Text.
	const payChip = page.locator('.table-row', { hasText: TABLE }).getByRole('button', { name: /€/ });
	await expect(payChip).toBeVisible({ timeout: 15000 });
	await expect(payChip).toHaveAttribute('aria-label', /2\.50/); // 1× Wasser 0,5l à 2,50 €

	await payChip.click();
	await page.waitForURL(/\/tables\/.+\?pay=1/);

	// Kein "Status öffnen"/"Bezahlen"-Tap nötig -- der Dialog ist schon offen.
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).toBeVisible({ timeout: 10000 });
	await expect(page.locator('.line-tap', { hasText: PRODUCT })).toBeVisible();
});
