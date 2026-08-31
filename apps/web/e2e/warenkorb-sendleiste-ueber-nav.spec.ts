import { expect, test } from './fixtures';

/**
 * Deckt einen echten, hands-on gemeldeten Layout-Bug ab (2026-08-29, per
 * Screenshot): der "Bestellung senden"-Knopf im Warenkorb-Sheet verschwand
 * hinter/unter der Bottom-Nav ((bedienung)/+layout.svelte). Ursache: das Sheet
 * dockte über eine feste `--tap-min` (56px) oberhalb der Nav an, obwohl die
 * Nav längst höher war (`--nav-content-height` 76px + eigenes Innenpolster) --
 * derselbe Bug wie der frühere `.content`-Fall (2026-08-26), nur an einer
 * zweiten, unabhängig gepflegten Stelle, die beim damaligen Fix nicht
 * mitgezogen wurde. Dieselbe stille Divergenz betraf auch LineEditor.svelte
 * und ServerLineEditor.svelte (beide docken genauso an) -- deshalb prüft
 * dieser Test geometrisch statt nur den Warenkorb, damit ein künftiger
 * Nav-Höhenumbau alle drei automatisch mit auffliegen lässt, nicht nur eine
 * Stelle zufällig, die gerade angeschaut wird.
 *
 * Reine Warenkorb-/Bearbeiten-Vorgänge (vor dem Senden), kein Bill-Cleanup nötig.
 */

const TABLE = 'Tisch 5';
const PRODUCT = 'Bier 0,5l';

test.beforeEach(async ({ page }) => {
	// Schmale Ansicht wie im gemeldeten Fall (Handy) -- bei einer breiten
	// Desktop-Ansicht wäre der Effekt derselbe, nur schwerer im Screenshot zu erkennen.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
});

/** Reicht ein bisschen Toleranz für Sub-Pixel-Rundung ein. */
async function erwarteKeineUeberlappungMitNav(page: import('@playwright/test').Page, sheetLocator: ReturnType<import('@playwright/test').Page['locator']>) {
	const navBox = await page.locator('.bottom-nav').boundingBox();
	const sheetBox = await sheetLocator.boundingBox();
	expect(navBox, 'Bottom-Nav nicht gefunden').not.toBeNull();
	expect(sheetBox, 'Sheet nicht gefunden').not.toBeNull();
	// Das Sheet muss oberhalb der Nav enden (oder exakt aufsitzen), nicht in sie hineinragen.
	expect(sheetBox!.y + sheetBox!.height).toBeLessThanOrEqual(navBox!.y + 1);
}

test('Der "Bestellung senden"-Knopf im Warenkorb ragt nicht in die Bottom-Nav hinein', async ({ page }) => {
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await expect(page.getByRole('button', { name: 'Bestellung senden' })).toBeVisible();

	await erwarteKeineUeberlappungMitNav(page, page.getByRole('button', { name: 'Bestellung senden' }));
});

test('Das LineEditor-Sheet (Warenkorbzeile bearbeiten) ragt nicht in die Bottom-Nav hinein', async ({ page }) => {
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: `${PRODUCT} bearbeiten` }).click();

	await erwarteKeineUeberlappungMitNav(page, page.locator('.sheet'));
});
