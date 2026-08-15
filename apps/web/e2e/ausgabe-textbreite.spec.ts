import { expect, test, type Page } from '@playwright/test';

/**
 * Der Artikelname darf nie aus seiner Box laufen (hands-on gemeldet mit
 * Screenshot, 2026-08-16: "die buttons überdecken teilweise den text").
 *
 * Der Fehler war unsichtbar für jede Layout-Regel: Die Boxen überlappten sich
 * nicht, nur der GEZEICHNETE Text lief über seine Box hinaus und damit unter
 * den Abhak-Knopf. Gemessen in genau der gemeldeten Lage: 21 px Box bei 78 px
 * Inhalt.
 *
 * Ursache war eine Fensterabfrage (`@media`) für ein Spaltenproblem: Am
 * Stationsdisplay ist das Fenster breit und die Spalte trotzdem schmal --
 * die Umbruchregel griff dort nie. Jetzt Container-Abfragen.
 *
 * Geprüft wird deshalb die Tatsache selbst (`scrollWidth <= clientWidth`),
 * nicht eine bestimmte CSS-Regel: So bleibt der Test gültig, egal wie das
 * Layout später gebaut wird.
 */

/** Breiten, bei denen es gemeldet wurde -- Fenster breit, Spalte schmal. */
const BREITEN = [
	{ name: 'Stationsdisplay schmal', width: 819, height: 592 },
	{ name: 'Fenster halbiert', width: 1026, height: 569 },
	{ name: 'Handy', width: 390, height: 844 }
];

async function zurKueche(page: Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Heino' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Ausgabestelle' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/station');
	await page.getByRole('button', { name: 'Küche', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);
	await expect(page.locator('.columns')).toBeVisible({ timeout: 15000 });
}

/** Namen, deren gezeichneter Inhalt breiter ist als ihre Box. */
async function ueberlaufende(page: Page, auswahl: string): Promise<string[]> {
	return page.evaluate((sel) => {
		return [...document.querySelectorAll<HTMLElement>(sel)]
			.filter((el) => el.scrollWidth > el.clientWidth + 1)
			.map((el) => `${el.textContent?.trim().slice(0, 30)} (${el.clientWidth}px Box, ${el.scrollWidth}px Inhalt)`);
	}, auswahl);
}

for (const { name, width, height } of BREITEN) {
	test(`Artikelnamen laufen nicht unter die Knöpfe -- ${name}`, async ({ page }) => {
		await page.setViewportSize({ width, height });
		await zurKueche(page);
		// Der Bestand kommt per SSE nach; ohne Positionen prüft der Test nichts.
		await expect.poll(async () => page.locator('.line .name').count(), { timeout: 15000 }).toBeGreaterThan(0);

		expect(await ueberlaufende(page, '.line .name'), 'linke Liste (Offene Bestellungen)').toEqual([]);
		expect(await ueberlaufende(page, '.row .name'), 'rechte Liste (Insgesamt herzustellen)').toEqual([]);
	});
}
