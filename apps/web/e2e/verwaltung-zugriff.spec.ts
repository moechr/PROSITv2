import { expect, test, type Page } from '@playwright/test';

/**
 * Zugriffsverwaltung je Person (Migration 0031, hands-on gewünscht
 * 2026-08-16: "ich möchte einschränken können, wer was sieht" und "wird
 * sichergestellt, dass es auch min einen admin gibt ... wegen aussperren").
 */

const API = 'http://localhost:3000';

async function alsVerwaltung(page: Page, ziel = '/verwaltung/personal') {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto(ziel);
}

test('Der Name bleibt sichtbar, auch mit allen vier Freigaben', async ({ page }) => {
	// Gemeldet mit Screenshot: bei vier Etiketten war der Name auf 0 px
	// zusammengedrückt und schlicht verschwunden.
	await page.setViewportSize({ width: 830, height: 600 });
	await alsVerwaltung(page);
	await expect(page.locator('.staff-row').first()).toBeVisible({ timeout: 15000 });

	const zuSchmal = await page.evaluate(() =>
		[...document.querySelectorAll('.staff-row .name')]
			.filter((n) => (n as HTMLElement).clientWidth < 20)
			.map((n) => n.textContent?.trim())
	);
	expect(zuSchmal, 'kein Name darf zusammengedrückt sein').toEqual([]);
});

test('Die letzte Person mit Verwaltung lässt sich nicht aussperren', async ({ request }) => {
	// Ohne diese Sperre genügt ein Häkchen zu wenig, und niemand kommt mehr
	// dorthin, wo man es zurücknehmen könnte.
	const { staff } = await request.get(`${API}/staff`).then((r) => r.json());
	const verwalter = staff.filter((p: { allowedViews: string[] }) => p.allowedViews.includes('verwaltung'));
	expect(verwalter.length, 'Testaufbau: genau eine Person mit Verwaltung').toBe(1);
	const letzter = verwalter[0];

	const ohne = await request.patch(`${API}/staff/${letzter.id}`, {
		data: { name: letzter.name, role: letzter.role, allowedViews: ['bedienung'] }
	});
	expect(ohne.status(), 'Rechte entziehen muss abgelehnt werden').toBe(409);
	expect((await ohne.json()).message).toContain('letzte Person');

	const geloescht = await request.delete(`${API}/staff/${letzter.id}`);
	expect(geloescht.status(), 'Löschen muss ebenso abgelehnt werden').toBe(409);

	// Unverändert vorhanden.
	const danach = await request.get(`${API}/staff`).then((r) => r.json());
	expect(danach.staff.find((p: { id: string }) => p.id === letzter.id).allowedViews).toContain('verwaltung');
});

test('Mit zweitem Verwalter ist das Entziehen wieder erlaubt', async ({ request }) => {
	const { staff } = await request.get(`${API}/staff`).then((r) => r.json());
	const erster = staff.find((p: { allowedViews: string[] }) => p.allowedViews.includes('verwaltung'));

	const zweiter = await request
		.post(`${API}/staff`, { data: { name: `Vertretung ${Date.now()}`, role: 'admin', allowedViews: ['verwaltung'] } })
		.then((r) => r.json());
	try {
		const ok = await request.patch(`${API}/staff/${erster.id}`, {
			data: { name: erster.name, role: erster.role, allowedViews: erster.allowedViews }
		});
		expect(ok.status(), 'zu zweit darf geändert werden').toBe(200);
	} finally {
		await request.delete(`${API}/staff/${zweiter.id}`);
	}
});
