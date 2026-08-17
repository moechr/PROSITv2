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
 * Kombiniert als UND, nicht ODER (hands-on korrigiert, 2026-08-18: "die
 * Filter ... sollten wie ein UND wirken und nicht wie ein ODER") -- eine
 * Position verschwindet erst, wenn BEIDE aktiven Filter gleichzeitig
 * zutreffen (fertig UND bezahlt), siehe `matchesFilters` in
 * `TableOrderStatus.svelte`.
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

test('Standardmäßig bleibt eine bezahlte, aber noch nicht fertige Position sichtbar (UND, nicht ODER)', async ({ page, request }) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);

		// Default: BEIDE Filter sind aktiv ("Fertige"/"Bezahlte ausgeblendet"),
		// wirken aber als UND -- die Position ist zwar bezahlt, aber noch
		// nicht fertig (bleibt status 'offen', muss also noch zubereitet und
		// gebracht werden). Sie darf deshalb NICHT verschwinden, nur weil
		// EINER der beiden Gründe zutrifft.
		const zeile = page.locator('.line', { hasText: PRODUCT });
		await expect(zeile).toHaveCount(1, { timeout: 10000 });
		await expect(zeile.getByText('✓ bezahlt')).toBeVisible();
	} finally {
		await request.delete(`${API_BASE}/tables/${tisch.id}`).catch(() => {});
	}
});

test('Erst wenn eine Position sowohl fertig als auch bezahlt ist, verschwindet sie', async ({ page, request }) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);

		const [order] = await request.get(`${API_BASE}/tables/${tisch.id}/orders`).then((r) => r.json());
		const lineId = order.lines.find((l: { name: string }) => l.name === PRODUCT).lineId;
		await request.patch(`${API_BASE}/order-lines/${lineId}`, { data: { status: 'fertig' } });

		await page.reload();
		await page.getByRole('button', { name: 'Status öffnen' }).click();

		await expect(page.getByText('Alles hier ist schon fertig und bezahlt.')).toBeVisible({ timeout: 10000 });
		await expect(page.locator('.line', { hasText: PRODUCT })).toHaveCount(0);
	} finally {
		await request.delete(`${API_BASE}/tables/${tisch.id}`).catch(() => {});
	}
});

test('"Fertige einblenden" isoliert -- versteckt jetzt eine nur-bezahlte Position, "Bezahlte einblenden" zeigt sie wieder', async ({
	page,
	request
}) => {
	const tisch = await frischerTisch(request);
	try {
		await bestellenUndBezahlen(page, tisch.number);

		// Standardmäßig sichtbar (siehe voriger Test, UND-Semantik). Um
		// `hidePaid` isoliert zu prüfen, erst `hideFinished` ausschalten --
		// sonst wäre die Position (nicht fertig) ohnehin nie wegen
		// `hideFinished` betroffen, aber der Test soll gezielt nur EINEN
		// aktiven Filter zeigen.
		await page.getByRole('button', { name: 'Fertige ausgeblendet' }).click();
		await expect(page.getByRole('button', { name: 'Fertige eingeblendet' })).toBeVisible();

		// Jetzt ist `hidePaid` der einzige aktive Filter -- die bezahlte
		// Position verschwindet dadurch allein.
		await expect(page.locator('.line', { hasText: PRODUCT })).toHaveCount(0);

		const toggle = page.getByRole('button', { name: 'Bezahlte ausgeblendet' });
		await toggle.click();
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

		const statusToggle = page.getByRole('button', { name: 'Fertige ausgeblendet' });
		await expect(statusToggle).toBeVisible();
		await statusToggle.click();
		await expect(page.getByRole('button', { name: 'Fertige eingeblendet' })).toBeVisible();
	} finally {
		await request.delete(`${API_BASE}/tables/${tisch.id}`).catch(() => {});
	}
});
