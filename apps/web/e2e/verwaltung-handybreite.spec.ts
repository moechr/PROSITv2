import { expect, test } from './fixtures';

/**
 * Verwaltung auf dem Handy (docs/konzept-verwaltung-mobil.md): Bei 375 px
 * Breite darf keine Seite über den rechten Rand ragen, und Namen in Listen
 * dürfen nicht abgeschnitten werden. Real vorgefunden (2026-12-16): In der
 * Speisekarte schrumpften die Artikelnamen auf null Breite, weil Preis,
 * Bestand und vier Knöpfe die ganze Zeile belegten -- auf dem Desktop sah
 * man davon nichts.
 */

test.use({ viewport: { width: 375, height: 812 } });

const SEITEN = [
	// Auf dem Handy zeigt /verwaltung erst die Kachel-Übersicht, "#drucker"
	// tippt danach die Kachel "Drucker" an.
	'/verwaltung',
	'/verwaltung#drucker',
	'/verwaltung/speisekarte',
	// Auf dem Handy zeigt die Speisekarte erst die Übersicht; "#liste" öffnet
	// danach die erste Kategorie, damit auch die Artikelzeilen geprüft werden.
	'/verwaltung/speisekarte#liste',
	'/verwaltung/zuordnung',
	'/verwaltung/personal',
	'/verwaltung/raeume',
	'/verwaltung/stationen',
	'/verwaltung/bon',
	'/verwaltung/event',
	'/verwaltung/auswertung',
	'/verwaltung/geraete',
	'/verwaltung/sicherung'
];

/** Namen in Listenzeilen, die vollständig lesbar sein müssen. */
const NAMEN = ['.bereiche .label', '.product-row .name', '.nav-label', '.cat-name', '.staff-item .name', '.room-head h3', '.table-row .name'];

test.beforeEach(async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
});

for (const seite of SEITEN) {
	test(`Handybreite: ${seite} passt in die Breite, Namen sind lesbar`, async ({ page }) => {
		const [pfad, schritt] = seite.split('#');
		await page.goto(pfad);
		await expect(page.locator('.body')).toBeVisible();
		// Listen kommen per Fetch nach -- warten, bis kein Ladekreisel mehr da ist.
		await expect(page.getByRole('status', { name: 'Lädt' })).toHaveCount(0, { timeout: 10_000 });
		if (schritt === 'drucker') {
			await page.getByRole('link', { name: /^Drucker/ }).click();
			await expect(page.getByRole('link', { name: /^Drucker/ })).toBeHidden();
		}
		if (schritt === 'liste') {
			await page.locator('.sk-nav .nav-list .nav-item').first().click();
			await expect(page.locator('.sk-list .product-row').first()).toBeVisible();
		}

		const befund = await page.evaluate((namen) => {
			const breite = document.documentElement.clientWidth;
			const ueberstand = [...document.querySelectorAll('.body *')]
				.filter((e) => {
					const r = e.getBoundingClientRect();
					return r.width > 0 && r.right > breite + 1;
				})
				.slice(0, 5)
				.map((e) => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')} "${(e.textContent ?? '').trim().slice(0, 30)}"`);
			const abgeschnitten = namen
				.flatMap((sel) => [...document.querySelectorAll<HTMLElement>(sel)])
				.filter((e) => e.offsetParent !== null && (e.clientWidth < 24 || e.scrollWidth > e.clientWidth + 1))
				.slice(0, 5)
				.map((e) => `"${(e.textContent ?? '').trim()}" (${e.clientWidth} px)`);
			// Platzhalter, die nicht ins Feld passen ("Tischnumme"): Breite des
			// Textes in der Schrift des Feldes gegen die nutzbare Innenbreite.
			const leinwand = document.createElement('canvas').getContext('2d')!;
			const gequetscht = [...document.querySelectorAll<HTMLInputElement>('.body input[placeholder]')]
				.filter((e) => {
					if (e.offsetParent === null) return false;
					const st = getComputedStyle(e);
					leinwand.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
					const innen = e.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
					return leinwand.measureText(e.placeholder).width > innen + 1;
				})
				.slice(0, 5)
				.map((e) => `"${e.placeholder}" (${e.clientWidth} px)`);
			return { ueberstand, abgeschnitten, gequetscht };
		}, NAMEN);

		expect(befund.ueberstand, 'ragt über den rechten Rand').toEqual([]);
		expect(befund.abgeschnitten, 'Name abgeschnitten').toEqual([]);
		expect(befund.gequetscht, 'Platzhalter passt nicht ins Feld').toEqual([]);
	});
}
