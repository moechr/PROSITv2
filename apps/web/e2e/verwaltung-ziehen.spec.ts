import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Umsortieren am Anfasser (gewünscht 2026-12-22), für Artikel und Kategorien.
 * Der Beweis ist jeweils der Stand NACH dem Neuladen: Die Seite zeigt die neue
 * Folge schon vor dem Speichern.
 */
const API = 'http://localhost:3000';
const STAMP = Date.now();
const KAT = [`E2E-Zieh-A-${STAMP}`, `E2E-Zieh-B-${STAMP}`, `E2E-Zieh-C-${STAMP}`];
const ARTIKEL = ['Eins', 'Zwei', 'Drei', 'Vier'].map((n) => `E2E-${n}-${STAMP}`);

let katIds: string[] = [];

test.beforeEach(async ({ request }) => {
	katIds = [];
	for (const name of KAT) katIds.push((await (await request.post(`${API}/categories`, { data: { name } })).json()).id);
	for (const name of ARTIKEL) {
		const res = await request.post(`${API}/products`, {
			data: { name, categoryId: katIds[0], price: 1, stock: null, isPseudo: false, isMixable: false, mixSingle: false, stationId: null, ingredientIds: [] }
		});
		expect(res.ok(), await res.text()).toBe(true);
	}
});

test.afterEach(async ({ request }) => {
	const { products } = await request.get(`${API}/products`).then((r) => r.json());
	for (const p of products) if (ARTIKEL.includes(p.name)) await request.delete(`${API}/products/${p.id}`);
	for (const id of katIds) await request.delete(`${API}/categories/${id}`);
});

async function oeffne(page: Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/verwaltung/speisekarte');
	await page.locator('.sk-nav').getByRole('button', { name: new RegExp(`^${KAT[0]}`) }).click();
	await expect(page.locator('.sk-list .product-row')).toHaveCount(4);
}

const artikel = (page: Page) => page.locator('.sk-list .product-row .name').allTextContents();
const kategorien = async (page: Page) =>
	(await page.locator('.sk-nav .nav-list .nav-label').allTextContents()).filter((n) => KAT.includes(n));

async function ziehe(page: Page, was: string, auf: string, loslassen = true) {
	const griff = page.getByRole('button', { name: `Verschieben: ${was}` });
	await griff.scrollIntoViewIfNeeded();
	const von = (await griff.boundingBox())!;
	const nach = (await page.getByRole('button', { name: `Verschieben: ${auf}` }).boundingBox())!;
	const x = von.x + von.width / 2;
	await page.mouse.move(x, von.y + von.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, nach.y + nach.height / 2 + Math.sign(nach.y - von.y) * 6, { steps: 8 });
	if (loslassen) await page.mouse.up();
}

test('Artikel am Anfasser ziehen, Folge übersteht Neuladen', async ({ page }) => {
	await oeffne(page);
	const [eins, zwei, drei, vier] = ARTIKEL;
	const gespeichert = page.waitForResponse((r) => r.url().endsWith('/products/order') && r.ok());
	await ziehe(page, eins, drei);
	await gespeichert;
	expect(await artikel(page)).toEqual([zwei, drei, eins, vier]);

	const zweites = page.waitForResponse((r) => r.url().endsWith('/products/order') && r.ok());
	await ziehe(page, vier, zwei);
	await zweites;
	await page.reload();
	await page.locator('.sk-nav').getByRole('button', { name: new RegExp(`^${KAT[0]}`) }).click();
	await expect.poll(() => artikel(page)).toEqual([vier, zwei, drei, eins]);
	// Ziehen ist kein Antippen: der Editor bleibt zu.
	await expect(page.locator('.product-row.selected')).toHaveCount(0);
});

test('Escape bricht das Ziehen ab, Pfeiltasten sortieren auch', async ({ page }) => {
	await oeffne(page);
	const [eins, zwei, drei, vier] = ARTIKEL;
	await ziehe(page, eins, drei, false);
	await page.keyboard.press('Escape');
	await page.mouse.up();
	expect(await artikel(page)).toEqual(ARTIKEL);

	await page.getByRole('button', { name: `Verschieben: ${eins}` }).focus();
	const gespeichert = page.waitForResponse((r) => r.url().endsWith('/products/order') && r.ok());
	await page.keyboard.press('ArrowDown');
	await gespeichert;
	await expect(page.getByRole('button', { name: `Verschieben: ${eins}` })).toBeFocused();
	expect(await artikel(page)).toEqual([zwei, eins, drei, vier]);
});

test('Kategorien am Anfasser ziehen, Folge übersteht Neuladen', async ({ page }) => {
	await oeffne(page);
	const gespeichert = page.waitForResponse((r) => r.url().endsWith('/categories/order') && r.ok());
	await ziehe(page, KAT[2], KAT[0]);
	await gespeichert;
	await page.reload();
	await expect.poll(() => kategorien(page)).toEqual([KAT[2], KAT[0], KAT[1]]);
});

test('Am Handy mit dem Finger ziehen, ohne dass die Seite scrollt', async ({ browser }) => {
	const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, hasTouch: true, isMobile: true, locale: 'de-DE' });
	const page = await ctx.newPage();
	await oeffne(page);
	const [eins, zwei, drei, vier] = ARTIKEL;
	const griff = (await page.getByRole('button', { name: `Verschieben: ${eins}` }).boundingBox())!;
	const ziel = (await page.getByRole('button', { name: `Verschieben: ${drei}` }).boundingBox())!;
	const scroll = await page.evaluate(() => window.scrollY);
	const cdp = await ctx.newCDPSession(page);
	const x = griff.x + griff.width / 2;
	const punkt = (y: number) => [{ x, y }];
	const gespeichert = page.waitForResponse((r) => r.url().endsWith('/products/order') && r.ok());
	const start = griff.y + griff.height / 2;
	const ende = ziel.y + ziel.height / 2 + 6;
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: punkt(start) });
	for (let i = 1; i <= 8; i++) {
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: punkt(start + ((ende - start) * i) / 8) });
	}
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await gespeichert;
	expect(await artikel(page)).toEqual([zwei, drei, eins, vier]);
	expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
	await ctx.close();
});
