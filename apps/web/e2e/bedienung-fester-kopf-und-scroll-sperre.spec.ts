import { expect, test } from './fixtures';

/**
 * Deckt zwei echte, hands-on gemeldete Layout-Bugs ab (2026-08-29, per
 * Screenshot):
 *
 * 1. "wenn ich in der Liste nach unten scrolle, dann kann ich noch immer den
 *    Header mit runter ziehen" -- der frühere `position: sticky`-Kopf blieb
 *    Teil derselben scrollenden Box und ließ sich beim elastischen
 *    Überscrollen (iOS "Rubber-Banding") trotzdem mitziehen. Fix:
 *    (bedienung)/+layout.svelte bekommt eine feste `.shell` (`height: 100dvh;
 *    overflow: hidden`), jede Ansicht eine eigene `.scroll-region`, der Kopf
 *    (`.sticky-head`) liegt strukturell AUSSERHALB davon. Test unten prüft
 *    das strukturell (Kopf-Position bleibt exakt gleich, egal wie weit
 *    gescrollt wird) statt nur optisch -- ein Rubber-Banding-Bounce lässt
 *    sich in Chromium ohnehin nicht wie auf echtem iOS Safari nachstellen.
 *
 * 2. "auch wenn zb der Warenkorb oder andere überlagerte Ansichten zu sehen
 *    sind bewegt sich im Hintergrund die Liste beim Scrollen mit ... geh das
 *    für alle überlagerte Fenster an" -- `scrollLock.ts` sperrte bisher nur
 *    `document.body`, was seit derselben `.scroll-region`-Umstellung nichts
 *    mehr half (die Seite selbst scrollt gar nicht mehr, die einzelne
 *    `.scroll-region`-Box aber schon). Fix: `scrollLock` sperrt jetzt
 *    zusätzlich jede `.scroll-region`.
 */

test('tables/+page.svelte: der Kopf bleibt beim Scrollen exakt stehen', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 700 });
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	const kopf = page.locator('.sticky-head');
	const region = page.locator('.scroll-region');
	const vorher = await kopf.boundingBox();

	await region.hover();
	await page.mouse.wheel(0, 2000);
	await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

	const nachher = await kopf.boundingBox();
	expect(nachher).toEqual(vorher);
});

test('tables/[id]/+page.svelte: der Kopf bleibt beim Scrollen exakt stehen', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 700 });
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: /Stammtisch(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	const kopf = page.locator('.sticky-head');
	const region = page.locator('.scroll-region');
	const vorher = await kopf.boundingBox();

	await region.hover();
	await page.mouse.wheel(0, 2000);
	await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

	const nachher = await kopf.boundingBox();
	expect(nachher).toEqual(vorher);
});

test('Ein offenes Sheet sperrt die Liste dahinter -- danach scrollt sie wieder', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 700 });
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: /Stammtisch(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	const region = page.locator('.scroll-region');

	// Vorher: scrollt normal.
	await region.hover();
	await page.mouse.wheel(0, 2000);
	await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	await region.evaluate((el) => (el.scrollTop = 0));

	// Warenkorb (Sheet) öffnen -- dahinter darf sich jetzt nichts mehr rühren.
	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await expect(page.locator('.cart-drawer')).toBeVisible();

	await page.mouse.move(50, 300); // außerhalb des Sheets (Sheet sitzt unten, Backdrop drumherum)
	await page.mouse.wheel(0, 2000);
	await page.waitForTimeout(200);
	expect(await region.evaluate((el) => el.scrollTop)).toBe(0);

	// Sheet wieder zu -- die Sperre muss mit ihr verschwinden.
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await expect(page.locator('.cart-drawer')).toHaveCount(0);

	await region.hover();
	await page.mouse.wheel(0, 2000);
	await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});
