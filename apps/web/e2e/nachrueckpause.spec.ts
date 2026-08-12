import { expect, test, type APIRequestContext } from '@playwright/test';
import { thekeOhneAenderungsfenster } from './thekeFenster.js';

/**
 * Deckt einen hands-on gemeldeten Punkt ab (2026-08-11): "die animation der
 * nachrückpause ist noch komisch".
 *
 * Zweck der Pause: schließt jemand eine Position ab, soll die Nachbarzeile
 * NICHT sofort nachrücken -- ein Finger, der schon zum nächsten Knopf
 * unterwegs ist, träfe sonst einen gerade erst dorthin gerutschten Button.
 * Dafür muss die Fläche ihre HÖHE behalten und nur ihren Inhalt verlieren.
 *
 * Genau das war kaputt: der Inhalt wurde entfernt und weggeklappt, die
 * Kachel schrumpfte schon nach 200 ms und klappte am Ende ein zweites Mal.
 * Gemessen wird deshalb die Höhe während der Pause, nicht das Aussehen.
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT = 'Spezi 0,5l';

async function setGraceHold(request: APIRequestContext, enabled: boolean) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, graceHoldEnabled: enabled } });
}

// Setzt das Änderungsfenster der Theke auf 0 und stellt es danach wieder her
// -- diese Prüfung braucht die Position sofort an der Ausgabestelle.
thekeOhneAenderungsfenster();

test('Halte-Pause: die Fläche behält ihre Höhe, statt sofort zu schrumpfen', async ({ page, request }) => {
	const { graceHoldEnabled: vorher } = await request.get(`${API_BASE}/event`).then((r) => r.json());

	try {
		await setGraceHold(request, true);

		// Zwei Positionen desselben Produkts mit unterschiedlichem Sonderwunsch
		// = zwei eigene Gruppen, damit nach dem Abschließen der ersten wirklich
		// eine zweite darunter steht, die nachrücken könnte.
		const note = `pause-${Date.now()}`;
		await page.goto('/');
		await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
		await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
		await page.getByRole('button', { name: 'Einloggen' }).click();
		await page.waitForURL('**/tables');
		await page.getByRole('button', { name: 'Tisch 2' }).click();
		await page.waitForURL(/\/tables\/.+/);
		await page.getByRole('tab', { name: 'Getränke', exact: true }).click();

		for (const suffix of ['a', 'b']) {
			await page.getByRole('button', { name: PRODUCT, exact: true }).click();
			await page.getByRole('button', { name: 'Warenkorb' }).click();
			await page.locator('.cart-line-actions .edit').last().click();
			await page.getByLabel('Sonderwunsch').fill(`${note}-${suffix}`);
			await page.getByRole('button', { name: 'Übernehmen' }).click();
			await page.getByRole('button', { name: 'Bestellung senden' }).click();
			await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });
		}

		await page.goto('/station');
		await page.getByRole('button', { name: 'Theke', exact: true }).click();
		await page.waitForURL(/\/station\/.+/);

		const row = page.locator('.row', { has: page.locator('.note', { hasText: `${note}-a` }) });
		await expect(row).toBeVisible({ timeout: 10000 });
		const hoeheVorher = (await row.boundingBox())!.height;

		await row.locator('.print-one').click();

		// Mitten in der Halte-Frist (900 ms): die Fläche muss noch stehen.
		await page.waitForTimeout(400);
		const box = await row.boundingBox();
		expect(box, 'Zeile ist während der Halte-Frist ganz verschwunden').toBeTruthy();
		expect(box!.height).toBeGreaterThan(hoeheVorher * 0.9);

		// Und danach ist sie wirklich weg.
		await expect(row).toHaveCount(0, { timeout: 5000 });
	} finally {
		await setGraceHold(request, vorher);
	}
});
