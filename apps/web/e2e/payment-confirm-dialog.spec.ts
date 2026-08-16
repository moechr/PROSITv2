import { expect, test } from '@playwright/test';

/**
 * Deckt die Bestätigungsrückfrage vor dem Kassieren ab (Ebene 11, Bassist-
 * Vorbild `payment.confirm`, hands-on gemeldet 2026-08-08: "was ist mit dem
 * bestätigen vor Barzahlung gemeint? baue es einfach mal ein.") -- eine
 * globale Event-Einstellung (`events.confirm_before_payment`), zeigt vor
 * "Als bezahlt markieren" einen nativen `window.confirm()`-Dialog mit dem
 * Betrag. "Tisch 13"/Biergarten, um nicht mit den anderen Zahl-Specs
 * (Tisch 10/11/12) zu kollidieren.
 *
 * WICHTIG: diese Einstellung ist global (wie Sofortabrechnung) -- ohne
 * expliziten Reset in afterEach würde sie jeden nachfolgenden Zahlvorgang in
 * der gesamten Suite mit einem `window.confirm()` blockieren, den Playwright
 * standardmäßig automatisch ABLEHNT (nicht annimmt!), was den Zahldialog
 * überall sonst hängen ließe -- genau das ist einmal live passiert (siehe
 * Commit-Historie), deshalb hier besonders sorgfältig auf/zu.
 */

const API_BASE = 'http://localhost:3000';
const TABLE = 'Tisch 13';
const PRODUCT = 'Radler 0,5l';

/** `...event` statt jedes Feld einzeln aufzuzählen -- robust gegen jedes künftige neue Event-Feld (siehe Regression bei genau diesem Muster in sofortabrechnung.spec.ts/payment-dialog-teilbetrag.spec.ts/table-overview-badge.spec.ts, 2026-08-08). */
async function setConfirmBeforePayment(request: import('@playwright/test').APIRequestContext, enabled: boolean) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, confirmBeforePayment: enabled } });
}

test.beforeEach(async ({ request }) => {
	await setConfirmBeforePayment(request, true);
});

test.afterEach(async ({ request }) => {
	await setConfirmBeforePayment(request, false);
});

test('Zahldialog: Rückfrage vor dem Kassieren -- Abbrechen bucht nichts, Bestätigen schon', async ({ page }) => {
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

	await page.getByRole('button', { name: /^Bezahlen/ }).click();
	const line = page.locator('.line-tap', { hasText: PRODUCT }).last();
	await expect(line).toBeVisible({ timeout: 10000 });
	await page.locator('.total').click();

	// Abbrechen -- Dialog bleibt offen, nichts wird gebucht.
	page.once('dialog', (dialog) => dialog.dismiss());
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).toBeVisible();
	await expect(line).toBeVisible();

	// Bestätigen -- die Rückfrage zeigt den Betrag, danach wird tatsächlich gebucht.
	let dialogMessage = '';
	page.once('dialog', (dialog) => {
		dialogMessage = dialog.message();
		dialog.accept();
	});
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).not.toBeVisible();
	expect(dialogMessage).toContain('bezahlt markieren');
});
