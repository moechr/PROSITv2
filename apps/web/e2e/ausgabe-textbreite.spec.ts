import { expect, test, type Page } from '@playwright/test';
import { thekeOhneAenderungsfenster } from './thekeFenster.js';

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
 * Geprüft wird die Tatsache selbst (`scrollWidth <= clientWidth`), nicht eine
 * bestimmte CSS-Regel: So bleibt der Test gültig, egal wie das Layout später
 * gebaut wird.
 *
 * Die Position legt der Test SELBST an. Vorher verließ er sich auf das, was
 * zufällig in der Dev-Datenbank lag -- nach einem frischen Aufsetzen stand er
 * dann vor einer leeren Ausgabe und fiel um (2026-08-16 selbst hineingelaufen,
 * obwohl die Regel in docs/architecture.md genau davor warnt).
 */

/** Breiten, bei denen es gemeldet wurde -- Fenster breit, Spalte schmal. */
const BREITEN = [
	{ name: 'Stationsdisplay schmal', width: 819, height: 592 },
	{ name: 'Fenster halbiert', width: 1026, height: 569 },
	{ name: 'Handy', width: 390, height: 844 }
];

/**
 * Ein Produkt mit UNBEGRENZTEM Bestand (`stock: null`) -- dieser Test
 * bestellt bei jedem Lauf neu und muss beliebig oft wiederholbar bleiben,
 * ohne dass Sonderwünsche daran hängt.
 *
 * Ein reiner Produktname wäre irgendwann selbst kein verlässlicher Auslöser
 * mehr (kurze Namen zeigen den Fehler nicht) -- deshalb zusätzlich ein langer
 * Sonderwunsch, genau wie in den Original-Screenshots ("Schnitzel mit
 * Pommes" + langer Text, "Portion Pommes" + "extra knusprig"). Ein zu knapper
 * Lagerbestand war hier schon einmal die Ursache eines Fehlschlags
 * (2026-08-16): "Currywurst-Teller" hatte nach dem ersten Durchlauf
 * `stock: 0`, der Knopf verschwand, der Test lief in einen Timeout. Ein
 * Getränk hat dieses Problem grundsätzlich nicht.
 */
const PRODUKT = 'Weizen 0,5l';
const ANMERKUNG = 'extra kalt, ohne Zitrone, im großen Glas bitte';
const TISCH = 'Tisch 1';

thekeOhneAenderungsfenster();

async function bestellungAnlegen(page: Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: TISCH }).first().click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUKT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	// Sonderwunsch an der letzten Zeile setzen -- verlängert den Text, ohne
	// vom Bestand abzuhängen.
	await page.locator('.cart-line-actions .edit').last().click();
	await page.getByLabel('Sonderwunsch').fill(ANMERKUNG);
	await page.getByRole('button', { name: 'Übernehmen' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 15000 });
}

async function zurTheke(page: Page) {
	// "Weizen 0,5l" hängt an der Theke, nicht an der Küche.
	await page.goto('/station');
	await page.getByRole('button', { name: 'Theke', exact: true }).click();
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
		await bestellungAnlegen(page);
		await zurTheke(page);

		// Die eigene Position muss da sein, sonst prüft der Test nichts.
		await expect.poll(async () => page.locator('.line .name').count(), { timeout: 15000 }).toBeGreaterThan(0);

		expect(await ueberlaufende(page, '.line .name'), 'linke Liste (Offene Bestellungen)').toEqual([]);
		expect(await ueberlaufende(page, '.row .name'), 'rechte Liste (Insgesamt herzustellen)').toEqual([]);
	});
}
