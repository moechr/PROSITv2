import { expect, test, type APIRequestContext, type Page } from './fixtures';

/**
 * Was in der Statusansicht oben steht und was als "erledigt" eingeklappt wird.
 *
 * Ursprünglich zwei Ein/Aus-Filter ("Fertige/Bezahlte ausgeblendet",
 * hands-on 2026-08-17), UND-verknüpft (2026-08-18). Seit 2026-11-19 gruppiert
 * statt gefiltert (hands-on: die Schalter verwirrten) -- die UND-Regel bleibt:
 * Eine Bestellung ist erst erledigt, wenn alles fertig UND bezahlt ist; dann
 * wandert sie in die eingeklappte Gruppe "N erledigt anzeigen".
 *
 * Jeder Testlauf bekommt einen EIGENEN, frisch angelegten Tisch, damit
 * "läuft nichts mehr" nicht an Fremdbestellungen scheitert.
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT = 'Bier 0,5l';

async function frischerTisch(request: APIRequestContext): Promise<{ id: string; number: number }> {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const biergarten = rooms.find((r: { label: string }) => r.label === 'Biergarten');
	const number = 21000 + (Date.now() % 10000);
	const created = await request
		.post(`${API_BASE}/tables`, { data: { roomId: biergarten.id, alias: null, tableNumber: number } })
		.then((r) => r.json());
	return { id: created.id, number };
}

/** Bestellt, bezahlt und öffnet die Statusansicht. */
async function bestellenUndBezahlen(page: Page, tableNumber: number) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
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
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.locator('.total')).not.toBeVisible();

	await page.getByRole('button', { name: 'Status öffnen' }).click();
}

test('Bezahlt, aber noch nicht fertig: die Bestellung bleibt oben (UND, nicht ODER)', async ({ page, request }) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);

		const zeile = page.locator('.order-summary', { hasText: PRODUCT });
		await expect(zeile).toHaveCount(1, { timeout: 10000 });
		await expect(zeile).toContainText('bezahlt');
		await expect(zeile).toContainText(/· in Arbeit/);

		await zeile.click();
		await expect(page.locator('.line', { hasText: PRODUCT }).getByText('✓ bezahlt')).toBeVisible();
	} finally {
		await request.delete(`${API_BASE}/tables/${tisch.id}`).catch(() => {});
	}
});

test('Fertig UND bezahlt: die Bestellung wandert in "erledigt" und lässt sich dort aufrufen', async ({ page, request }) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);

		const [order] = await request.get(`${API_BASE}/tables/${tisch.id}/orders`).then((r) => r.json());
		const lineId = order.lines.find((l: { name: string }) => l.name === PRODUCT).lineId;
		await request.patch(`${API_BASE}/order-lines/${lineId}`, { data: { status: 'fertig' } });

		await page.reload();
		await page.getByRole('button', { name: 'Status öffnen' }).click();

		await expect(page.getByText('Hier läuft nichts mehr – alles fertig und bezahlt.')).toBeVisible({ timeout: 10000 });
		await expect(page.locator('.order-summary', { hasText: PRODUCT })).toHaveCount(0);

		// Die Beschriftung nennt den Zustand UND die Anzahl -- nicht nur eine Farbe.
		const umschalter = page.getByRole('button', { name: '1 erledigt anzeigen' });
		await umschalter.click();
		await expect(page.getByRole('button', { name: '1 erledigt verbergen' })).toHaveAttribute('aria-expanded', 'true');
		const zeile = page.locator('.order-summary', { hasText: PRODUCT });
		await expect(zeile).toContainText(/· fertig/);
		await expect(zeile).toContainText('bezahlt');
	} finally {
		await request.delete(`${API_BASE}/tables/${tisch.id}`).catch(() => {});
	}
});
