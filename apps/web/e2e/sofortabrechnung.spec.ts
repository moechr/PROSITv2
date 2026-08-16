import { expect, test } from '@playwright/test';

/**
 * Deckt die Sofortabrechnung ab (Ebene 1, seit Ebene 11 eine globale
 * Event-Einstellung statt eines Tisch-Flags -- hands-on gemeldet,
 * 2026-08-08: "die direktabrechnug soll global eingestellt werden können
 * und nicht tischweise"): Event auf `sofortabrechnungEnabled = true` stellen
 * -> direkt nach "Bestellung senden" poppt derselbe Zahldialog automatisch
 * auf, ohne den Umweg über "Status öffnen" -> "Bezahlen". "Tisch 11"
 * (Biergarten), um nicht mit "payment-dialog.spec.ts" (Tisch 10) oder den
 * "Stammtisch"-Specs zu kollidieren -- jede Zahl-relevante Spec bekommt hier
 * bewusst ihren eigenen Tisch.
 *
 * Die Einstellung wirkt jetzt für ALLE Tische gleichzeitig -- vor UND nach
 * dem eigentlichen Test wird sie über die echte API zurückgesetzt, damit
 * andere Specs (die sich auf "aus" verlassen, z. B. table-overview-badge/
 * payment-dialog-teilbetrag) nicht unerwartet den auto-aufpoppenden
 * Zahldialog treffen.
 */

const API_BASE = 'http://localhost:3000';
const TABLE = 'Tisch 11';
const PRODUCT = 'Radler 0,5l';

/**
 * `...event` statt jedes Feld einzeln aufzuzählen (Regression gefunden,
 * 2026-08-08: diese Funktion listete die Felder einzeln auf, verpasste dabei
 * das später dazugekommene `confirmBeforePayment` -- der Server lehnt den
 * PATCH seitdem mit 400 ab, `sofortabrechnungEnabled` wurde nie wirklich
 * gesetzt, der Test schlug ohne erkennbaren Zusammenhang fehl. Spread ist
 * robust gegen jedes künftige neue Event-Feld, ohne diese Funktion jedes Mal
 * mitpflegen zu müssen -- `id`/`verwaltungPinSet` extra rausgenommen, weil
 * `PATCH /event` die nicht im Body erwartet.
 */
async function setSofortabrechnung(request: import('@playwright/test').APIRequestContext, enabled: boolean) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, {
		data: { ...event, sofortabrechnungEnabled: enabled }
	});
}

test.beforeEach(async ({ request }) => {
	await setSofortabrechnung(request, true);
});

test.afterEach(async ({ request }) => {
	await setSofortabrechnung(request, false);
});

test('Sofortabrechnung: Zahldialog poppt automatisch nach dem Senden auf', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	// Kein manueller Umweg über "Status öffnen" -> "Bezahlen" nötig -- der
	// Zahldialog poppt von selbst auf.
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).toBeVisible({ timeout: 10000 });
	const dialogLine = page.locator('.line-tap', { hasText: PRODUCT }).last();
	await expect(dialogLine).toBeVisible({ timeout: 10000 });

	// Nichts ist standardmäßig ausgewählt -- Summenzeile antippen wählt alles auf einmal aus.
	await page.locator('.total').click();
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).not.toBeVisible();
});
