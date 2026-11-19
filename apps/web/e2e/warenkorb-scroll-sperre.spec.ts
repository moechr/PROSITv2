import { expect, test } from './fixtures';
import { stelleTischSicher } from './testDaten.js';

/**
 * Deckt einen echten, hands-on gemeldeten Fehler ab (2026-08-29): "auch wenn
 * zb der Warenkorb oder andere überlagerte ansichten zu sehen sind bewegt
 * sich im Hintergrund die liste beim scrollen mit."
 *
 * Ursache war konkret und klein: Der Warenkorb-Drawer in
 * `tables/[id]/+page.svelte` war das EINZIGE Overlay der App ohne
 * `use:scrollLock` auf seinem Backdrop -- jedes andere Sheet (LineEditor,
 * PaymentDialog, MixSheet, ErsatzSheet, ...) sperrt seit jeher. Deshalb fiel
 * ausgerechnet der Warenkorb zuerst auf.
 *
 * Der erste Behebungsversuch ging deutlich weiter (bildschirmfeste Shell +
 * eigene Scroll-Box je Ansicht) und wurde zurückgenommen, weil er auf dem
 * iPhone Schlimmeres auslöste, als er behob -- siehe tokens.css bei
 * `overscroll-behavior-y`. Dieser Test hält fest, was übrig blieb und
 * tatsächlich der Fehler war.
 */

const TABLE = 'Tisch 7';
const PRODUCT = 'Bier 0,5l';

// Der Seed legt nur Festzelt 1-6 und Biergarten 10-13 an -- diese Nummer
// gehört bewusst nicht dazu (siehe testDaten.ts), also selbst anlegen.
test.beforeEach(async ({ request }) => {
	await stelleTischSicher(request, 7);
});

test('Der offene Warenkorb sperrt das Scrollen dahinter -- und gibt es danach wieder frei', async ({ page }) => {
	// Schmal genug, dass die Produktliste sicher über den Bildschirm hinausgeht.
	await page.setViewportSize({ width: 390, height: 700 });
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);

	// Vorher: die Seite scrollt ganz normal.
	await page.mouse.wheel(0, 1500);
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
	await page.evaluate(() => window.scrollTo(0, 0));

	// Warenkorb öffnen -- dahinter darf sich jetzt nichts mehr rühren.
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await expect(page.locator('.cart-drawer')).toBeVisible();

	// Nicht gegen 0 prüfen, sondern gegen den Stand BEIM Öffnen: Playwright
	// scrollt ein Produkt vor dem Klick selbst in den sichtbaren Bereich, die
	// Seite steht beim Öffnen des Warenkorbs also nicht zwingend ganz oben.
	// Entscheidend ist allein, dass sich danach nichts mehr bewegt.
	const beimOeffnen = await page.evaluate(() => window.scrollY);
	await page.mouse.move(50, 200); // über dem Backdrop, nicht über dem Drawer selbst
	await page.mouse.wheel(0, 1500);
	await page.waitForTimeout(200);
	expect(await page.evaluate(() => window.scrollY)).toBe(beimOeffnen);

	// Warenkorb zu -- die Sperre muss mit ihm verschwinden, sonst wäre die
	// Ansicht danach dauerhaft festgefroren (der schlimmere Folgefehler).
	// Seit 2026-11-19 ist die Kopfzeile bei offenem Warenkorb gesperrt
	// (lib/modal.ts). Ein echter Tipp auf das × des Warenkorb-Knopfs fällt auf
	// den Backdrop durch und schließt den Warenkorb trotzdem -- genau das
	// prüft der Klick auf die Bildschirmposition statt auf den Knopf.
	const knopf = (await page.locator('[data-rundgang="warenkorb-knopf"]').boundingBox())!;
	await page.mouse.click(knopf.x + knopf.width / 2, knopf.y + knopf.height / 2);
	await expect(page.locator('.cart-drawer')).toHaveCount(0);

	await page.mouse.wheel(0, 1500);
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});
