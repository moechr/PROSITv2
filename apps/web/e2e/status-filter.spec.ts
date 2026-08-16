import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Statusansicht-Filter (hands-on entschieden, 2026-08-17), ersetzt den
 * vorherigen "Zuletzt bezahlt"-Banner samt Rückgängig-Knopf: "anstelle dem
 * zuletzt bezahlt was du heute eingebaut hast, würde es mir auch reichen,
 * wenn es eine absicherung bei der bezahlung selbst gibt ... bei den
 * einzelnen artikeln reicht es dann mit der checkbox zu sehen, wenn bezahlt
 * ist ... default soll die bedienung 'noch in bearbeitung' und 'nicht
 * bezahlt' ... gefiltert haben."
 *
 * Zwei unabhängige Ein/Aus-Filter ("Fertige"/"Bezahlte ausblenden"), beide
 * standardmäßig AN -- die Bestätigung vor dem Kassieren
 * (`confirmBeforePayment`) bleibt die eigentliche Absicherung, die
 * "✓ bezahlt"-Kennzeichnung pro Zeile die Auskunft.
 *
 * Jeder Testlauf bekommt einen EIGENEN, frisch angelegten Tisch -- dieselbe
 * Begründung wie beim vorherigen Rückgängig-Test: die Prüfung "verschwindet
 * standardmäßig" stimmt nur, wenn der Tisch vorher nichts Fremdes trägt.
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
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.locator('.total')).not.toBeVisible();

	await page.getByRole('button', { name: 'Status öffnen' }).click();
}

test('Standardmäßig verschwindet eine vollständig bezahlte Position aus der Statusansicht', async ({ page, request }) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);

		// Default: BEIDE Filter sind aktiv ("Fertige"/"Bezahlte ausgeblendet")
		// -- die gerade bezahlte Position ist die einzige an diesem frischen
		// Tisch, die ganze Bestellung verschwindet also aus der gefilterten
		// Ansicht. "oder" statt "und" in der Meldung: die Position ist
		// bezahlt, aber nicht fertig (bleibt status 'offen') -- nur hidePaid
		// greift hier tatsächlich, hideFinished ist zwar ebenfalls an, hat
		// aber nichts zu tun.
		await expect(page.getByText('Alles hier ist schon fertig oder bezahlt.')).toBeVisible({ timeout: 10000 });
		await expect(page.locator('.line', { hasText: PRODUCT })).toHaveCount(0);
	} finally {
		await request.delete(`${API_BASE}/tables/${tisch.id}`).catch(() => {});
	}
});

test('"Bezahlte einblenden" zeigt die Position wieder -- mit der "✓ bezahlt"-Kennzeichnung', async ({ page, request }) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);

		const toggle = page.getByRole('button', { name: 'Bezahlte ausgeblendet' });
		await expect(toggle).toBeVisible({ timeout: 10000 });
		await toggle.click();

		// Die Beschriftung nennt den neuen Zustand.
		await expect(page.getByRole('button', { name: 'Bezahlte eingeblendet' })).toBeVisible();

		const status = page.locator('.line', { hasText: PRODUCT }).last();
		await expect(status.getByText('✓ bezahlt')).toBeVisible();
	} finally {
		await request.delete(`${API_BASE}/tables/${tisch.id}`).catch(() => {});
	}
});

test('"Fertige ausgeblendet"/"eingeblendet" beschriftet den Status-Filter mit dem aktuellen Zustand, statt nur die Farbe zu wechseln', async ({
	page,
	request
}) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);
		// "Bezahlte ausgeblendet" -- die Position muss wieder sichtbar sein, um
		// den zweiten Filter überhaupt an ihr zu prüfen.
		await page.getByRole('button', { name: 'Bezahlte ausgeblendet' }).click();

		// Default: "Fertige ausgeblendet" (nichts ist fertig, also nichts zu zeigen).
		const statusToggle = page.getByRole('button', { name: 'Fertige ausgeblendet' });
		await expect(statusToggle).toBeVisible();
		await statusToggle.click();
		await expect(page.getByRole('button', { name: 'Fertige eingeblendet' })).toBeVisible();
	} finally {
		await request.delete(`${API_BASE}/tables/${tisch.id}`).catch(() => {});
	}
});
